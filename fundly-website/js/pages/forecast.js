// =====================================================================
// 7-DAY ML FORECAST & WHAT-IF SIMULATOR PAGE (forecast.html)
// =====================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (!FundlyShell.init({ activePage: "forecast" })) return;

  const db = window.fundlyDB;
  let forecastUseML = true;
  let whatIfScenario = null;

  const btnML = document.getElementById("btnForecastModeML");
  const btnRules = document.getElementById("btnForecastModeRules");
  const titleIn = document.getElementById("inputWhatIfTitle");
  const amountIn = document.getElementById("inputWhatIfAmount");
  const daySel = document.getElementById("selectWhatIfDay");
  const errEl = document.getElementById("errWhatIf");

  btnML.addEventListener("click", () => {
    forecastUseML = true;
    btnML.classList.add("active");
    btnRules.classList.remove("active");
    renderForecast();
  });

  btnRules.addEventListener("click", () => {
    forecastUseML = false;
    btnRules.classList.add("active");
    btnML.classList.remove("active");
    renderForecast();
  });

  function applyWhatIf() {
    errEl.textContent = "";
    const vAmt = ValidationUtils.validatePositiveAmount(amountIn.value);
    if (!vAmt.valid) {
      errEl.textContent = vAmt.error;
      amountIn.focus();
      return;
    }
    const title = (titleIn.value || "").trim() || "Purchase";
    whatIfScenario = { title: title.slice(0, 80), amount: vAmt.value, dayIndex: Number(daySel.value) || 0 };
    renderForecast();
  }

  document.getElementById("btnApplyWhatIf").addEventListener("click", applyWhatIf);
  [titleIn, amountIn].forEach(el =>
    el.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyWhatIf();
      }
    })
  );
  amountIn.addEventListener("input", () => { errEl.textContent = ""; });
  daySel.addEventListener("change", () => { if (whatIfScenario) applyWhatIf(); });

  document.getElementById("btnClearWhatIf").addEventListener("click", () => {
    whatIfScenario = null;
    errEl.textContent = "";
    renderForecast();
  });

  function renderWhatIf(summary, points) {
    const resultEl = document.getElementById("whatIfResult");
    const legend = document.getElementById("legendWhatIf");
    const btnClear = document.getElementById("btnClearWhatIf");

    if (!whatIfScenario) {
      resultEl.classList.add("hidden");
      legend.classList.add("hidden");
      btnClear.classList.add("hidden");
      return null;
    }

    const s = whatIfScenario;
    const whatIfPoints = points.map((v, idx) =>
      idx >= s.dayIndex + 1 ? ValidationUtils.roundCurrency(v - s.amount) : v
    );
    const newDay7 = whatIfPoints[whatIfPoints.length - 1];
    const newLow = Math.min(...whatIfPoints);
    const dayLabel = summary.dailyForecasts[s.dayIndex]?.dayLabel || "Today";
    const unpaidBills7 = db.getAllBills()
      .filter(b => !b.isPaid && ValidationUtils.calculateExactDaysUntil(b.dueDate) <= 7)
      .reduce((sum, b) => sum + b.amount, 0);

    let tone = "ok";
    let verdict = "Looks affordable. Your balance stays positive all week.";
    if (newLow < 0) {
      tone = "err";
      verdict = "Not affordable. Your balance would go negative this week.";
    } else if (s.amount > Math.max(0, summary.currentBalance - unpaidBills7)) {
      tone = "warn";
      verdict = "Tight. This would eat into money set aside for bills due this week.";
    } else if (newLow < summary.currentBalance * 0.15) {
      tone = "warn";
      verdict = "Possible, but your balance would get low this week.";
    }

    resultEl.className = `what-if-result ${tone}`;
    resultEl.innerHTML = `${icon(tone === "ok" ? "circle-check" : tone === "warn" ? "triangle-alert" : "circle-alert", 20)}<div class="what-if-result-text"></div>`;
    const textBox = resultEl.querySelector(".what-if-result-text");
    const strong = document.createElement("strong");
    strong.textContent = verdict;
    const detail = document.createElement("span");
    detail.textContent =
      `${s.title} (${DateUtils.formatCurrency(s.amount)}, ${dayLabel}): Day 7 balance ` +
      `${DateUtils.formatCurrency(summary.day7Balance)} → ${DateUtils.formatCurrency(newDay7)}. ` +
      `Lowest point ${DateUtils.formatCurrency(newLow)}.`;
    textBox.append(strong, detail);

    legend.classList.remove("hidden");
    btnClear.classList.remove("hidden");
    return whatIfPoints;
  }

  function renderForecast() {
    const currentBalance = db.getAvailableBalance();
    const monthlyIncome = db.getUserProfile()?.monthlyIncome || 0;
    const allow = db.getAllowanceProfile();
    const remBudget = Math.max(0, db.getTotalBudgetLimit() - db.getTotalBudgetSpent());

    const summary = MLForecastEngine.calculate7DayForecast({
      currentBalance,
      allBills: db.getAllBills(),
      transactions: db.getAllTransactions(),
      monthlyIncome,
      allowanceProfile: allow,
      remainingMonthlyBudget: remBudget,
      useMLHabits: forecastUseML
    });

    document.getElementById("forecastCurrentBalance").textContent = DateUtils.formatCurrency(summary.currentBalance);
    document.getElementById("forecastProjectedDay7").textContent = DateUtils.formatCurrency(summary.day7Balance);
    document.getElementById("forecastLowLabel").textContent = `Low: ${DateUtils.formatCurrency(summary.lowBalance)}`;
    document.getElementById("forecastHighLabel").textContent = `High: ${DateUtils.formatCurrency(summary.highBalance)}`;

    document.getElementById("mlForecastConfidence").textContent = summary.habits.confidence;
    document.getElementById("mlForecastExplanation").textContent = forecastUseML
      ? `Learned from your transaction history: ~${DateUtils.formatCurrency(summary.habits.weekdayBurn)}/weekday and ~${DateUtils.formatCurrency(summary.habits.weekendBurn)}/weekend, combined with unpaid bills and your ${allow.frequency.toLowerCase()} allowance (next: ${DateUtils.formatDisplayDate(allow.nextDate)}).`
      : `Rule-based mode: projecting fixed unpaid bills and your scheduled ${allow.frequency.toLowerCase()} allowance (next: ${DateUtils.formatDisplayDate(allow.nextDate)}) without habitual daily burn.`;

    const points = [summary.currentBalance, ...summary.dailyForecasts.map(d => d.projectedBalance)];
    const labels = ["Now", ...summary.dailyForecasts.map(d => d.shortLabel)];
    const whatIfPoints = renderWhatIf(summary, points);
    MLForecastEngine.renderChart(document.getElementById("forecastChartView"), points, labels, whatIfPoints);

    const listContainer = document.getElementById("containerDailyBreakdown");
    listContainer.innerHTML = "";
    summary.dailyForecasts.forEach(day => {
      const row = document.createElement("div");
      row.className = "list-row";
      const dayIcon = day.iconType === "income" ? icon("arrow-down-left", 20) : icon("calendar", 20);
      const tint = day.iconType === "income" ? "tint-green" : day.iconType === "weekend" ? "tint-violet" : "tint-blue";
      const netStr =
        day.netDailyChange > 0
          ? `+${DateUtils.formatCurrency(day.netDailyChange)}`
          : day.netDailyChange < 0
          ? DateUtils.formatCurrency(day.netDailyChange)
          : "₱0";
      const netClass = day.netDailyChange > 0 ? "income-text" : day.netDailyChange < 0 ? "expense-text" : "muted-sm";

      row.innerHTML = `
        <div class="list-icon ${tint}">${dayIcon}</div>
        <div class="list-details">
          <div class="list-title">${day.dayLabel}</div>
          <div class="list-sub">${day.description}</div>
        </div>
        <div style="text-align: right;">
          <div class="list-amount">${DateUtils.formatCurrency(day.projectedBalance)}</div>
          <div class="${netClass} num" style="font-size: 12px; font-weight: 600;">${netStr}</div>
        </div>
      `;
      listContainer.appendChild(row);
    });

    document.getElementById("forecastTotalProjectedExpenses").textContent = DateUtils.formatCurrency(summary.totalProjectedExpenses);
    document.getElementById("forecastTotalExpectedIncome").textContent = DateUtils.formatCurrency(summary.totalExpectedIncome);
    const netEl = document.getElementById("forecastNetChange");
    netEl.textContent =
      summary.netChange > 0 ? `+${DateUtils.formatCurrency(summary.netChange)}` : DateUtils.formatCurrency(summary.netChange);
    netEl.className = summary.netChange >= 0 ? "income-text" : "expense-text";
  }

  window.addEventListener("fundly:data-changed", renderForecast);
  window.addEventListener("resize", renderForecast);
  renderForecast();
});