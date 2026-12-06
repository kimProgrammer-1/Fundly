// =====================================================================
// MONTHLY BUDGET PAGE (budget.html) + CATEGORY BREAKDOWN MODAL
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "budget" })) return;

  const db = window.fundlyDB;
  let editingBudget = null;
  let selectedBudget = null;
  let breakdownTab = "ALL"; // "ALL" | "SPENT" | "INCOMING"

  function getMonthLabel() {
    return new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }

  function getCategoryActivity(category) {
    const monthPrefix = DateUtils.getCurrentMonthYear();
    const cleanCat = (category || "").trim().toLowerCase();
    const allTx = db.getAllTransactions();

    const spentTx = allTx.filter(
      t =>
        t.type === "EXPENSE" &&
        (t.category || "").trim().toLowerCase() === cleanCat &&
        (t.date || "").startsWith(monthPrefix)
    );

    const incomeTx = allTx.filter(
      t =>
        t.type === "INCOME" &&
        (t.category || "").trim().toLowerCase() === cleanCat &&
        (t.date || "").startsWith(monthPrefix)
    );

    const endOfMonth = `${monthPrefix}-31`;
    const upcomingBills = db.getAllBills().filter(
      b =>
        !b.isPaid &&
        (b.category || "").trim().toLowerCase() === cleanCat &&
        (b.dueDate || "") <= endOfMonth
    );

    const spentTotal = ValidationUtils.roundCurrency(spentTx.reduce((s, t) => s + t.amount, 0));
    const incomeTotal = ValidationUtils.roundCurrency(incomeTx.reduce((s, t) => s + t.amount, 0));
    const upcomingTotal = ValidationUtils.roundCurrency(upcomingBills.reduce((s, b) => s + b.amount, 0));

    return { spentTx, incomeTx, upcomingBills, spentTotal, incomeTotal, upcomingTotal };
  }

  // ---- Add / Edit Budget Limit Modal ----
  function openEditBudgetModal(budget) {
    editingBudget = budget;
    document.getElementById("budgetModalTitle").textContent = `Edit Budget: ${budget.category}`;
    document.getElementById("budgetCategorySelectWrap").classList.add("hidden");
    document.getElementById("inputBudgetLimit").value = String(budget.limitAmount);
    document.getElementById("errBudgetLimit").textContent = "";
    document.getElementById("btnDeleteBudgetCategory").classList.remove("hidden");
    document.getElementById("modalBudgetCategory").classList.remove("hidden");
  }

  document.getElementById("btnBudgetAdd").addEventListener("click", () => {
    editingBudget = null;
    const existing = new Set(db.getAllBudgets().map(b => b.category.toLowerCase()));
    const available = EXPENSE_CATEGORIES.filter(c => !existing.has(c.toLowerCase()));

    if (!available.length) {
      FundlyUI.showToast("All expense categories have a budget! Click any category card to edit.");
      return;
    }

    document.getElementById("budgetModalTitle").textContent = "Add Monthly Budget";
    document.getElementById("budgetCategorySelectWrap").classList.remove("hidden");
    document.getElementById("spinnerBudgetCategory").innerHTML = available
      .map(c => `<option value="${c}">${c}</option>`)
      .join("");
    document.getElementById("inputBudgetLimit").value = "";
    document.getElementById("errBudgetLimit").textContent = "";
    document.getElementById("btnDeleteBudgetCategory").classList.add("hidden");
    document.getElementById("modalBudgetCategory").classList.remove("hidden");
  });

  document.getElementById("btnSaveBudgetCategory").addEventListener("click", () => {
    const vLim = ValidationUtils.validatePositiveAmount(document.getElementById("inputBudgetLimit").value);
    if (!vLim.valid) {
      document.getElementById("errBudgetLimit").textContent = vLim.error;
      return;
    }
    const cat = editingBudget
      ? editingBudget.category
      : document.getElementById("spinnerBudgetCategory").value;

    db.insertOrUpdateBudget(cat, vLim.value);
    document.getElementById("modalBudgetCategory").classList.add("hidden");
    FundlyUI.showToast(`Budget for ${cat} saved!`);
    renderBudgets();
  });

  document.getElementById("btnDeleteBudgetCategory").addEventListener("click", () => {
    if (!editingBudget) return;
    db.deleteBudget(editingBudget.id);
    document.getElementById("modalBudgetCategory").classList.add("hidden");
    selectedBudget = null;
    FundlyUI.showToast("Budget category removed");
    renderBudgets();
  });

  // ---- Category Breakdown Modal Events ----
  ["bdTabAll", "bdTabSpent", "bdTabIncoming"].forEach(id => {
    const btn = document.getElementById(id);
    btn?.addEventListener("click", () => {
      breakdownTab = btn.dataset.bdTab;
      if (selectedBudget) renderCategoryBreakdownModal(selectedBudget);
    });
  });

  document.getElementById("btnBdEditLimit")?.addEventListener("click", () => {
    if (!selectedBudget) return;
    document.getElementById("modalBudgetDetails").classList.add("hidden");
    openEditBudgetModal(selectedBudget);
  });

  document.getElementById("btnBdAddTx")?.addEventListener("click", () => {
    const catName = selectedBudget ? selectedBudget.category : null;
    document.getElementById("modalBudgetDetails").classList.add("hidden");
    window.FundlyAddTxModal?.open();
    if (catName) {
      const sel = document.getElementById("spinnerTxCategory");
      if (sel && [...sel.options].some(o => o.value === catName)) {
        sel.value = catName;
        window.FundlyAddTxModal.userManuallyChangedCategory = true;
      }
    }
  });

  function openCategoryBreakdown(budget) {
    selectedBudget = budget;
    breakdownTab = "ALL";
    renderCategoryBreakdownModal(budget);
    document.getElementById("modalBudgetDetails").classList.remove("hidden");
  }

  function renderCategoryBreakdownModal(budget) {
    const fresh = db.getAllBudgets().find(b => b.id === budget.id);
    if (!fresh) {
      document.getElementById("modalBudgetDetails").classList.add("hidden");
      return;
    }
    selectedBudget = fresh;

    const activity = getCategoryActivity(fresh.category);
    const visual = getTxVisual({ category: fresh.category, title: "", type: "EXPENSE" });
    const left = Math.max(0, ValidationUtils.roundCurrency(fresh.limitAmount - activity.spentTotal));
    const usedPct = fresh.limitAmount > 0 ? Math.round((activity.spentTotal / fresh.limitAmount) * 100) : 0;
    const barColor = usedPct >= 100 ? "red" : usedPct >= 80 ? "orange" : "green";

    const tile = document.getElementById("bdIconTile");
    tile.className = `icon-tile ${visual.tint}`;
    tile.innerHTML = visual.icon;

    document.getElementById("bdTitle").textContent = fresh.category;
    document.getElementById("bdMonthBadge").textContent = `${getMonthLabel()} Breakdown`;

    document.getElementById("bdLimitVal").textContent = DateUtils.formatCurrency(fresh.limitAmount);
    document.getElementById("bdSpentVal").textContent = DateUtils.formatCurrency(activity.spentTotal);
    document.getElementById("bdIncomingVal").textContent = DateUtils.formatCurrency(activity.incomeTotal);
    document.getElementById("bdRemainingVal").textContent = DateUtils.formatCurrency(left);

    const bar = document.getElementById("bdProgressBar");
    bar.className = `progress-fill ${barColor}`;
    bar.style.width = `${Math.min(100, usedPct)}%`;

    document.getElementById("bdStatusText").textContent =
      usedPct >= 100 ? `Limit reached (${usedPct}% used)` : `${usedPct}% of monthly limit used`;
    document.getElementById("bdUpcomingNote").textContent =
      activity.upcomingTotal > 0 ? `Upcoming bills: ${DateUtils.formatCurrency(activity.upcomingTotal)}` : "";

    // Update filter tab counts and active states
    const spentCount = activity.spentTx.length;
    const incomingCount = activity.incomeTx.length + activity.upcomingBills.length;
    document.getElementById("bdTabAll").textContent = `All (${spentCount + incomingCount})`;
    document.getElementById("bdTabSpent").textContent = `Spent (${spentCount})`;
    document.getElementById("bdTabIncoming").textContent = `Incoming (${incomingCount})`;

    ["bdTabAll", "bdTabSpent", "bdTabIncoming"].forEach(id => {
      const btn = document.getElementById(id);
      btn.classList.toggle("selected", btn.dataset.bdTab === breakdownTab);
    });

    // Build unified activity items
    const items = [];
    if (breakdownTab === "ALL" || breakdownTab === "SPENT") {
      activity.spentTx.forEach(tx => {
        items.push({
          kind: "SPENT",
          sortDate: tx.date,
          title: tx.title,
          subtitle: `${DateUtils.formatDisplayDate(tx.date)} · Expense${tx.note ? " · " + tx.note : ""}`,
          amountText: DateUtils.formatSignedCurrency(tx.amount, false),
          amountClass: "expense-text",
          badgeText: "Spent",
          badgeClass: "unpaid-badge",
          iconHtml: icon("arrow-up-right", 18),
          iconTint: "tint-red"
        });
      });
    }

    if (breakdownTab === "ALL" || breakdownTab === "INCOMING") {
      activity.incomeTx.forEach(tx => {
        items.push({
          kind: "INCOME",
          sortDate: tx.date,
          title: tx.title,
          subtitle: `${DateUtils.formatDisplayDate(tx.date)} · Income / Refund${tx.note ? " · " + tx.note : ""}`,
          amountText: DateUtils.formatSignedCurrency(tx.amount, true),
          amountClass: "income-text",
          badgeText: "Income",
          badgeClass: "paid-badge",
          iconHtml: icon("arrow-down-left", 18),
          iconTint: "tint-green"
        });
      });

      activity.upcomingBills.forEach(bill => {
        items.push({
          kind: "UPCOMING_BILL",
          sortDate: bill.dueDate,
          title: bill.name,
          subtitle: `Due ${DateUtils.formatDisplayDate(bill.dueDate)} · ${bill.billingCycle} bill`,
          amountText: DateUtils.formatCurrency(bill.amount),
          amountClass: "orange-text",
          badgeText: "Upcoming Bill",
          badgeClass: "bd-upcoming-badge",
          iconHtml: icon("calendar-clock", 18),
          iconTint: "tint-amber"
        });
      });
    }

    items.sort((a, b) => (b.sortDate || "").localeCompare(a.sortDate || ""));

    const listEl = document.getElementById("bdList");
    if (!items.length) {
      const emptyMsg =
        breakdownTab === "SPENT"
          ? `No expenses recorded under ${fresh.category} this month.`
          : breakdownTab === "INCOMING"
          ? `No income, refunds, or upcoming bills under ${fresh.category} this month.`
          : `No spent or incoming activity under ${fresh.category} this month yet.`;
      listEl.innerHTML = emptyStateHtml(emptyMsg, { iconName: "receipt" });
      return;
    }

    listEl.innerHTML = "";
    items.forEach(item => {
      const row = document.createElement("div");
      row.className = "bd-row";
      row.innerHTML = `
        <div class="list-icon ${item.iconTint}">${item.iconHtml}</div>
        <div class="list-details">
          <div class="list-title"></div>
          <div class="list-sub"></div>
        </div>
        <span class="chip ${item.badgeClass}">${escapeHtml(item.badgeText)}</span>
        <div class="list-amount ${item.amountClass} num">${escapeHtml(item.amountText)}</div>
      `;
      row.querySelector(".list-title").textContent = item.title;
      row.querySelector(".list-sub").textContent = item.subtitle;
      listEl.appendChild(row);
    });
  }

  // ---- Main Budget Cards Render ----
  function renderBudgets() {
    const totalLimit = db.getTotalBudgetLimit();
    const totalSpent = db.getTotalBudgetSpent();
    const rem = Math.max(0, ValidationUtils.roundCurrency(totalLimit - totalSpent));
    const pct = totalLimit > 0 ? Math.min(100, Math.round((totalSpent / totalLimit) * 100)) : 0;

    document.getElementById("budgetTotalLimit").textContent = DateUtils.formatCurrency(totalLimit);
    document.getElementById("budgetTotalSpent").textContent = `${DateUtils.formatCurrency(totalSpent)} spent`;
    document.getElementById("budgetTotalRemaining").textContent = `${DateUtils.formatCurrency(rem)} remaining`;
    document.getElementById("budgetTotalProgressBar").style.width = `${pct}%`;

    const container = document.getElementById("rvBudgetCategories");
    const budgets = db.getAllBudgets();
    container.innerHTML = budgets.length
      ? ""
      : emptyStateHtml('No monthly budgets set yet. Use "Category" to add one.', { iconName: "pie-chart", cardClass: "card" });

    budgets.forEach(b => {
      const card = document.createElement("div");
      card.className = "card budget-item-card clickable";
      const activity = getCategoryActivity(b.category);
      const usedPct = b.limitAmount > 0 ? Math.round((b.spentAmount / b.limitAmount) * 100) : 0;
      const left = Math.max(0, ValidationUtils.roundCurrency(b.limitAmount - b.spentAmount));
      const barColor = usedPct >= 100 ? "red" : usedPct >= 80 ? "orange" : "green";
      const visual = getTxVisual({ category: b.category, title: "", type: "EXPENSE" });

      const txCount = activity.spentTx.length + activity.incomeTx.length + activity.upcomingBills.length;

      card.innerHTML = `
        <div class="row-between">
          <div class="row-center min-w-0">
            <span class="icon-tile ${visual.tint}">${visual.icon}</span>
            <div class="min-w-0">
              <strong class="list-title">${escapeHtml(b.category)}</strong>
              <div class="muted-xs">${txCount} ${txCount === 1 ? "item" : "items"} this month · Tap for breakdown</div>
            </div>
          </div>
          <span class="muted-sm"><strong>${DateUtils.formatCurrency(b.spentAmount)}</strong> / ${DateUtils.formatCurrency(b.limitAmount)}</span>
        </div>
        <div class="progress-track mt-12">
          <div class="progress-fill ${barColor}" style="width: ${Math.min(100, usedPct)}%"></div>
        </div>
        <div class="row-between mt-8">
          <span class="list-sub ${usedPct >= 100 ? "expense-text" : "income-text"}" style="font-weight: 600;">
            ${usedPct >= 100 ? "Limit reached" : `${DateUtils.formatCurrency(left)} left`}
          </span>
          <span class="muted-sm">${usedPct}% used</span>
        </div>
      `;

      card.addEventListener("click", () => openCategoryBreakdown(b));
      container.appendChild(card);
    });

    // Keep breakdown modal fresh if data changed while open
    if (selectedBudget && !document.getElementById("modalBudgetDetails").classList.contains("hidden")) {
      renderCategoryBreakdownModal(selectedBudget);
    }
  }

  window.addEventListener("fundly:data-changed", renderBudgets);
  renderBudgets();
});