// =====================================================================
// DASHBOARD PAGE (dashboard.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "dashboard" })) return;

  const db = window.fundlyDB;

  document.getElementById("btnHeaderAi")?.addEventListener("click", () => {
    window.FundlyAiChatModal.open();
  });
  document.getElementById("btnBannerOpenChat")?.addEventListener("click", () => {
    window.FundlyAiChatModal.open();
  });
  document.getElementById("btnBannerAskMouse")?.addEventListener("click", () => {
    window.FundlyAiChatModal.open("Can I afford to buy a ₱500 mouse this week without ruining my Monthly Budget?");
  });

  function getGreetingPrefix() {
    const h = new Date().getHours();
    if (h < 12) return "Good morning,";
    if (h < 18) return "Good afternoon,";
    return "Good evening,";
  }

  function renderDashboard() {
    const profile = db.getUserProfile();
    const allow = db.getAllowanceProfile();

    document.getElementById("dashGreetingPrefix").textContent = getGreetingPrefix();
    document.getElementById("dashGreetingName").textContent = `Hi, ${profile?.name || "Kim"}!`;
    document.getElementById("dashFocusBadge").textContent =
      `Primary Focus: ${profile?.focusArea || "Track Expenses"} · Next allowance: ${DateUtils.formatDisplayDate(allow.nextDate)}`;

    const income = db.getTotalIncome();
    const expenses = db.getTotalExpenses();
    const balance = db.getAvailableBalance();

    document.getElementById("dashTotalBalance").textContent = DateUtils.formatCurrency(balance);
    document.getElementById("dashIncomeAmount").textContent = DateUtils.formatCurrency(income);
    document.getElementById("dashExpensesAmount").textContent = DateUtils.formatCurrency(expenses);

    const totalSavings = db.getTotalSavings();
    const totalTarget = db.getTotalSavingsTarget();
    const denom = totalTarget > 0 ? totalTarget : (allow.estimatedMonthly || 0);
    const savPct = denom > 0 ? Math.min(100, Math.round((totalSavings / denom) * 100)) : 0;

    document.getElementById("dashSavingsAmountPercent").textContent = `${DateUtils.formatCurrency(totalSavings)} / ${savPct}%`;
    document.getElementById("dashSavingsProgressBar").style.width = `${savPct}%`;

    const totalBudget = db.getTotalBudgetLimit();
    const usedBudget = db.getTotalBudgetSpent();
    document.getElementById("dashBudgetTotal").textContent = DateUtils.formatCurrency(totalBudget);
    document.getElementById("dashBudgetUsed").textContent = `${DateUtils.formatCurrency(usedBudget)} used`;

    document.getElementById("dashGoalsActive").textContent = `${db.getActiveGoalsCount()} Active`;
    document.getElementById("dashGoalsSaved").textContent = `${DateUtils.formatCurrency(totalSavings)} saved`;

    const billsDueCount = db.getUpcomingBillsCountThisMonth();
    const billsDueTotal = db.getUpcomingBillsTotalThisMonth();
    document.getElementById("dashBillsDue").textContent = `${billsDueCount} Due`;
    document.getElementById("dashBillsTotal").textContent = `${DateUtils.formatCurrency(billsDueTotal)} total`;

    const forecast = MLForecastEngine.calculate7DayForecast({
      currentBalance: balance,
      allBills: db.getAllBills(),
      transactions: db.getAllTransactions(),
      monthlyIncome: profile?.monthlyIncome || 0,
      allowanceProfile: allow,
      remainingMonthlyBudget: Math.max(0, totalBudget - usedBudget),
      useMLHabits: true
    });
    document.getElementById("dashForecastDay7Preview").textContent = DateUtils.formatCurrency(forecast.day7Balance);

    const safeSpend = Math.max(0, ValidationUtils.roundCurrency(balance - billsDueTotal));
    document.getElementById("dashAiInsightHeadline").textContent =
      `Safe free cash after this month's bills: ${DateUtils.formatCurrency(safeSpend)}`;
    document.getElementById("dashAiInsightBody").textContent =
      `Learned habit burn: ${DateUtils.formatCurrency(forecast.habits.weekdayBurn)}/weekday · Projected Day 7 balance: ${DateUtils.formatCurrency(forecast.day7Balance)}.`;

    // Upcoming Bills Preview
    const billsContainer = document.getElementById("rvDashboardBills");
    const previewBills = db.getUpcomingBills(3);
    billsContainer.innerHTML = previewBills.length
      ? ""
      : emptyStateHtml("No upcoming bills scheduled.", { iconName: "calendar-clock" });

    previewBills.forEach(bill => {
      const row = document.createElement("div");
      row.className = "list-row";
      const billIcon = bill.category === "Subscriptions" ? "repeat" : bill.category === "Rent" ? "house" : bill.category === "Tuition" ? "graduation-cap" : "receipt";
      row.innerHTML = `
        <div class="list-icon tint-amber">${icon(billIcon, 20)}</div>
        <div class="list-details">
          <div class="list-title"></div>
          <div class="list-sub">Due ${DateUtils.formatDisplayDate(bill.dueDate)} · ${bill.billingCycle}</div>
        </div>
        <div class="list-amount">${DateUtils.formatCurrency(bill.amount)}</div>
      `;
      row.querySelector(".list-title").textContent = bill.name;
      row.addEventListener("click", () => {
        window.location.href = `bills.html?id=${bill.id}`;
      });
      billsContainer.appendChild(row);
    });

    // Recent Transactions Preview
    const txContainer = document.getElementById("rvDashboardTransactions");
    const previewTx = db.getRecentTransactions(4);
    txContainer.innerHTML = previewTx.length
      ? ""
      : emptyStateHtml("Add your first transaction to get started.", { mascot: true, title: "No transactions yet" });

    previewTx.forEach(tx => {
      const row = document.createElement("div");
      row.className = "list-row";
      const isIncome = tx.type === "INCOME";
      const visual = getTxVisual(tx);
      row.innerHTML = `
        <div class="list-icon ${visual.tint}">${visual.icon}</div>
        <div class="list-details">
          <div class="list-title"></div>
          <div class="list-sub">${DateUtils.formatDisplayDate(tx.date)} · ${tx.category}</div>
        </div>
        <div class="list-amount ${isIncome ? "income-text" : "expense-text"}">
          ${DateUtils.formatSignedCurrency(tx.amount, isIncome)}
        </div>
      `;
      row.querySelector(".list-title").textContent = tx.title;
      row.addEventListener("click", () => {
        const isSavingsDep = !isIncome && tx.category.toLowerCase() === "savings";
        const extra = isSavingsDep
          ? ` Deleting this savings deposit will also deduct ${DateUtils.formatCurrency(tx.amount)} from its Saving Goal and return it to your Available Balance.`
          : "";
        FundlyUI.openConfirmation({
          title: `Delete "${tx.title}"?`,
          message: `${tx.category} · ${DateUtils.formatDisplayDate(tx.date)} · ${DateUtils.formatSignedCurrency(tx.amount, isIncome)}.${extra}`,
          onYes: () => {
            const res = db.deleteTransaction(tx.id);
            if (!res.ok) {
              FundlyUI.showToast(res.msg);
            } else {
              FundlyUI.showToast(res.reversedGoal ? "Savings deposit reversed & deleted" : "Transaction deleted");
              renderDashboard();
            }
          }
        });
      });
      txContainer.appendChild(row);
    });
  }

  window.addEventListener("fundly:data-changed", renderDashboard);
  renderDashboard();
});