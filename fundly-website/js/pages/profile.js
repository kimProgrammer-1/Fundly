// =====================================================================
// PROFILE, ALLOWANCE SCHEDULE, AI SETTINGS & DATA PRIVACY (profile.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "profile" })) return;

  const db = window.fundlyDB;
  const gemini = window.fundlyGemini;
  let isEditing = false;

  function setEditMode(editable) {
    isEditing = editable;
    [
      "editProfileName",
      "editProfileSchool",
      "editProfileAllowance",
      "spinnerProfileAllowanceFreq",
      "editProfileAllowanceDate",
      "chkProfileAutoAllowance",
      "spinnerProfileFocus"
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = !editable;
    });
    document.getElementById("btnActionProfile").textContent = editable ? "Save Changes" : "Edit Profile";
  }

  function renderProfile() {
    const p = db.getUserProfile();
    if (!p) return;
    setEditMode(false);
    const allow = db.getAllowanceProfile();

    document.getElementById("profileAvatarInitial").textContent = p.name.charAt(0).toUpperCase();
    document.getElementById("profileDisplayName").textContent = p.name;
    document.getElementById("profileDisplaySchool").textContent =
      `${p.schoolOrWorkplace} · ${DateUtils.formatCurrency(allow.amount)} (${allow.frequency})`;

    document.getElementById("editProfileName").value = p.name;
    document.getElementById("editProfileSchool").value = p.schoolOrWorkplace;
    document.getElementById("editProfileAllowance").value = String(allow.amount);
    document.getElementById("spinnerProfileAllowanceFreq").value = allow.frequency;
    document.getElementById("editProfileAllowanceDate").value = allow.nextDate;
    document.getElementById("chkProfileAutoAllowance").checked = allow.autoCredit;
    document.getElementById("spinnerProfileFocus").value = p.focusArea;

    const mlStatsEl = document.getElementById("profileMlStatsText");
    if (mlStatsEl) {
      mlStatsEl.textContent =
        `All financial records and ${window.fundlyML.getLearnedTokenCount()} learned custom ML tokens are stored locally on your device. Categorization, receipt scanning and forecasting run on-device.`;
    }
  }

  document.getElementById("btnActionProfile").addEventListener("click", () => {
    if (!isEditing) {
      setEditMode(true);
      return;
    }

    const nameIn = document.getElementById("editProfileName");
    const schoolIn = document.getElementById("editProfileSchool");
    const allowIn = document.getElementById("editProfileAllowance");
    const freqVal = document.getElementById("spinnerProfileAllowanceFreq").value;
    const nextDateVal = document.getElementById("editProfileAllowanceDate").value;
    const autoVal = document.getElementById("chkProfileAutoAllowance").checked;

    document.getElementById("errEditProfileName").textContent = "";
    document.getElementById("errEditProfileSchool").textContent = "";
    document.getElementById("errEditProfileAllowance").textContent = "";
    document.getElementById("errEditProfileAllowanceDate").textContent = "";

    const vName = ValidationUtils.validateRequiredText(nameIn.value);
    if (!vName.valid) {
      document.getElementById("errEditProfileName").textContent = vName.error;
      return;
    }
    const vSchool = ValidationUtils.validateRequiredText(schoolIn.value);
    if (!vSchool.valid) {
      document.getElementById("errEditProfileSchool").textContent = vSchool.error;
      return;
    }
    const vAllow = ValidationUtils.validatePositiveAmount(allowIn.value);
    if (!vAllow.valid) {
      document.getElementById("errEditProfileAllowance").textContent = vAllow.error;
      return;
    }
    if (!DateUtils.parseLocalDate(nextDateVal)) {
      document.getElementById("errEditProfileAllowanceDate").textContent = "Select a valid allowance date.";
      return;
    }

    db.saveUserProfile({
      name: vName.value,
      schoolOrWorkplace: vSchool.value,
      allowanceAmount: vAllow.value,
      allowanceFrequency: freqVal,
      nextAllowanceDate: nextDateVal,
      autoCreditAllowance: autoVal,
      focusArea: document.getElementById("spinnerProfileFocus").value
    });

    renderProfile();
    FundlyUI.showToast("Profile & allowance schedule updated!");
  });

  // ---- Cloud AI Settings ----
  const keyInput = document.getElementById("inputGeminiKey");
  const btnSave = document.getElementById("btnSaveGeminiKey");
  const btnTest = document.getElementById("btnTestGeminiKey");
  const btnRemove = document.getElementById("btnRemoveGeminiKey");
  const errKey = document.getElementById("errGeminiKey");

  function setAiSettingsStatus(text, kind) {
    const el = document.getElementById("geminiKeyStatus");
    el.className = `settings-status${kind ? " " + kind : ""}`;
    el.innerHTML = text ? icon(kind === "ok" ? "circle-check" : kind === "err" ? "circle-alert" : "info", 16) : "";
    if (text) {
      const span = document.createElement("span");
      span.textContent = text;
      el.appendChild(span);
    }
  }

  function renderAiSettings() {
    const key = gemini.getKey();
    document.getElementById("geminiKeySavedRow").classList.toggle("hidden", !key);
    document.getElementById("geminiKeyMasked").textContent = GeminiAssistantClient.maskKey(key);
    btnRemove.disabled = !key;
  }

  keyInput.addEventListener("input", () => { errKey.textContent = ""; });

  btnSave.addEventListener("click", () => {
    const key = keyInput.value.trim();
    errKey.textContent = "";
    if (!key) {
      errKey.textContent = "Paste your API key first.";
      keyInput.focus();
      return;
    }
    if (/\s/.test(key) || key.length < 20) {
      errKey.textContent = "That doesn't look like a valid API key.";
      return;
    }
    gemini.setKey(key);
    keyInput.value = "";
    renderAiSettings();
    setAiSettingsStatus("Key saved on this device. Use Test connection to check it.", "ok");
    window.FundlyAiChatModal?.updateStatusPill();
  });

  btnTest.addEventListener("click", async () => {
    const typed = keyInput.value.trim();
    const key = typed || gemini.getKey();
    errKey.textContent = "";
    if (!key) {
      setAiSettingsStatus("Save a key first, or paste one to test.", "err");
      return;
    }
    if (navigator.onLine === false) {
      setAiSettingsStatus("You are offline. Connect to the internet to test.", "err");
      return;
    }
    btnTest.disabled = true;
    setAiSettingsStatus("Testing connection...", "");
    try {
      await gemini.generate([], "Reply with the single word OK.", {
        includeSnapshot: false,
        maxOutputTokens: 256,
        key,
        allowEmpty: true
      });
      setAiSettingsStatus(`Connected to Cloud AI!${typed ? " Press Save to keep this key." : ""}`, "ok");
    } catch (e) {
      setAiSettingsStatus(GeminiAssistantClient.friendlyError(e), "err");
    } finally {
      btnTest.disabled = false;
    }
  });

  btnRemove.addEventListener("click", () => {
    gemini.removeKey();
    keyInput.value = "";
    errKey.textContent = "";
    renderAiSettings();
    setAiSettingsStatus("Key removed. The assistant will use on-device AI.", "");
    window.FundlyAiChatModal?.updateStatusPill();
  });

  // ---- Demo Reload & Full Data Reset ----
  document.getElementById("btnSeedDemoFromProfile").addEventListener("click", () => {
    FundlyUI.openConfirmation({
      title: "Replace your data with the student demo?",
      message: "This erases your current transactions, bills, budgets and goals on this device and loads sample data for Kim Sherwin (UCN, ₱2,500 weekly allowance).",
      onYes: () => {
        db.resetAllData();
        db.saveUserProfile({
          name: "Kim Sherwin",
          schoolOrWorkplace: "UCN",
          allowanceAmount: 2500,
          allowanceFrequency: "Weekly",
          nextAllowanceDate: DateUtils.calculateNextDueDate(DateUtils.getTodayDbDate(), "Weekly"),
          autoCreditAllowance: true,
          focusArea: "Track Expenses"
        });
        seedStudentDemoData(db);
        window.location.href = "dashboard.html";
      }
    });
  });

  document.getElementById("btnResetAllData").addEventListener("click", () => {
    FundlyUI.openConfirmation({
      title: "Reset All App Data?",
      message: "This will permanently erase your local profile, transactions, bills, budgets, and saving goals.",
      onYes: () => {
        db.resetAllData();
        window.location.replace("index.html");
      }
    });
  });

  window.addEventListener("fundly:data-changed", renderProfile);
  renderProfile();
  renderAiSettings();
});