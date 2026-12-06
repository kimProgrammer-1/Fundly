// =====================================================================
// ON-DEVICE ML EXPENSE CATEGORIZER (Trigram Fuzzy + Naive Bayes + Anomaly)
// =====================================================================
class OnDeviceMLCategorizer {
  constructor() {
    this.storageKey = "fundly_ml_custom_weights_v2";
    this.seedCorpus = {
      "Food & Dining": [
        "canteen", "lunch", "dinner", "breakfast", "snack", "merienda", "mang inasal",
        "jollibee", "mcdo", "mcdonalds", "chowking", "kfc", "karinderya", "silog",
        "tapsilog", "coffee", "milk tea", "milktea", "cafe", "water", "rice", "ulam", "food",
        "burger", "pizza", "bakery", "pandesal", "siomai", "shawarma", "grocery", "7-eleven",
        "turon", "fishball", "kwek-kwek", "pastil", "chickenjoy", "starbucks", "ramen", "halo-halo"
      ],
      "Transportation": [
        "jeep", "jeepney", "fare", "pamasahe", "tricycle", "trike", "bus", "uv express",
        "lrt", "mrt", "grab", "angkas", "joyride", "moveit", "gas", "fuel", "parking",
        "commute", "terminal", "pedicab", "train", "beep card", "shuttle"
      ],
      "Education": [
        "photocopy", "xerox", "print", "printing", "module", "book", "notebook", "pen",
        "ballpen", "yellow pad", "index card", "lab fee", "laboratory", "thesis", "binding",
        "school supplies", "national book store", "national bookstore", "art materials",
        "folder", "envelope", "uniform", "calculator", "handout"
      ],
      "Tuition": [
        "tuition", "enrollment", "semestral", "matriculation", "misc fee", "registrar", "exam permit"
      ],
      "Utilities": [
        "meralco", "electricity", "power", "water bill", "maynilad", "manila water", "pldt",
        "globe", "smart", "converge", "wifi", "internet", "load", "data promo", "gomo", "dito", "fiber"
      ],
      "Subscriptions": [
        "netflix", "spotify", "youtube premium", "canva", "chatgpt", "icloud", "disney",
        "amazon prime", "apple music", "grammarly", "subscription", "monthly plan"
      ],
      "Rent": [
        "dorm", "dormitory", "boarding house", "bedspace", "apartment", "rent", "landlord"
      ],
      "Shopping": [
        "shopee", "lazada", "tiktok shop", "uniqlo", "clothes", "shirt", "shoes", "bag",
        "mouse", "keyboard", "earphones", "headset", "charger", "gadget", "mall", "watsons"
      ],
      "Entertainment": [
        "cinema", "movie", "concert", "valorant", "steam", "mlbb", "genshin", "karaoke",
        "timezone", "bowling", "arcade", "outing", "hangout"
      ],
      "Health": [
        "medicine", "mercury drug", "vitamins", "paracetamol", "biogesic", "clinic", "dental",
        "checkup", "hospital", "pharmacy", "mask", "alcohol"
      ],
      "Bills": [
        "bill", "installment", "spaylater", "ggives", "loan", "dues"
      ],
      "Allowance": [
        "allowance", "baon", "stipend", "parents", "weekly allowance", "monthly allowance"
      ],
      "Part-time": [
        "part-time", "shift", "freelance", "commission", "barista", "va", "student assistant", "wage"
      ],
      "Tutorial fee": [
        "tutorial", "tutor", "tutoring", "math tutor", "english tutor", "review session"
      ],
      "Scholarship": [
        "scholarship", "ched", "dost", "dean lister", "grant", "financial aid"
      ],
      "Gift": [
        "gift", "birthday", "aguinaldo", "prize", "reward", "cash gift"
      ]
    };

    this.userLearnedTokens = this.loadUserWeights();
  }

  loadUserWeights() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  saveUserWeights() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.userLearnedTokens));
    } catch (e) {}
  }

  getLearnedTokenCount() {
    return Object.keys(this.userLearnedTokens).length;
  }

  tokenize(text) {
    const clean = (text || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").trim();
    if (!clean) return [];
    const words = clean.split(/\s+/).filter(Boolean);
    const bigrams = [];
    for (let i = 0; i < words.length - 1; i++) {
      bigrams.push(`${words[i]} ${words[i + 1]}`);
    }
    return [...bigrams, ...words];
  }

  getCharTrigrams(str) {
    const s = `  ${(str || "").toLowerCase().trim()}  `;
    const trigrams = new Set();
    for (let i = 0; i <= s.length - 3; i++) {
      trigrams.add(s.slice(i, i + 3));
    }
    return trigrams;
  }

  diceSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 4 || b.length < 4) return 0;
    const triA = this.getCharTrigrams(a);
    const triB = this.getCharTrigrams(b);
    let overlap = 0;
    triA.forEach(t => { if (triB.has(t)) overlap++; });
    return (2 * overlap) / (triA.size + triB.size);
  }

  predict(description, type = "EXPENSE") {
    const allowedCategories = type === "INCOME" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const cleanDesc = (description || "").toLowerCase().trim();
    const tokens = this.tokenize(cleanDesc);
    if (tokens.length === 0) {
      return { category: allowedCategories[0], confidence: 0, matchedTerm: null, isFuzzy: false, top3: [] };
    }

    const scores = {};
    allowedCategories.forEach(cat => { scores[cat] = 0.15; });
    let topMatchedTerm = null;
    let usedFuzzy = false;

    for (const cat of allowedCategories) {
      const keywords = this.seedCorpus[cat] || [];
      for (const kw of keywords) {
        if (cleanDesc.includes(kw)) {
          scores[cat] += kw.includes(" ") ? 5.0 : 3.2;
          if (!topMatchedTerm || kw.length > topMatchedTerm.length) {
            topMatchedTerm = kw;
          }
        } else {
          for (const word of tokens) {
            if (word.length >= 4 && !word.includes(" ")) {
              const sim = this.diceSimilarity(word, kw);
              if (sim >= 0.62) {
                scores[cat] += sim * 2.8;
                if (!topMatchedTerm) {
                  topMatchedTerm = `${word} ≈ ${kw}`;
                  usedFuzzy = true;
                }
              }
            }
          }
        }
      }
    }

    for (const token of tokens) {
      if (this.userLearnedTokens[token]) {
        for (const [cat, weight] of Object.entries(this.userLearnedTokens[token])) {
          if (scores[cat] !== undefined) {
            scores[cat] += Math.min(8.0, weight * 3.8);
            if (!topMatchedTerm) topMatchedTerm = `${token} (learned)`;
          }
        }
      }
    }

    const ranked = Object.entries(scores)
      .map(([category, score]) => ({ category, score }))
      .sort((a, b) => b.score - a.score);

    if (ranked[0].score <= 0.2) {
      return { category: null, confidence: 0, matchedTerm: null, isFuzzy: false, top3: [] };
    }

    const expScores = ranked.slice(0, 4).map(r => Math.exp(Math.min(10, r.score * 0.65)));
    const sumExp = expScores.reduce((a, b) => a + b, 0);
    const top3 = ranked.slice(0, 3).map((r, i) => ({
      category: r.category,
      probability: Math.min(98, Math.max(4, Math.round((expScores[i] / sumExp) * 100)))
    }));

    return {
      category: top3[0].category,
      confidence: top3[0].probability,
      matchedTerm: topMatchedTerm,
      isFuzzy: usedFuzzy,
      top3
    };
  }

  checkPriceAnomaly(amount, category, transactions) {
    if (!amount || amount <= 0 || !category || !transactions) return null;
    const catTx = transactions.filter(
      t => t.type === "EXPENSE" && t.category.toLowerCase() === category.toLowerCase()
    );
    if (catTx.length < 2) return null;
    const avg = catTx.reduce((s, t) => s + t.amount, 0) / catTx.length;
    if (avg > 0 && amount >= avg * 2.2 && amount - avg >= 100) {
      return `Unusual amount: ${DateUtils.formatCurrency(amount)} is ~${(amount / avg).toFixed(1)}x higher than your usual ${category} average (${DateUtils.formatCurrency(avg)}).`;
    }
    return null;
  }

  learn(description, chosenCategory) {
    const tokens = this.tokenize(description);
    if (!tokens.length || !chosenCategory) return;
    tokens.forEach(tk => {
      if (tk.length < 3) return;
      if (!this.userLearnedTokens[tk]) this.userLearnedTokens[tk] = {};
      this.userLearnedTokens[tk][chosenCategory] = (this.userLearnedTokens[tk][chosenCategory] || 0) + 1;
    });
    this.saveUserWeights();
  }
}

window.fundlyML = new OnDeviceMLCategorizer();