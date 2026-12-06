// =====================================================================
// CONSTANTS & CONFIGURATION
// =====================================================================
const MASCOT_SRC = "assets/meetFudly.png";

const GEMINI_MODEL = "gemini-3.8-flash";
const GEMINI_FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_KEY_STORAGE = "fundly_gemini_key";
const GEMINI_TIMEOUT_MS = 20000;
const GEMINI_ATTEMPT_TIMEOUT_MS = 10000;
const GEMINI_HISTORY_TURNS = 10;

const EXPENSE_CATEGORIES = [
  "Food & Dining",
  "Transportation",
  "Bills",
  "Utilities",
  "Subscriptions",
  "Rent",
  "Education",
  "Tuition",
  "Shopping",
  "Entertainment",
  "Health",
  "Other"
];

const INCOME_CATEGORIES = [
  "Allowance",
  "Part-time",
  "Tutorial fee",
  "Scholarship",
  "Gift",
  "Savings",
  "Other"
];

const ALLOWANCE_FREQUENCIES = [
  "Daily",
  "Weekdays (Mon-Fri)",
  "Weekly",
  "Bi-Weekly",
  "Monthly"
];

// =====================================================================
// VALIDATION UTILITIES
// =====================================================================
const ValidationUtils = {
  MAX_ALLOWED_AMOUNT: 10000000.0,
  STRICT_CURRENCY_REGEX: /^\d+(\.\d{1,2})?$/,

  roundCurrency(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0.0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  },

  validateRequiredText(rawText, maxLen = 80) {
    const t = (rawText || "").trim();
    if (!t) return { valid: false, error: "This field is required" };
    if (t.length > maxLen) return { valid: false, error: `Text is too long (max ${maxLen} characters)` };
    return { valid: true, value: t };
  },

  validatePositiveAmount(rawStr) {
    const cleaned = (rawStr || "").replace(/[₱,\s]/g, "").trim();
    if (!cleaned) return { valid: false, error: "This field is required" };
    if (cleaned.startsWith("-")) return { valid: false, error: "Negative numbers are not allowed" };
    if (!this.STRICT_CURRENCY_REGEX.test(cleaned)) {
      return { valid: false, error: "Enter a valid amount (up to 2 decimal places)" };
    }
    const value = this.roundCurrency(parseFloat(cleaned));
    if (value <= 0) return { valid: false, error: "Enter an amount greater than ₱0" };
    if (value > this.MAX_ALLOWED_AMOUNT) {
      return { valid: false, error: "Amount exceeds maximum limit (₱10,000,000)" };
    }
    return { valid: true, value };
  },

  validateBoundedAmount(rawStr, minAmount, maxAmount, maxErrorMsg) {
    const cleaned = (rawStr || "").replace(/[₱,\s]/g, "").trim();
    if (!cleaned) {
      if (minAmount <= 0) return { valid: true, value: 0.0 };
      return { valid: false, error: "This field is required" };
    }
    if (cleaned.startsWith("-")) return { valid: false, error: "Negative numbers are not allowed" };
    if (!this.STRICT_CURRENCY_REGEX.test(cleaned)) {
      return { valid: false, error: "Enter a valid numeric amount (up to 2 decimal places)" };
    }
    const value = this.roundCurrency(parseFloat(cleaned));
    if (value < minAmount) {
      return { valid: false, error: `Amount must be at least ${DateUtils.formatCurrency(minAmount)}` };
    }
    if (value > this.MAX_ALLOWED_AMOUNT) {
      return { valid: false, error: "Amount exceeds system limit (₱10,000,000)" };
    }
    if (value > this.roundCurrency(maxAmount)) {
      return { valid: false, error: maxErrorMsg };
    }
    return { valid: true, value };
  },

  parseDoubleSafe(rawStr) {
    const res = this.validateBoundedAmount(rawStr, 0, this.MAX_ALLOWED_AMOUNT, "");
    return res.valid ? res.value : 0.0;
  },

  calculateExactDaysUntil(targetDateStr) {
    const target = DateUtils.parseLocalDate(targetDateStr);
    if (!target) return Number.MIN_SAFE_INTEGER;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }
};

// =====================================================================
// DATE & CURRENCY UTILITIES
// =====================================================================
const DateUtils = {
  parseLocalDate(dateStr) {
    if (!dateStr || typeof dateStr !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]) - 1;
    const d = Number(match[3]);
    const dt = new Date(y, m, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m || dt.getDate() !== d) return null;
    return dt;
  },

  toDbDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  },

  getTodayDbDate() {
    return this.toDbDate(new Date());
  },

  getCurrentMonthYear() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  },

  formatCurrency(amount) {
    const rounded = ValidationUtils.roundCurrency(amount);
    const absFormatted = Math.abs(rounded).toLocaleString("en-PH", {
      minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
      maximumFractionDigits: 2
    });
    return rounded < 0 ? `-₱${absFormatted}` : `₱${absFormatted}`;
  },

  formatSignedCurrency(amount, isIncome) {
    const rounded = Math.abs(ValidationUtils.roundCurrency(amount));
    const absFormatted = rounded.toLocaleString("en-PH", {
      minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
      maximumFractionDigits: 2
    });
    return `${isIncome ? "+₱" : "-₱"}${absFormatted}`;
  },

  formatDisplayDate(dbDate) {
    const dt = this.parseLocalDate(dbDate);
    if (!dt) return dbDate || "";
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  },

  calculateNextDueDate(currentDueDate, cycle) {
    const anchor = this.parseLocalDate(currentDueDate) || new Date();
    const y = anchor.getFullYear();
    const m = anchor.getMonth();
    const d = anchor.getDate();

    if (cycle === "Daily") {
      return this.toDbDate(new Date(y, m, d + 1));
    }
    if (cycle === "Weekdays (Mon-Fri)") {
      const next = new Date(y, m, d + 1);
      while (next.getDay() === 0 || next.getDay() === 6) {
        next.setDate(next.getDate() + 1);
      }
      return this.toDbDate(next);
    }
    if (cycle === "Weekly") {
      return this.toDbDate(new Date(y, m, d + 7));
    }
    if (cycle === "Bi-Weekly") {
      return this.toDbDate(new Date(y, m, d + 14));
    }
    if (cycle === "Yearly") {
      const maxDay = new Date(y + 1, m + 1, 0).getDate();
      return this.toDbDate(new Date(y + 1, m, Math.min(d, maxDay)));
    }
    const maxDay = new Date(y, m + 2, 0).getDate();
    return this.toDbDate(new Date(y, m + 1, Math.min(d, maxDay)));
  },

  getEstimatedMonthlyIncome(amount, frequency) {
    const val = ValidationUtils.roundCurrency(amount);
    switch (frequency) {
      case "Daily": return ValidationUtils.roundCurrency(val * 30);
      case "Weekdays (Mon-Fri)": return ValidationUtils.roundCurrency(val * 22);
      case "Weekly": return ValidationUtils.roundCurrency(val * 4.33);
      case "Bi-Weekly": return ValidationUtils.roundCurrency(val * 2.17);
      case "Monthly":
      default: return val;
    }
  }
};

// =====================================================================
// SHARED UI HELPERS
// =====================================================================
function icon(name, size = 20, extraClass = "") {
  return `<svg class="icon${extraClass ? " " + extraClass : ""}" width="${size}" height="${size}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emptyStateHtml(message, { iconName = null, mascot = false, title = null, cardClass = "" } = {}) {
  const visual = mascot
    ? `<img src="${MASCOT_SRC}" alt="" class="empty-mascot" />`
    : iconName
    ? `<span class="icon-tile tint-neutral">${icon(iconName, 32)}</span>`
    : "";
  return `<div class="${cardClass ? cardClass + " " : ""}empty-state">${visual}${title ? `<div class="empty-title">${escapeHtml(title)}</div>` : ""}<div>${escapeHtml(message)}</div></div>`;
}

function getTxVisual(tx) {
  const c = (tx.category || "").toLowerCase();
  const t = (tx.title || "").toLowerCase();
  if (tx.type === "INCOME") {
    if (c.includes("part-time") || c.includes("tutorial")) return { icon: icon("briefcase", 20), tint: "tint-green" };
    return { icon: icon("arrow-down-left", 20), tint: "tint-green" };
  }
  if (c.includes("food") || t.includes("lunch") || t.includes("snack") || t.includes("inasal")) {
    return { icon: icon("utensils", 20), tint: "tint-amber" };
  }
  if (c.includes("transport") || t.includes("jeep") || t.includes("fare")) {
    return { icon: icon("bus", 20), tint: "tint-blue" };
  }
  if (c.includes("savings")) return { icon: icon("piggy-bank", 20), tint: "tint-green" };
  if (c.includes("subscription")) return { icon: icon("repeat", 20), tint: "tint-violet" };
  if (t.includes("load") || t.includes("internet") || t.includes("wifi") || t.includes("data")) {
    return { icon: icon("smartphone", 20), tint: "tint-blue" };
  }
  if (c.includes("bill") || c.includes("utilit")) return { icon: icon("zap", 20), tint: "tint-amber" };
  if (c.includes("rent")) return { icon: icon("house", 20), tint: "tint-blue" };
  if (c.includes("education") || c.includes("tuition")) return { icon: icon("graduation-cap", 20), tint: "tint-violet" };
  if (c.includes("shopping")) return { icon: icon("shopping-bag", 20), tint: "tint-violet" };
  if (c.includes("health")) return { icon: icon("heart-pulse", 20), tint: "tint-red" };
  if (c.includes("entertainment")) return { icon: icon("gamepad-2", 20), tint: "tint-violet" };
  return { icon: icon("circle-ellipsis", 20), tint: "tint-neutral" };
}

const FundlyUI = {
  toastTimer: null,

  showToast(message) {
    const toast = document.getElementById("toastContainer");
    if (!toast) return;
    const isError = /insufficient|cannot|could not|failed|error|invalid|not found|exceed/i.test(message || "");
    toast.innerHTML = isError ? icon("circle-alert", 16, "err") : icon("circle-check", 16, "ok");
    const span = document.createElement("span");
    span.textContent = message;
    toast.appendChild(span);
    toast.classList.remove("hidden");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => toast.classList.add("hidden"), 2800);
  },

  openConfirmation({ title, message, onYes }) {
    const modal = document.getElementById("dialogConfirmation");
    if (!modal) return;
    document.getElementById("confirmDialogTitle").textContent = title;
    document.getElementById("confirmDialogMessage").textContent = message || "";
    modal.classList.remove("hidden");

    const btnYes = document.getElementById("btnConfirmYes");
    const btnNo = document.getElementById("btnConfirmNo");
    const cleanup = () => modal.classList.add("hidden");

    btnNo.onclick = cleanup;
    btnYes.onclick = () => {
      cleanup();
      if (onYes) onYes();
    };
  },

  notifyDataChanged() {
    window.dispatchEvent(new CustomEvent("fundly:data-changed"));
  },

  bindGlobalModalAndKeyboardEvents() {
    document.addEventListener("click", e => {
      const closeBtn = e.target.closest("[data-close]");
      if (!closeBtn) return;
      const targetId = closeBtn.dataset.close;
      if (targetId === "sheetAddTransaction" && window.FundlyAddTxModal) {
        window.FundlyAddTxModal.stopCameraIfOpen();
      }
      document.getElementById(targetId)?.classList.add("hidden");
    });

    document.addEventListener("keydown", e => {
      const t = e.target;
      if ((e.key === "Enter" || e.key === " ") && t && t.getAttribute && t.getAttribute("role") === "button" && t.tagName !== "BUTTON") {
        e.preventDefault();
        t.click();
        return;
      }
      if (e.key === "Escape") {
        const open = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")].pop();
        const closer = open && open.querySelector("[data-close]");
        if (closer) closer.click();
      }
    });
  }
};