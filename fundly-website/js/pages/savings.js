// =====================================================================
// SAVING GOALS PAGE (savings.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "savings" })) return;

  const db = window.fundlyDB;
  let selectedGoal = null;

  const targetIn = document.getElementById("inputGoalTarget");
  const currIn = document.getElementById("inputGoalCurrent");
  const dateIn = document.getElementById("inputGoalDate");
  const freqSel = document.getElementById("spinnerGoalFreq");

  function calculateRequiredQuota(rem, days, freq) {
    if (rem <= 0 || days <= 0) return 0;
    let intervals = days;
    if (freq === "Weekly") intervals = days / 7.0;
    else if (freq === "Monthly") intervals = days / 30.4375;
    else if (freq === "Yearly") intervals = days / 365.25;
    if (intervals < 1.0) intervals = 1.0;
    return ValidationUtils.roundCurrency(rem / intervals);
  }

  function updateQuotaPreview() {
    const avail = Math.max(0, db.getAvailableBalance());
    const target = ValidationUtils.parseDoubleSafe(targetIn.value);
    const curr = ValidationUtils.parseDoubleSafe(currIn.value);
    const rem = ValidationUtils.roundCurrency(target - curr);
    const preview = document.getElementById("tvGoalQuotaPreview");

    if (target <= 0) {
      preview.textContent = "Enter a target amount to see your savings quota.";
      return;
    }
    if (curr > avail) {
      preview.textContent = `Initial deposit exceeds your available balance (${DateUtils.formatCurrency(avail)}).`;
      return;
    }
    if (rem <= 0) {
      preview.textContent = "Initial deposit must be less than the target amount.";
      return;
    }
    const days = ValidationUtils.calculateExactDaysUntil(dateIn.value);
    if (days <= 0) {
      preview.textContent = "Target date must be in the future.";
      return;
    }
    const freq = freqSel.value;
    const quota = calculateRequiredQuota(rem, days, freq);
    preview.textContent = `Time left: ${days} day(s)\nTo hit this on time, save: ${DateUtils.formatCurrency(quota)} / ${freq}`;
  }

  [targetIn, currIn, dateIn, freqSel].forEach(el => el.addEventListener("input", updateQuotaPreview));

  document.getElementById("btnSavingsAdd").addEventListener("click", () => {
    const avail = Math.max(0, db.getAvailableBalance());
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    document.getElementById("inputGoalTitle").value = "";
    targetIn.value = "";
    currIn.value = "";
    dateIn.value = DateUtils.toDbDate(nextMonth);
    document.getElementById("labelGoalInitial").textContent = `INITIAL DEPOSIT (OPTIONAL, MAX: ${DateUtils.formatCurrency(avail)})`;
    document.getElementById("errGoalTitle").textContent = "";
    document.getElementById("errGoalTarget").textContent = "";
    document.getElementById("errGoalCurrent").textContent = "";
    document.getElementById("errGoalDate").textContent = "";
    updateQuotaPreview();
    document.getElementById("modalAddGoal").classList.remove("hidden");
  });

  document.getElementById("btnCreateGoalConfirm").addEventListener("click", () => {
    const titleIn = document.getElementById("inputGoalTitle");
    document.getElementById("errGoalTitle").textContent = "";
    document.getElementById("errGoalTarget").textContent = "";
    document.getElementById("errGoalCurrent").textContent = "";
    document.getElementById("errGoalDate").textContent = "";

    const vTitle = ValidationUtils.validateRequiredText(titleIn.value);
    if (!vTitle.valid) {
      document.getElementById("errGoalTitle").textContent = vTitle.error;
      return;
    }
    const vTarget = ValidationUtils.validatePositiveAmount(targetIn.value);
    if (!vTarget.valid) {
      document.getElementById("errGoalTarget").textContent = vTarget.error;
      return;
    }

    const avail = Math.max(0, db.getAvailableBalance());
    const maxInitial = Math.max(0, Math.min(avail, ValidationUtils.roundCurrency(vTarget.value - 0.01)));
    const vCurr = ValidationUtils.validateBoundedAmount(
      currIn.value,
      0,
      maxInitial,
      `Initial deposit cannot exceed your available balance (${DateUtils.formatCurrency(avail)}) or target`
    );
    if (!vCurr.valid) {
      document.getElementById("errGoalCurrent").textContent = vCurr.error;
      return;
    }

    if (ValidationUtils.calculateExactDaysUntil(dateIn.value) <= 0) {
      document.getElementById("errGoalDate").textContent = "Target date must be in the future.";
      return;
    }

    db.createSavingGoalWithInitialDeposit({
      title: vTitle.value,
      targetAmount: vTarget.value,
      currentAmount: vCurr.value,
      targetDate: dateIn.value,
      category: freqSel.value
    });

    document.getElementById("modalAddGoal").classList.add("hidden");
    FundlyUI.showToast("Smart Saving Goal created!");
    renderSavings();
  });

  document.getElementById("btnConfirmGoalDeposit").addEventListener("click", () => {
    if (!selectedGoal) return;
    const depIn = document.getElementById("inputGoalDeposit");
    document.getElementById("errGoalDeposit").textContent = "";

    const vDep = ValidationUtils.validatePositiveAmount(depIn.value);
    if (!vDep.valid) {
      document.getElementById("errGoalDeposit").textContent = vDep.error;
      return;
    }

    const avail = Math.max(0, db.getAvailableBalance());
    const rem = ValidationUtils.roundCurrency(selectedGoal.targetAmount - selectedGoal.currentAmount);

    if (vDep.value > avail) {
      document.getElementById("errGoalDeposit").textContent = `Insufficient balance! Available: ${DateUtils.formatCurrency(avail)}`;
      return;
    }
    if (vDep.value > rem) {
      document.getElementById("errGoalDeposit").textContent = `You only need ${DateUtils.formatCurrency(rem)} more to complete this goal.`;
      return;
    }

    db.addFundsToGoalAndRecordTransaction(selectedGoal.id, vDep.value);
    document.getElementById("modalGoalFunds").classList.add("hidden");
    FundlyUI.showToast(`Deposited ${DateUtils.formatCurrency(vDep.value)}!`);
    renderSavings();
  });

  document.getElementById("btnDeleteGoal").addEventListener("click", () => {
    if (!selectedGoal) return;
    const g = selectedGoal;
    document.getElementById("modalGoalFunds").classList.add("hidden");
    FundlyUI.openConfirmation({
      title: `Delete "${g.title}"?`,
      message:
        g.currentAmount > 0
          ? `Deleting this goal will automatically refund your saved ${DateUtils.formatCurrency(g.currentAmount)} back to your Available Balance.`
          : `Are you sure you want to remove "${g.title}"?`,
      onYes: () => {
        const res = db.deleteSavingGoalAndRefund(g.id);
        FundlyUI.showToast(
          res.refunded > 0
            ? `Goal deleted & ${DateUtils.formatCurrency(res.refunded)} refunded to balance`
            : "Goal removed"
        );
        renderSavings();
      }
    });
  });

  function openGoalFundsDialog(goal) {
    selectedGoal = goal;
    const avail = Math.max(0, db.getAvailableBalance());
    const rem = Math.max(0, ValidationUtils.roundCurrency(goal.targetAmount - goal.currentAmount));
    const days = ValidationUtils.calculateExactDaysUntil(goal.targetDate);
    const isDone = rem <= 0;

    let quotaLine = "";
    if (isDone) {
      quotaLine = "Goal accomplished!";
    } else if (days > 0) {
      const q = calculateRequiredQuota(rem, days, goal.category);
      quotaLine = `Time Remaining: ${days} day(s)\nTo stay on track: Save ${DateUtils.formatCurrency(q)} / ${goal.category}`;
    } else {
      quotaLine = `Target date has arrived. Remaining needed: ${DateUtils.formatCurrency(rem)}`;
    }

    document.getElementById("goalFundsTitle").textContent = goal.title;
    document.getElementById("goalFundsDetailsText").textContent =
      `Saved: ${DateUtils.formatCurrency(goal.currentAmount)} of ${DateUtils.formatCurrency(goal.targetAmount)}\n` +
      `Available Wallet Balance: ${DateUtils.formatCurrency(avail)}\n` +
      quotaLine;

    document.getElementById("inputGoalDeposit").value = "";
    document.getElementById("errGoalDeposit").textContent = "";
    document.getElementById("goalDepositInputWrap").classList.toggle("hidden", isDone);
    document.getElementById("btnConfirmGoalDeposit").classList.toggle("hidden", isDone);
    document.getElementById("modalGoalFunds").classList.remove("hidden");
  }

  function renderSavings() {
    const total = db.getTotalSavings();
    const active = db.getActiveGoalsCount();
    document.getElementById("savingsOverviewAmount").textContent = DateUtils.formatCurrency(total);
    document.getElementById("savingsActiveGoalsBadge").textContent = `${active} Active ${active === 1 ? "Goal" : "Goals"}`;

    const container = document.getElementById("rvSavingGoals");
    const goals = db.getAllSavingGoals();
    container.innerHTML = goals.length
      ? ""
      : emptyStateHtml('Use "New Goal" to start saving for something.', { mascot: true, title: "No saving goals yet", cardClass: "card" });

    goals.forEach(g => {
      const isDone = ValidationUtils.roundCurrency(g.currentAmount) >= ValidationUtils.roundCurrency(g.targetAmount);
      const pct = isDone ? 100 : Math.max(0, Math.min(99, Math.floor((g.currentAmount / g.targetAmount) * 100)));

      const card = document.createElement("div");
      card.className = "card goal-item-card clickable";
      card.innerHTML = `
        <div class="row-between">
          <div class="row-center">
            <div class="icon-tile tint-green">${icon("piggy-bank", 20)}</div>
            <div>
              <div class="list-title"></div>
              <div class="list-sub">Target: ${DateUtils.formatDisplayDate(g.targetDate)} · ${g.category}</div>
            </div>
          </div>
          <strong class="num" style="font-size: 13px; white-space: nowrap;">
            ${DateUtils.formatCurrency(g.currentAmount)} / ${DateUtils.formatCurrency(g.targetAmount)}
          </strong>
        </div>
        <div class="progress-track mt-12">
          <div class="progress-fill green" style="width: ${pct}%"></div>
        </div>
        <div class="row-between mt-8">
          <span class="muted-sm">${pct}% reached</span>
          <span class="link-btn row-center gap-8" style="font-size: 13px; font-weight: 600;">
            ${isDone ? `${icon("circle-check", 16)}<span>Completed</span>` : `${icon("plus", 16)}<span>Add Funds</span>`}
          </span>
        </div>
      `;
      card.querySelector(".list-title").textContent = g.title;
      card.addEventListener("click", () => openGoalFundsDialog(g));
      container.appendChild(card);
    });
  }

  window.addEventListener("fundly:data-changed", renderSavings);
  renderSavings();
});