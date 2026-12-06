// =====================================================================
// ONBOARDING / PROFILE SETUP PAGE (index.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  const db = window.fundlyDB;

  if (db.hasProfile()) {
    window.location.replace("dashboard.html");
    return;
  }

  FundlyShell.init({ requireProfile: false });

  const nameInput = document.getElementById("inputName");
  const schoolInput = document.getElementById("inputSchool");
  const allowInput = document.getElementById("inputAllowance");
  const freqInput = document.getElementById("spinnerAllowanceFreq");
  const dateInput = document.getElementById("inputAllowanceDate");
  const autoChk = document.getElementById("chkAutoAllowance");

  let selectedFocus = "Track Expenses";
  let pendingDemoSeed = false;

  // Default next allowance date to 1 cycle from today
  dateInput.value = DateUtils.calculateNextDueDate(DateUtils.getTodayDbDate(), freqInput.value);
  freqInput.addEventListener("change", () => {
    dateInput.value = DateUtils.calculateNextDueDate(DateUtils.getTodayDbDate(), freqInput.value);
    document.getElementById("errInputAllowanceDate").textContent = "";
  });

  document.querySelectorAll(".focus-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".focus-chip").forEach(c => c.classList.remove("selected"));
      chip.classList.add("selected");
      selectedFocus = chip.dataset.focus;
    });
  });

  document.getElementById("btnLoadSampleData").addEventListener("click", () => {
    nameInput.value = "Kim Sherwin";
    schoolInput.value = "UCN";
    allowInput.value = "2500";
    freqInput.value = "Weekly";
    dateInput.value = DateUtils.calculateNextDueDate(DateUtils.getTodayDbDate(), "Weekly");
    autoChk.checked = true;

    document.getElementById("errInputName").textContent = "";
    document.getElementById("errInputSchool").textContent = "";
    document.getElementById("errInputAllowance").textContent = "";
    document.getElementById("errInputAllowanceDate").textContent = "";
    pendingDemoSeed = true;
    FundlyUI.showToast("Demo profile filled. Press Get Started to load the sample data.");
  });

  document.getElementById("btnGetStarted").addEventListener("click", () => {
    document.getElementById("errInputName").textContent = "";
    document.getElementById("errInputSchool").textContent = "";
    document.getElementById("errInputAllowance").textContent = "";
    document.getElementById("errInputAllowanceDate").textContent = "";

    const vName = ValidationUtils.validateRequiredText(nameInput.value);
    if (!vName.valid) {
      document.getElementById("errInputName").textContent = vName.error;
      nameInput.focus();
      return;
    }

    const vSchool = ValidationUtils.validateRequiredText(schoolInput.value);
    if (!vSchool.valid) {
      document.getElementById("errInputSchool").textContent = vSchool.error;
      schoolInput.focus();
      return;
    }

    const vAllow = ValidationUtils.validatePositiveAmount(allowInput.value);
    if (!vAllow.valid) {
      document.getElementById("errInputAllowance").textContent = vAllow.error;
      allowInput.focus();
      return;
    }

    if (!DateUtils.parseLocalDate(dateInput.value)) {
      document.getElementById("errInputAllowanceDate").textContent = "Select a valid allowance date.";
      dateInput.focus();
      return;
    }

    FundlyUI.openConfirmation({
      title: "Are you sure you want to continue?",
      message: `Initialize profile for ${vName.value} (${vSchool.value}) with ${DateUtils.formatCurrency(vAllow.value)} (${freqInput.value}) allowance?`,
      onYes: () => {
        db.resetAllData();
        db.saveUserProfile({
          name: vName.value,
          schoolOrWorkplace: vSchool.value,
          allowanceAmount: vAllow.value,
          allowanceFrequency: freqInput.value,
          nextAllowanceDate: dateInput.value,
          autoCreditAllowance: autoChk.checked,
          focusArea: selectedFocus
        });
        if (pendingDemoSeed) {
          seedStudentDemoData(db);
        }
        window.location.href = "dashboard.html";
      }
    });
  });
});