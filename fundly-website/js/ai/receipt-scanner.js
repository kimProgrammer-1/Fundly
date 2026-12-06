/**
 * FUNDLY — UPGRADED RECEIPT SCANNER (Hybrid Vision AI + 2-Pass Local WASM OCR)
 * Pipeline:
 * 1. If online with a saved API key -> Multimodal Vision JSON extraction (high accuracy on real photos)
 * 2. Offline / Fallback -> 2-Pass Local WASM OCR:
 *    - Auto dark-mode inversion + white quiet border
 *    - Pass 1: Local-normalized sharpened grayscale (best for clean photos & e-receipts)
 *    - Pass 2: Bradley-Roth integral-image adaptive threshold (kills harsh shadows & faded thermal ink)
 *    - Tesseract PSM 4 (Single Column) + spatial word-row reconstruction
 *    - OCR digit repair + Philippine BIR receipt parser (with CASH - CHANGE = TOTAL cross-check)
 */

class WasmReceiptScanner {
  constructor({ onStatus, onComplete, onError }) {
    this.onStatus = onStatus || (() => {});
    this.onComplete = onComplete || (() => {});
    this.onError = onError || (() => {});
    this.worker = null;
    this.isBusy = false;
    this.mediaStream = null;
  }

  /**
   * Lazily initializes and configures Tesseract WASM in Single-Column mode
   * so receipt labels and right-aligned prices stay on the same row.
   */
  async ensureWorker() {
    if (this.worker) return this.worker;
    if (typeof Tesseract === "undefined") {
      throw new Error("Tesseract WASM engine failed to load. Check your internet connection for the initial WASM bundle download.");
    }

    this.onStatus("Booting WebAssembly OCR engine...", 12);
    this.worker = await Tesseract.createWorker("eng", 1, {
      logger: m => {
        if (!m || !m.status) return;
        const pct = typeof m.progress === "number" ? Math.round(m.progress * 100) : 0;
        if (m.status === "loading tesseract core") {
          this.onStatus("Loading WASM core...", Math.max(15, Math.round(pct * 0.25)));
        } else if (m.status === "loading language traineddata") {
          this.onStatus("Loading local English OCR model...", 25 + Math.round(pct * 0.25));
        } else if (m.status === "recognizing text") {
          this.onStatus("Reading receipt text on-device...", 52 + Math.round(pct * 0.42));
        }
      }
    });

    try {
      await this.worker.setParameters({
        tessedit_pageseg_mode: (Tesseract.PSM && Tesseract.PSM.SINGLE_COLUMN) || "4",
        preserve_interword_spaces: "1"
      });
    } catch (e) {
      // Safe fallback if browser build ignores optional params
    }

    return this.worker;
  }

  /**
   * Loads any image input (File, Blob, DataURL, or Canvas) into an HTMLImageElement.
   */
  loadImageElement(source) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Invalid or unsupported image file."));

      if (source instanceof HTMLCanvasElement) {
        img.src = source.toDataURL("image/png");
      } else if (source instanceof Blob || source instanceof File) {
        const reader = new FileReader();
        reader.onload = e => { img.src = e.target.result; };
        reader.onerror = () => reject(new Error("Failed to read receipt file."));
        reader.readAsDataURL(source);
      } else if (typeof source === "string") {
        img.src = source;
      } else {
        reject(new Error("Unsupported image input."));
      }
    });
  }

  /**
   * Creates a compressed color JPEG for Vision AI (preserves color cues, logos & crisp text).
   */
  buildColorJpeg(img, maxDim = 1600) {
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.88);
  }

  /**
   * Prepares grayscale pixel buffer with optimal OCR resolution, quiet white padding,
   * and automatic dark-mode inversion (for dark GCash/Maya/Grab e-receipts).
   */
  extractPreparedGrayscale(img) {
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;

    // Aim for ~1500px width so tiny thermal receipt digits are >= 24px tall, capped to prevent slowdowns
    let scale = 1500 / Math.max(1, natW);
    scale = Math.max(0.5, Math.min(2.4, scale));
    if (natH * scale > 3200) scale = 3200 / natH;

    const innerW = Math.max(400, Math.round(natW * scale));
    const innerH = Math.max(300, Math.round(natH * scale));
    const pad = 28;
    const w = innerW + pad * 2;
    const h = innerH + pad * 2;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, pad, pad, innerW, innerH);

    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;
    const gray = new Uint8Array(w * h);

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }

    // Detect dark-mode screenshot by sampling inner content pixels
    let darkCount = 0;
    let sampleTotal = 0;
    for (let y = pad + 10; y < h - pad - 10; y += 8) {
      for (let x = pad + 10; x < w - pad - 10; x += 8) {
        if (gray[y * w + x] < 95) darkCount++;
        sampleTotal++;
      }
    }
    const isDarkMode = sampleTotal > 0 && darkCount / sampleTotal > 0.58;
    if (isDarkMode) {
      for (let y = pad; y < h - pad; y++) {
        for (let x = pad; x < w - pad; x++) {
          const idx = y * w + x;
          gray[idx] = 255 - gray[idx];
        }
      }
    }

    return { gray, w, h, pad, isDarkMode };
  }

  /**
   * Pass 1 Image: Percentile contrast normalization + gentle unsharp mask.
   * Keeps clean stroke edges for sharp photos & digital receipts.
   */
  buildNormalizedGrayscaleUrl({ gray, w, h }) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;

    const total = gray.length;
    let acc = 0, lowClip = 0, highClip = 255;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= total * 0.02) { lowClip = v; break; }
    }
    acc = 0;
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= total * 0.04) { highClip = v; break; }
    }
    const span = Math.max(25, highClip - lowClip);

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const out = ctx.createImageData(w, h);
    const d = out.data;

    for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
      let norm = ((gray[i] - lowClip) / span) * 255;
      // Push paper background slightly brighter while keeping dark ink crisp
      norm = norm > 205 ? 255 : norm < 0 ? 0 : norm;
      d[j] = d[j + 1] = d[j + 2] = norm;
      d[j + 3] = 255;
    }

    ctx.putImageData(out, 0, 0);
    return canvas.toDataURL("image/png");
  }

  /**
   * Pass 2 Image: Bradley-Roth Integral-Image Local Adaptive Thresholding.
   * Eliminates uneven lighting, phone shadows, and faded thermal ink.
   */
  buildAdaptiveThresholdUrl({ gray, w, h, pad }) {
    const stride = w + 1;
    const intImg = new Float64Array(stride * (h + 1));

    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const rowOff = (y + 1) * stride;
      const prevOff = y * stride;
      for (let x = 0; x < w; x++) {
        rowSum += gray[y * w + x];
        intImg[rowOff + x + 1] = intImg[prevOff + x + 1] + rowSum;
      }
    }

    const radius = Math.max(14, Math.floor(w / 28));
    const thresholdFactor = 0.12; // Pixel is ink if >= 12% darker than local neighborhood

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const out = ctx.createImageData(w, h);
    const d = out.data;

    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - radius);
      const y2 = Math.min(h - 1, y + radius);
      const isBorderY = y < pad || y >= h - pad;

      for (let x = 0; x < w; x++) {
        const j = (y * w + x) * 4;
        if (isBorderY || x < pad || x >= w - pad) {
          d[j] = d[j + 1] = d[j + 2] = 255;
          d[j + 3] = 255;
          continue;
        }

        const x1 = Math.max(0, x - radius);
        const x2 = Math.min(w - 1, x + radius);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          intImg[(y2 + 1) * stride + (x2 + 1)] -
          intImg[y1 * stride + (x2 + 1)] -
          intImg[(y2 + 1) * stride + x1] +
          intImg[y1 * stride + x1];

        const val = gray[y * w + x];
        const isInk = val < 215 && val * count < sum * (1 - thresholdFactor);
        const pxVal = isInk ? 0 : 255;
        d[j] = d[j + 1] = d[j + 2] = pxVal;
        d[j + 3] = 255;
      }
    }

    ctx.putImageData(out, 0, 0);
    return canvas.toDataURL("image/png");
  }

  /**
   * Optional Smart Vision AI pass (runs automatically when online & API key is saved in Profile).
   * Returns null cleanly on any error so local WASM OCR takes over seamlessly.
   */
  async tryVisionAIScan(colorJpegDataUrl) {
    if (
      typeof window === "undefined" ||
      !window.fundlyGemini ||
      !window.fundlyGemini.hasKey() ||
      navigator.onLine === false ||
      typeof GEMINI_API_BASE === "undefined"
    ) {
      return null;
    }

    const base64Data = colorJpegDataUrl.split(",")[1];
    if (!base64Data) return null;

    const allowedCats = typeof EXPENSE_CATEGORIES !== "undefined"
      ? EXPENSE_CATEGORIES
      : ["Food & Dining", "Transportation", "Bills", "Utilities", "Subscriptions", "Rent", "Education", "Tuition", "Shopping", "Entertainment", "Health", "Other"];

    const key = window.fundlyGemini.getKey();
    const models = [GEMINI_MODEL, ...(GEMINI_FALLBACK_MODELS || [])];
    const prompt =
      "Extract details from this Philippine or general receipt/e-receipt image. " +
      "Return ONLY valid JSON with keys: " +
      '{"title": string, "amount": number|null, "date": "YYYY-MM-DD"|null, "category": string, "rawText": string}. ' +
      "Rules: " +
      "1) 'amount' MUST be the final TOTAL AMOUNT PAID / GRAND TOTAL / AMOUNT DUE (never Cash Tendered, Change/Sukli, or Subtotal). " +
      "2) 'title' should be a clean concise merchant + meal/item label (e.g. 'Mang Inasal lunch', 'National Book Store', '7-Eleven snack', 'Meralco Electric Bill'). " +
      `3) 'category' MUST be exactly one of: ${allowedCats.join(", ")}. ` +
      "4) 'date' must be YYYY-MM-DD (if missing or unreadable, return null). " +
      "5) 'rawText' is a brief multi-line transcription of the key merchant, items, and total.";

    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 11000);
      try {
        const res = await fetch(`${GEMINI_API_BASE}/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: "image/jpeg", data: base64Data } }
                ]
              }
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 600,
              responseMimeType: "application/json"
            }
          })
        });
        clearTimeout(timer);

        if (!res.ok) {
          if ([429, 404, 500, 502, 503].includes(res.status)) continue;
          return null;
        }

        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => typeof p.text === "string" && !p.thought).map(p => p.text).join("").trim();
        if (!text) continue;

        const cleanJson = text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
        const parsed = JSON.parse(cleanJson);

        let validDate = DateUtils.getTodayDbDate();
        if (parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
          const days = ValidationUtils.calculateExactDaysUntil(parsed.date);
          if (days !== Number.MIN_SAFE_INTEGER && days <= 0 && days >= -1825) {
            validDate = parsed.date;
          }
        }

        const amountNum = Number(parsed.amount);
        const validAmount = Number.isFinite(amountNum) && amountNum > 0 && amountNum <= 10000000
          ? ValidationUtils.roundCurrency(amountNum)
          : null;

        const validCat = allowedCats.includes(parsed.category) ? parsed.category : null;

        return {
          title: (parsed.title || "Scanned Receipt").trim().slice(0, 60),
          amount: validAmount,
          date: validDate,
          category: validCat,
          rawText: (parsed.rawText || "").trim(),
          ocrConfidence: 97,
          engineLabel: "Smart Vision AI",
          previewUrl: colorJpegDataUrl
        };
      } catch (e) {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /**
   * Executes the full scanning pipeline: Vision AI (if online + key) -> 2-Pass Local WASM OCR fallback.
   */
  async scanImage(imageSource) {
    if (this.isBusy) return;
    this.isBusy = true;

    try {
      this.onStatus("Loading receipt image...", 8);
      const img = await this.loadImageElement(imageSource);
      const colorJpeg = this.buildColorJpeg(img);

      // 1. Try Smart Vision AI first when online with saved API key
      if (window.fundlyGemini && window.fundlyGemini.hasKey() && navigator.onLine !== false) {
        this.onStatus("Reading receipt with Smart Vision AI...", 40);
        const visionResult = await this.tryVisionAIScan(colorJpeg);
        if (visionResult && (visionResult.amount !== null || visionResult.title !== "Scanned Receipt")) {
          this.onStatus("Scan complete!", 100);
          this.onComplete(visionResult);
          return;
        }
        this.onStatus("Switching to On-Device WASM OCR...", 18);
      }

      // 2. Local On-Device 2-Pass WASM OCR
      this.onStatus("Enhancing receipt contrast & lighting...", 14);
      const prep = this.extractPreparedGrayscale(img);
      const pass1Url = this.buildNormalizedGrayscaleUrl(prep);
      const worker = await this.ensureWorker();

      this.onStatus("Pass 1: Scanning receipt via WASM...", 45);
      const res1 = await worker.recognize(pass1Url);
      const eval1 = this.evaluateOcrResult(res1?.data, pass1Url);

      let best = eval1;

      // Run Pass 2 (Bradley-Roth shadow-removal threshold) if Pass 1 missed the total or had low confidence
      if (eval1.parsed.amount === null || eval1.ocrConfidence < 68 || eval1.parsed.amountConfidence < 2) {
        this.onStatus("Pass 2: Removing shadows & sharpening faint ink...", 72);
        const pass2Url = this.buildAdaptiveThresholdUrl(prep);
        const res2 = await worker.recognize(pass2Url);
        const eval2 = this.evaluateOcrResult(res2?.data, pass2Url);

        if (eval2.score > eval1.score) {
          best = eval2;
        } else if (eval1.parsed.amount === null && eval2.parsed.amount !== null) {
          best = eval2;
        }
      }

      this.onStatus("Scan complete!", 100);
      this.onComplete({
        title: best.parsed.title,
        amount: best.parsed.amount,
        date: best.parsed.date,
        category: null,
        rawText: best.rawText,
        ocrConfidence: best.ocrConfidence,
        engineLabel: "WASM OCR",
        previewUrl: best.previewUrl
      });
    } catch (err) {
      this.onError(err?.message || "Receipt scan failed. Try holding the camera closer in brighter light.");
    } finally {
      this.isBusy = false;
    }
  }

  /**
   * Evaluates a single Tesseract pass by combining standard text lines with spatially reconstructed rows.
   */
  evaluateOcrResult(ocrData, previewUrl) {
    const rawText = (ocrData?.text || "").trim();
    const ocrConfidence = Math.round(ocrData?.confidence || 0);
    const spatialLines = this.reconstructSpatialLines(ocrData);
    const mergedText = spatialLines.length ? spatialLines.join("\n") : rawText;

    const parsed = this.parseReceiptText(mergedText, rawText);
    const score =
      (parsed.amount !== null ? 55 : 0) +
      parsed.amountConfidence * 15 +
      (parsed.title !== "Scanned Receipt" ? 15 : 0) +
      ocrConfidence * 0.4;

    return {
      parsed,
      rawText: mergedText || rawText,
      ocrConfidence,
      previewUrl,
      score
    };
  }

  /**
   * Rebuilds horizontal receipt rows from word bounding boxes so left-column labels
   * ("TOTAL DUE") and right-column amounts ("234.00") never get split onto different lines.
   */
  reconstructSpatialLines(ocrData) {
    const words = [];
    if (Array.isArray(ocrData?.words) && ocrData.words.length) {
      ocrData.words.forEach(w => words.push(w));
    } else if (Array.isArray(ocrData?.lines)) {
      ocrData.lines.forEach(line => {
        if (Array.isArray(line?.words)) line.words.forEach(w => words.push(w));
      });
    }

    const validWords = words.filter(w => {
      const txt = (w?.text || "").trim();
      const conf = typeof w?.confidence === "number" ? w.confidence : 50;
      return txt.length > 0 && conf >= 22 && w.bbox;
    });

    if (validWords.length < 2) return [];

    const heights = validWords
      .map(w => Math.max(6, (w.bbox.y1 || 0) - (w.bbox.y0 || 0)))
      .sort((a, b) => a - b);
    const medianH = heights[Math.floor(heights.length / 2)] || 18;
    const rowTolerance = Math.max(8, medianH * 0.62);

    validWords.sort((a, b) => {
      const ay = (a.bbox.y0 + a.bbox.y1) / 2;
      const by = (b.bbox.y0 + b.bbox.y1) / 2;
      return ay - by;
    });

    const rows = [];
    for (const w of validWords) {
      const yMid = (w.bbox.y0 + w.bbox.y1) / 2;
      let targetRow = null;
      for (let i = rows.length - 1; i >= 0; i--) {
        if (Math.abs(rows[i].yCenter - yMid) <= rowTolerance) {
          targetRow = rows[i];
          break;
        }
        if (yMid - rows[i].yCenter > rowTolerance * 2) break;
      }

      if (!targetRow) {
        rows.push({ yCenter: yMid, words: [w] });
      } else {
        targetRow.words.push(w);
        targetRow.yCenter =
          (targetRow.yCenter * (targetRow.words.length - 1) + yMid) / targetRow.words.length;
      }
    }

    return rows
      .sort((a, b) => a.yCenter - b.yCenter)
      .map(r =>
        r.words
          .sort((a, b) => a.bbox.x0 - b.bbox.x0)
          .map(w => w.text.trim())
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()
      )
      .filter(line => line.length >= 2);
  }

  /**
   * Parses Merchant/Title, Total Amount (with confidence level), and Date.
   */
  parseReceiptText(primaryText, fallbackRawText = "") {
    const combined = primaryText || fallbackRawText || "";
    const lines = combined
      .split(/\r?\n/)
      .map(l => l.replace(/\s+/g, " ").trim())
      .filter(l => l.length >= 2);

    const title = this.extractMerchantTitle(lines, `${primaryText}\n${fallbackRawText}`);
    const amountInfo = this.extractTotalAmount(lines, combined);
    const date = this.extractReceiptDate(`${primaryText}\n${fallbackRawText}`);

    return {
      title,
      amount: amountInfo.amount,
      amountConfidence: amountInfo.confidence, // 3=verified/explicit, 2=keyword, 1=heuristic, 0=none
      date
    };
  }

  /**
   * Repairs common OCR character confusions inside numeric price tokens.
   */
  extractPricesFromLine(line) {
    if (!line) return [];
    // Skip lines that look like dates, phone numbers, or TIN/serial IDs
    const scrubbed = line
      .replace(/\b\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, " ")
      .replace(/\b\d{2,4}[-/]\d{1,2}[-/]\d{2,4}\b/g, " ")
      .replace(/\b\d{3}-\d{3}-\d{3}(?:-\d{3,5})?\b/g, " "); // PH TIN format

    // Find candidate price chunks including OCR-corrupted digits like "234.0O", "1,250,00", "P185.00"
    const rawTokens = scrubbed.match(/(?:₱|php|ph|p|f|r|b)?\s*[\dOoQIl|S]{1,3}(?:[,.][\dOoQIl|S]{3})*[.,][\dOoQIl|S]{2}\b/gi) || [];
    const results = [];

    for (const tok of rawTokens) {
      let cleaned = tok
        .replace(/^(?:₱|php|ph|p|f|r|b)\s*/i, "")
        .replace(/[OoQq]/g, "0")
        .replace(/[Il|]/g, "1")
        .replace(/S/g, "5")
        .trim();

      // Convert trailing comma decimal (e.g. "234,00" or "1,250,50") to dot
      cleaned = cleaned.replace(/,(\d{2})$/, ".$1").replace(/,/g, "");

      if (/^\d+\.\d{2}$/.test(cleaned)) {
        const val = parseFloat(cleaned);
        if (Number.isFinite(val) && val > 0 && val <= 1000000) {
          results.push(ValidationUtils.roundCurrency(val));
        }
      }
    }

    // Also catch currency-prefixed whole numbers like "PHP 500" or "₱ 150"
    if (results.length === 0) {
      const wholeMatches = [...scrubbed.matchAll(/(?:₱|php)\s*(\d{1,3}(?:,\d{3})*|\d{2,6})(?!\d)/gi)];
      for (const m of wholeMatches) {
        const val = parseFloat(m[1].replace(/,/g, ""));
        if (Number.isFinite(val) && val > 0 && val <= 1000000) {
          results.push(ValidationUtils.roundCurrency(val));
        }
      }
    }

    return results;
  }

  extractTotalAmount(lines, rawText) {
    const strongTotalRe = /(grand\s*total|total\s*amount\s*due|amount\s*due|total\s*due|net\s*total|net\s*amount|total\s*payable|total\s*sales|total\s*php|amount\s*paid|total\s*paid|you\s*paid|total\s*price)/i;
    const genericTotalRe = /(\btotal\b|\bamt\s*due\b|\btot\b)/i;
    const excludeTotalRe = /(sub[\s-]*total|vatable|vat\s*exempt|vat\s*zero|vat\s*amt|vat\s*amount|12%|less\s*vat|discount|sc\s*disc|pwd|qty|items?\s*count|total\s*items|total\s*qty|points|balance)/i;
    const cashRe = /(\bcash\b|cash\s*tender|tendered|payment\s*cash|bayad|paid\s*cash)/i;
    const changeRe = /(\bchange\b|\bsukli\b)/i;

    let cashVal = null;
    let changeVal = null;
    const explicitCandidates = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const nums = this.extractPricesFromLine(line);
      const nextNums = i + 1 < lines.length ? this.extractPricesFromLine(lines[i + 1]) : [];
      const lineVal = nums.length ? nums[nums.length - 1] : (nextNums.length ? nextNums[nextNums.length - 1] : null);

      if (cashRe.test(line) && !strongTotalRe.test(line) && lineVal !== null) {
        cashVal = lineVal;
        continue;
      }
      if (changeRe.test(line) && lineVal !== null) {
        changeVal = lineVal;
        continue;
      }

      if (excludeTotalRe.test(line)) continue;

      if (strongTotalRe.test(line) && lineVal !== null) {
        explicitCandidates.push({ val: lineVal, weight: 3, lineIdx: i });
      } else if (genericTotalRe.test(line) && lineVal !== null) {
        explicitCandidates.push({ val: lineVal, weight: 2, lineIdx: i });
      }
    }

    // Mathematical cross-check for PH receipts: CASH - CHANGE = TOTAL
    const impliedTotal =
      cashVal !== null && changeVal !== null && cashVal >= changeVal
        ? ValidationUtils.roundCurrency(cashVal - changeVal)
        : null;

    if (impliedTotal !== null && impliedTotal > 0) {
      const verified = explicitCandidates.find(c => Math.abs(c.val - impliedTotal) <= 0.05);
      if (verified) return { amount: verified.val, confidence: 3 };
    }

    // Pick highest-weight explicit TOTAL candidate (preferring the lower one on the receipt)
    if (explicitCandidates.length > 0) {
      explicitCandidates.sort((a, b) => (b.weight !== a.weight ? b.weight - a.weight : b.lineIdx - a.lineIdx));
      return { amount: explicitCandidates[0].val, confidence: explicitCandidates[0].weight };
    }

    // If TOTAL line was smudged/unreadable, recover exact amount via CASH - CHANGE
    if (impliedTotal !== null && impliedTotal > 0) {
      return { amount: impliedTotal, confidence: 3 };
    }

    // Heuristic fallback: scan non-excluded, non-cash/change lines and pick the most plausible total
    const fallbackNums = [];
    for (const line of lines) {
      if (excludeTotalRe.test(line) || cashRe.test(line) || changeRe.test(line)) continue;
      if (/(tin|tel|min|sn|receipt|invoice|permit|accred|date|time)/i.test(line)) continue;
      fallbackNums.push(...this.extractPricesFromLine(line));
    }

    if (fallbackNums.length > 0) {
      return { amount: ValidationUtils.roundCurrency(Math.max(...fallbackNums)), confidence: 1 };
    }

    const lastResort = this.extractPricesFromLine(rawText || "");
    if (lastResort.length > 0) {
      return { amount: ValidationUtils.roundCurrency(Math.max(...lastResort)), confidence: 1 };
    }

    return { amount: null, confidence: 0 };
  }

  extractMerchantTitle(lines, rawText) {
    const lowerAll = (rawText || "").toLowerCase();

    const knownMerchants = [
      { pattern: /mang\s*inasal/i, label: "Mang Inasal" },
      { pattern: /jollibee/i, label: "Jollibee" },
      { pattern: /mcdonald|mcdo/i, label: "McDonald's" },
      { pattern: /chowking/i, label: "Chowking" },
      { pattern: /greenwich/i, label: "Greenwich" },
      { pattern: /\bkfc\b|kentucky\s*fried/i, label: "KFC" },
      { pattern: /burger\s*king/i, label: "Burger King" },
      { pattern: /7[\s-]*eleven|7[\s-]*11/i, label: "7-Eleven" },
      { pattern: /uncle\s*john|ministop/i, label: "Uncle John's" },
      { pattern: /alfamart/i, label: "Alfamart" },
      { pattern: /lawson/i, label: "Lawson" },
      { pattern: /national\s*book\s*store|\bnbs\b/i, label: "National Book Store" },
      { pattern: /pandayan/i, label: "Pandayan Bookshop" },
      { pattern: /mercury\s*drug/i, label: "Mercury Drug" },
      { pattern: /southstar\s*drug/i, label: "Southstar Drug" },
      { pattern: /watsons/i, label: "Watsons" },
      { pattern: /meralco|casur|canoreco/i, label: "Electric Utility Bill" },
      { pattern: /maynilad|manila\s*water|prime\s*water/i, label: "Water Utility Bill" },
      { pattern: /pldt|converge|globe\s*fiber|smart\s*bro/i, label: "Internet Fiber Bill" },
      { pattern: /starbucks|dunkin|tim\s*hortons|pickup\s*coffee|bo's\s*coffee/i, label: "Coffee Shop" },
      { pattern: /sm\s*supermarket|sm\s*hypermarket|savemore|robinsons|puregold|lcc\s*supermarket/i, label: "Grocery Purchase" },
      { pattern: /grabfood|grab\s*car|grab\s*express|\bgrab\b/i, label: "Grab" },
      { pattern: /foodpanda/i, label: "Foodpanda" },
      { pattern: /shopee/i, label: "Shopee" },
      { pattern: /lazada/i, label: "Lazada" },
      { pattern: /gcash/i, label: "GCash Payment" },
      { pattern: /\bmaya\b|paymaya/i, label: "Maya Payment" },
      { pattern: /canteen|cafeteria/i, label: "Campus Canteen" },
      { pattern: /photocopy|xerox|printing/i, label: "Printing & Photocopy" }
    ];

    for (const m of knownMerchants) {
      if (m.pattern.test(lowerAll)) {
        if (/lunch/i.test(lowerAll)) return `${m.label} lunch`;
        if (/dinner/i.test(lowerAll)) return `${m.label} dinner`;
        if (/breakfast/i.test(lowerAll)) return `${m.label} breakfast`;
        return m.label;
      }
    }

    const noiseRegex = /(vat\s*reg|tin[\s:#]|min[\s:#]|sn[\s:#]|pos\b|official\s*receipt|sales\s*invoice|cashier|date|time|tel[\s.:]|or\s*#|si\s*#|bir|permit|accred|thank\s*you|^\d+[\W\d]*$)/i;
    for (const line of lines.slice(0, 8)) {
      const cleaned = line.replace(/[^a-zA-Z0-9\s&'.-]/g, " ").replace(/\s+/g, " ").trim();
      if (cleaned.length >= 3 && /[a-zA-Z]{3,}/.test(cleaned) && !noiseRegex.test(cleaned)) {
        return cleaned.slice(0, 48);
      }
    }

    return "Scanned Receipt";
  }

  extractReceiptDate(rawText) {
    const text = rawText || "";
    const todayStr = DateUtils.getTodayDbDate();
    const candidates = [];

    const pushIfValid = (y, m, d) => {
      const yr = y < 100 ? 2000 + y : y;
      if (yr < 2020 || yr > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return;
      const iso = `${yr}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const daysUntil = ValidationUtils.calculateExactDaysUntil(iso);
      if (daysUntil !== Number.MIN_SAFE_INTEGER && daysUntil <= 0 && daysUntil >= -1825) {
        candidates.push({ iso, absDays: Math.abs(daysUntil) });
      }
    };

    // Pattern A: YYYY-MM-DD or YYYY/MM/DD
    for (const m of text.matchAll(/\b(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/g)) {
      pushIfValid(Number(m[1]), Number(m[2]), Number(m[3]));
    }

    // Pattern B: MM/DD/YYYY or DD/MM/YYYY (including 2-digit year)
    for (const m of text.matchAll(/\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|[12]\d|3[01])[-/.](20\d{2}|\d{2})\b/g)) {
      const a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
      if (a > 12) pushIfValid(y, b, a);      // Clearly DD/MM/YYYY
      else if (b > 12) pushIfValid(y, a, b); // Clearly MM/DD/YYYY
      else {
        pushIfValid(y, a, b); // Prefer PH MM/DD/YYYY
        pushIfValid(y, b, a);
      }
    }

    // Pattern C: Named months ("Nov 27, 2026" or "27 Nov 26")
    const monthNames = {
      jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
      jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
    };
    for (const m of text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(\d{1,2}),?\s*(20\d{2}|\d{2})\b/gi)) {
      pushIfValid(Number(m[3]), monthNames[m[1].slice(0, 3).toLowerCase()], Number(m[2]));
    }
    for (const m of text.matchAll(/\b(\d{1,2})[\s-]+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[\s,-]+(20\d{2}|\d{2})\b/gi)) {
      pushIfValid(Number(m[3]), monthNames[m[2].slice(0, 3).toLowerCase()], Number(m[1]));
    }

    if (candidates.length > 0) {
      // Pick valid date closest to today (avoids picking BIR accreditation dates from 2022)
      candidates.sort((a, b) => a.absDays - b.absDays);
      return candidates[0].iso;
    }

    return todayStr;
  }

  async startCamera(videoEl) {
    this.stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera access is not supported in this browser or requires HTTPS/localhost.");
    }
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });
    videoEl.srcObject = this.mediaStream;
    await videoEl.play();
  }

  captureCameraFrame(videoEl) {
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth || 1280;
    canvas.height = videoEl.videoHeight || 960;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    this.stopCamera();
    return canvas;
  }

  stopCamera() {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }
  }

  createSampleReceiptCanvas() {
    const samples = [
      {
        merchant: "MANG INASAL PH",
        branch: "NAGA CAMPUS BRANCH",
        items: [
          ["1x PM1 Pecho Unli Rice", "169.00"],
          ["1x Halo-Halo Small", "65.00"]
        ],
        total: "234.00",
        cash: "500.00",
        change: "266.00"
      },
      {
        merchant: "NATIONAL BOOK STORE",
        branch: "SCHOOL SUPPLIES DEPT",
        items: [
          ["2x Yellow Pad Paper", "76.00"],
          ["3x Black Ballpen 0.5", "45.00"],
          ["1x Lab Notebook", "64.00"]
        ],
        total: "185.00",
        cash: "200.00",
        change: "15.00"
      },
      {
        merchant: "7-ELEVEN CONVENIENCE",
        branch: "MERCEDES HIGHWAY",
        items: [
          ["1x Sisig Busog Meal", "49.00"],
          ["1x Bottled Water 500ml", "22.00"],
          ["1x Iced Coffee", "44.00"]
        ],
        total: "115.00",
        cash: "150.00",
        change: "35.00"
      }
    ];

    const pick = samples[Math.floor(Math.random() * samples.length)];
    const today = DateUtils.getTodayDbDate();

    const canvas = document.createElement("canvas");
    canvas.width = 620;
    canvas.height = 640;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FAF9F6";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#111827";
    ctx.font = "bold 30px 'Courier New', monospace";
    ctx.textAlign = "center";
    ctx.fillText(pick.merchant, canvas.width / 2, 62);

    ctx.font = "20px 'Courier New', monospace";
    ctx.fillText(pick.branch, canvas.width / 2, 96);
    ctx.fillText("OFFICIAL RECEIPT", canvas.width / 2, 126);

    ctx.textAlign = "left";
    ctx.font = "20px 'Courier New', monospace";
    ctx.fillText(`DATE: ${today}`, 44, 174);
    ctx.fillText("----------------------------------------", 44, 206);

    let y = 246;
    pick.items.forEach(([label, price]) => {
      ctx.textAlign = "left";
      ctx.fillText(label, 44, y);
      ctx.textAlign = "right";
      ctx.fillText(price, canvas.width - 44, y);
      y += 38;
    });

    ctx.textAlign = "left";
    ctx.fillText("----------------------------------------", 44, y + 8);

    ctx.font = "bold 28px 'Courier New', monospace";
    ctx.fillText("TOTAL DUE", 44, y + 54);
    ctx.textAlign = "right";
    ctx.fillText(`PHP ${pick.total}`, canvas.width - 44, y + 54);

    ctx.font = "20px 'Courier New', monospace";
    ctx.textAlign = "left";
    ctx.fillText("CASH", 44, y + 96);
    ctx.textAlign = "right";
    ctx.fillText(pick.cash, canvas.width - 44, y + 96);

    ctx.textAlign = "left";
    ctx.fillText("CHANGE", 44, y + 130);
    ctx.textAlign = "right";
    ctx.fillText(pick.change, canvas.width - 44, y + 130);

    ctx.textAlign = "center";
    ctx.font = "18px 'Courier New', monospace";
    ctx.fillText("THANK YOU FOR YOUR PURCHASE!", canvas.width / 2, y + 186);

    return canvas;
  }
}