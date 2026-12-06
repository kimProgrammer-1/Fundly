// =====================================================================
// SHARED ADD TRANSACTION MODAL + WASM RECEIPT SCANNER + ML CLASSIFIER
// =====================================================================
window.FundlyAddTxModal = {
  addTxType: "EXPENSE",
  userManuallyChangedCategory: false,
  receiptScanner: null,
  initialized: false,

  init() {
    if (this.initialized) return;
    this.initialized = true;

    if (!document.getElementById("sheetAddTransaction")) {
      document.body.insertAdjacentHTML("beforeend", this.template());
    }

    this.bindFormEvents();
    this.bindReceiptScanner();
  },

  template() {
    return `
      <div class="modal-backdrop hidden" id="sheetAddTransaction">
        <div class="web-modal" role="dialog" aria-modal="true" aria-labelledby="ttlAddTx">
          <div class="modal-header">
            <h3 class="sheet-title" id="ttlAddTx">Add Transaction</h3>
            <button type="button" class="close-x btn-icon" data-close="sheetAddTransaction" aria-label="Close">
              ${icon("x", 20)}
            </button>
          </div>

          <div class="segmented-control mt-12">
            <button type="button" class="seg-btn active-expense" id="btnTypeExpense">Expense</button>
            <button type="button" class="seg-btn" id="btnTypeIncome">Income</button>
          </div>

          <div class="wasm-scanner-box" id="wasmScannerBox">
            <div class="row-between flex-wrap">
              <div class="row-center gap-8">
                <span class="icon-tile icon-tile-sm tint-green">${icon("scan-line", 16)}</span>
                <strong class="text-sm">Smart Receipt Scanner</strong>
              </div>
              <span class="badge">On-device · No upload</span>
            </div>

            <div class="wasm-scanner-actions">
              <input type="file" id="inputReceiptFile" accept="image/*" class="hidden" />
              <button type="button" class="btn-wasm-action btn btn-secondary btn-sm" id="btnUploadReceipt">
                ${icon("upload", 16)}<span>Upload Receipt</span>
              </button>
              <button type="button" class="btn-wasm-action btn btn-secondary btn-sm" id="btnCameraReceipt">
                ${icon("camera", 16)}<span>Use Camera</span>
              </button>
              <button type="button" class="btn-wasm-action btn btn-secondary btn-sm" id="btnSampleReceipt">
                ${icon("flask-conical", 16)}<span>Test Sample Receipt</span>
              </button>
            </div>

            <div class="wasm-camera-wrap hidden" id="wasmCameraWrap">
              <video id="wasmCameraVideo" autoplay playsinline muted></video>
              <div class="wasm-camera-btns">
                <button type="button" class="btn btn-primary btn-sm" id="btnCaptureReceiptFrame">
                  ${icon("camera", 16)}<span>Capture &amp; Scan</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="btnCloseCamera">Cancel</button>
              </div>
            </div>

            <div class="wasm-progress-wrap hidden" id="wasmProgressWrap">
              <div class="row-between">
                <span id="wasmStatusText" class="muted-xs wasm-status">Initializing WASM...</span>
                <span id="wasmProgressPct" class="muted-xs num">0%</span>
              </div>
              <div class="progress-track mt-4">
                <div class="progress-fill green" id="wasmProgressBar" style="width: 0%"></div>
              </div>
            </div>

            <div class="wasm-result-preview hidden" id="wasmResultPreview">
              <img id="wasmPreviewImg" alt="Preprocessed receipt preview" />
              <div class="wasm-result-meta">
                <div class="wasm-result-badge" id="wasmConfidenceText">OCR Ready</div>
                <p class="muted-xs" id="wasmParsedSummary">Auto-filled amount, title, date &amp; ML category.</p>
                <details class="wasm-raw-details">
                  <summary>View extracted OCR text</summary>
                  <pre id="wasmRawTextOutput"></pre>
                </details>
              </div>
            </div>
          </div>

          <label class="field-label" for="inputTxAmount">Amount</label>
          <div class="currency-input-wrap">
            <span class="peso-prefix">₱</span>
            <input type="text" inputmode="decimal" id="inputTxAmount" class="num" placeholder="0.00" />
          </div>
          <div class="field-error" id="errTxAmount"></div>

          <label class="field-label" for="inputTxTitle">Description / title</label>
          <input type="text" id="inputTxTitle" class="input-field" placeholder="e.g. Mang Inasal lunch, jeepney fare, xerox lab" maxlength="80" />
          <div class="field-error" id="errTxTitle"></div>

          <div class="ml-categorizer-panel" id="mlCategoryBanner">
            <div class="row-between">
              <div class="row-center gap-8 min-w-0">
                ${icon("cpu", 16, "ml-icon")}
                <span class="ml-sparkle">On-device classifier:</span>
                <span id="mlPredictionText">Type a description to auto-categorize...</span>
              </div>
              <span class="ml-confidence-badge" id="mlConfidenceBadge">Trigram + NB</span>
            </div>
            <div class="ml-top-predictions" id="mlTopPredictionsRow"></div>
            <div class="ml-anomaly-alert hidden" id="mlAnomalyAlert"></div>
          </div>

          <label class="field-label" for="spinnerTxCategory">Category</label>
          <select id="spinnerTxCategory" class="input-field"></select>

          <label class="field-label" for="inputTxDate">Date</label>
          <input type="date" id="inputTxDate" class="input-field" />
          <div class="field-error" id="errTxDate"></div>

          <button type="button" id="btnSaveTransaction" class="btn btn-primary btn-block mt-16">Save Transaction</button>
        </div>
      </div>
    `;
  },

  bindFormEvents() {
    const btnExp = document.getElementById("btnTypeExpense");
    const btnInc = document.getElementById("btnTypeIncome");
    const titleInput = document.getElementById("inputTxTitle");
    const amountInput = document.getElementById("inputTxAmount");
    const catSelect = document.getElementById("spinnerTxCategory");

    btnExp.addEventListener("click", () => {
      this.addTxType = "EXPENSE";
      btnExp.className = "seg-btn active-expense";
      btnInc.className = "seg-btn";
      this.userManuallyChangedCategory = false;
      this.populateCategories();
      this.runLiveMLCategorization();
    });

    btnInc.addEventListener("click", () => {
      this.addTxType = "INCOME";
      btnInc.className = "seg-btn active-income";
      btnExp.className = "seg-btn";
      this.userManuallyChangedCategory = false;
      this.populateCategories();
      this.runLiveMLCategorization();
    });

    amountInput.addEventListener("input", () => {
      document.getElementById("errTxAmount").textContent = "";
      this.updatePriceAnomalyWarning();
    });

    titleInput.addEventListener("input", () => {
      document.getElementById("errTxTitle").textContent = "";
      this.runLiveMLCategorization();
    });

    catSelect.addEventListener("change", () => {
      this.userManuallyChangedCategory = true;
      this.updatePriceAnomalyWarning();
    });

    document.getElementById("btnSaveTransaction").addEventListener("click", () => this.save());
  },

  bindReceiptScanner() {
    if (typeof WasmReceiptScanner === "undefined") return;

    const fileInput = document.getElementById("inputReceiptFile");
    const btnUpload = document.getElementById("btnUploadReceipt");
    const btnCamera = document.getElementById("btnCameraReceipt");
    const btnSample = document.getElementById("btnSampleReceipt");
    const cameraWrap = document.getElementById("wasmCameraWrap");
    const videoEl = document.getElementById("wasmCameraVideo");
    const btnCapture = document.getElementById("btnCaptureReceiptFrame");
    const btnCloseCam = document.getElementById("btnCloseCamera");
    const progressWrap = document.getElementById("wasmProgressWrap");
    const statusText = document.getElementById("wasmStatusText");
    const progressPct = document.getElementById("wasmProgressPct");
    const progressBar = document.getElementById("wasmProgressBar");
    const resultPreview = document.getElementById("wasmResultPreview");
    const previewImg = document.getElementById("wasmPreviewImg");
    const confidenceText = document.getElementById("wasmConfidenceText");
    const parsedSummary = document.getElementById("wasmParsedSummary");
    const rawTextOut = document.getElementById("wasmRawTextOutput");

    this.receiptScanner = new WasmReceiptScanner({
      onStatus: (msg, pct) => {
        progressWrap.classList.remove("hidden");
        statusText.textContent = msg;
        progressPct.textContent = `${pct}%`;
        progressBar.style.width = `${pct}%`;
      },
      onComplete: data => {
        this.addTxType = "EXPENSE";
        this.userManuallyChangedCategory = false;
        document.getElementById("btnTypeExpense").className = "seg-btn active-expense";
        document.getElementById("btnTypeIncome").className = "seg-btn";
        this.populateCategories();

        if (data.amount !== null && data.amount > 0) {
          document.getElementById("inputTxAmount").value = String(data.amount);
        }
        if (data.title) {
          document.getElementById("inputTxTitle").value = data.title;
        }
        if (data.date) {
          document.getElementById("inputTxDate").value = data.date;
        }

        const select = document.getElementById("spinnerTxCategory");
        if (data.category && [...select.options].some(o => o.value === data.category)) {
          select.value = data.category;
          document.getElementById("mlPredictionText").innerHTML =
            `Auto-tagged <strong>${escapeHtml(data.category)}</strong> from receipt scan`;
          document.getElementById("mlConfidenceBadge").textContent = `${data.ocrConfidence}% match`;
          this.renderTop3Pills([{ category: data.category, probability: data.ocrConfidence }]);
          this.updatePriceAnomalyWarning();
        } else {
          const combinedText = `${data.title || ""} ${data.rawText || ""}`;
          const mlPred = window.fundlyML.predict(combinedText, "EXPENSE");
          if (mlPred.category) {
            select.value = mlPred.category;
            const note = mlPred.matchedTerm ? `(matched "${escapeHtml(mlPred.matchedTerm)}")` : "";
            document.getElementById("mlPredictionText").innerHTML =
              `Auto-tagged <strong>${escapeHtml(mlPred.category)}</strong> from receipt ${note}`;
            document.getElementById("mlConfidenceBadge").textContent = `${mlPred.confidence}% match`;
            this.renderTop3Pills(mlPred.top3);
            this.updatePriceAnomalyWarning();
          } else {
            this.runLiveMLCategorization();
          }
        }

        const engine = data.engineLabel || "WASM OCR";
        previewImg.src = data.previewUrl;
        confidenceText.textContent = `${engine} · ${data.ocrConfidence}% confidence`;
        parsedSummary.textContent = data.amount
          ? `Extracted ${data.title} · ${DateUtils.formatCurrency(data.amount)} · ${DateUtils.formatDisplayDate(data.date)}`
          : `Extracted ${data.title} · Total not detected — enter amount manually or retake in brighter light`;
        rawTextOut.textContent = data.rawText || "(No text detected)";
        resultPreview.classList.remove("hidden");

        FundlyUI.showToast(
          data.amount
            ? `Receipt scanned via ${engine} & auto-categorized!`
            : "Receipt scanned, please verify the amount."
        );
      },
      onError: errMsg => {
        progressWrap.classList.add("hidden");
        FundlyUI.showToast(errMsg);
      }
    });

    btnUpload.addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });

    fileInput.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      resultPreview.classList.add("hidden");
      this.receiptScanner.scanImage(file);
    });

    btnCamera.addEventListener("click", async () => {
      try {
        cameraWrap.classList.remove("hidden");
        await this.receiptScanner.startCamera(videoEl);
      } catch (err) {
        cameraWrap.classList.add("hidden");
        FundlyUI.showToast(err.message || "Could not open camera.");
      }
    });

    btnCapture.addEventListener("click", () => {
      const frameCanvas = this.receiptScanner.captureCameraFrame(videoEl);
      cameraWrap.classList.add("hidden");
      resultPreview.classList.add("hidden");
      this.receiptScanner.scanImage(frameCanvas);
    });

    btnCloseCam.addEventListener("click", () => this.stopCameraIfOpen());

    btnSample.addEventListener("click", () => {
      this.stopCameraIfOpen();
      resultPreview.classList.add("hidden");
      const sampleCanvas = this.receiptScanner.createSampleReceiptCanvas();
      this.receiptScanner.scanImage(sampleCanvas);
    });
  },

  stopCameraIfOpen() {
    if (this.receiptScanner) this.receiptScanner.stopCamera();
    document.getElementById("wasmCameraWrap")?.classList.add("hidden");
  },

  populateCategories() {
    const select = document.getElementById("spinnerTxCategory");
    const list = this.addTxType === "INCOME" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    select.innerHTML = list.map(c => `<option value="${c}">${c}</option>`).join("");
    const avail = Math.max(0, window.fundlyDB.getAvailableBalance());
    document.getElementById("inputTxAmount").placeholder =
      this.addTxType === "EXPENSE" ? `0.00 (Available: ${DateUtils.formatCurrency(avail)})` : "0.00";
  },

  renderTop3Pills(top3) {
    const topRow = document.getElementById("mlTopPredictionsRow");
    const select = document.getElementById("spinnerTxCategory");
    if (!topRow) return;
    if (!top3 || !top3.length) {
      topRow.innerHTML = "";
      return;
    }

    topRow.innerHTML = top3
      .map((item, idx) => `<button type="button" class="ml-prob-pill ${idx === 0 ? "top-pick" : ""}" data-cat="${escapeHtml(item.category)}">${escapeHtml(item.category)} · ${item.probability}%</button>`)
      .join("");

    topRow.querySelectorAll(".ml-prob-pill").forEach(pill => {
      pill.addEventListener("click", () => {
        select.value = pill.dataset.cat;
        this.userManuallyChangedCategory = true;
        topRow.querySelectorAll(".ml-prob-pill").forEach(p => p.classList.remove("top-pick"));
        pill.classList.add("top-pick");
        this.updatePriceAnomalyWarning();
      });
    });
  },

  runLiveMLCategorization() {
    const desc = document.getElementById("inputTxTitle").value.trim();
    const predText = document.getElementById("mlPredictionText");
    const badge = document.getElementById("mlConfidenceBadge");
    const select = document.getElementById("spinnerTxCategory");

    if (!desc) {
      predText.textContent = "Type a description (even with typos like 'jepney' or 'jolibee')...";
      badge.textContent = "Trigram + NB";
      this.renderTop3Pills([]);
      this.updatePriceAnomalyWarning();
      return;
    }

    const result = window.fundlyML.predict(desc, this.addTxType);
    if (result.category) {
      const note = result.matchedTerm ? `(${result.isFuzzy ? "fuzzy " : ""}matched "${escapeHtml(result.matchedTerm)}")` : "";
      predText.innerHTML = `Auto-tagged <strong>${escapeHtml(result.category)}</strong> ${note}`;
      badge.textContent = `${result.confidence}% match`;
      if (!this.userManuallyChangedCategory) select.value = result.category;
      this.renderTop3Pills(result.top3);
    } else {
      predText.textContent = "Unseen phrase — pick a category below to train your local AI";
      badge.textContent = "Learning";
      this.renderTop3Pills([]);
    }
    this.updatePriceAnomalyWarning();
  },

  updatePriceAnomalyWarning() {
    const alertBox = document.getElementById("mlAnomalyAlert");
    if (!alertBox) return;
    if (this.addTxType !== "EXPENSE") {
      alertBox.classList.add("hidden");
      return;
    }
    const amt = ValidationUtils.parseDoubleSafe(document.getElementById("inputTxAmount").value);
    const cat = document.getElementById("spinnerTxCategory").value;
    const warning = window.fundlyML.checkPriceAnomaly(amt, cat, window.fundlyDB.getAllTransactions());
    if (warning) {
      alertBox.textContent = warning;
      alertBox.classList.remove("hidden");
    } else {
      alertBox.classList.add("hidden");
    }
  },

  open() {
    this.init();
    this.addTxType = "EXPENSE";
    this.userManuallyChangedCategory = false;
    document.getElementById("btnTypeExpense").className = "seg-btn active-expense";
    document.getElementById("btnTypeIncome").className = "seg-btn";
    document.getElementById("inputTxAmount").value = "";
    document.getElementById("inputTxTitle").value = "";
    document.getElementById("inputTxDate").value = DateUtils.getTodayDbDate();
    document.getElementById("errTxAmount").textContent = "";
    document.getElementById("errTxTitle").textContent = "";
    document.getElementById("errTxDate").textContent = "";
    this.populateCategories();
    this.runLiveMLCategorization();

    document.getElementById("wasmProgressWrap")?.classList.add("hidden");
    document.getElementById("wasmResultPreview")?.classList.add("hidden");
    this.stopCameraIfOpen();

    document.getElementById("sheetAddTransaction").classList.remove("hidden");
  },

  save() {
    const amtInput = document.getElementById("inputTxAmount");
    const titleInput = document.getElementById("inputTxTitle");
    const dateInput = document.getElementById("inputTxDate");
    const catSelect = document.getElementById("spinnerTxCategory");

    document.getElementById("errTxAmount").textContent = "";
    document.getElementById("errTxTitle").textContent = "";
    document.getElementById("errTxDate").textContent = "";

    const vAmt = ValidationUtils.validatePositiveAmount(amtInput.value);
    if (!vAmt.valid) {
      document.getElementById("errTxAmount").textContent = vAmt.error;
      amtInput.focus();
      return;
    }

    const vTitle = ValidationUtils.validateRequiredText(titleInput.value);
    if (!vTitle.valid) {
      document.getElementById("errTxTitle").textContent = vTitle.error;
      titleInput.focus();
      return;
    }

    const daysUntil = ValidationUtils.calculateExactDaysUntil(dateInput.value);
    if (daysUntil === Number.MIN_SAFE_INTEGER) {
      document.getElementById("errTxDate").textContent = "Select a valid date.";
      return;
    }
    if (daysUntil > 0) {
      document.getElementById("errTxDate").textContent = "Completed transactions cannot be dated in the future.";
      return;
    }
    if (daysUntil < -1825) {
      document.getElementById("errTxDate").textContent = "Date cannot be more than 5 years in the past.";
      return;
    }

    if (this.addTxType === "EXPENSE") {
      const avail = window.fundlyDB.getAvailableBalance();
      if (vAmt.value > avail) {
        document.getElementById("errTxAmount").textContent =
          `Insufficient balance! Available: ${DateUtils.formatCurrency(Math.max(0, avail))}`;
        amtInput.focus();
        return;
      }
    }

    const chosenCategory = catSelect.value || "Other";
    window.fundlyML.learn(vTitle.value, chosenCategory);

    window.fundlyDB.insertTransaction({
      title: vTitle.value,
      amount: vAmt.value,
      type: this.addTxType,
      category: chosenCategory,
      date: dateInput.value
    });

    this.stopCameraIfOpen();
    document.getElementById("sheetAddTransaction").classList.add("hidden");
    FundlyUI.showToast(`${this.addTxType === "INCOME" ? "Income" : "Expense"} saved!`);
    FundlyUI.notifyDataChanged();
  }
};