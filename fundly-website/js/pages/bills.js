// =====================================================================
// UPCOMING BILLS PAGE (bills.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "bills" })) return;

  const db = window.fundlyDB;
  let showUpcoming = true;
  let selectedBill = null;

  document.getElementById("btnBillsAdd").addEventListener("click", () => {
    document.getElementById("inputBillName").value = "";
    document.getElementById("inputBillAmount").value = "";
    document.getElementById("inputBillDueDate").value = DateUtils.getTodayDbDate();
    document.getElementById("errBillName").textContent = "";
    document.getElementById("errBillAmount").textContent = "";
    document.getElementById("errBillDueDate").textContent = "";
    document.getElementById("sheetAddBill").classList.remove("hidden");
  });

  document.getElementById("inputBillName").addEventListener("input", e => {
    document.getElementById("errBillName").textContent = "";
    const val = e.target.value.toLowerCase();
    const catSel = document.getElementById("spinnerBillCategory");
    if (val.includes("netflix") || val.includes("spotify") || val.includes("canva") || val.includes("disney")) {
      catSel.value = "Subscriptions";
    } else if (val.includes("dorm") || val.includes("rent") || val.includes("apartment")) {
      catSel.value = "Rent";
    } else if (val.includes("tuition") || val.includes("enrollment")) {
      catSel.value = "Tuition";
    } else if (val.includes("internet") || val.includes("meralco") || val.includes("water") || val.includes("wifi")) {
      catSel.value = "Utilities";
    }
  });

  document.getElementById("inputBillAmount").addEventListener("input", () => {
    document.getElementById("errBillAmount").textContent = "";
  });

  document.getElementById("btnSaveBill").addEventListener("click", () => {
    const nameIn = document.getElementById("inputBillName");
    const amtIn = document.getElementById("inputBillAmount");
    const dateIn = document.getElementById("inputBillDueDate");

    document.getElementById("errBillName").textContent = "";
    document.getElementById("errBillAmount").textContent = "";
    document.getElementById("errBillDueDate").textContent = "";

    const vName = ValidationUtils.validateRequiredText(nameIn.value);
    if (!vName.valid) {
      document.getElementById("errBillName").textContent = vName.error;
      return;
    }
    const vAmt = ValidationUtils.validatePositiveAmount(amtIn.value);
    if (!vAmt.valid) {
      document.getElementById("errBillAmount").textContent = vAmt.error;
      return;
    }
    const daysUntil = ValidationUtils.calculateExactDaysUntil(dateIn.value);
    if (daysUntil === Number.MIN_SAFE_INTEGER || daysUntil < -365) {
      document.getElementById("errBillDueDate").textContent = "Bill due date cannot be more than 1 year in the past.";
      return;
    }

    db.insertBill({
      name: vName.value,
      amount: vAmt.value,
      dueDate: dateIn.value,
      billingCycle: document.getElementById("spinnerBillCycle").value,
      category: document.getElementById("spinnerBillCategory").value,
      isPaid: false
    });

    document.getElementById("sheetAddBill").classList.add("hidden");
    FundlyUI.showToast("Bill saved!");
    renderBills();
  });

  document.getElementById("filterBillsUpcoming").addEventListener("click", () => {
    showUpcoming = true;
    renderBills();
  });

  document.getElementById("filterBillsPaid").addEventListener("click", () => {
    showUpcoming = false;
    renderBills();
  });

  document.getElementById("btnMarkBillPaid").addEventListener("click", () => {
    if (!selectedBill || selectedBill.isPaid) return;
    const payDate = document.getElementById("inputBillPayDate").value || DateUtils.getTodayDbDate();
    if (ValidationUtils.calculateExactDaysUntil(payDate) > 0) {
      document.getElementById("errBillPayAction").textContent = "Payment date cannot be in the future.";
      return;
    }
    const res = db.payBillAndRecordTransaction(selectedBill.id, payDate);
    if (!res.ok) {
      document.getElementById("errBillPayAction").textContent = res.msg;
      return;
    }
    document.getElementById("sheetBillDetails").classList.add("hidden");
    FundlyUI.showToast(
      res.isOneTime
        ? "One-time bill paid & recorded!"
        : `Paid! Next cycle scheduled for ${DateUtils.formatDisplayDate(res.nextDueDate)}`
    );
    renderBills();
  });

  document.getElementById("btnDeleteBill").addEventListener("click", () => {
    if (!selectedBill) return;
    db.deleteBill(selectedBill.id);
    document.getElementById("sheetBillDetails").classList.add("hidden");
    FundlyUI.showToast("Bill removed");
    renderBills();
  });

  function openBillDetails(bill) {
    selectedBill = bill;
    document.getElementById("detailBillName").textContent = bill.name;
    document.getElementById("detailBillAmount").textContent = DateUtils.formatCurrency(bill.amount);
    document.getElementById("detailBillDueDate").textContent = DateUtils.formatDisplayDate(bill.dueDate);
    document.getElementById("detailBillCycle").textContent = bill.billingCycle;
    document.getElementById("detailBillCategory").textContent = bill.category;
    document.getElementById("inputBillPayDate").value = DateUtils.getTodayDbDate();
    document.getElementById("errBillPayAction").textContent = "";

    const statusBadge = document.getElementById("detailBillStatusBadge");
    const payBtn = document.getElementById("btnMarkBillPaid");
    const payDateWrap = document.getElementById("payDateWrap");

    if (bill.isPaid) {
      statusBadge.textContent = `Paid on ${DateUtils.formatDisplayDate(bill.paidDate)}`;
      statusBadge.className = "chip selected mt-8";
      payBtn.classList.add("hidden");
      payDateWrap.classList.add("hidden");
    } else {
      statusBadge.textContent = "Upcoming (Unpaid)";
      statusBadge.className = "chip unpaid-badge mt-8";
      payBtn.classList.remove("hidden");
      payDateWrap.classList.remove("hidden");
    }

    document.getElementById("sheetBillDetails").classList.remove("hidden");
  }

  function renderBills() {
    document.getElementById("billsCountDue").textContent = `${db.getUpcomingBillsCountThisMonth()} Due`;
    document.getElementById("billsTotalDue").textContent = DateUtils.formatCurrency(db.getUpcomingBillsTotalThisMonth());

    document.getElementById("filterBillsUpcoming").classList.toggle("selected", showUpcoming);
    document.getElementById("filterBillsPaid").classList.toggle("selected", !showUpcoming);

    const filtered = db.getAllBills().filter(b => (showUpcoming ? !b.isPaid : b.isPaid));
    const container = document.getElementById("rvAllBills");

    container.innerHTML = filtered.length
      ? ""
      : showUpcoming
      ? emptyStateHtml("You're all caught up. No upcoming unpaid bills.", { mascot: true })
      : emptyStateHtml("No paid bills recorded yet.", { iconName: "receipt" });

    filtered.forEach(bill => {
      const row = document.createElement("div");
      row.className = "list-row";
      const dateLabel =
        bill.isPaid && bill.paidDate
          ? `Paid ${DateUtils.formatDisplayDate(bill.paidDate)}`
          : `Due ${DateUtils.formatDisplayDate(bill.dueDate)} · ${bill.billingCycle}`;
      const billIcon = bill.category === "Subscriptions" ? "repeat" : bill.category === "Rent" ? "house" : bill.category === "Tuition" ? "graduation-cap" : "receipt";

      row.innerHTML = `
        <div class="list-icon tint-amber">${icon(billIcon, 20)}</div>
        <div class="list-details">
          <div class="list-title"></div>
          <div class="list-sub">${dateLabel}</div>
        </div>
        <span class="chip ${bill.isPaid ? "paid-badge" : "unpaid-badge"}">${bill.isPaid ? "Paid" : "Unpaid"}</span>
        <div class="list-amount">${DateUtils.formatCurrency(bill.amount)}</div>
      `;
      row.querySelector(".list-title").textContent = bill.name;
      row.addEventListener("click", () => openBillDetails(bill));
      container.appendChild(row);
    });
  }

  window.addEventListener("fundly:data-changed", renderBills);
  renderBills();

  // Auto-open bill details if navigated from Dashboard via bills.html?id=...
  const paramId = Number(new URLSearchParams(window.location.search).get("id"));
  if (paramId) {
    const found = db.getAllBills().find(b => b.id === paramId);
    if (found) openBillDetails(found);
  }
});