/**
 * Analytics View Controller (v5.0 - Granular Skill & Weakness Diagnostics)
 * =========================================================================
 * Multi-dimensional mapping of accuracy (%) and solve speed (s vs College Board benchmarks)
 * across subjects (Math only, Reading & Writing only, or All), domains, and all 30 skills.
 * Identifies cognitive bottlenecks, time drains, rushed guessing traps, and generates
 * 1-click targeted drills. Zero placeholders.
 */

const analyticsState = {
  section: "All",
  domain: "All",
  skill: "All",
  status: "All",
  search: "",
  sortBy: "weakness_first",
  datePreset: "all",
  startDate: null,
  endDate: null,
  trendSection: "All",
  cachedTrends: [],
  cachedSkills: [],
  cachedWeaknesses: [],
  searchDebounceTimer: null,
};

let radarChart = null;
let speedBenchmarkChart = null;
let calibrationChart = null;
let dailyAccuracyChart = null;
let dailySpeedChart = null;
let dailyVolumeChart = null;

// ============================================================================
// CORE DASHBOARD LOADER
// ============================================================================
async function loadAnalyticsDashboard() {
  try {
    // 1. Fetch deep skill-level metrics & general summary with active filters & date window
    const skillParams = new URLSearchParams({
      section: analyticsState.section,
      domain: analyticsState.domain,
      skill: analyticsState.skill,
      status: analyticsState.status,
    });
    if (analyticsState.startDate) skillParams.set("start_date", analyticsState.startDate);
    if (analyticsState.endDate) skillParams.set("end_date", analyticsState.endDate);

    const generalParams = new URLSearchParams({
      section: analyticsState.section,
    });
    if (analyticsState.startDate) generalParams.set("start_date", analyticsState.startDate);
    if (analyticsState.endDate) generalParams.set("end_date", analyticsState.endDate);

    const [skillsRes, generalRes] = await Promise.all([
      fetch(`/api/analytics/skills?${skillParams.toString()}`),
      fetch(`/api/analytics?${generalParams.toString()}`),
    ]);

    const skillsData = await skillsRes.json();
    const generalData = await generalRes.json();

    analyticsState.cachedSkills = skillsData.skills || [];
    analyticsState.cachedWeaknesses = skillsData.weaknesses || [];

    // 2. Populate Dropdowns (Domain & Skill)
    populateAnalyticsDropdowns(skillsData.domains || []);

    // 3. Render Reactive Top Metric Cards
    renderScopeSummaryCards(skillsData.summary, generalData);

    // 4. Render Identified Weaknesses Section
    renderWeaknessCards(analyticsState.cachedWeaknesses);

    // 5. Render Skill & Subskill Matrix Table
    renderSkillsTable(analyticsState.cachedSkills);

    // 6. Render Charts (Radar, Speed vs Benchmark, Metacognitive Calibration)
    renderDomainRadarChart(generalData.domains || []);
    renderSpeedBenchmarkChart(analyticsState.cachedSkills);
    renderCalibrationChart(generalData.confidence_calibration || {});

    // 7. Render Day-by-Day Performance Trajectory & Output Charts
    if (analyticsState.trendSection && analyticsState.trendSection !== "All" && analyticsState.trendSection !== analyticsState.section) {
      // Re-fetch trends matching selected trend section
      const trendParams = new URLSearchParams({ section: analyticsState.trendSection });
      if (analyticsState.startDate) trendParams.set("start_date", analyticsState.startDate);
      if (analyticsState.endDate) trendParams.set("end_date", analyticsState.endDate);
      fetch(`/api/analytics/trends?${trendParams.toString()}`)
        .then((r) => r.json())
        .then((tData) => {
          analyticsState.cachedTrends = tData.daily_trends || [];
          renderDailyTrends(analyticsState.cachedTrends);
        })
        .catch(() => {
          analyticsState.cachedTrends = generalData.daily_trends || [];
          renderDailyTrends(analyticsState.cachedTrends);
        });
    } else {
      analyticsState.cachedTrends = generalData.daily_trends || [];
      renderDailyTrends(analyticsState.cachedTrends);
    }

    // 8. Load Focus Next Progress Bars & Recent History
    await loadFocusBars();
    await loadRecentHistory();

    // 9. Render Dalil AI Mistake Diagnostics Matrix
    await loadMistakeDiagnosticsAnalytics();
  } catch (err) {
    console.error("Failed to load analytics dashboard:", err);
  }
}

// ============================================================================
// DATE PERIOD FILTERING & PRESETS
// ============================================================================
function formatLocalDate(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function setDatePreset(preset) {
  analyticsState.datePreset = preset;
  const now = new Date();
  const todayStr = formatLocalDate(now);
  const customContainer = document.getElementById("analytics-custom-date-container");
  const activeLabel = document.getElementById("analytics-active-date-label");

  if (preset === "all") {
    analyticsState.startDate = null;
    analyticsState.endDate = null;
    if (activeLabel) activeLabel.textContent = "📅 All Historical Practice";
    if (customContainer) customContainer.classList.add("hidden");
  } else if (preset === "today") {
    analyticsState.startDate = todayStr;
    analyticsState.endDate = todayStr;
    if (activeLabel) activeLabel.textContent = `📅 Today (${todayStr})`;
    if (customContainer) customContainer.classList.add("hidden");
  } else if (preset === "7d") {
    const past = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    analyticsState.startDate = formatLocalDate(past);
    analyticsState.endDate = todayStr;
    if (activeLabel) activeLabel.textContent = `📅 Last 7 Days (${analyticsState.startDate} → ${analyticsState.endDate})`;
    if (customContainer) customContainer.classList.add("hidden");
  } else if (preset === "14d") {
    const past = new Date(now.getTime() - 13 * 24 * 60 * 60 * 1000);
    analyticsState.startDate = formatLocalDate(past);
    analyticsState.endDate = todayStr;
    if (activeLabel) activeLabel.textContent = `📅 Last 14 Days (${analyticsState.startDate} → ${analyticsState.endDate})`;
    if (customContainer) customContainer.classList.add("hidden");
  } else if (preset === "30d") {
    const past = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    analyticsState.startDate = formatLocalDate(past);
    analyticsState.endDate = todayStr;
    if (activeLabel) activeLabel.textContent = `📅 Last 30 Days (${analyticsState.startDate} → ${analyticsState.endDate})`;
    if (customContainer) customContainer.classList.add("hidden");
  } else if (preset === "custom") {
    if (customContainer) customContainer.classList.remove("hidden");
    const startInput = document.getElementById("analytics-start-date");
    const endInput = document.getElementById("analytics-end-date");
    if (startInput && !startInput.value) {
      const past = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      startInput.value = formatLocalDate(past);
    }
    if (endInput && !endInput.value) {
      endInput.value = todayStr;
    }
    updateDatePresetButtons(preset);
    return; // Wait for user to click Apply Date Filter
  }

  updateDatePresetButtons(preset);
  loadAnalyticsDashboard();
}

function applyCustomDateRange() {
  const startInput = document.getElementById("analytics-start-date");
  const endInput = document.getElementById("analytics-end-date");
  const activeLabel = document.getElementById("analytics-active-date-label");

  if (!startInput || !endInput) return;
  const startVal = startInput.value;
  const endVal = endInput.value;

  if (!startVal && !endVal) {
    setDatePreset("all");
    return;
  }

  if (startVal && endVal && startVal > endVal) {
    alert("Start date cannot be after end date.");
    return;
  }

  analyticsState.startDate = startVal || null;
  analyticsState.endDate = endVal || null;
  analyticsState.datePreset = "custom";

  if (activeLabel) {
    if (startVal && endVal) {
      activeLabel.textContent = `📅 Custom: ${startVal} → ${endVal}`;
    } else if (startVal) {
      activeLabel.textContent = `📅 Since ${startVal}`;
    } else {
      activeLabel.textContent = `📅 Until ${endVal}`;
    }
  }

  updateDatePresetButtons("custom");
  loadAnalyticsDashboard();
}

function updateDatePresetButtons(activePreset) {
  document.querySelectorAll(".analytics-date-preset-btn").forEach((btn) => {
    const isCurrent = btn.dataset.dpreset === activePreset;
    btn.className = isCurrent
      ? "analytics-date-preset-btn px-3 py-1.5 rounded-lg text-xs font-black transition-all bg-slate-900 text-white shadow-xs"
      : "analytics-date-preset-btn px-3 py-1.5 rounded-lg text-xs font-black transition-all text-slate-700 hover:text-slate-900 hover:bg-slate-100";
  });
}

async function setTrendSection(sec) {
  analyticsState.trendSection = sec;
  document.querySelectorAll(".trend-sec-btn").forEach((btn) => {
    const isCurrent = btn.dataset.tsec === sec;
    btn.className = isCurrent
      ? "trend-sec-btn px-3 py-1 rounded-lg text-xs font-black transition-all bg-slate-900 text-white shadow-xs"
      : "trend-sec-btn px-3 py-1 rounded-lg text-xs font-black transition-all text-slate-700 hover:text-slate-900";
  });

  try {
    const params = new URLSearchParams();
    if (sec && sec !== "All") params.set("section", sec);
    if (analyticsState.startDate) params.set("start_date", analyticsState.startDate);
    if (analyticsState.endDate) params.set("end_date", analyticsState.endDate);
    const res = await fetch(`/api/analytics/trends?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      analyticsState.cachedTrends = data.daily_trends || [];
      renderDailyTrends(analyticsState.cachedTrends);
    }
  } catch (err) {
    console.error("Failed to load trend section data:", err);
  }
}

// ============================================================================
// FILTER CONTROLS & DROPDOWNS
// ============================================================================
function setAnalyticsSection(sec) {
  analyticsState.section = sec;
  analyticsState.domain = "All";
  analyticsState.skill = "All";

  // Update button active classes
  document.querySelectorAll(".analytics-sec-btn").forEach((btn) => {
    const isCurrent = btn.dataset.asec === sec;
    btn.className = isCurrent
      ? "analytics-sec-btn px-4 py-1.5 rounded-lg text-xs font-black transition-all bg-slate-900 text-white shadow-xs"
      : "analytics-sec-btn px-4 py-1.5 rounded-lg text-xs font-black transition-all text-slate-700 hover:text-slate-900";
  });

  loadAnalyticsDashboard();
}

function populateAnalyticsDropdowns(availableDomains) {
  const domSelect = document.getElementById("analytics-domain-select");
  const sklSelect = document.getElementById("analytics-skill-select");

  if (domSelect) {
    const currentDom = analyticsState.domain;
    let optHtml = `<option value="All">All Domains (${availableDomains.length})</option>`;
    availableDomains.forEach((d) => {
      const sel = d === currentDom ? "selected" : "";
      optHtml += `<option value="${d}" ${sel}>${d}</option>`;
    });
    domSelect.innerHTML = optHtml;
  }

  if (sklSelect) {
    const currentSkl = analyticsState.skill;
    // Extract unique skills from current cache
    const uniqueSkills = [...new Set(analyticsState.cachedSkills.map((s) => s.skill))].sort();
    let sklHtml = `<option value="All">All Skills (${uniqueSkills.length})</option>`;
    uniqueSkills.forEach((s) => {
      const sel = s === currentSkl ? "selected" : "";
      sklHtml += `<option value="${s}" ${sel}>${s}</option>`;
    });
    sklSelect.innerHTML = sklHtml;
  }
}

function onAnalyticsDomainChange() {
  const domSelect = document.getElementById("analytics-domain-select");
  if (domSelect) {
    analyticsState.domain = domSelect.value;
    analyticsState.skill = "All"; // reset skill when domain changes
    loadAnalyticsDashboard();
  }
}

function applyAnalyticsFilters() {
  const sklSelect = document.getElementById("analytics-skill-select");
  const statSelect = document.getElementById("analytics-status-select");

  if (sklSelect) analyticsState.skill = sklSelect.value;
  if (statSelect) analyticsState.status = statSelect.value;

  updateWeaknessToggleBtnState();
  loadAnalyticsDashboard();
}

function toggleAnalyticsWeaknessFilter() {
  analyticsState.status = analyticsState.status === "weakness" ? "All" : "weakness";
  const statSelect = document.getElementById("analytics-status-select");
  if (statSelect) statSelect.value = analyticsState.status;

  updateWeaknessToggleBtnState();
  loadAnalyticsDashboard();
}

function updateWeaknessToggleBtnState() {
  const btn = document.getElementById("analytics-weakness-toggle-btn");
  if (!btn) return;
  if (analyticsState.status === "weakness") {
    btn.className = "px-3.5 py-1.5 border-2 border-rose-600 rounded-xl text-xs font-black bg-rose-600 text-white shadow-[2px_2px_0px_#0f172a] transition-all flex items-center space-x-1.5";
  } else {
    btn.className = "px-3.5 py-1.5 border-2 border-slate-900 rounded-xl text-xs font-black bg-white hover:bg-rose-50 text-slate-800 shadow-[2px_2px_0px_#0f172a] transition-all flex items-center space-x-1.5";
  }
}

function resetAnalyticsFilters() {
  analyticsState.section = "All";
  analyticsState.domain = "All";
  analyticsState.skill = "All";
  analyticsState.status = "All";
  analyticsState.search = "";
  analyticsState.sortBy = "weakness_first";
  analyticsState.datePreset = "all";
  analyticsState.startDate = null;
  analyticsState.endDate = null;
  analyticsState.trendSection = "All";

  const searchInput = document.getElementById("analytics-skill-search");
  if (searchInput) searchInput.value = "";

  const statSelect = document.getElementById("analytics-status-select");
  if (statSelect) statSelect.value = "All";

  const sortSelect = document.getElementById("analytics-sort-select");
  if (sortSelect) sortSelect.value = "weakness_first";

  const activeLabel = document.getElementById("analytics-active-date-label");
  if (activeLabel) activeLabel.textContent = "📅 All Historical Practice";

  const customContainer = document.getElementById("analytics-custom-date-container");
  if (customContainer) customContainer.classList.add("hidden");

  updateWeaknessToggleBtnState();
  updateDatePresetButtons("all");

  // Reset section pills
  document.querySelectorAll(".analytics-sec-btn").forEach((btn) => {
    const isAll = btn.dataset.asec === "All";
    btn.className = isAll
      ? "analytics-sec-btn px-4 py-1.5 rounded-lg text-xs font-black transition-all bg-slate-900 text-white shadow-xs"
      : "analytics-sec-btn px-4 py-1.5 rounded-lg text-xs font-black transition-all text-slate-700 hover:text-slate-900";
  });

  // Reset trend section pills
  document.querySelectorAll(".trend-sec-btn").forEach((btn) => {
    const isAll = btn.dataset.tsec === "All";
    btn.className = isAll
      ? "trend-sec-btn px-3 py-1 rounded-lg text-xs font-black transition-all bg-slate-900 text-white shadow-xs"
      : "trend-sec-btn px-3 py-1 rounded-lg text-xs font-black transition-all text-slate-700 hover:text-slate-900";
  });

  loadAnalyticsDashboard();
}

function debounceAnalyticsSearch() {
  clearTimeout(analyticsState.searchDebounceTimer);
  analyticsState.searchDebounceTimer = setTimeout(() => {
    const input = document.getElementById("analytics-skill-search");
    analyticsState.search = input ? input.value.trim().toLowerCase() : "";
    renderSkillsTable(analyticsState.cachedSkills);
  }, 200);
}

function onAnalyticsSortChange() {
  const sel = document.getElementById("analytics-sort-select");
  if (sel) {
    analyticsState.sortBy = sel.value;
    renderSkillsTable(analyticsState.cachedSkills);
  }
}

// ============================================================================
// 1. REACTIVE TOP METRIC CARDS
// ============================================================================
function renderScopeSummaryCards(summary, general) {
  if (!summary) return;

  const accEl = document.getElementById("analytics-accuracy");
  const attEl = document.getElementById("analytics-attempts-count");
  const accBar = document.getElementById("analytics-acc-bar");
  const accBadge = document.getElementById("analytics-acc-badge");

  const speedEl = document.getElementById("analytics-avg-speed");
  const speedDeltaEl = document.getElementById("analytics-speed-delta");
  const speedSubEl = document.getElementById("analytics-speed-sub");
  const speedBar = document.getElementById("analytics-speed-bar");
  const speedPill = document.getElementById("analytics-speed-pill");

  const covStatEl = document.getElementById("analytics-coverage-stat");
  const covSubEl = document.getElementById("analytics-coverage-sub");
  const covBar = document.getElementById("analytics-coverage-bar");

  const weakCountEl = document.getElementById("analytics-weakness-count");
  const weakSubEl = document.getElementById("analytics-weakness-sub");
  const weakBar = document.getElementById("analytics-weakness-bar");

  // --- Accuracy ---
  if (accEl) {
    accEl.textContent = summary.accuracy !== null ? `${summary.accuracy}%` : "--";
    accEl.className = summary.accuracy !== null
      ? (summary.accuracy >= 80 ? "text-3xl font-black text-emerald-600 font-mono" : summary.accuracy >= 60 ? "text-3xl font-black text-amber-600 font-mono" : "text-3xl font-black text-rose-600 font-mono")
      : "text-3xl font-black text-slate-400 font-mono";
  }
  if (attEl) {
    attEl.textContent = `${summary.total_attempts} attempts (${summary.total_correct} correct).`;
  }
  if (accBar) {
    accBar.style.width = `${summary.accuracy || 0}%`;
    accBar.className = summary.accuracy >= 80 ? "h-1.5 bg-emerald-500 rounded-full" : (summary.accuracy >= 60 ? "h-1.5 bg-amber-500 rounded-full" : "h-1.5 bg-rose-500 rounded-full");
  }
  if (accBadge) {
    accBadge.textContent = summary.accuracy >= 80 ? "✓ Mastered" : (summary.accuracy !== null ? "Needs Reps" : "Target: ≥80%");
    accBadge.className = summary.accuracy >= 80 ? "px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800" : "px-2 py-0.5 rounded text-[10px] font-black bg-slate-100 text-slate-700";
  }

  // --- Speed vs Benchmark ---
  const target = summary.target_speed || 71.0;
  if (speedEl) {
    speedEl.textContent = summary.avg_speed !== null ? `${summary.avg_speed}s` : "--";
  }
  if (speedDeltaEl) {
    if (summary.avg_speed !== null) {
      const delta = Math.round((summary.avg_speed - target) * 10) / 10;
      if (delta <= 0) {
        speedDeltaEl.textContent = `${delta}s`;
        speedDeltaEl.className = "text-xs font-black text-emerald-600";
      } else {
        speedDeltaEl.textContent = `+${delta}s`;
        speedDeltaEl.className = delta > 15 ? "text-xs font-black text-rose-600" : "text-xs font-black text-amber-600";
      }
    } else {
      speedDeltaEl.textContent = "";
    }
  }
  if (speedSubEl) {
    speedSubEl.textContent = `Benchmark Target: ≤ ${target}s (${summary.section})`;
  }
  if (speedPill) {
    if (summary.avg_speed !== null) {
      const isFast = summary.avg_speed <= target;
      speedPill.textContent = isFast ? "Fast Pace" : (summary.avg_speed <= target + 15 ? "Moderate Pace" : "Time Drain");
      speedPill.className = isFast
        ? "px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800"
        : (summary.avg_speed <= target + 15 ? "px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800" : "px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800");
    } else {
      speedPill.textContent = "Pacing";
      speedPill.className = "px-2 py-0.5 rounded text-[10px] font-black bg-slate-100 text-slate-700";
    }
  }
  if (speedBar) {
    if (summary.avg_speed !== null) {
      const pct = Math.min(100, Math.round((summary.avg_speed / 120) * 100));
      speedBar.style.width = `${pct}%`;
    } else {
      speedBar.style.width = "0%";
    }
  }

  // --- Bank Coverage ---
  if (covStatEl) {
    covStatEl.textContent = `${summary.attempted_questions} / ${summary.total_questions}`;
  }
  if (covSubEl) {
    const covPct = summary.total_questions > 0 ? Math.round((summary.attempted_questions / summary.total_questions) * 100) : 0;
    covSubEl.textContent = `${covPct}% of questions in this scope attempted.`;
  }
  if (covBar) {
    const covPct = summary.total_questions > 0 ? Math.round((summary.attempted_questions / summary.total_questions) * 100) : 0;
    covBar.style.width = `${covPct}%`;
  }

  // --- Cognitive Weaknesses Identified ---
  if (weakCountEl) {
    weakCountEl.textContent = summary.weakness_count;
  }
  if (weakSubEl) {
    weakSubEl.textContent = summary.weakness_count === 0
      ? "Zero bottlenecks identified in this scope."
      : `${summary.weakness_count} of ${summary.total_skills} skills require intervention.`;
  }
  if (weakBar) {
    const weakPct = summary.total_skills > 0 ? Math.round((summary.weakness_count / summary.total_skills) * 100) : 0;
    weakBar.style.width = `${weakPct}%`;
  }
}

// ============================================================================
// 2. IDENTIFIED WEAKNESSES CARDS & PRESCRIBED DRILLS
// ============================================================================
function renderWeaknessCards(weaknesses) {
  const container = document.getElementById("analytics-weakness-cards-container");
  const summaryPill = document.getElementById("weakness-summary-pill");
  if (!container) return;

  if (summaryPill) {
    summaryPill.textContent = `${weaknesses.length} Flagged`;
    summaryPill.className = weaknesses.length > 0
      ? "px-2.5 py-1 bg-rose-100 text-rose-800 rounded-lg text-xs font-black border border-rose-300"
      : "px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-black border border-emerald-300";
  }

  if (weaknesses.length === 0) {
    container.innerHTML = `
      <div class="col-span-full py-8 text-center bg-emerald-50/60 border-2 border-emerald-200 rounded-2xl space-y-2">
        <span class="text-3xl">🎉</span>
        <h4 class="text-sm font-black text-emerald-900">No Weaknesses Flagged!</h4>
        <p class="text-xs text-emerald-700 max-w-md mx-auto">
          You have maintained an accuracy of ≥80% and completed questions well within official College Board time benchmarks. Keep practicing to retain mastery!
        </p>
      </div>
    `;
    return;
  }

  let html = "";
  weaknesses.forEach((w) => {
    const isMath = w.section === "Math";
    const badgeColor = isMath ? "bg-indigo-100 text-indigo-800" : "bg-rose-100 text-rose-800";
    const deltaStr = w.speed_delta > 0 ? `+${w.speed_delta}s over` : `${w.speed_delta}s under`;
    const tagHtml = w.dominant_error_tag
      ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black border border-amber-300">Trap: ${w.dominant_error_tag}</span>`
      : "";

    html += `
      <div class="p-5 rounded-2xl border-2 border-slate-900 bg-white shadow-[3px_3px_0px_#0f172a] flex flex-col justify-between space-y-4 hover:translate-y-[-1px] transition-transform">
        <div class="space-y-2">
          <!-- Badges Row -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="px-2 py-0.5 rounded text-[10px] font-black uppercase ${badgeColor}">
              ${w.section}
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-black ${getWeaknessBadgeClass(w.weakness_type)}">
              ${w.weakness_badge}
            </span>
          </div>

          <!-- Skill Name -->
          <div>
            <span class="text-[11px] font-bold text-slate-400 block">${w.domain}</span>
            <h4 class="text-sm font-black text-slate-900 leading-tight">${w.skill}</h4>
          </div>

          <!-- Metrics Comparison -->
          <div class="grid grid-cols-2 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
            <div>
              <span class="text-[10px] font-bold text-slate-400 block">Accuracy</span>
              <span class="font-black ${w.accuracy < 50 ? 'text-rose-600' : 'text-amber-600'} text-base font-mono">
                ${w.accuracy !== null ? `${w.accuracy}%` : '--'}
              </span>
              <span class="text-[10px] text-slate-500 block">${w.correct}/${w.attempts} correct</span>
            </div>
            <div>
              <span class="text-[10px] font-bold text-slate-400 block">Avg Speed</span>
              <span class="font-black ${w.avg_speed > w.target_speed + 15 ? 'text-rose-600' : 'text-slate-800'} text-base font-mono">
                ${w.avg_speed !== null ? `${w.avg_speed}s` : '--'}
              </span>
              <span class="text-[10px] text-slate-500 block">${deltaStr} ${w.target_speed}s</span>
            </div>
          </div>

          <!-- Rationale / Description -->
          <p class="text-xs text-slate-600 leading-relaxed font-medium bg-rose-50/50 p-2.5 rounded-xl border border-rose-100">
            ${w.weakness_desc}
          </p>

          ${tagHtml ? `<div class="pt-1">${tagHtml}</div>` : ''}
        </div>

        <!-- Targeted Drill Action -->
        <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
          <button onclick="practiceSkillInBank('${w.skill.replace(/'/g, "\\'")}', '${w.section}', '${w.domain.replace(/'/g, "\\'")}')" 
                  class="text-xs font-bold text-slate-600 hover:text-slate-900 py-1.5 px-2 rounded-lg hover:bg-slate-100 transition-colors">
            View in Bank →
          </button>
          <button onclick="startSkillDrill('${w.skill.replace(/'/g, "\\'")}')" 
                  type="button" 
                  class="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-black rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#e11d48] transition-all flex items-center space-x-1.5 shrink-0">
            <span>⚡</span>
            <span>Drill 5 Qs</span>
          </button>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function getWeaknessBadgeClass(type) {
  switch (type) {
    case "critical_accuracy":
      return "bg-rose-100 text-rose-800 border border-rose-300";
    case "time_drain":
      return "bg-amber-100 text-amber-900 border border-amber-300";
    case "rushed_trap":
      return "bg-purple-100 text-purple-900 border border-purple-300";
    case "developing":
      return "bg-yellow-100 text-yellow-900 border border-yellow-300";
    case "mastered":
      return "bg-emerald-100 text-emerald-800 border border-emerald-300";
    default:
      return "bg-slate-100 text-slate-700 border border-slate-300";
  }
}

// ============================================================================
// 3. SKILL & SUBSKILL PERFORMANCE MATRIX TABLE
// ============================================================================
function renderSkillsTable(skills) {
  const tbody = document.getElementById("analytics-skills-table-body");
  if (!tbody) return;

  // Filter by search text
  let list = skills;
  if (analyticsState.search) {
    list = list.filter(
      (s) =>
        s.skill.toLowerCase().includes(analyticsState.search) ||
        s.domain.toLowerCase().includes(analyticsState.search) ||
        s.section.toLowerCase().includes(analyticsState.search)
    );
  }

  // Sort list
  list = sortSkillsList(list, analyticsState.sortBy);

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-8 text-center text-slate-400 text-xs font-medium">
          No skills matched the active filters or search criteria. Try clearing filters.
        </td>
      </tr>
    `;
    return;
  }

  let html = "";
  list.forEach((s) => {
    const isMath = s.section === "Math";
    const secColor = isMath ? "text-indigo-600 bg-indigo-50 border-indigo-200" : "text-rose-600 bg-rose-50 border-rose-200";

    // Progress
    const coveragePct = s.total_questions > 0 ? Math.round((s.attempted_questions / s.total_questions) * 100) : 0;

    // Accuracy bar
    let accDisplay = "--";
    let accBarColor = "bg-slate-300";
    if (s.accuracy !== null) {
      accDisplay = `${s.accuracy}%`;
      accBarColor = s.accuracy >= 80 ? "bg-emerald-500" : (s.accuracy >= 60 ? "bg-amber-500" : "bg-rose-500");
    }

    // Speed & Delta
    let speedDisplay = "--";
    let deltaBadge = "";
    if (s.avg_speed !== null) {
      speedDisplay = `${s.avg_speed}s`;
      if (s.speed_delta <= 0) {
        deltaBadge = `<span class="text-[10px] font-black text-emerald-600 font-mono ml-1">(${s.speed_delta}s)</span>`;
      } else {
        const dColor = s.speed_delta > 15 ? "text-rose-600" : "text-amber-600";
        deltaBadge = `<span class="text-[10px] font-black ${dColor} font-mono ml-1">(+${s.speed_delta}s)</span>`;
      }
    }

    // Dominant trap
    const trapDisplay = s.dominant_error_tag
      ? `<span class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-bold border border-amber-200">${s.dominant_error_tag}</span>`
      : `<span class="text-slate-400">--</span>`;

    html += `
      <tr class="hover:bg-slate-50/80 transition-colors">
        <!-- Subject & Domain -->
        <td class="py-3 px-3">
          <span class="px-1.5 py-0.5 rounded text-[10px] font-black uppercase border ${secColor}">
            ${s.section === 'Math' ? 'Math' : 'R&W'}
          </span>
          <span class="font-bold text-slate-700 block text-xs mt-0.5">${s.domain}</span>
        </td>

        <!-- Skill Name -->
        <td class="py-3 px-3 max-w-[220px]">
          <span class="font-extrabold text-slate-900 block text-xs leading-snug">${s.skill}</span>
          <span class="text-[10px] text-slate-400 font-mono">${s.total_questions} items in pool</span>
        </td>

        <!-- Coverage / Progress -->
        <td class="py-3 px-3 text-center">
          <span class="font-black text-slate-800 font-mono text-xs">${s.attempted_questions} / ${s.total_questions}</span>
          <div class="w-16 mx-auto bg-slate-200 rounded-full h-1.5 overflow-hidden mt-1">
            <div class="h-1.5 bg-slate-800 rounded-full" style="width: ${coveragePct}%"></div>
          </div>
        </td>

        <!-- Accuracy -->
        <td class="py-3 px-3">
          <div class="flex items-center space-x-2">
            <span class="font-black font-mono text-xs ${s.accuracy >= 80 ? 'text-emerald-600' : (s.accuracy !== null ? 'text-rose-600' : 'text-slate-400')}">
              ${accDisplay}
            </span>
          </div>
          <div class="w-20 bg-slate-200 rounded-full h-1.5 overflow-hidden mt-1">
            <div class="h-1.5 ${accBarColor} rounded-full" style="width: ${s.accuracy || 0}%"></div>
          </div>
        </td>

        <!-- Average Speed -->
        <td class="py-3 px-3 whitespace-nowrap">
          <span class="font-black font-mono text-xs text-slate-900">${speedDisplay}</span>
          ${deltaBadge}
          <span class="text-[10px] text-slate-400 block font-mono">target: ${s.target_speed}s</span>
        </td>

        <!-- Diagnosis Badge -->
        <td class="py-3 px-3">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${getWeaknessBadgeClass(s.weakness_type)}">
            ${s.weakness_badge}
          </span>
        </td>

        <!-- Primary Trap -->
        <td class="py-3 px-3">${trapDisplay}</td>

        <!-- Action: Drill or Bank -->
        <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
          <button onclick="practiceSkillInBank('${s.skill.replace(/'/g, "\\'")}', '${s.section}', '${s.domain.replace(/'/g, "\\'")}')" 
                  class="px-2 py-1 text-[11px] font-bold text-slate-700 bg-white hover:bg-slate-100 rounded-lg border border-slate-300" title="Inspect questions in Question Bank">
            Bank
          </button>
          <button onclick="startSkillDrill('${s.skill.replace(/'/g, "\\'")}')" 
                  class="px-2.5 py-1 text-[11px] font-black text-white bg-slate-900 hover:bg-slate-800 rounded-lg border border-slate-900 shadow-xs" title="Drill 5 questions on this skill">
            ⚡ Drill
          </button>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

function sortSkillsList(list, sortBy) {
  const copy = [...list];
  switch (sortBy) {
    case "weakness_first":
      return copy.sort((a, b) => b.priority_score - a.priority_score);
    case "accuracy_asc":
      return copy.sort((a, b) => {
        const valA = a.accuracy !== null ? a.accuracy : 999;
        const valB = b.accuracy !== null ? b.accuracy : 999;
        return valA - valB;
      });
    case "accuracy_desc":
      return copy.sort((a, b) => (b.accuracy || 0) - (a.accuracy || 0));
    case "speed_desc":
      return copy.sort((a, b) => (b.avg_speed || 0) - (a.avg_speed || 0));
    case "speed_asc":
      return copy.sort((a, b) => {
        const valA = a.avg_speed !== null ? a.avg_speed : 999;
        const valB = b.avg_speed !== null ? b.avg_speed : 999;
        return valA - valB;
      });
    case "mistakes_desc":
      return copy.sort((a, b) => (b.active_mistakes || 0) - (a.active_mistakes || 0));
    case "name_asc":
      return copy.sort((a, b) => a.skill.localeCompare(b.skill));
    case "attempts_desc":
      return copy.sort((a, b) => b.attempts - a.attempts);
    default:
      return copy;
  }
}

// ============================================================================
// 4. CHARTS: RADAR, SPEED VS BENCHMARK, CALIBRATION
// ============================================================================
function renderDomainRadarChart(domains) {
  const canvas = document.getElementById("domain-radar-chart");
  if (!canvas) return;

  if (radarChart) {
    radarChart.destroy();
  }

  if (!domains || domains.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No practice data recorded yet. Solve questions to generate your radar.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = domains.map((d) => d.domain);
  const dataValues = domains.map((d) => d.accuracy);

  radarChart = new Chart(canvas, {
    type: "radar",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Domain Accuracy %",
          data: dataValues,
          backgroundColor: "rgba(225, 29, 72, 0.2)",
          borderColor: "#e11d48",
          pointBackgroundColor: "#e11d48",
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: { stepSize: 20 },
        },
      },
    },
  });
}

function renderSpeedBenchmarkChart(skills) {
  const canvas = document.getElementById("speed-benchmark-chart");
  if (!canvas) return;

  if (speedBenchmarkChart) {
    speedBenchmarkChart.destroy();
  }

  // Filter skills that have attempt data, or show sample skills
  const attemptedSkills = skills.filter((s) => s.avg_speed !== null);
  const displaySkills = attemptedSkills.length > 0 ? attemptedSkills.slice(0, 8) : skills.slice(0, 8);

  if (displaySkills.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No speed data recorded yet.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = displaySkills.map((s) => s.skill.length > 18 ? s.skill.slice(0, 16) + "..." : s.skill);
  const studentSpeeds = displaySkills.map((s) => s.avg_speed !== null ? s.avg_speed : 0);
  const targetSpeeds = displaySkills.map((s) => s.target_speed);

  speedBenchmarkChart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Your Solve Speed (s)",
          data: studentSpeeds,
          backgroundColor: studentSpeeds.map((v, idx) => v > targetSpeeds[idx] + 15 ? "rgba(225, 29, 72, 0.8)" : "rgba(37, 99, 235, 0.8)"),
          borderRadius: 6,
        },
        {
          label: "Target Benchmark (s)",
          data: targetSpeeds,
          backgroundColor: "rgba(148, 163, 184, 0.4)",
          borderWidth: 1,
          borderColor: "#94a3b8",
          borderRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          max: 120,
          title: { display: true, text: "Seconds per question" },
        },
      },
    },
  });
}

function renderCalibrationChart(calibration) {
  const canvas = document.getElementById("calibration-chart");
  if (!canvas) return;

  if (calibrationChart) {
    calibrationChart.destroy();
  }

  const keys = Object.keys(calibration || {});
  if (keys.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No confidence calibration data recorded yet.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = ["Sure", "50-50", "Guess"];
  const values = labels.map((k) => (calibration[k.toLowerCase()] ? calibration[k.toLowerCase()].accuracy : 0));

  calibrationChart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: ["⭐ Sure", "🤷 50-50", "🎲 Guess"],
      datasets: [
        {
          label: "Accuracy %",
          data: values,
          backgroundColor: ["#10b981", "#3b82f6", "#f59e0b"],
          borderRadius: 8,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { min: 0, max: 100 },
      },
    },
  });
}

// ============================================================================
// 4.5. DAY-BY-DAY PERFORMANCE TRAJECTORY & OUTPUT CHARTS
// ============================================================================
function renderDailyTrends(trends) {
  const daysBadge = document.getElementById("trends-days-badge");
  if (daysBadge) {
    const count = trends ? trends.length : 0;
    daysBadge.textContent = `${count} Active Day${count === 1 ? "" : "s"}`;
  }

  renderDailyAccuracyChart(trends || []);
  renderDailySpeedChart(trends || []);
  renderDailyVolumeChart(trends || []);
}

function renderDailyAccuracyChart(trends) {
  const canvas = document.getElementById("daily-accuracy-chart");
  if (!canvas) return;

  if (dailyAccuracyChart) {
    dailyAccuracyChart.destroy();
    dailyAccuracyChart = null;
  }

  if (!trends || trends.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No practice attempts recorded in this time window.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = trends.map((t) => t.label || t.date);
  const accuracyValues = trends.map((t) => (t.accuracy !== null ? t.accuracy : 0));
  const benchmarkValues = trends.map(() => 80);

  dailyAccuracyChart = new Chart(canvas, {
    type: "line",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Daily Accuracy %",
          data: accuracyValues,
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.12)",
          fill: true,
          tension: 0.35,
          borderWidth: 3,
          pointBackgroundColor: "#059669",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
        },
        {
          label: "Mastery Target (80%)",
          data: benchmarkValues,
          borderColor: "#f59e0b",
          borderDash: [6, 4],
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: function (ctx) {
              if (ctx.datasetIndex === 0) {
                const item = trends[ctx.dataIndex];
                return `Accuracy: ${item.accuracy}% (${item.correct_attempts}/${item.total_attempts} correct)`;
              }
              return "Mastery Target: 80%";
            },
          },
        },
      },
      scales: {
        y: {
          min: 0,
          max: 100,
          ticks: {
            stepSize: 20,
            callback: (v) => `${v}%`,
          },
          grid: {
            color: "#f1f5f9",
          },
        },
        x: {
          grid: {
            display: false,
          },
        },
      },
    },
  });
}

function renderDailySpeedChart(trends) {
  const canvas = document.getElementById("daily-speed-chart");
  if (!canvas) return;

  if (dailySpeedChart) {
    dailySpeedChart.destroy();
    dailySpeedChart = null;
  }

  if (!trends || trends.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No practice attempts recorded in this time window.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = trends.map((t) => t.label || t.date);
  const speedValues = trends.map((t) => t.avg_speed || 0);

  let targetBench = 68;
  let benchLabel = "SAT Benchmark (~68s)";
  const activeSec = analyticsState.trendSection !== "All" ? analyticsState.trendSection : analyticsState.section;
  if (activeSec === "Math") {
    targetBench = 71;
    benchLabel = "Math Target Benchmark (71s)";
  } else if (activeSec === "Reading and Writing") {
    targetBench = 64;
    benchLabel = "RW Target Benchmark (64s)";
  }

  const benchmarkValues = trends.map(() => targetBench);
  const maxSpeed = Math.max(...speedValues, targetBench);
  const yMax = Math.max(100, Math.ceil((maxSpeed + 25) / 10) * 10);

  dailySpeedChart = new Chart(canvas, {
    type: "line",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Your Avg Solve Speed (s)",
          data: speedValues,
          borderColor: "#3b82f6",
          backgroundColor: "rgba(59, 130, 246, 0.1)",
          fill: true,
          tension: 0.35,
          borderWidth: 3,
          pointBackgroundColor: "#2563eb",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
        },
        {
          label: benchLabel,
          data: benchmarkValues,
          borderColor: "#94a3b8",
          borderDash: [5, 5],
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: function (ctx) {
              if (ctx.datasetIndex === 0) {
                const item = trends[ctx.dataIndex];
                return `Speed: ${item.avg_speed}s / Q (${item.total_attempts} Qs solved)`;
              }
              return benchLabel;
            },
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          max: yMax,
          ticks: {
            callback: (v) => `${v}s`,
          },
          grid: {
            color: "#f1f5f9",
          },
        },
        x: {
          grid: {
            display: false,
          },
        },
      },
    },
  });
}

function renderDailyVolumeChart(trends) {
  const canvas = document.getElementById("daily-volume-chart");
  if (!canvas) return;

  if (dailyVolumeChart) {
    dailyVolumeChart.destroy();
    dailyVolumeChart = null;
  }

  if (!trends || trends.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("No practice attempts recorded in this time window.", canvas.width / 2, canvas.height / 2);
    return;
  }

  const labels = trends.map((t) => t.label || t.date);
  const correctData = trends.map((t) => t.correct_attempts || 0);
  const incorrectData = trends.map((t) => t.incorrect_attempts || 0);

  dailyVolumeChart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Correct Attempts",
          data: correctData,
          backgroundColor: "#10b981",
          borderRadius: { topLeft: 0, topRight: 0, bottomLeft: 4, bottomRight: 4 },
          stack: "volume",
        },
        {
          label: "Incorrect / Timed Out",
          data: incorrectData,
          backgroundColor: "#f43f5e",
          borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
          stack: "volume",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        tooltip: {
          callbacks: {
            afterBody: function (items) {
              const idx = items[0].dataIndex;
              const item = trends[idx];
              return `Total Solved: ${item.total_attempts} Qs\nDaily Accuracy: ${item.accuracy}%`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: {
            display: false,
          },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: {
            precision: 0,
          },
          grid: {
            color: "#f1f5f9",
          },
        },
      },
    },
  });
}

// ============================================================================
// 5. ACTIONS: 1-CLICK SKILL DRILL & QUESTION BANK LINK
// ============================================================================
async function startSkillDrill(skillName) {
  try {
    const res = await fetch(`/api/practice/drill-skill?skill=${encodeURIComponent(skillName)}&limit=5`);
    if (!res.ok) throw new Error("Failed to load drill questions");
    const data = await res.json();
    const questions = data.questions || [];

    if (questions.length === 0) {
      alert(`No practice questions found for skill: ${skillName}`);
      return;
    }

    // Set state in app.js
    if (typeof state !== "undefined") {
      state.currentQuestionList = questions;
      state.currentIndex = 0;
      state.sessionMode = "challenge";

      showPracticeView();
      const contextPill = document.getElementById("practice-context-pill");
      if (contextPill) {
        contextPill.classList.remove("hidden");
        contextPill.textContent = `⚡ Skill Drill: ${skillName} (1/${questions.length})`;
      }

      await loadCurrentQuestionDetails(questions[0].id);
    }
  } catch (err) {
    console.error("Failed to start skill drill:", err);
  }
}

function practiceSkillInBank(skillName, section, domain) {
  if (typeof state !== "undefined") {
    state.bankFilter.section = section;
    state.bankFilter.domain = domain;
    state.bankFilter.skill = skillName;
    switchTab("bank");
    if (typeof populateDomainDropdown === "function") populateDomainDropdown();
    if (typeof applyBankFilters === "function") applyBankFilters();
  }
}

// ============================================================================
// 6. FOCUS NEXT DOMAIN PROGRESS BARS
// ============================================================================
async function loadFocusBars() {
  const container = document.getElementById("analytics-focus-bars-container");
  if (!container) return;

  try {
    const res = await fetch("/api/analytics/focus");
    const data = await res.json();
    const domains = data.focus_domains || [];

    if (domains.length === 0) {
      container.innerHTML = '<div class="col-span-2 text-center text-xs text-slate-400 py-4">No domain mastery data available.</div>';
      return;
    }

    let html = "";
    domains.forEach((item) => {
      const isMath = item.section === "Math";
      const badgeColor = isMath ? "bg-indigo-100 text-indigo-800" : "bg-rose-100 text-rose-800";
      const barColor = isMath ? "bg-indigo-600" : "bg-rose-600";
      const pct = Math.round(item.mastery_percent || 0);

      html += `
        <div class="p-4 rounded-xl border-2 border-slate-900 bg-slate-50 space-y-3 shadow-xs">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2 py-0.5 rounded text-[10px] font-black uppercase ${badgeColor}">${item.section}</span>
              <h4 class="font-black text-slate-900 text-xs sm:text-sm mt-1">${item.domain}</h4>
            </div>
            <div class="text-right">
              <span class="text-lg font-black text-slate-900 font-mono">${pct}%</span>
              <span class="text-[10px] text-slate-400 block">${item.mastered_count || 0} / ${item.total_questions || 0} mastered</span>
            </div>
          </div>

          <div class="w-full bg-slate-200 rounded-full h-2.5 overflow-hidden border border-slate-300">
            <div class="h-2.5 rounded-full ${barColor} transition-all duration-500" style="width: ${Math.max(pct, 2)}%"></div>
          </div>

          <div class="flex items-center justify-between pt-1">
            <span class="text-[10px] font-bold ${pct >= 80 ? 'text-emerald-600' : 'text-slate-500'}">
              ${pct >= 80 ? '🎯 Target Mastered!' : 'Priority Focus'}
            </span>
            <button onclick="practiceSpecificDomain('${item.section}', '${item.domain.replace(/'/g, "\\'")}')" class="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-900 text-[11px] font-black rounded-lg border border-slate-900 shadow-xs">
              Practice Domain →
            </button>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  } catch (err) {
    console.error("Failed to load focus bars:", err);
  }
}

function practiceSpecificDomain(section, domain) {
  if (typeof state !== "undefined") {
    state.bankFilter.section = section;
    state.bankFilter.domain = domain;
    state.bankFilter.skill = "All";
    switchTab("bank");
    if (typeof populateDomainDropdown === "function") populateDomainDropdown();
    if (typeof applyBankFilters === "function") applyBankFilters();
  }
}

// ============================================================================
// 7. RECENT PRACTICE ACTIVITY FEED
// ============================================================================
async function loadRecentHistory() {
  const container = document.getElementById("analytics-history-container");
  if (!container) return;

  try {
    const params = new URLSearchParams({ limit: "15" });
    if (analyticsState.section && analyticsState.section !== "All") params.set("section", analyticsState.section);
    if (analyticsState.startDate) params.set("start_date", analyticsState.startDate);
    if (analyticsState.endDate) params.set("end_date", analyticsState.endDate);

    const res = await fetch(`/api/history?${params.toString()}`);
    const data = await res.json();
    const history = data.history || [];

    if (history.length === 0) {
      container.innerHTML = `
        <div class="py-6 text-center text-slate-400 text-xs font-medium">
          No practice history recorded in this time window.
        </div>
      `;
      return;
    }

    let html = `
      <table class="w-full text-left text-xs border-collapse">
        <thead>
          <tr class="border-b border-slate-200 text-[11px] font-black uppercase text-slate-500">
            <th class="py-2 px-3">Date</th>
            <th class="py-2 px-3">Section</th>
            <th class="py-2 px-3">Domain / Skill</th>
            <th class="py-2 px-3">Result</th>
            <th class="py-2 px-3">Time</th>
            <th class="py-2 px-3">Confidence</th>
            <th class="py-2 px-3">Error Cause</th>
            <th class="py-2 px-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 font-medium text-slate-700">
    `;

    history.forEach((h) => {
      const isCorr = h.is_correct === 1;
      const statusPill = isCorr
        ? `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">✓ Correct</span>`
        : (h.timed_out ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">⏱️ Timed Out</span>` : `<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">✕ Incorrect</span>`);

      let dateStr = "--";
      if (h.created_at) {
        try {
          const d = new Date(h.created_at);
          dateStr = d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        } catch {
          dateStr = h.created_at;
        }
      }
      const errorTag = h.error_tag ? `<span class="px-1.5 py-0.5 bg-amber-50 text-amber-800 rounded font-bold border border-amber-200">${h.error_tag}</span>` : `<span class="text-slate-400">--</span>`;

      html += `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="py-2.5 px-3 text-slate-500 font-mono text-[11px]">${dateStr}</td>
          <td class="py-2.5 px-3 font-bold text-slate-900">${h.section}</td>
          <td class="py-2.5 px-3 max-w-[200px] truncate" title="${h.domain} • ${h.skill}">${h.skill}</td>
          <td class="py-2.5 px-3">${statusPill}</td>
          <td class="py-2.5 px-3 font-mono">${Math.round(h.time_spent_seconds || 0)}s</td>
          <td class="py-2.5 px-3 capitalize font-bold text-slate-600">${h.confidence || 'sure'}</td>
          <td class="py-2.5 px-3">${errorTag}</td>
          <td class="py-2.5 px-3 text-right">
            <button onclick="openQuestionFromBank('${h.question_id}')" class="px-2 py-1 bg-slate-900 text-white rounded text-[10px] font-bold hover:bg-slate-800">
              Review
            </button>
          </td>
        </tr>
      `;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
  } catch (err) {
    console.error("Failed to load history:", err);
  }
}

async function loadMistakeDiagnosticsAnalytics() {
  const totalBadge = document.getElementById("ai-diagnostics-total-badge");
  const catContainer = document.getElementById("ai-diag-categories-container");
  const sevContainer = document.getElementById("ai-diag-severity-container");
  const conceptContainer = document.getElementById("ai-diag-concepts-container");

  if (!catContainer || !sevContainer || !conceptContainer) return;

  try {
    const diagParams = new URLSearchParams({ section: analyticsState.section });
    if (analyticsState.startDate) diagParams.set("start_date", analyticsState.startDate);
    if (analyticsState.endDate) diagParams.set("end_date", analyticsState.endDate);
    const res = await fetch(`/api/analytics/mistake-diagnostics?${diagParams.toString()}`);
    if (!res.ok) return;
    const data = await res.json();

    const total = data.total_diagnosed || 0;
    if (totalBadge) totalBadge.textContent = `${total} Diagnoses Logged`;

    const catLabels = {
      conceptual: { label: "📘 Conceptual Flaw", color: "bg-indigo-500" },
      trap: { label: "🪤 Distractor Trap", color: "bg-rose-500" },
      misread: { label: "👓 Misread Prompt", color: "bg-amber-500" },
      pacing: { label: "⏱️ Pacing Crunch", color: "bg-blue-500" },
      calculation: { label: "🧮 Calculation Slip", color: "bg-purple-500" },
    };

    if (total === 0) {
      catContainer.innerHTML = `<div class="text-slate-400 font-bold py-3 text-center text-xs">No mistakes diagnosed yet. Discuss missed items with Dalil to populate.</div>`;
      sevContainer.innerHTML = `<div class="text-slate-400 font-bold py-3 text-center text-xs">No severity data available.</div>`;
      conceptContainer.innerHTML = `<div class="text-slate-400 font-bold py-3 text-center text-xs">No conceptual deficits recorded.</div>`;
      return;
    }

    // Render Root Cause Categories
    let catHtml = "";
    Object.entries(data.category_distribution || {}).forEach(([catKey, count]) => {
      if (count > 0) {
        const meta = catLabels[catKey] || { label: catKey, color: "bg-slate-500" };
        const pct = Math.round((count / total) * 100);
        catHtml += `
          <div class="space-y-1">
            <div class="flex justify-between font-bold text-slate-700">
              <span>${meta.label}</span>
              <span class="font-mono text-slate-900 font-extrabold">${count} (${pct}%)</span>
            </div>
            <div class="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
              <div class="${meta.color} h-2 rounded-full" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      }
    });
    catContainer.innerHTML = catHtml || `<div class="text-slate-400 font-bold py-2">No category data</div>`;

    // Render Severity Distribution
    const sevMap = {
      critical: { label: "🔴 Critical Flaws", count: data.severity_distribution?.critical || 0, color: "bg-rose-500", text: "text-rose-700" },
      moderate: { label: "🟡 Moderate Deficits", count: data.severity_distribution?.moderate || 0, color: "bg-amber-500", text: "text-amber-800" },
      minor: { label: "🟢 Minor Slips", count: data.severity_distribution?.minor || 0, color: "bg-emerald-500", text: "text-emerald-700" },
    };
    let sevHtml = "";
    Object.values(sevMap).forEach((item) => {
      const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
      sevHtml += `
        <div class="space-y-1">
          <div class="flex justify-between font-bold text-slate-700">
            <span class="${item.text}">${item.label}</span>
            <span class="font-mono text-slate-900 font-extrabold">${item.count} (${pct}%)</span>
          </div>
          <div class="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
            <div class="${item.color} h-2 rounded-full" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    });
    sevContainer.innerHTML = sevHtml;

    // Render Top Conceptual Deficits
    const topConcepts = data.top_concepts || [];
    if (topConcepts.length === 0) {
      conceptContainer.innerHTML = `<div class="text-slate-400 font-bold py-2">No purely conceptual errors recorded yet.</div>`;
    } else {
      let conceptHtml = "";
      topConcepts.forEach((c) => {
        conceptHtml += `
          <div class="flex items-center justify-between p-2 rounded-lg bg-white border border-slate-200 font-medium hover:border-slate-400 transition-colors">
            <span class="font-bold text-slate-900 text-xs truncate max-w-[180px]" title="${c.concept}">${c.concept}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">${c.count} error${c.count > 1 ? 's' : ''}</span>
          </div>
        `;
      });
      conceptContainer.innerHTML = conceptHtml;
    }
  } catch (err) {
    console.error("Failed to load mistake diagnostics analytics:", err);
  }
}
