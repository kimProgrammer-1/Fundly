// =====================================================================
// LOCAL STORAGE DATABASE
// =====================================================================
class FundlyDatabase {
  constructor() {
    this.STORAGE_KEY = "fundly_sqlite_web_db_v1";
    this.state = this.loadState();
  }

  getDefaultState() {
    return {
      profile: null,
      transactions: [],
      bills: [],
      budgets: [],
      goals: [],
      nextId: 100
    };
  }

  loadState() {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (!raw) return this.getDefaultState();
      return JSON.parse(raw);
    } catch (e) {
      return this.getDefaultState();
    }
  }

  reload() {
    this.state = this.loadState();
  }

  saveState() {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.state));
  }

  genId() {
    this.state.nextId = (this.state.nextId || 100) + 1;
    return this.state.nextId;
  }

  // ---- Profile ----
  hasProfile() {
    return Boolean(this.state.profile && this.state.profile.setupCompleted);
  }

  getUserProfile() {
    return this.state.profile;
  }

  saveUserProfile(profile) {
    const cleanIncome = ValidationUtils.roundCurrency(profile.monthlyIncome);
    this.state.profile = {
      id: 1,
      name: profile.name.trim(),
      schoolOrWorkplace: profile.schoolOrWorkplace.trim(),
      monthlyIncome: cleanIncome,
      focusArea: profile.focusArea || "Track Expenses",
      setupCompleted: true
    };

    const existingStart = this.state.transactions.find(
      t => t.title === "Starting Balance" && t.type === "INCOME"
    );
    if (existingStart) {
      existingStart.amount = cleanIncome;
    } else if (cleanIncome > 0) {
      this.state.transactions.push({
        id: this.genId(),
        title: "Starting Balance",
        amount: cleanIncome,
        type: "INCOME",
        category: "Allowance",
        date: DateUtils.getTodayDbDate(),
        note: "Initial balance from profile setup",
        createdAt: Date.now()
      });
    }
    this.saveState();
  }

  // ---- Transactions ----
  saveUserProfile(profile) {
    const amount = ValidationUtils.roundCurrency(
      profile.allowanceAmount != null ? profile.allowanceAmount : profile.monthlyIncome
    );
    const freq = profile.allowanceFrequency || "Monthly";
    const today = DateUtils.getTodayDbDate();
    let nextDate = DateUtils.parseLocalDate(profile.nextAllowanceDate)
      ? profile.nextAllowanceDate
      : DateUtils.calculateNextDueDate(today, freq);
    const autoCredit = profile.autoCreditAllowance !== false;
    const estMonthly = DateUtils.getEstimatedMonthlyIncome(amount, freq);

    const existingStart = this.state.transactions.find(
      t => t.title === "Starting Balance" && t.type === "INCOME"
    );

    if (existingStart) {
      existingStart.amount = amount;
    } else if (amount > 0) {
      this.state.transactions.push({
        id: this.genId(),
        title: "Starting Balance",
        amount,
        type: "INCOME",
        category: "Allowance",
        date: today,
        note: `Initial ${freq.toLowerCase()} allowance from profile setup`,
        createdAt: Date.now()
      });
      // Prevent double-crediting today if user picked today as their allowance date
      if (nextDate === today) {
        nextDate = DateUtils.calculateNextDueDate(today, freq);
      }
    }

    this.state.profile = {
      id: 1,
      name: profile.name.trim(),
      schoolOrWorkplace: profile.schoolOrWorkplace.trim(),
      monthlyIncome: estMonthly,
      allowanceAmount: amount,
      allowanceFrequency: freq,
      nextAllowanceDate: nextDate,
      autoCreditAllowance: autoCredit,
      focusArea: profile.focusArea || "Track Expenses",
      setupCompleted: true
    };
    this.saveState();
  }

  getAllowanceProfile() {
    const p = this.state.profile;
    if (!p) {
      return {
        amount: 0,
        frequency: "Monthly",
        nextDate: DateUtils.getTodayDbDate(),
        autoCredit: true,
        estimatedMonthly: 0
      };
    }
    const freq = p.allowanceFrequency || "Monthly";
    const amount = ValidationUtils.roundCurrency(
      p.allowanceAmount != null ? p.allowanceAmount : (p.monthlyIncome || 0)
    );
    const nextDate = DateUtils.parseLocalDate(p.nextAllowanceDate)
      ? p.nextAllowanceDate
      : DateUtils.calculateNextDueDate(DateUtils.getTodayDbDate(), freq);
    return {
      amount,
      frequency: freq,
      nextDate,
      autoCredit: p.autoCreditAllowance !== false,
      estimatedMonthly: DateUtils.getEstimatedMonthlyIncome(amount, freq)
    };
  }

  processScheduledAllowances() {
    const p = this.state.profile;
    if (!p || p.autoCreditAllowance === false) return { creditedCount: 0, totalCredited: 0 };

    const info = this.getAllowanceProfile();
    if (!(info.amount > 0) || !info.nextDate) return { creditedCount: 0, totalCredited: 0 };

    const today = DateUtils.getTodayDbDate();
    let due = info.nextDate;
    let creditedCount = 0;
    let totalCredited = 0;

    // Cap at 14 cycles to avoid flooding if browser was closed for months
    while (due <= today && creditedCount < 14) {
      const alreadyLogged = this.state.transactions.some(
        t => t.type === "INCOME" && t.category === "Allowance" && t.date === due && t.note === "Auto-credited scheduled allowance"
      );
      if (!alreadyLogged) {
        this.insertTransaction({
          title: `${info.frequency} Allowance`,
          amount: info.amount,
          type: "INCOME",
          category: "Allowance",
          date: due,
          note: "Auto-credited scheduled allowance"
        });
        creditedCount++;
        totalCredited = ValidationUtils.roundCurrency(totalCredited + info.amount);
      }
      due = DateUtils.calculateNextDueDate(due, info.frequency);
    }

    if (due !== p.nextAllowanceDate) {
      p.nextAllowanceDate = due;
      this.saveState();
    }
    return { creditedCount, totalCredited, frequency: info.frequency };
  }

  getAllTransactions() {
    return [...this.state.transactions].sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.id - a.id;
    });
  }

  getRecentTransactions(limit = 4) {
    return this.getAllTransactions().slice(0, limit);
  }

  getTotalIncome() {
    return ValidationUtils.roundCurrency(
      this.state.transactions.filter(t => t.type === "INCOME").reduce((sum, t) => sum + t.amount, 0)
    );
  }

  getTotalExpenses() {
    return ValidationUtils.roundCurrency(
      this.state.transactions.filter(t => t.type === "EXPENSE").reduce((sum, t) => sum + t.amount, 0)
    );
  }

  getAvailableBalance() {
    return ValidationUtils.roundCurrency(this.getTotalIncome() - this.getTotalExpenses());
  }

  deleteTransaction(id) {
    const idx = this.state.transactions.findIndex(t => t.id === id);
    if (idx === -1) return { ok: false, msg: "Transaction not found" };
    const tx = this.state.transactions[idx];

    if (tx.type === "INCOME") {
      const balAfter = ValidationUtils.roundCurrency(this.getAvailableBalance() - tx.amount);
      if (balAfter < 0) {
        return {
          ok: false,
          msg: "Cannot delete this income because existing expenses already depend on it."
        };
      }
    }

    let reversedGoal = false;
    if (tx.type === "EXPENSE" && tx.category.toLowerCase() === "savings") {
      let goal = null;
      if (tx.note && tx.note.startsWith("Goal ID: ")) {
        const gId = Number(tx.note.replace("Goal ID: ", "").trim());
        goal = this.state.goals.find(g => g.id === gId);
      }
      if (!goal) {
        const cleanTitle = tx.title
          .replace(/^Deposit to /i, "")
          .replace(/^Initial deposit for /i, "")
          .trim()
          .toLowerCase();
        goal = this.state.goals.find(g => g.title.toLowerCase() === cleanTitle);
      }
      if (goal) {
        goal.currentAmount = Math.max(0, ValidationUtils.roundCurrency(goal.currentAmount - tx.amount));
        reversedGoal = true;
      }
    }

    this.state.transactions.splice(idx, 1);
    this.saveState();
    return { ok: true, reversedGoal };
  }

  // ---- Bills ----
  insertBill(bill) {
    const newBill = {
      id: this.genId(),
      name: bill.name.trim(),
      amount: ValidationUtils.roundCurrency(bill.amount),
      dueDate: bill.dueDate,
      billingCycle: bill.billingCycle || "Monthly",
      category: bill.category || "Utilities",
      isPaid: Boolean(bill.isPaid),
      paidDate: bill.paidDate || null
    };
    this.state.bills.push(newBill);
    this.saveState();
    return newBill.id;
  }

  getAllBills() {
    return [...this.state.bills].sort((a, b) => {
      if (a.isPaid !== b.isPaid) return a.isPaid ? 1 : -1;
      return a.dueDate.localeCompare(b.dueDate);
    });
  }

  getUpcomingBills(limit = 3) {
    return this.getAllBills().filter(b => !b.isPaid).slice(0, limit);
  }

  getUpcomingBillsCountThisMonth() {
    const endOfMonth = `${DateUtils.getCurrentMonthYear()}-31`;
    return this.state.bills.filter(b => !b.isPaid && b.dueDate <= endOfMonth).length;
  }

  getUpcomingBillsTotalThisMonth() {
    const endOfMonth = `${DateUtils.getCurrentMonthYear()}-31`;
    return ValidationUtils.roundCurrency(
      this.state.bills.filter(b => !b.isPaid && b.dueDate <= endOfMonth).reduce((s, b) => s + b.amount, 0)
    );
  }

  payBillAndRecordTransaction(billId, paymentDbDate) {
    const bill = this.state.bills.find(b => b.id === billId);
    if (!bill || bill.amount <= 0) return { ok: false, msg: "Invalid bill" };

    const avail = this.getAvailableBalance();
    if (bill.amount > avail) {
      return {
        ok: false,
        msg: `Insufficient balance! Available: ${DateUtils.formatCurrency(Math.max(0, avail))}`
      };
    }

    const effectivePayDate = paymentDbDate || DateUtils.getTodayDbDate();
    const cycle = bill.billingCycle || "Monthly";
    const isOneTime = cycle.toLowerCase() === "one-time";

    bill.isPaid = true;
    bill.paidDate = effectivePayDate;

    let nextDueDate = null;
    if (!isOneTime) {
      nextDueDate = DateUtils.calculateNextDueDate(bill.dueDate, cycle);
      const duplicate = this.state.bills.some(
        b => !b.isPaid && b.name.toLowerCase() === bill.name.toLowerCase() && b.dueDate === nextDueDate
      );
      if (!duplicate) {
        this.state.bills.push({
          id: this.genId(),
          name: bill.name,
          amount: ValidationUtils.roundCurrency(bill.amount),
          dueDate: nextDueDate,
          billingCycle: cycle,
          category: bill.category || "Utilities",
          isPaid: false,
          paidDate: null
        });
      }
    }

    this.insertTransaction({
      title: `${bill.name} (${cycle} Bill)`,
      amount: bill.amount,
      type: "EXPENSE",
      category: bill.category || "Bills",
      date: effectivePayDate,
      note: nextDueDate ? `Paid bill; next due ${nextDueDate}` : "Paid one-time bill"
    });

    this.saveState();
    return { ok: true, isOneTime, nextDueDate };
  }

  deleteBill(id) {
    this.state.bills = this.state.bills.filter(b => b.id !== id);
    this.saveState();
  }

  // ---- Monthly Budgets ----
  getSpentAmountForCategory(category) {
    const monthPrefix = DateUtils.getCurrentMonthYear();
    const cleanCat = (category || "").trim().toLowerCase();
    return ValidationUtils.roundCurrency(
      this.state.transactions
        .filter(
          t =>
            t.type === "EXPENSE" &&
            t.category.trim().toLowerCase() === cleanCat &&
            t.date.startsWith(monthPrefix)
        )
        .reduce((s, t) => s + t.amount, 0)
    );
  }

  getAllBudgets() {
    const currentMonth = DateUtils.getCurrentMonthYear();
    return this.state.budgets.map(b => ({
      ...b,
      spentAmount: this.getSpentAmountForCategory(b.category),
      monthYear: currentMonth
    }));
  }

  getTotalBudgetLimit() {
    return ValidationUtils.roundCurrency(
      this.state.budgets.reduce((s, b) => s + b.limitAmount, 0)
    );
  }

  getTotalBudgetSpent() {
    const monthPrefix = DateUtils.getCurrentMonthYear();
    const budgetedCats = new Set(this.state.budgets.map(b => b.category.toLowerCase()));
    return ValidationUtils.roundCurrency(
      this.state.transactions
        .filter(
          t =>
            t.type === "EXPENSE" &&
            t.date.startsWith(monthPrefix) &&
            budgetedCats.has(t.category.toLowerCase())
        )
        .reduce((s, t) => s + t.amount, 0)
    );
  }

  insertOrUpdateBudget(category, limitAmount) {
    const cleanCat = category.trim();
    const roundedLimit = ValidationUtils.roundCurrency(limitAmount);
    const existing = this.state.budgets.find(
      b => b.category.toLowerCase() === cleanCat.toLowerCase()
    );
    if (existing) {
      existing.limitAmount = roundedLimit;
      existing.monthYear = DateUtils.getCurrentMonthYear();
    } else {
      this.state.budgets.push({
        id: this.genId(),
        category: cleanCat,
        limitAmount: roundedLimit,
        monthYear: DateUtils.getCurrentMonthYear()
      });
    }
    this.saveState();
  }

  deleteBudget(id) {
    this.state.budgets = this.state.budgets.filter(b => b.id !== id);
    this.saveState();
  }

  // ---- Saving Goals ----
  getAllSavingGoals() {
    return [...this.state.goals].sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  }

  getTotalSavings() {
    return ValidationUtils.roundCurrency(
      this.state.goals.reduce((s, g) => s + g.currentAmount, 0)
    );
  }

  getTotalSavingsTarget() {
    return ValidationUtils.roundCurrency(
      this.state.goals.reduce((s, g) => s + g.targetAmount, 0)
    );
  }

  getActiveGoalsCount() {
    return this.state.goals.filter(
      g => ValidationUtils.roundCurrency(g.currentAmount) < ValidationUtils.roundCurrency(g.targetAmount)
    ).length;
  }

  createSavingGoalWithInitialDeposit(goal) {
    const initial = ValidationUtils.roundCurrency(goal.currentAmount || 0);
    const target = ValidationUtils.roundCurrency(goal.targetAmount);
    const avail = this.getAvailableBalance();
    if (target <= 0 || initial < 0 || initial > avail || initial >= target) return false;

    const newGoal = {
      id: this.genId(),
      title: goal.title.trim(),
      targetAmount: target,
      currentAmount: initial,
      targetDate: goal.targetDate,
      category: goal.category || "Monthly",
      iconName: "ic_moneybag"
    };
    this.state.goals.push(newGoal);

    if (initial > 0) {
      this.insertTransaction({
        title: `Initial deposit for ${newGoal.title}`,
        amount: initial,
        type: "EXPENSE",
        category: "Savings",
        date: DateUtils.getTodayDbDate(),
        note: `Goal ID: ${newGoal.id}`
      });
    }
    this.saveState();
    return true;
  }

  addFundsToGoalAndRecordTransaction(goalId, depositAmount) {
    const goal = this.state.goals.find(g => g.id === goalId);
    if (!goal || depositAmount <= 0) return false;
    const deposit = ValidationUtils.roundCurrency(depositAmount);
    const avail = this.getAvailableBalance();
    const rem = ValidationUtils.roundCurrency(goal.targetAmount - goal.currentAmount);
    if (deposit > avail || deposit > rem) return false;

    goal.currentAmount = ValidationUtils.roundCurrency(goal.currentAmount + deposit);
    this.insertTransaction({
      title: `Deposit to ${goal.title}`,
      amount: deposit,
      type: "EXPENSE",
      category: "Savings",
      date: DateUtils.getTodayDbDate(),
      note: `Goal ID: ${goal.id}`
    });
    this.saveState();
    return true;
  }

  deleteSavingGoalAndRefund(goalId) {
    const idx = this.state.goals.findIndex(g => g.id === goalId);
    if (idx === -1) return { ok: false, refunded: 0 };
    const goal = this.state.goals[idx];
    const saved = ValidationUtils.roundCurrency(goal.currentAmount);

    this.state.goals.splice(idx, 1);
    if (saved > 0) {
      this.insertTransaction({
        title: `Refund from ${goal.title}`,
        amount: saved,
        type: "INCOME",
        category: "Savings",
        date: DateUtils.getTodayDbDate(),
        note: "Returned from deleted saving goal"
      });
    }
    this.saveState();
    return { ok: true, refunded: saved };
  }

  resetAllData() {
    this.state = this.getDefaultState();
    this.saveState();
  }
}

// =====================================================================
// STUDENT DEMO DATA SEEDER
// =====================================================================
function seedStudentDemoData(db) {
  const day = offset => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return DateUtils.toDbDate(d);
  };

  const txs = [
    [-20, "Weekly allowance from parents", 1500, "INCOME", "Allowance"],
    [-19, "Jeepney fare to campus", 26, "EXPENSE", "Transportation"],
    [-19, "Canteen lunch", 85, "EXPENSE", "Food & Dining"],
    [-18, "Xerox lab module", 45, "EXPENSE", "Education"],
    [-17, "Milk tea with blockmates", 120, "EXPENSE", "Food & Dining"],
    [-16, "Globe load data promo", 99, "EXPENSE", "Utilities"],
    [-15, "Math tutorial fee", 1500, "INCOME", "Tutorial fee"],
    [-14, "Jollibee dinner", 165, "EXPENSE", "Food & Dining"],
    [-13, "Grab ride home", 180, "EXPENSE", "Transportation"],
    [-12, "Yellow pad and ballpen", 65, "EXPENSE", "Education"],
    [-11, "Cinema with friends", 350, "EXPENSE", "Entertainment"],
    [-10, "Mercury Drug vitamins", 220, "EXPENSE", "Health"],
    [-9, "Tapsilog breakfast", 75, "EXPENSE", "Food & Dining"],
    [-8, "Math tutorial fee", 1500, "INCOME", "Tutorial fee"],
    [-7, "Shopee phone charger", 299, "EXPENSE", "Shopping"],
    [-6, "Jeepney fare", 26, "EXPENSE", "Transportation"],
    [-5, "Mang Inasal lunch", 145, "EXPENSE", "Food & Dining"],
    [-4, "Thesis printing and binding", 180, "EXPENSE", "Education"],
    [-3, "Canteen lunch", 90, "EXPENSE", "Food & Dining"],
    [-2, "Tricycle fare", 30, "EXPENSE", "Transportation"],
    [-1, "Siomai rice snack", 60, "EXPENSE", "Food & Dining"],
    [0, "Jeepney fare", 26, "EXPENSE", "Transportation"]
  ];
  txs.forEach(([offset, title, amount, type, category]) => {
    db.insertTransaction({ title, amount, type, category, date: day(offset) });
  });

  [
    ["PLDT Home WiFi share", 500, day(3), "Monthly", "Utilities"],
    ["Spotify Premium Student", 75, day(6), "Monthly", "Subscriptions"],
    ["Boarding house rent", 2500, day(9), "Monthly", "Rent"],
    ["Exam permit fee", 350, day(14), "One-time", "Tuition"]
  ].forEach(([name, amount, dueDate, billingCycle, category]) => {
    db.insertBill({ name, amount, dueDate, billingCycle, category, isPaid: false });
  });

  [
    ["Food & Dining", 3000],
    ["Transportation", 1200],
    ["Education", 800],
    ["Shopping", 1000],
    ["Entertainment", 600],
    ["Health", 500]
  ].forEach(([cat, limit]) => db.insertOrUpdateBudget(cat, limit));

  const inMonths = m => {
    const d = new Date();
    d.setMonth(d.getMonth() + m);
    return DateUtils.toDbDate(d);
  };
  db.createSavingGoalWithInitialDeposit({ title: "New Laptop", targetAmount: 25000, currentAmount: 2000, targetDate: inMonths(6), category: "Monthly" });
  db.createSavingGoalWithInitialDeposit({ title: "Emergency Fund", targetAmount: 5000, currentAmount: 800, targetDate: inMonths(3), category: "Weekly" });
}

window.fundlyDB = new FundlyDatabase();