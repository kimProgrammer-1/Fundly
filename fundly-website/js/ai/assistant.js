// =====================================================================
// ACTION PARSER (Shared by Cloud AI & Offline NLP)
// =====================================================================
const FundlyActionParser = {
  ALLOWED_TYPES: new Set(["ADD_TRANSACTION", "ADD_BILL", "SET_BUDGET", "DEPOSIT_GOAL"]),
  BILL_CYCLES: ["Monthly", "Weekly", "Yearly", "One-time"],
  BILL_CATEGORIES: ["Utilities", "Subscriptions", "Rent", "Tuition", "Bills", "Other"],

  extract(rawText) {
    const raw = String(rawText || "");
    const fenceRe = /```fundly-action\s*([\s\S]*?)```/i;
    const match = fenceRe.exec(raw);
    if (!match) return { text: raw.trim(), action: null };

    const cleanText = raw.replace(fenceRe, "").replace(/\n{3,}/g, "\n\n").trim();
    try {
      const parsed = JSON.parse(match[1].trim());
      const normalized = this.normalize(parsed);
      return {
        text: cleanText || "Review the details below and click **Confirm & Save** to record it.",
        action: normalized
      };
    } catch (e) {
      return { text: cleanText || raw.trim(), action: null };
    }
  },

  normalize(raw) {
    if (!raw || typeof raw !== "object" || !this.ALLOWED_TYPES.has(raw.type)) return null;
    const today = DateUtils.getTodayDbDate();

    if (raw.type === "ADD_TRANSACTION") {
      const txType = String(raw.txType || "EXPENSE").toUpperCase() === "INCOME" ? "INCOME" : "EXPENSE";
      const allowedCats = txType === "INCOME" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
      const amount = ValidationUtils.roundCurrency(Number(raw.amount));
      if (!(amount > 0)) return null;

      const cat = allowedCats.find(c => c.toLowerCase() === String(raw.category || "").trim().toLowerCase()) || allowedCats[0];
      const dateStr = DateUtils.parseLocalDate(raw.date) ? raw.date : today;
      const title = String(raw.title || cat).trim().slice(0, 80);
      return { type: "ADD_TRANSACTION", txType, amount, title, category: cat, date: dateStr };
    }

    if (raw.type === "ADD_BILL") {
      const amount = ValidationUtils.roundCurrency(Number(raw.amount));
      if (!(amount > 0)) return null;
      const name = String(raw.name || raw.title || "Upcoming Bill").trim().slice(0, 80);
      const dueDate = DateUtils.parseLocalDate(raw.dueDate || raw.date) ? (raw.dueDate || raw.date) : today;
      const cycle = this.BILL_CYCLES.find(c => c.toLowerCase() === String(raw.billingCycle || "Monthly").toLowerCase()) || "Monthly";
      const cat = this.BILL_CATEGORIES.find(c => c.toLowerCase() === String(raw.category || "Utilities").toLowerCase()) || "Utilities";
      return { type: "ADD_BILL", name, amount, dueDate, billingCycle: cycle, category: cat };
    }

    if (raw.type === "SET_BUDGET") {
      const limitAmount = ValidationUtils.roundCurrency(Number(raw.limitAmount || raw.amount));
      if (!(limitAmount > 0)) return null;
      const cat = EXPENSE_CATEGORIES.find(c => c.toLowerCase() === String(raw.category || "").trim().toLowerCase());
      if (!cat) return null;
      return { type: "SET_BUDGET", category: cat, limitAmount };
    }

    if (raw.type === "DEPOSIT_GOAL") {
      const amount = ValidationUtils.roundCurrency(Number(raw.amount));
      if (!(amount > 0)) return null;
      const goals = window.fundlyDB ? window.fundlyDB.getAllSavingGoals() : [];
      let goal = null;
      if (raw.goalId) goal = goals.find(g => g.id === Number(raw.goalId));
      if (!goal && raw.goalTitle) {
        const needle = String(raw.goalTitle).trim().toLowerCase();
        goal = goals.find(g => g.title.toLowerCase() === needle || g.title.toLowerCase().includes(needle));
      }
      if (!goal) return null;
      return { type: "DEPOSIT_GOAL", goalId: goal.id, goalTitle: goal.title, amount };
    }

    return null;
  },

  extractDateFromPrompt(text, { allowFuture = false } = {}) {
    const lower = (text || "").toLowerCase();
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (/\byesterday\b|\bkahapon\b/.test(lower)) {
      return DateUtils.toDbDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    }
    if (allowFuture && /\btomorrow\b|\bbukas\b/.test(lower)) {
      return DateUtils.toDbDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
    }
    if (/\btoday\b|\bngayon\b/.test(lower)) {
      return DateUtils.toDbDate(today);
    }

    const iso = text.match(/\b(20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/);
    if (iso) {
      return `${iso[1]}-${String(iso[2]).padStart(2, "0")}-${String(iso[3]).padStart(2, "0")}`;
    }

    const monthMap = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
    };
    const named = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i);
    if (named) {
      const m = monthMap[named[1].slice(0, 3).toLowerCase()];
      const d = Number(named[2]);
      let y = named[3] ? Number(named[3]) : today.getFullYear();
      let candidate = new Date(y, m, d);
      if (!named[3]) {
        if (allowFuture && candidate < today) candidate = new Date(y + 1, m, d);
        if (!allowFuture && candidate > today) candidate = new Date(y - 1, m, d);
      }
      if (candidate.getMonth() === m && candidate.getDate() === d) {
        return DateUtils.toDbDate(candidate);
      }
    }

    return DateUtils.toDbDate(today);
  }
};

// =====================================================================
// OFFLINE ON-DEVICE NLP FINANCIAL ASSISTANT
// =====================================================================
class NLPFinancialAssistant {
  constructor(db, categorizer) {
    this.db = db;
    this.categorizer = categorizer;
  }

  processQueryWithAction(userQuery) {
    const q = (userQuery || "").trim();
    const lower = q.toLowerCase();

    if (/^\s*(delete|remove|erase|clear|wipe)\b/i.test(lower)) {
      return {
        text: "For your safety, I can't delete financial records from chat. Click any item directly on its screen (Transactions, Bills, Budget, or Saving Goals) to safely delete it.",
        action: null
      };
    }

    const isHypothetical =
      /\?$/.test(q) ||
      /\b(can i|could i|should i|what if|afford|kaya ba|pwede ba|will it ruin|enough)\b/i.test(lower);

    const amountMatch = q.match(/(?:₱|php\s*)?(\d[\d,]*(?:\.\d{1,2})?)/i);
    const extractedAmount = amountMatch ? ValidationUtils.parseDoubleSafe(amountMatch[1]) : 0;

    if (!isHypothetical && extractedAmount > 0) {
      const detectedAction = this.detectOfflineAction(q, lower, extractedAmount);
      if (detectedAction) return detectedAction;
    }

    return { text: this.processQuery(q), action: null };
  }

  detectOfflineAction(q, lower, amount) {
    if (/\b(set|update|change|make|add)\b.*\bbudget\b|\bbudget\b.*\b(to|limit|cap)\b/i.test(lower)) {
      let matchedCat = EXPENSE_CATEGORIES.find(c => lower.includes(c.toLowerCase()));
      if (!matchedCat) {
        const mlPred = this.categorizer.predict(q.replace(/\b(set|update|change|budget|limit|to|for|my)\b/gi, ""), "EXPENSE");
        matchedCat = mlPred.category || "Food & Dining";
      }
      const action = FundlyActionParser.normalize({
        type: "SET_BUDGET",
        category: matchedCat,
        limitAmount: amount
      });
      if (action) {
        return {
          text: `Ready to set your **${action.category}** monthly budget to **${DateUtils.formatCurrency(action.limitAmount)}**. Review and confirm below:`,
          action
        };
      }
    }

    if (/\b(deposit|save|put|contribute|add funds)\b.*\b(to|into|for|goal|fund|savings)\b/i.test(lower)) {
      const activeGoals = this.db.getAllSavingGoals().filter(g => g.currentAmount < g.targetAmount);
      const matchedGoal = activeGoals.find(g => lower.includes(g.title.toLowerCase())) ||
        activeGoals.find(g => g.title.toLowerCase().split(/\s+/).some(w => w.length >= 4 && lower.includes(w)));

      if (matchedGoal) {
        const action = FundlyActionParser.normalize({
          type: "DEPOSIT_GOAL",
          goalId: matchedGoal.id,
          goalTitle: matchedGoal.title,
          amount
        });
        if (action) {
          return {
            text: `Ready to deposit **${DateUtils.formatCurrency(amount)}** into **${matchedGoal.title}**. Confirm below to record it:`,
            action
          };
        }
      }
    }

    if (/\b(bill|due|subscription|remind)\b/i.test(lower) && /\b(add|create|set|new|schedule|log|remind)\b/i.test(lower)) {
      const dueDate = FundlyActionParser.extractDateFromPrompt(q, { allowFuture: true });
      let cycle = "Monthly";
      if (/\bweekly\b/i.test(lower)) cycle = "Weekly";
      else if (/\byearly|annual\b/i.test(lower)) cycle = "Yearly";
      else if (/\bone[\s-]?time|once\b/i.test(lower)) cycle = "One-time";

      let category = "Utilities";
      if (/(netflix|spotify|canva|disney|youtube|chatgpt|subscription)/i.test(lower)) category = "Subscriptions";
      else if (/(rent|dorm|boarding|apartment)/i.test(lower)) category = "Rent";
      else if (/(tuition|exam|enrollment)/i.test(lower)) category = "Tuition";

      const cleanName = this.cleanActionTitle(
        q.replace(/\b(due|on|monthly|weekly|yearly|one[\s-]?time|bill|remind me of|schedule)\b/gi, " ")
         .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d{1,2}(?:,?\s*20\d{2})?/gi, " ")
         .replace(/\b20\d{2}-\d{1,2}-\d{1,2}\b/g, " "),
        category
      );

      const action = FundlyActionParser.normalize({
        type: "ADD_BILL",
        name: cleanName,
        amount,
        dueDate,
        billingCycle: cycle,
        category
      });
      if (action) {
        return {
          text: `Ready to schedule **${action.name}** (${DateUtils.formatCurrency(action.amount)}, ${action.billingCycle}) due **${DateUtils.formatDisplayDate(action.dueDate)}**. Confirm below:`,
          action
        };
      }
    }

    const isTxCommand = /^\s*(log|add|record|spent|paid|bought|received|earned|got|income|expense)\b/i.test(lower) ||
      /\b(log|record|add)\s+(?:an?\s+)?(?:expense|income|₱|php|\d)/i.test(lower);

    if (isTxCommand) {
      const isIncome = /\b(income|allowance|baon|received|earned|got|salary|wage|scholarship|tutorial fee|part-time|gift)\b/i.test(lower) &&
        !/\b(spent|paid|bought|expense)\b/i.test(lower);
      const txType = isIncome ? "INCOME" : "EXPENSE";
      const date = FundlyActionParser.extractDateFromPrompt(q, { allowFuture: false });
      const title = this.cleanActionTitle(q, isIncome ? "Income" : "Expense");
      const mlPred = this.categorizer.predict(`${title} ${q}`, txType);
      const category = mlPred.category || (isIncome ? "Allowance" : "Other");

      const action = FundlyActionParser.normalize({
        type: "ADD_TRANSACTION",
        txType,
        amount,
        title,
        category,
        date
      });

      if (action) {
        return {
          text: `I prepared this **${txType === "INCOME" ? "Income" : "Expense"}** entry for you. Edit any field if needed and click **Confirm & Save**:`,
          action
        };
      }
    }

    return null;
  }

  cleanActionTitle(raw, fallback) {
    let cleaned = (raw || "")
      .replace(/^\s*(please\s+)?(log|add|record|create|spent|paid|bought|received|earned|got|new)\b/i, "")
      .replace(/\b(an?\s+)?(expense|income|transaction)\b/gi, "")
      .replace(/(?:₱|php\s*)?\d[\d,]*(?:\.\d{1,2})?/gi, "")
      .replace(/\b(yesterday|today|tomorrow|kahapon|ngayon|bukas)\b/gi, "")
      .replace(/\b(for|on|at|from|worth|of|my|a|an)\b/gi, " ")
      .replace(/["'“”]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleaned || cleaned.length < 2) return fallback;
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1, 80);
  }

  processQuery(userQuery) {
    const q = (userQuery || "").trim();
    const lower = q.toLowerCase();

    const balance = this.db.getAvailableBalance();
    const billsThisMonth = this.db.getUpcomingBillsTotalThisMonth();
    const unpaidBills = this.db.getAllBills().filter(b => !b.isPaid);
    const totalBudgetLimit = this.db.getTotalBudgetLimit();
    const totalBudgetSpent = this.db.getTotalBudgetSpent();
    const remainingBudget = Math.max(0, ValidationUtils.roundCurrency(totalBudgetLimit - totalBudgetSpent));
    const goals = this.db.getAllSavingGoals().filter(g => g.currentAmount < g.targetAmount);

    let weeklyGoalQuota = 0;
    goals.forEach(g => {
      const rem = Math.max(0, g.targetAmount - g.currentAmount);
      const days = Math.max(1, ValidationUtils.calculateExactDaysUntil(g.targetDate));
      weeklyGoalQuota += (rem / days) * Math.min(7, days);
    });
    weeklyGoalQuota = ValidationUtils.roundCurrency(weeklyGoalQuota);

    const amountMatch = q.match(/(?:₱|php\s*)?(\d[\d,]*(?:\.\d{1,2})?)/i);
    const extractedAmount = amountMatch ? ValidationUtils.parseDoubleSafe(amountMatch[1]) : 0;

    // 1. Allowance Schedule Check
    if (/(next\s+allowance|allowance\s+date|when.*allowance|payday|baon)/i.test(lower) && extractedAmount === 0) {
      const a = this.db.getAllowanceProfile();
      const days = ValidationUtils.calculateExactDaysUntil(a.nextDate);
      const whenLabel = days === 0 ? "today" : days === 1 ? "tomorrow" : days > 1 ? `in ${days} days` : `${Math.abs(days)} day(s) ago`;
      return (
        `**Allowance Schedule:**\n` +
        `- **Amount**: ${DateUtils.formatCurrency(a.amount)} (${a.frequency})\n` +
        `- **Next Allowance Date**: **${DateUtils.formatDisplayDate(a.nextDate)}** (${whenLabel})\n` +
        `- **Auto-Credit**: ${a.autoCredit ? "Enabled" : "Manual"}`
      );
    }

    // 2. 5-Point Affordability Evaluation
    const isAffordabilityIntent =
      extractedAmount > 0 &&
      /(afford|buy|spend|purchase|get|worth|ruin|budget|kaya|pwede)/i.test(lower);

    if (isAffordabilityIntent) {
      const mlPred = this.categorizer.predict(q, "EXPENSE");
      const detectedCat = mlPred.category || "Shopping";

      const catBudget = this.db.getAllBudgets().find(
        b => b.category.toLowerCase() === detectedCat.toLowerCase()
      );

      const next7DaysBills = unpaidBills
        .filter(b => ValidationUtils.calculateExactDaysUntil(b.dueDate) <= 7)
        .reduce((s, b) => s + b.amount, 0);

      const safeFreeCash = ValidationUtils.roundCurrency(balance - next7DaysBills - weeklyGoalQuota);

      const canAffordCash = extractedAmount <= balance;
      const canAffordSafe = extractedAmount <= safeFreeCash;
      const fitsTotalBudget = totalBudgetLimit === 0 || extractedAmount <= remainingBudget;
      const fitsCatBudget =
        !catBudget || extractedAmount <= Math.max(0, catBudget.limitAmount - catBudget.spentAmount);

      let verdictHeadline = `Yes — you can safely afford this ${DateUtils.formatCurrency(extractedAmount)} purchase.`;
      if (!canAffordCash) {
        verdictHeadline = `No — you don't have enough wallet balance for ${DateUtils.formatCurrency(extractedAmount)}.`;
      } else if (!fitsTotalBudget || !fitsCatBudget) {
        verdictHeadline = `Caution — you have the cash, but ${DateUtils.formatCurrency(extractedAmount)} will exceed your Monthly Budget.`;
      } else if (!canAffordSafe) {
        verdictHeadline = `Caution — buying this leaves you short for upcoming bills or saving quotas this week.`;
      }

      const catBudgetLine = catBudget
        ? `- **${catBudget.category} Budget**: ${DateUtils.formatCurrency(Math.max(0, catBudget.limitAmount - catBudget.spentAmount))} left (after purchase: ${DateUtils.formatCurrency(catBudget.limitAmount - catBudget.spentAmount - extractedAmount)})`
        : `- **Detected Category (ML)**: ${detectedCat} (no specific category cap set)`;

      return (
        `**${verdictHeadline}**\n\n` +
        `Here is your real-time breakdown:\n` +
        `- **Current Balance**: ${DateUtils.formatCurrency(balance)} → ${DateUtils.formatCurrency(balance - extractedAmount)} after purchase\n` +
        `- **Monthly Budget Left**: ${totalBudgetLimit > 0 ? DateUtils.formatCurrency(remainingBudget) : "No cap set"}\n` +
        `${catBudgetLine}\n` +
        `- **Bills Due in 7 Days**: ${DateUtils.formatCurrency(next7DaysBills)}\n` +
        `- **7-Day Saving Goal Quota**: ${DateUtils.formatCurrency(weeklyGoalQuota)}\n` +
        `- **Safe Discretionary Cash**: **${DateUtils.formatCurrency(Math.max(0, safeFreeCash))}**`
      );
    }

    // 3. Overspending & Savings Diagnostics
    if (/(overspend|where|leak|save more|cut|analyze)/i.test(lower)) {
      const totals = {};
      this.db
        .getAllTransactions()
        .filter(t => t.type === "EXPENSE" && t.category.toLowerCase() !== "savings")
        .forEach(t => {
          totals[t.category] = (totals[t.category] || 0) + t.amount;
        });
      const top = Object.entries(totals).sort((a, b) => b[1] - a[1]);
      if (!top.length) {
        return "No discretionary expenses logged yet. Add a few transactions so I can analyze your spending habits.";
      }
      const [topCat, topAmt] = top[0];
      const list = top.slice(0, 4).map(([c, a]) => `- **${c}**: ${DateUtils.formatCurrency(a)}`).join("\n");
      return (
        `**Top Spending Categories:**\n${list}\n\n` +
        `Trimming **${topCat}** by 20% would free up **${DateUtils.formatCurrency(topAmt * 0.2)}** toward your saving goals.`
      );
    }

    // 4. Combined or Individual Bills & Saving Quotas
    const asksBills = /(bill|due|subscription|internet|utilities|rent)/i.test(lower);
    const asksGoals = /(goal|saving|quota|target)/i.test(lower);
    if (asksBills || asksGoals) {
      const sections = [];
      if (asksBills) {
        if (unpaidBills.length === 0) {
          sections.push("You have **0 unpaid bills** right now. All bills for this month are settled.");
        } else {
          const listStr = unpaidBills
            .slice(0, 4)
            .map(b => `- **${b.name}** (${b.billingCycle}): ${DateUtils.formatCurrency(b.amount)} — Due ${DateUtils.formatDisplayDate(b.dueDate)}`)
            .join("\n");
          sections.push(`**Upcoming Bills (${this.db.getUpcomingBillsCountThisMonth()} due this month · ${DateUtils.formatCurrency(billsThisMonth)}):**\n${listStr}`);
        }
      }
      if (asksGoals) {
        if (goals.length === 0) {
          sections.push(`You currently have **${DateUtils.formatCurrency(this.db.getTotalSavings())}** saved and no pending active goals.`);
        } else {
          const gLines = goals
            .map(g => {
              const rem = Math.max(0, g.targetAmount - g.currentAmount);
              const days = Math.max(1, ValidationUtils.calculateExactDaysUntil(g.targetDate));
              const daily = ValidationUtils.roundCurrency(rem / days);
              return `- **${g.title}**: ${DateUtils.formatCurrency(g.currentAmount)} / ${DateUtils.formatCurrency(g.targetAmount)} (${days}d left → save **${DateUtils.formatCurrency(daily)}/day**)`;
            })
            .join("\n");
          sections.push(`**Active Saving Goals & Quotas (weekly combined: ${DateUtils.formatCurrency(weeklyGoalQuota)}):**\n${gLines}`);
        }
      }
      return sections.join("\n\n");
    }

    // 5. 7-Day Forecast Summary
    if (/(forecast|7-day|next week|projection|habit)/i.test(lower)) {
      const f = MLForecastEngine.calculate7DayForecast({
        currentBalance: balance,
        allBills: this.db.getAllBills(),
        transactions: this.db.getAllTransactions(),
        monthlyIncome: this.db.getUserProfile()?.monthlyIncome || 0,
        allowanceProfile: this.db.getAllowanceProfile(),
        remainingMonthlyBudget: remainingBudget,
        useMLHabits: true
      });
      return (
        `**7-Day ML Forecast Summary:**\n` +
        `- **Current Balance**: ${DateUtils.formatCurrency(f.currentBalance)}\n` +
        `- **Projected Day 7 Balance**: **${DateUtils.formatCurrency(f.day7Balance)}**\n` +
        `- **Learned Habit Burn**: ${DateUtils.formatCurrency(f.habits.weekdayBurn)}/weekday, ${DateUtils.formatCurrency(f.habits.weekendBurn)}/weekend\n` +
        `- **7-Day Net Change**: ${DateUtils.formatSignedCurrency(f.netChange, f.netChange >= 0)}`
      );
    }

    const allow = this.db.getAllowanceProfile();
    return (
      `Hi ${this.db.getUserProfile()?.name || "Kim"}! Here is your live financial snapshot:\n` +
      `- **Available Balance**: **${DateUtils.formatCurrency(balance)}**\n` +
      `- **Next Allowance**: **${DateUtils.formatCurrency(allow.amount)}** (${allow.frequency}, due ${DateUtils.formatDisplayDate(allow.nextDate)})\n` +
      `- **Monthly Budget Remaining**: **${DateUtils.formatCurrency(remainingBudget)}** (of ${DateUtils.formatCurrency(totalBudgetLimit)})\n` +
      `- **Bills Due This Month**: **${DateUtils.formatCurrency(billsThisMonth)}** (${this.db.getUpcomingBillsCountThisMonth()} unpaid)\n\n` +
      `You can also ask me to record entries like *"Log ₱145 for Mang Inasal lunch"* or *"Set Shopping budget to ₱1500"*.`
    );
  }
}

// =====================================================================
// CLOUD AI ASSISTANT CLIENT (Structured Confirmable Actions + Fallback)
// =====================================================================
class GeminiError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

class GeminiAssistantClient {
  constructor(db) {
    this.db = db;
    this.lastModelUsed = null;
  }

  getKey() {
    try {
      return (localStorage.getItem(GEMINI_KEY_STORAGE) || "").trim();
    } catch (e) {
      return "";
    }
  }

  setKey(key) {
    localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
  }

  removeKey() {
    try {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    } catch (e) {}
  }

  hasKey() {
    return this.getKey().length > 0;
  }

  static maskKey(key) {
    if (!key) return "";
    if (key.length <= 8) return "•".repeat(key.length);
    return `${key.slice(0, 4)}${"•".repeat(8)}${key.slice(-4)}`;
  }

  buildSystemInstruction() {
    return [
      "You are Fudly, a friendly, concise financial assistant inside the Fundly app for a Filipino student or young earner.",
      "Always use the Philippine peso sign (₱) for money. Answer in the same language the user writes in: English, Filipino, or Taglish.",
      "Give practical, specific advice grounded in the user's JSON snapshot. For affordability questions, check current balance, relevant category budget remaining, total monthly budget remaining, unpaid bills due within 7 days, saving goal quotas, next allowance date, and the 7-day forecast. Start affordability answers with Yes, Caution, or No.",
      "No emojis. Use short paragraphs or bullet lists ('- '). Keep answers under ~180 words unless asked for more.",
      "INTERACTIVE ACTION CARDS: When the user explicitly asks to log/add/record an expense or income, schedule/add a bill, set/update a monthly budget limit, or deposit into an existing saving goal, write a 1-sentence confirmation prompt and append ONE fenced code block tagged `fundly-action` containing valid JSON matching one of these schemas:",
      '1) {"type":"ADD_TRANSACTION","txType":"EXPENSE"|"INCOME","amount":number,"title":string,"category":string,"date":"YYYY-MM-DD"}',
      '2) {"type":"ADD_BILL","name":string,"amount":number,"dueDate":"YYYY-MM-DD","billingCycle":"Monthly"|"Weekly"|"Yearly"|"One-time","category":"Utilities"|"Subscriptions"|"Rent"|"Tuition"|"Bills"|"Other"}',
      '3) {"type":"SET_BUDGET","category":string,"limitAmount":number}',
      '4) {"type":"DEPOSIT_GOAL","goalId":number,"goalTitle":string,"amount":number}',
      `Allowed EXPENSE categories: ${EXPENSE_CATEGORIES.join(", ")}. Allowed INCOME categories: ${INCOME_CATEGORIES.join(", ")}.`,
      "STRICT GUARDRAILS: NEVER output a `fundly-action` block for hypothetical or affordability questions ('Can I afford...', 'What if...'). NEVER invent delete actions; if asked to delete, tell the user to delete items manually on their screen for safety. Never claim an item is already saved—say it is ready to confirm."
    ].join(" ");
  }

  buildSnapshot() {
    const db = this.db;
    const profile = db.getUserProfile() || {};
    const allow = db.getAllowanceProfile();
    const monthPrefix = DateUtils.getCurrentMonthYear();
    const allTx = db.getAllTransactions();
    const monthTx = allTx.filter(t => (t.date || "").startsWith(monthPrefix));
    const sum = arr => ValidationUtils.roundCurrency(arr.reduce((s, t) => s + t.amount, 0));

    const totalBudgetLimit = db.getTotalBudgetLimit();
    const totalBudgetSpent = db.getTotalBudgetSpent();
    const remainingBudget = Math.max(0, ValidationUtils.roundCurrency(totalBudgetLimit - totalBudgetSpent));

    const forecast = MLForecastEngine.calculate7DayForecast({
      currentBalance: db.getAvailableBalance(),
      allBills: db.getAllBills(),
      transactions: allTx,
      monthlyIncome: profile.monthlyIncome || 0,
      allowanceProfile: allow,
      remainingMonthlyBudget: remainingBudget,
      useMLHabits: true
    });

    return {
      today: DateUtils.getTodayDbDate(),
      currency: "PHP",
      profile: {
        name: profile.name || null,
        schoolOrWorkplace: profile.schoolOrWorkplace || null,
        allowanceAmount: allow.amount,
        allowanceFrequency: allow.frequency,
        nextAllowanceDate: allow.nextDate,
        daysUntilNextAllowance: ValidationUtils.calculateExactDaysUntil(allow.nextDate),
        estimatedMonthlyIncome: allow.estimatedMonthly,
        primaryFocus: profile.focusArea || null
      },
      currentBalance: db.getAvailableBalance(),
      thisMonth: {
        month: monthPrefix,
        income: sum(monthTx.filter(t => t.type === "INCOME")),
        expenses: sum(monthTx.filter(t => t.type === "EXPENSE"))
      },
      budgets: {
        totalLimit: totalBudgetLimit,
        totalSpent: totalBudgetSpent,
        totalRemaining: remainingBudget,
        categories: db.getAllBudgets().map(b => ({
          category: b.category,
          limit: b.limitAmount,
          spent: b.spentAmount,
          remaining: ValidationUtils.roundCurrency(b.limitAmount - b.spentAmount)
        }))
      },
      upcomingUnpaidBills: db.getAllBills()
        .filter(b => !b.isPaid)
        .slice(0, 15)
        .map(b => ({
          name: b.name,
          amount: b.amount,
          dueDate: b.dueDate,
          daysUntilDue: ValidationUtils.calculateExactDaysUntil(b.dueDate),
          cycle: b.billingCycle,
          category: b.category
        })),
      savingGoals: db.getAllSavingGoals().map(g => ({
        id: g.id,
        title: g.title,
        target: g.targetAmount,
        saved: g.currentAmount,
        targetDate: g.targetDate,
        daysLeft: ValidationUtils.calculateExactDaysUntil(g.targetDate),
        frequency: g.category
      })),
      recentTransactions: allTx.slice(0, 20).map(t => ({
        date: t.date,
        title: t.title,
        type: t.type,
        category: t.category,
        amount: t.amount
      })),
      forecast7Day: {
        currentBalance: forecast.currentBalance,
        day7Balance: forecast.day7Balance,
        lowestBalance: forecast.lowBalance,
        totalProjectedExpenses: forecast.totalProjectedExpenses,
        totalExpectedIncome: forecast.totalExpectedIncome,
        netChange: forecast.netChange,
        weekdayHabitSpend: forecast.habits.weekdayBurn,
        weekendHabitSpend: forecast.habits.weekendBurn,
        confidence: forecast.habits.confidence,
        days: forecast.dailyForecasts.map(d => ({
          date: d.dateString,
          expenses: d.dailyExpenses,
          income: d.dailyIncome,
          projectedBalance: d.projectedBalance,
          notes: d.description
        }))
      }
    };
  }

  async generate(history, userText, opts = {}) {
    const models = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS];
    const deadline = Date.now() + GEMINI_TIMEOUT_MS;
    let lastErr = null;
    this.lastModelUsed = null;

    for (const model of models) {
      const remaining = deadline - Date.now();
      if (remaining < 1500) break;
      const timeoutMs = Math.min(GEMINI_ATTEMPT_TIMEOUT_MS, remaining);
      try {
        let text;
        try {
          text = await this.requestOnce(history, userText, { ...opts, model, timeoutMs, useThinkingConfig: true });
        } catch (err) {
          if (err instanceof GeminiError && err.kind === "bad_request" && /thinking/i.test(err.message)) {
            text = await this.requestOnce(history, userText, { ...opts, model, timeoutMs, useThinkingConfig: false });
          } else {
            throw err;
          }
        }
        this.lastModelUsed = model;
        return text;
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof GeminiError && ["server", "rate", "model", "timeout"].includes(err.kind);
        if (!retryable) throw err;
      }
    }
    throw lastErr || new GeminiError("timeout", "The request timed out.");
  }

  async requestOnce(
    history,
    userText,
    {
      includeSnapshot = true,
      maxOutputTokens = 2048,
      key: keyOverride = null,
      allowEmpty = false,
      useThinkingConfig = true,
      model = GEMINI_MODEL,
      timeoutMs = GEMINI_TIMEOUT_MS
    } = {}
  ) {
    const key = (keyOverride || this.getKey()).trim();
    if (!key) throw new GeminiError("nokey", "No API key saved.");
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new GeminiError("network", "You appear to be offline.");
    }

    const trimmed = history.slice(-GEMINI_HISTORY_TURNS * 2);
    while (trimmed.length && trimmed[0].role !== "user") trimmed.shift();

    const contents = trimmed.map(m => ({ role: m.role, parts: [{ text: m.text }] }));
    contents.push({ role: "user", parts: [{ text: userText }] });

    const systemParts = [{ text: this.buildSystemInstruction() }];
    if (includeSnapshot) {
      systemParts.push({
        text: "User's current Fundly data snapshot (JSON, amounts in PHP):\n" + JSON.stringify(this.buildSnapshot())
      });
    }

    const body = {
      system_instruction: { parts: systemParts },
      contents,
      generationConfig: { temperature: 0.5, maxOutputTokens }
    };
    if (useThinkingConfig) body.generationConfig.thinkingConfig = { thinkingLevel: "low" };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${GEMINI_API_BASE}/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") throw new GeminiError("timeout", "The request timed out.");
      throw new GeminiError("network", "Network error.");
    }
    clearTimeout(timer);

    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }

    if (!res.ok) {
      const apiMsg = (data && data.error && data.error.message) || "";
      const apiStatus = (data && data.error && data.error.status) || "";
      if (res.status === 429) throw new GeminiError("rate", apiMsg, 429);
      if (res.status === 401 || res.status === 403) throw new GeminiError("auth", apiMsg, res.status);
      if (res.status === 400 && /api key|API_KEY|credential/i.test(apiMsg + apiStatus)) {
        throw new GeminiError("auth", apiMsg, 400);
      }
      if (res.status === 404) throw new GeminiError("model", apiMsg, 404);
      if (res.status >= 500) throw new GeminiError("server", apiMsg, res.status);
      throw new GeminiError("bad_request", apiMsg, res.status);
    }

    const candidate = data && data.candidates && data.candidates[0];
    const parts = (candidate && candidate.content && candidate.content.parts) || [];
    const text = parts
      .filter(p => typeof p.text === "string" && !p.thought)
      .map(p => p.text)
      .join("")
      .trim();

    if (!text && allowEmpty) return "";
    if (!text) {
      const reason = (data && data.promptFeedback && data.promptFeedback.blockReason) || (candidate && candidate.finishReason) || "";
      throw new GeminiError("blocked", reason || "Empty response.");
    }
    return text;
  }

  static friendlyError(err) {
    switch (err && err.kind) {
      case "auth":
        return "Your API key was rejected. Check it in Profile > AI Settings.";
      case "rate":
        return "The AI service is receiving too many requests right now. Please wait a moment.";
      case "timeout":
        return "The AI service took too long to respond.";
      case "network":
        return "Could not reach the AI service. Check your internet connection.";
      case "model":
        return "The AI model is unavailable for this key right now.";
      case "server":
        return "The AI service is busy right now. Please try again in a moment.";
      case "blocked":
        return "The AI service did not return an answer for that message.";
      default:
        return "Something went wrong while contacting the AI service.";
    }
  }
}

window.fundlyNLP = new NLPFinancialAssistant(window.fundlyDB, window.fundlyML);
window.fundlyGemini = new GeminiAssistantClient(window.fundlyDB);