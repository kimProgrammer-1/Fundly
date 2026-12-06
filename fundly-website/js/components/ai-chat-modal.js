// =====================================================================
// SHARED FUDLY AI FINANCIAL ASSISTANT MODAL + INTERACTIVE ACTION CARDS
// =====================================================================
window.FundlyAiChatModal = {
  chatHistory: [],
  chatBusy: false,
  lastFallbackNotice: null,
  initialized: false,

  init() {
    if (this.initialized) return;
    this.initialized = true;

    if (!document.getElementById("sheetAiAssistant")) {
      document.body.insertAdjacentHTML("beforeend", this.template());
    }

    this.bindEvents();
    this.resetWelcomeMessage();
    this.updateStatusPill();
    this.updateLiveContextStrip();
  },

  template() {
    return `
      <div class="modal-backdrop hidden" id="sheetAiAssistant">
        <div class="web-modal ai-chat-modal" role="dialog" aria-modal="true" aria-labelledby="ttlAiAssistant">
          <div class="ai-chat-header">
            <div class="row-center min-w-0">
              <div class="ai-assistant-header-mascot">
                <img src="${MASCOT_SRC}" alt="Fudly" class="mascot-img" />
                <span class="ai-online-dot" id="aiOnlineDot"></span>
              </div>
              <div class="min-w-0">
                <h3 class="ai-header-title" id="ttlAiAssistant">Fudly Assistant</h3>
                <div class="ai-header-sub">Smart student finance advisor · Ask or log via chat</div>
              </div>
            </div>

            <div class="ai-header-actions">
              <span class="ai-status-pill" id="aiStatusPill" role="status">
                ${icon("cpu", 14)}<span>On-device AI</span>
              </span>
              <button type="button" class="ai-header-btn" id="btnClearChat" title="Clear conversation" aria-label="Clear conversation">
                ${icon("trash-2", 16)}
              </button>
              <button type="button" class="ai-header-btn" data-close="sheetAiAssistant" aria-label="Close">
                ${icon("x", 18)}
              </button>
            </div>
          </div>

          <div class="ai-context-strip">
            <div class="ai-ctx-item">
              <span class="ai-ctx-label">Balance</span>
              <strong class="ai-ctx-val num" id="aiCtxBalance">₱0</strong>
            </div>
            <div class="ai-ctx-divider"></div>
            <div class="ai-ctx-item">
              <span class="ai-ctx-label">Budget Left</span>
              <strong class="ai-ctx-val num" id="aiCtxBudget">₱0</strong>
            </div>
            <div class="ai-ctx-divider"></div>
            <div class="ai-ctx-item">
              <span class="ai-ctx-label">Bills Due</span>
              <strong class="ai-ctx-val num" id="aiCtxBills">₱0</strong>
            </div>
          </div>

          <div class="chat-suggestions" id="chatSuggestions">
            <button type="button" class="prompt-chip" data-prompt="Log ₱145 for Mang Inasal lunch">
              ${icon("plus", 14)}<span>Log ₱145 lunch</span>
            </button>
            <button type="button" class="prompt-chip" data-prompt="Can I afford to buy a ₱500 mouse this week without ruining my Monthly Budget?">
              ${icon("shopping-bag", 14)}<span>Afford a ₱500 mouse?</span>
            </button>
            <button type="button" class="prompt-chip" data-prompt="Add a ₱500 WiFi monthly bill due Dec 5">
              ${icon("calendar-clock", 14)}<span>Add ₱500 WiFi bill</span>
            </button>
            <button type="button" class="prompt-chip" data-prompt="Set Food & Dining budget to ₱3000">
              ${icon("pie-chart", 14)}<span>Set Food budget</span>
            </button>
            <button type="button" class="prompt-chip" data-prompt="Where am I overspending this month and how can I save more?">
              ${icon("trending-up", 14)}<span>Where am I overspending?</span>
            </button>
          </div>

          <div class="chat-messages" id="chatMessages" aria-live="polite"></div>

          <form id="chatForm" class="chat-composer-wrap">
            <div class="chat-composer-pill">
              <label for="chatInput" class="sr-only">Message Fudly</label>
              <input type="text" id="chatInput" placeholder="Ask a question or say 'Log ₱145 for Mang Inasal lunch'..." autocomplete="off" />
              <button type="submit" class="btn-send-chat" id="btnSendChat" aria-label="Send message">
                ${icon("send-horizontal", 18)}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;
  },

  bindEvents() {
    document.querySelectorAll(".prompt-chip").forEach(chip => {
      chip.addEventListener("click", () => {
        if (this.chatBusy) return;
        this.submitQuery(chip.dataset.prompt);
      });
    });

    document.getElementById("chatForm").addEventListener("submit", e => {
      e.preventDefault();
      if (this.chatBusy) return;
      const input = document.getElementById("chatInput");
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      this.submitQuery(text);
    });

    document.getElementById("btnClearChat")?.addEventListener("click", () => {
      if (this.chatBusy) return;
      this.chatHistory = [];
      this.lastFallbackNotice = null;
      this.resetWelcomeMessage();
    });

    const onConnectivity = () => {
      this.lastFallbackNotice = null;
      this.updateStatusPill();
    };
    window.addEventListener("online", onConnectivity);
    window.addEventListener("offline", onConnectivity);
    window.addEventListener("fundly:data-changed", () => this.updateLiveContextStrip());
  },

  resetWelcomeMessage() {
    const container = document.getElementById("chatMessages");
    if (!container) return;
    container.innerHTML = "";
    this.appendChatMessage(
      "bot",
      "Hi! I'm **Fudly**, your personal finance assistant. Ask if you can afford a purchase, or type a command like **\"Log ₱145 for Mang Inasal lunch\"** or **\"Set Food & Dining budget to ₱3000\"**."
    );
  },

  updateLiveContextStrip() {
    const db = window.fundlyDB;
    if (!db) return;
    const balEl = document.getElementById("aiCtxBalance");
    const budEl = document.getElementById("aiCtxBudget");
    const billEl = document.getElementById("aiCtxBills");
    if (!balEl || !budEl || !billEl) return;

    const remBudget = Math.max(0, ValidationUtils.roundCurrency(db.getTotalBudgetLimit() - db.getTotalBudgetSpent()));
    balEl.textContent = DateUtils.formatCurrency(db.getAvailableBalance());
    budEl.textContent = DateUtils.formatCurrency(remBudget);
    billEl.textContent = DateUtils.formatCurrency(db.getUpcomingBillsTotalThisMonth());
  },

  open(autoPrompt = null) {
    this.init();
    document.getElementById("sheetAiAssistant").classList.remove("hidden");
    this.updateStatusPill();
    this.updateLiveContextStrip();

    if (autoPrompt && !this.chatBusy) {
      this.submitQuery(autoPrompt);
      return;
    }

    const input = document.getElementById("chatInput");
    if (input && window.matchMedia && window.matchMedia("(min-width: 768px)").matches) {
      setTimeout(() => input.focus(), 50);
    }
  },

  isCloudAiAvailable() {
    return window.fundlyGemini.hasKey() && navigator.onLine !== false;
  },

  updateStatusPill() {
    const pill = document.getElementById("aiStatusPill");
    const dot = document.getElementById("aiOnlineDot");
    if (!pill) return;
    const online = this.isCloudAiAvailable();
    pill.className = `ai-status-pill ${online ? "online" : "offline"}`;
    pill.innerHTML = `${icon(online ? "sparkles" : "cpu", 14)}<span>${online ? "Cloud AI" : "On-device AI"}</span>`;
    pill.title = online
      ? "Connected to Cloud AI for conversational guidance and actions."
      : !window.fundlyGemini.hasKey()
      ? "Running on-device AI. Add an API key in Profile > AI Settings to enable Cloud AI."
      : "No internet connection. Running on-device AI.";
    if (dot) dot.classList.toggle("online", online);
  },

  setChatBusy(busy) {
    this.chatBusy = busy;
    const sendBtn = document.getElementById("btnSendChat");
    if (sendBtn) sendBtn.disabled = busy;
    document.querySelectorAll(".prompt-chip, .chat-retry-btn").forEach(b => { b.disabled = busy; });
    document.getElementById("chatMessages")?.setAttribute("aria-busy", busy ? "true" : "false");
  },

  async submitQuery(queryText, { isRetry = false } = {}) {
    const q = (queryText || "").trim();
    if (!q || this.chatBusy) return;
    if (!isRetry) this.appendChatMessage("user", q);

    if (!this.isCloudAiAvailable()) {
      const mode = !window.fundlyGemini.hasKey() ? "nokey" : "offline";
      if (this.lastFallbackNotice !== mode) {
        this.lastFallbackNotice = mode;
        this.appendChatNotice(
          mode === "nokey"
            ? "Using on-device AI. Add an API key in Profile > AI Settings for Cloud AI."
            : "Offline mode: using on-device AI.",
          "info",
          { iconName: "cpu" }
        );
      }
      this.setChatBusy(true);
      setTimeout(() => {
        const res = this.getOfflineResponse(q);
        this.appendChatMessage("bot", res.text, { source: "On-device AI", action: res.action });
        this.pushHistory(q, res.text);
        this.setChatBusy(false);
      }, 150);
      return;
    }

    this.setChatBusy(true);
    const typing = this.showTypingIndicator();
    try {
      const rawReply = await window.fundlyGemini.generate(this.chatHistory, q);
      typing.remove();
      this.lastFallbackNotice = null;
      const { text, action } = FundlyActionParser.extract(rawReply);
      this.appendChatMessage("bot", text, { source: "Fudly Cloud AI", action });
      this.pushHistory(q, text);
    } catch (err) {
      typing.remove();
      const friendly = GeminiAssistantClient.friendlyError(err);
      this.appendChatNotice(`${friendly} Showing an on-device answer instead.`, err.kind === "auth" ? "err" : "warn", {
        iconName: err.kind === "network" ? "wifi-off" : "circle-alert",
        retryQuery: q
      });
      const res = this.getOfflineResponse(q);
      this.appendChatMessage("bot", res.text, { source: "On-device AI", action: res.action });
    } finally {
      this.setChatBusy(false);
      this.updateStatusPill();
    }
  },

  getOfflineResponse(q) {
    try {
      return window.fundlyNLP.processQueryWithAction(q);
    } catch (e) {
      return { text: "Sorry, I couldn't work that out on this device. Please try rephrasing.", action: null };
    }
  },

  pushHistory(userText, modelText) {
    this.chatHistory.push({ role: "user", text: userText }, { role: "model", text: modelText });
    const max = GEMINI_HISTORY_TURNS * 2;
    if (this.chatHistory.length > max) this.chatHistory = this.chatHistory.slice(-max);
  },

  showTypingIndicator() {
    const container = document.getElementById("chatMessages");
    const row = document.createElement("div");
    row.className = "chat-row bot";
    row.innerHTML = `
      <div class="chat-avatar"><img src="${MASCOT_SRC}" alt="" /></div>
      <div class="chat-bubble bot typing-bubble" aria-label="Fudly is analyzing">
        <div class="typing-indicator"><span></span><span></span><span></span></div>
        <span class="typing-label">Analyzing your finances...</span>
      </div>`;
    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
    return row;
  },

  appendChatNotice(text, kind = "info", { iconName = "info", retryQuery = null } = {}) {
    const container = document.getElementById("chatMessages");
    const notice = document.createElement("div");
    notice.className = `chat-notice ${kind}`;
    notice.setAttribute("role", "status");
    notice.innerHTML = icon(iconName, 15);
    const span = document.createElement("span");
    span.textContent = text;
    notice.appendChild(span);

    if (retryQuery) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary chat-retry-btn";
      btn.innerHTML = `${icon("refresh-cw", 14)}<span>Retry</span>`;
      btn.addEventListener("click", () => {
        if (this.chatBusy) return;
        btn.remove();
        this.submitQuery(retryQuery, { isRetry: true });
      });
      notice.appendChild(btn);
    }
    container.appendChild(notice);
    container.scrollTop = container.scrollHeight;
  },

  renderSafeMarkdown(raw) {
    const inline = s =>
      s
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>");

    const lines = escapeHtml(raw).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let listItems = [];
    let paraLines = [];

    const flushList = () => {
      if (listItems.length) out.push(`<ul>${listItems.map(li => `<li>${inline(li)}</li>`).join("")}</ul>`);
      listItems = [];
    };
    const flushPara = () => {
      if (paraLines.length) out.push(`<p>${paraLines.map(inline).join("<br />")}</p>`);
      paraLines = [];
    };

    lines.forEach(line => {
      const trimmed = line.trim();
      const bullet = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(trimmed);
      if (!trimmed) {
        flushList();
        flushPara();
      } else if (bullet) {
        flushPara();
        listItems.push(bullet[1]);
      } else {
        flushList();
        paraLines.push(trimmed.replace(/^#{1,6}\s+(.*)$/, "**$1**"));
      }
    });
    flushList();
    flushPara();
    return out.join("");
  },

  // ---- Interactive Confirm & Save Action Card ----
  buildActionCard(action) {
    const card = document.createElement("div");
    card.className = "ai-action-card";

    let badgeLabel = "Action";
    let badgeTone = "tint-green";
    let fieldsHtml = "";

    if (action.type === "ADD_TRANSACTION") {
      const isIncome = action.txType === "INCOME";
      badgeLabel = isIncome ? "New Income" : "New Expense";
      badgeTone = isIncome ? "tint-green" : "tint-red";
      const cats = isIncome ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
      fieldsHtml = `
        <div class="ai-action-grid">
          <label class="ai-action-field">
            <span>Description</span>
            <input type="text" data-f="title" value="${escapeHtml(action.title)}" maxlength="80" />
          </label>
          <label class="ai-action-field">
            <span>Amount (₱)</span>
            <input type="text" inputmode="decimal" class="num" data-f="amount" value="${action.amount}" />
          </label>
          <label class="ai-action-field">
            <span>Category</span>
            <select data-f="category">
              ${cats.map(c => `<option value="${escapeHtml(c)}"${c === action.category ? " selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </label>
          <label class="ai-action-field">
            <span>Date</span>
            <input type="date" data-f="date" value="${escapeHtml(action.date)}" />
          </label>
        </div>
      `;
    } else if (action.type === "ADD_BILL") {
      badgeLabel = "New Bill";
      badgeTone = "tint-amber";
      fieldsHtml = `
        <div class="ai-action-grid">
          <label class="ai-action-field">
            <span>Bill Name</span>
            <input type="text" data-f="name" value="${escapeHtml(action.name)}" maxlength="80" />
          </label>
          <label class="ai-action-field">
            <span>Amount (₱)</span>
            <input type="text" inputmode="decimal" class="num" data-f="amount" value="${action.amount}" />
          </label>
          <label class="ai-action-field">
            <span>Due Date</span>
            <input type="date" data-f="dueDate" value="${escapeHtml(action.dueDate)}" />
          </label>
          <label class="ai-action-field">
            <span>Cycle</span>
            <select data-f="billingCycle">
              ${FundlyActionParser.BILL_CYCLES.map(c => `<option value="${c}"${c === action.billingCycle ? " selected" : ""}>${c}</option>`).join("")}
            </select>
          </label>
          <label class="ai-action-field ai-action-span-2">
            <span>Category</span>
            <select data-f="category">
              ${FundlyActionParser.BILL_CATEGORIES.map(c => `<option value="${c}"${c === action.category ? " selected" : ""}>${c}</option>`).join("")}
            </select>
          </label>
        </div>
      `;
    } else if (action.type === "SET_BUDGET") {
      badgeLabel = "Monthly Budget";
      badgeTone = "tint-blue";
      fieldsHtml = `
        <div class="ai-action-grid">
          <label class="ai-action-field">
            <span>Category</span>
            <select data-f="category">
              ${EXPENSE_CATEGORIES.map(c => `<option value="${escapeHtml(c)}"${c === action.category ? " selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            </select>
          </label>
          <label class="ai-action-field">
            <span>Monthly Limit (₱)</span>
            <input type="text" inputmode="decimal" class="num" data-f="limitAmount" value="${action.limitAmount}" />
          </label>
        </div>
      `;
    } else if (action.type === "DEPOSIT_GOAL") {
      badgeLabel = "Goal Deposit";
      badgeTone = "tint-violet";
      const goals = window.fundlyDB.getAllSavingGoals().filter(g => g.currentAmount < g.targetAmount);
      fieldsHtml = `
        <div class="ai-action-grid">
          <label class="ai-action-field">
            <span>Saving Goal</span>
            <select data-f="goalId">
              ${goals.map(g => `<option value="${g.id}"${g.id === action.goalId ? " selected" : ""}>${escapeHtml(g.title)}</option>`).join("")}
            </select>
          </label>
          <label class="ai-action-field">
            <span>Deposit (₱)</span>
            <input type="text" inputmode="decimal" class="num" data-f="amount" value="${action.amount}" />
          </label>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="ai-action-header">
        <span class="ai-action-badge ${badgeTone}">${badgeLabel}</span>
        <span class="ai-action-hint">Review &amp; confirm</span>
      </div>
      ${fieldsHtml}
      <div class="ai-action-error hidden" role="alert"></div>
      <div class="ai-action-buttons">
        <button type="button" class="btn btn-secondary btn-sm ai-act-cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm ai-act-confirm">
          ${icon("check", 15)}<span>Confirm &amp; Save</span>
        </button>
      </div>
    `;

    const errBox = card.querySelector(".ai-action-error");
    const btnCancel = card.querySelector(".ai-act-cancel");
    const btnConfirm = card.querySelector(".ai-act-confirm");

    btnCancel.addEventListener("click", () => {
      card.querySelectorAll("input, select").forEach(el => { el.disabled = true; });
      card.querySelector(".ai-action-buttons").innerHTML = `<span class="ai-action-status cancelled">Cancelled</span>`;
      errBox.classList.add("hidden");
    });

    btnConfirm.addEventListener("click", () => {
      errBox.classList.add("hidden");
      const result = this.executeActionFromCard(action, card);
      if (!result.ok) {
        errBox.textContent = result.error;
        errBox.classList.remove("hidden");
        return;
      }
      card.classList.add("saved");
      card.querySelectorAll("input, select").forEach(el => { el.disabled = true; });
      card.querySelector(".ai-action-buttons").innerHTML = `
        <span class="ai-action-status saved">${icon("circle-check", 15)}<span>${escapeHtml(result.summary)}</span></span>
      `;
      this.updateLiveContextStrip();
      FundlyUI.showToast(result.summary);
      FundlyUI.notifyDataChanged();
    });

    return card;
  },

  executeActionFromCard(baseAction, card) {
    const db = window.fundlyDB;
    const val = name => card.querySelector(`[data-f="${name}"]`)?.value ?? "";

    if (baseAction.type === "ADD_TRANSACTION") {
      const vTitle = ValidationUtils.validateRequiredText(val("title"));
      if (!vTitle.valid) return { ok: false, error: vTitle.error };
      const vAmt = ValidationUtils.validatePositiveAmount(val("amount"));
      if (!vAmt.valid) return { ok: false, error: vAmt.error };
      const dateStr = val("date");
      const daysUntil = ValidationUtils.calculateExactDaysUntil(dateStr);
      if (daysUntil === Number.MIN_SAFE_INTEGER) return { ok: false, error: "Select a valid date." };
      if (daysUntil > 0) return { ok: false, error: "Completed transactions cannot be dated in the future." };
      if (daysUntil < -1825) return { ok: false, error: "Date cannot be more than 5 years in the past." };

      if (baseAction.txType === "EXPENSE") {
        const avail = db.getAvailableBalance();
        if (vAmt.value > avail) {
          return { ok: false, error: `Insufficient balance! Available: ${DateUtils.formatCurrency(Math.max(0, avail))}` };
        }
      }

      const category = val("category") || "Other";
      window.fundlyML?.learn(vTitle.value, category);
      db.insertTransaction({
        title: vTitle.value,
        amount: vAmt.value,
        type: baseAction.txType,
        category,
        date: dateStr
      });
      return {
        ok: true,
        summary: `Saved ${baseAction.txType === "INCOME" ? "+" : "-"}${DateUtils.formatCurrency(vAmt.value)} (${category})`
      };
    }

    if (baseAction.type === "ADD_BILL") {
      const vName = ValidationUtils.validateRequiredText(val("name"));
      if (!vName.valid) return { ok: false, error: vName.error };
      const vAmt = ValidationUtils.validatePositiveAmount(val("amount"));
      if (!vAmt.valid) return { ok: false, error: vAmt.error };
      const dueDate = val("dueDate");
      const daysUntil = ValidationUtils.calculateExactDaysUntil(dueDate);
      if (daysUntil === Number.MIN_SAFE_INTEGER || daysUntil < -365) {
        return { ok: false, error: "Due date cannot be more than 1 year in the past." };
      }

      db.insertBill({
        name: vName.value,
        amount: vAmt.value,
        dueDate,
        billingCycle: val("billingCycle") || "Monthly",
        category: val("category") || "Utilities",
        isPaid: false
      });
      return { ok: true, summary: `Bill "${vName.value}" (${DateUtils.formatCurrency(vAmt.value)}) scheduled` };
    }

    if (baseAction.type === "SET_BUDGET") {
      const vLim = ValidationUtils.validatePositiveAmount(val("limitAmount"));
      if (!vLim.valid) return { ok: false, error: vLim.error };
      const cat = val("category");
      db.insertOrUpdateBudget(cat, vLim.value);
      return { ok: true, summary: `${cat} budget set to ${DateUtils.formatCurrency(vLim.value)}` };
    }

    if (baseAction.type === "DEPOSIT_GOAL") {
      const goalId = Number(val("goalId"));
      const goal = db.getAllSavingGoals().find(g => g.id === goalId);
      if (!goal) return { ok: false, error: "Selected saving goal no longer exists." };

      const vAmt = ValidationUtils.validatePositiveAmount(val("amount"));
      if (!vAmt.valid) return { ok: false, error: vAmt.error };
      const avail = db.getAvailableBalance();
      const rem = ValidationUtils.roundCurrency(goal.targetAmount - goal.currentAmount);

      if (vAmt.value > avail) {
        return { ok: false, error: `Insufficient balance! Available: ${DateUtils.formatCurrency(Math.max(0, avail))}` };
      }
      if (vAmt.value > rem) {
        return { ok: false, error: `You only need ${DateUtils.formatCurrency(rem)} more to complete "${goal.title}".` };
      }

      db.addFundsToGoalAndRecordTransaction(goal.id, vAmt.value);
      return { ok: true, summary: `Deposited ${DateUtils.formatCurrency(vAmt.value)} to ${goal.title}` };
    }

    return { ok: false, error: "Unsupported action." };
  },

  appendChatMessage(sender, rawMarkdown, { source = null, action = null } = {}) {
    const container = document.getElementById("chatMessages");
    const timeStr = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const bubble = document.createElement("div");
    bubble.className = `chat-bubble ${sender}`;
    bubble.innerHTML = `<div class="chat-body">${this.renderSafeMarkdown(rawMarkdown || "")}</div>`;

    if (sender === "bot" && action) {
      bubble.appendChild(this.buildActionCard(action));
    }

    const meta = document.createElement("div");
    meta.className = "chat-meta";
    if (sender === "bot" && source) {
      meta.innerHTML = `<span class="chat-source-pill">${escapeHtml(source)}</span><span>${timeStr}</span>`;
    } else {
      meta.innerHTML = `<span>${timeStr}</span>`;
    }
    bubble.appendChild(meta);

    const row = document.createElement("div");
    row.className = `chat-row ${sender}`;
    if (sender === "bot") {
      row.innerHTML = `<div class="chat-avatar"><img src="${MASCOT_SRC}" alt="" /></div>`;
    }
    row.appendChild(bubble);
    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
  }
};