// =====================================================================
// TRANSACTIONS PAGE (transactions.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "transactions" })) return;

  const db = window.fundlyDB;
  let txFilter = "ALL";

  document.getElementById("btnTxAdd").addEventListener("click", () => {
    window.FundlyAddTxModal.open();
  });

  ["filterAll", "filterIncome", "filterExpenses"].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener("click", () => {
      txFilter = el.dataset.txFilter;
      renderTransactions();
    });
  });

  function renderTransactions() {
    ["filterAll", "filterIncome", "filterExpenses"].forEach(id => {
      const el = document.getElementById(id);
      el.classList.toggle("selected", el.dataset.txFilter === txFilter);
    });

    const all = db.getAllTransactions();
    const filtered = txFilter === "ALL" ? all : all.filter(t => t.type === txFilter);
    const container = document.getElementById("rvAllTransactions");

    container.innerHTML = filtered.length
      ? ""
      : emptyStateHtml("No matching transactions found.", { mascot: true });

    filtered.forEach(tx => {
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
              renderTransactions();
            }
          }
        });
      });

      container.appendChild(row);
    });
  }

  window.addEventListener("fundly:data-changed", renderTransactions);
  renderTransactions();
});