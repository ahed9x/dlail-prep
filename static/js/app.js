/**
 * Dalil Prep | OnePrep Edition - Core Application Controller (v4.0 Full Suite)
 * ============================================================================
 * Official 627 Hard items, Question Rush arcade mode, Preppy AI tutor dock,
 * 3D flip Vocab Bank, 99th percentile Challenge mode, Spaced Repetition mistakes,
 * side-by-side Desmos, and 2-stage adaptive score calculator. Zero mock data.
 */

// Global Application State
const state = {
  bankQuestions: [],
  filterTree: {},
  bankFilter: {
    section: "All",
    domain: "All",
    skill: "All",
    status: "All",
    search: "",
  },
  mistakeFilter: {
    section: "All",
    status: "all",
  },
  errorsView: {
    list: [],
    sort: "wrong",
    section: "All",
    status: "all",
    search: "",
    picked: new Set(),
    stats: {},
  },
  errorsSessionResults: [],
  errorsCompareTimer: null,
  currentQuestionList: [],
  currentIndex: 0,
  currentQuestion: null,
  activeTab: "bank", // 'bank', 'rush', 'challenge', 'vocab', 'testrunner', 'mistakes', 'analytics', 'calculator'
  sessionMode: "bank", // 'bank', 'mistakes', 'challenge', 'daily_active_rw', 'daily_active_math'
  sessionDisplayOffset: 0,
  sessionDisplayTotal: null,
  selectedAnswer: null,
  eliminatedChoices: new Set(),
  flaggedQuestions: new Set(),
  isSubmitted: false,
  isLocked: false,
  confidence: "sure", // 'sure', '50-50', 'guess'
  firstAttemptGraded: false,
  retryEliminatedChoices: new Set(),

  // Bluebook Smart Timer (Answer-Lock Timing)
  timerSeconds: 0,
  timerTotalSeconds: 71,
  timerInterval: null,
  timeSpent: 0,
  isTimerHidden: false,
  isTimerPausedOnLock: false,
  isTimerManuallyPaused: false,
  lockedChoice: null,
  lockTimestamp: null,

  // Settings (Default: 2 min / 120s per question)
  settings: {
    timer_mode: "custom",
    custom_timer_seconds: 120,
    lock_on_timeout: true,
    sound_enabled: true,
  },

  // Dalil AI & Voice State
  dalilProvider: "api",
  dalilVoiceOutput: false,
  isVoiceListening: false,
  recognitionInstance: null,
};

let bankSearchDebounceTimer = null;
let notesSaveDebounceTimer = null;
let allMistakesList = [];

// ============================================================================
// MATH & MATHML NORMALIZATION / TYPESETTING
// ============================================================================
function polyfillMfenced(root) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  try {
    const mfencedElements = root.querySelectorAll("mfenced");
    if (!mfencedElements || mfencedElements.length === 0) return;

    mfencedElements.forEach((el) => {
      const openChar = el.hasAttribute("open") ? el.getAttribute("open") : "(";
      const closeChar = el.hasAttribute("close") ? el.getAttribute("close") : ")";
      const separators = el.hasAttribute("separators") ? el.getAttribute("separators") : ",";

      const mrow = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mrow");

      if (openChar) {
        const moOpen = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mo");
        moOpen.textContent = openChar;
        mrow.appendChild(moOpen);
      }

      const children = Array.from(el.childNodes);
      children.forEach((child, idx) => {
        mrow.appendChild(child);
        if (idx < children.length - 1 && separators && separators.trim()) {
          const sepChar = separators[Math.min(idx, separators.length - 1)];
          if (sepChar && sepChar.trim()) {
            const moSep = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mo");
            moSep.textContent = sepChar;
            mrow.appendChild(moSep);
          }
        }
      });

      if (closeChar) {
        const moClose = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mo");
        moClose.textContent = closeChar;
        mrow.appendChild(moClose);
      }

      if (el.parentNode) {
        el.parentNode.replaceChild(mrow, el);
      }
    });
  } catch (err) {
    console.warn("MathML mfenced polyfill note:", err);
  }
}

function typesetMath(el) {
  if (!el) return;
  polyfillMfenced(el);
  if (typeof renderMathInElement !== "undefined") {
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
        ],
        output: "html",
        throwOnError: false,
      });
    } catch (kErr) {
      console.warn("typesetMath KaTeX note:", kErr);
    }
  }
}

// ============================================================================
// QUESTION INTERACTION & TIMING TELEMETRY ENGINE
// ============================================================================
function initQuestionTelemetry(q) {
  state.questionTelemetry = {
    question_id: q ? q.id : null,
    start_timestamp: Date.now(),
    total_time_seconds: 0,
    first_action_seconds: null,
    first_action_type: null,
    first_typed_seconds: null,
    first_choice_seconds: null,
    choice_switches: 0,
    choice_history: [],
    desmos_interactions: 0,
    first_desmos_seconds: null,
    events: [],
    pacing_flag: "optimal",
    summary_text: "",
  };
}

function recordUserAction(action, detail = "") {
  if (!state.questionTelemetry) return;
  const currentSec = state.timeSpent || 0;
  const tel = state.questionTelemetry;

  if (tel.first_action_seconds === null) {
    tel.first_action_seconds = currentSec;
    tel.first_action_type = action;
  }

  if (action === "spr_typed" || action === "desmos_typed") {
    if (tel.first_typed_seconds === null) {
      tel.first_typed_seconds = currentSec;
    }
  }

  if (action === "desmos_typed") {
    tel.desmos_interactions++;
    if (tel.first_desmos_seconds === null) {
      tel.first_desmos_seconds = currentSec;
    }
  }

  if (action === "choice_selected") {
    if (tel.first_choice_seconds === null) {
      tel.first_choice_seconds = currentSec;
    }
    const len = tel.choice_history.length;
    if (len > 0 && tel.choice_history[len - 1].choice !== detail) {
      tel.choice_switches++;
    }
    tel.choice_history.push({ choice: detail, t: currentSec });
  }

  // Record into chronological event stream (cap at 25 events to avoid memory bloat)
  if (tel.events.length < 25) {
    tel.events.push({ t: currentSec, action, detail: String(detail).slice(0, 30) });
  }
}

function finalizeQuestionTelemetry(q, isTimeout = false) {
  if (!state.questionTelemetry) {
    initQuestionTelemetry(q);
  }
  const tel = state.questionTelemetry;
  tel.total_time_seconds = state.timeSpent || 0;

  const isMath = q && q.section === "Math";
  const targetPacing = state.settings.timer_mode === "custom"
    ? (state.settings.custom_timer_seconds || 120)
    : (isMath ? 71 : 64);

  if (isTimeout) {
    tel.pacing_flag = "timeout";
  } else if (tel.total_time_seconds < 20) {
    tel.pacing_flag = "rushed";
  } else if (tel.first_action_seconds !== null && tel.first_action_seconds >= 45) {
    tel.pacing_flag = "hesitant";
  } else if (tel.choice_switches >= 2 || (tel.choice_switches >= 1 && tel.total_time_seconds > targetPacing)) {
    tel.pacing_flag = "second_guessed";
  } else if (tel.total_time_seconds > targetPacing * 1.35) {
    tel.pacing_flag = "overtime";
  } else {
    tel.pacing_flag = "optimal";
  }

  const parts = [];
  parts.push(`Total: ${tel.total_time_seconds}s (Target: ${targetPacing}s)`);
  if (tel.first_action_seconds !== null) {
    parts.push(`First move: ${tel.first_action_seconds}s (${tel.first_action_type})`);
  }
  if (tel.first_typed_seconds !== null) {
    parts.push(`First typed: ${tel.first_typed_seconds}s`);
  }
  if (tel.first_desmos_seconds !== null) {
    parts.push(`Desmos: ${tel.first_desmos_seconds}s (${tel.desmos_interactions} entries)`);
  }
  if (tel.choice_switches > 0) {
    const hist = tel.choice_history.map(h => `${h.choice}(${h.t}s)`).join(" → ");
    parts.push(`Switched: ${hist}`);
  }
  tel.summary_text = parts.join(" | ");
  return tel;
}

/**
 * Universal Answer Equivalence Validator (MCQ + SPR fractions, decimals, negatives, signs)
 * Automatically treats .54 == 0.54 == 27/50 as equivalent.
 */
function isAnswerEquivalentlyCorrect(userAns, correctAnswers) {
  if (userAns === null || userAns === undefined) return false;
  const u = String(userAns).trim();
  if (!u) return false;
  const uUpper = u.toUpperCase();
  const corrList = (correctAnswers || []).map((a) => String(a).trim().toUpperCase());

  // 1. Direct string match (handles MCQ A/B/C/D and exact matches)
  if (corrList.includes(uUpper)) return true;

  // 2. Numerical equivalence parser
  const parseNum = (val) => {
    if (val === null || val === undefined) return NaN;
    const s = String(val).trim();
    if (!s) return NaN;
    if (s.includes("/")) {
      const parts = s.split("/");
      if (parts.length === 2) {
        const num = Number(parts[0]);
        const den = Number(parts[1]);
        if (!isNaN(num) && !isNaN(den) && den !== 0) {
          return num / den;
        }
      }
      return NaN;
    }
    const n = Number(s);
    return isNaN(n) ? NaN : n;
  };

  const uVal = parseNum(u);
  if (!isNaN(uVal)) {
    for (const ca of corrList) {
      const caVal = parseNum(ca);
      if (!isNaN(caVal)) {
        if (Math.abs(uVal - caVal) < 1e-4) return true;
        if (uVal.toFixed(3) === caVal.toFixed(3)) return true;
        if (uVal.toFixed(4) === caVal.toFixed(4)) return true;
        const normU = u.startsWith(".") ? "0" + u : (u.startsWith("-.") ? "-0" + u.slice(1) : u);
        const normCa = ca.startsWith(".") ? "0" + ca : (ca.startsWith("-.") ? "-0" + ca.slice(1) : ca);
        if (normU === normCa) return true;
      }
    }
  }
  return false;
}
if (typeof window !== "undefined") {
  window.isAnswerEquivalentlyCorrect = isAnswerEquivalentlyCorrect;
}

// ============================================================================
// INITIALIZATION (BULLETPROOF HYDRATION & LIFECYCLE)
// ============================================================================
async function initApp() {
  console.log("🚀 Initializing Dalil Prep OnePrep Suite...");
  try { await loadSettings(); } catch (e) { console.warn("Settings init:", e); }
  try { initNavigation(); } catch (e) { console.error("Navigation init:", e); }
  try { initDesmos(); } catch (e) { console.warn("Desmos init:", e); }
  try { initDrawingCanvas(); } catch (e) { console.warn("Drawing canvas init:", e); }
  try { initHighlighter(); } catch (e) { console.warn("Highlighter init:", e); }
  try { initKeyboardShortcuts(); } catch (e) { console.warn("Keyboard shortcuts init:", e); }
  try { initDalilControls(); } catch (e) { console.warn("Dalil controls init:", e); }
  try { await loadFilters(); } catch (e) { console.error("Filters load:", e); }
  try { await loadBankView(); } catch (e) { console.error("Bank view load:", e); }
  try { initScoreCalculator(); } catch (e) { console.warn("Score calculator init:", e); }
  try { initFullscreenListener(); } catch (e) { console.warn("Fullscreen init:", e); }
  updateHeaderHeightCSSVar();
}

function updateHeaderHeightCSSVar() {
  if (typeof document !== "undefined" && typeof document.querySelector === "function") {
    const header = document.querySelector("header");
    if (header && typeof header.offsetHeight === "number" && header.offsetHeight > 0) {
      if (document.documentElement && document.documentElement.style) {
        document.documentElement.style.setProperty("--main-header-height", `${header.offsetHeight}px`);
      }
    }
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("resize", updateHeaderHeightCSSVar);
  window.addEventListener("orientationchange", updateHeaderHeightCSSVar);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp);
} else {
  // DOM is already parsed & ready! Run immediately!
  initApp();
}

// ============================================================================
// LOAD SETTINGS
// ============================================================================
async function loadSettings() {
  try {
    const res = await fetch("/api/settings");
    const data = await res.json();
    state.settings = {
      timer_mode: data.timer_mode || "custom",
      custom_timer_seconds: parseInt(data.custom_timer_seconds || "120"),
      lock_on_timeout: data.lock_on_timeout !== "false",
      sound_enabled: data.sound_enabled !== "false",
    };
    if (typeof sounds !== "undefined") {
      sounds.enabled = state.settings.sound_enabled;
    }
    updateTimerBadgeInHeader();
  } catch (err) {
    console.warn("Using default settings:", err);
  }
}

// ============================================================================
// NAVIGATION & TABS (8 CORE ONEPREP PILLARS)
// ============================================================================
function initNavigation() {
  document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      switchTab(target);
    });
  });

  const refBtn = document.getElementById("reference-sheet-btn");
  const refModal = document.getElementById("reference-sheet-modal");
  const closeRefBtn = document.getElementById("close-ref-modal-btn");

  if (refBtn && refModal) {
    refBtn.addEventListener("click", () => {
      refModal.classList.remove("hidden");
      typesetMath(refModal);
    });
  }
  if (closeRefBtn && refModal) {
    closeRefBtn.addEventListener("click", () => refModal.classList.add("hidden"));
  }

  const flagBtn = document.getElementById("flag-btn");
  if (flagBtn) {
    flagBtn.addEventListener("click", toggleCurrentFlag);
  }

  const scratchpadBtn = document.getElementById("toggle-scratchpad-btn");
  if (scratchpadBtn) {
    scratchpadBtn.addEventListener("click", toggleCanvas);
  }

  // Handle browser tab visibility: auto-pause if user switches browser tab or minimizes window
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (state.timerInterval && !state.isSubmitted) {
        pauseTimer(true);
      }
      if (typeof rushState !== "undefined" && rushState.timerInterval) {
        clearInterval(rushState.timerInterval);
        rushState.timerInterval = null;
      }
    }
  });
}

function switchTab(tabId) {
  // 1. If leaving testrunner/practice view, stop and pause timers immediately!
  if (tabId !== "testrunner") {
    if (state.timerInterval) {
      pauseTimer(true);
    }
    if (typeof rushState !== "undefined" && rushState.timerInterval) {
      clearInterval(rushState.timerInterval);
      rushState.timerInterval = null;
      rushState.isActive = false;
    }
  }

  state.activeTab = tabId;

  // Update navbar tab styling
  document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
    const isCurrent = btn.dataset.tab === tabId;
    btn.className = isCurrent
      ? "nav-tab-btn py-3 px-3 border-b-2 text-xs sm:text-sm text-rose-600 border-rose-600 font-bold transition-colors shrink-0 flex items-center space-x-1.5"
      : "nav-tab-btn py-3 px-3 border-b-2 text-xs sm:text-sm text-slate-500 border-transparent hover:text-slate-900 font-semibold transition-colors shrink-0 flex items-center space-x-1.5";
  });

  // Hide all main view sections
  const viewIds = [
    "view-bank",
    "view-daily",
    "view-diagnostic",
    "view-rush",
    "view-challenge",
    "view-vocab",
    "view-practice",
    "view-mistakes",
    "view-errors",
    "view-analytics",
    "view-calculator"
  ];
  viewIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });

  // Show selected view & initialize content
  if (tabId === "bank") {
    document.getElementById("view-bank")?.classList.remove("hidden");
    loadBankView();
  } else if (tabId === "daily") {
    document.getElementById("view-daily")?.classList.remove("hidden");
    if (typeof loadDailyReviewView === "function") {
      loadDailyReviewView();
    }
  } else if (tabId === "diagnostic") {
    document.getElementById("view-diagnostic")?.classList.remove("hidden");
    if (typeof loadDiagnosticView === "function") {
      loadDiagnosticView();
    }
  } else if (tabId === "rush") {
    document.getElementById("view-rush")?.classList.remove("hidden");
    document.getElementById("rush-start-screen")?.classList.remove("hidden");
    document.getElementById("rush-play-screen")?.classList.add("hidden");
    document.getElementById("rush-gameover-screen")?.classList.add("hidden");
    loadRushLeaderboard();
  } else if (tabId === "challenge") {
    document.getElementById("view-challenge")?.classList.remove("hidden");
    loadChallengeView();
  } else if (tabId === "vocab") {
    document.getElementById("view-vocab")?.classList.remove("hidden");
    loadVocabView();
  } else if (tabId === "testrunner") {
    document.getElementById("view-practice")?.classList.remove("hidden");
    if (!state.currentQuestion) {
      // Pick first unattempted question from bank
      const target = state.bankQuestions.find((q) => q.last_is_correct === null) || state.bankQuestions[0];
      if (target) {
        openQuestionFromBank(target.id);
      } else {
        loadBankView().then(() => {
          if (state.bankQuestions.length > 0) openQuestionFromBank(state.bankQuestions[0].id);
        });
      }
    } else if (state.isTimerManuallyPaused && !state.isSubmitted && state.settings.timer_mode !== "untimed") {
      updatePauseButtonUI(true);
      showTimerPausedPill(true);
      document.getElementById("practice-paused-banner")?.classList.remove("hidden");
      showToast("Question is paused. Click '▶️ Resume' or press P when ready!", "info");
    }
  } else if (tabId === "mistakes") {
    document.getElementById("view-mistakes")?.classList.remove("hidden");
    loadMistakes();
  } else if (tabId === "errors") {
    document.getElementById("view-errors")?.classList.remove("hidden");
    if (typeof loadErrorsView === "function") loadErrorsView();
  } else if (tabId === "analytics") {
    document.getElementById("view-analytics")?.classList.remove("hidden");
    if (typeof loadAnalyticsDashboard === "function") {
      loadAnalyticsDashboard();
    }
  } else if (tabId === "calculator") {
    document.getElementById("view-calculator")?.classList.remove("hidden");
    onScoreSliderChange();
  }
}

function returnToActiveOrigin() {
  stopTimer();
  if (state.sessionMode === "mistakes") {
    switchTab("mistakes");
  } else if (state.sessionMode === "errors") {
    switchTab("errors");
  } else if (state.sessionMode === "challenge") {
    switchTab("challenge");
  } else if (state.sessionMode === "daily_math" || state.sessionMode === "daily_rw" || state.sessionMode === "daily" || state.sessionMode === "daily_remediation" || state.sessionMode === "daily_active_rw" || state.sessionMode === "daily_active_math") {
    switchTab("daily");
  } else if (state.sessionMode === "diagnostic") {
    switchTab("diagnostic");
  } else {
    switchTab("bank");
  }
}

// ============================================================================
// FILTER TREE & BANK VIEW
// ============================================================================
async function loadFilters() {
  try {
    const res = await fetch("/api/filters");
    const data = await res.json();
    state.filterTree = data.filter_tree || {};
    populateDomainDropdown();
  } catch (err) {
    console.error("Failed to load filters:", err);
  }
}

function populateDomainDropdown() {
  const domainSelect = document.getElementById("bank-domain-select");
  if (!domainSelect) return;

  const currentSec = state.bankFilter.section;
  let domains = [];

  if (currentSec === "All") {
    for (const sec in state.filterTree) {
      domains.push(...Object.keys(state.filterTree[sec]));
    }
  } else if (state.filterTree[currentSec]) {
    domains = Object.keys(state.filterTree[currentSec]);
  }

  domains = Array.from(new Set(domains)).sort();

  let html = `<option value="All">All Domains</option>`;
  domains.forEach((d) => {
    html += `<option value="${d}">${d}</option>`;
  });
  domainSelect.innerHTML = html;
  domainSelect.value = state.bankFilter.domain;
  populateSkillDropdown();
}

function onBankDomainChange() {
  state.bankFilter.domain = document.getElementById("bank-domain-select").value;
  state.bankFilter.skill = "All";
  populateSkillDropdown();
  applyBankFilters();
}

function populateSkillDropdown() {
  const skillSelect = document.getElementById("bank-skill-select");
  if (!skillSelect) return;

  const selectedDomain = state.bankFilter.domain;
  let skills = [];

  if (selectedDomain === "All") {
    for (const sec in state.filterTree) {
      for (const dom in state.filterTree[sec]) {
        skills.push(...state.filterTree[sec][dom]);
      }
    }
  } else {
    for (const sec in state.filterTree) {
      if (state.filterTree[sec][selectedDomain]) {
        skills.push(...state.filterTree[sec][selectedDomain]);
      }
    }
  }

  skills = Array.from(new Set(skills)).sort();

  let html = `<option value="All">All Skills</option>`;
  skills.forEach((s) => {
    html += `<option value="${s}">${s}</option>`;
  });
  skillSelect.innerHTML = html;
  skillSelect.value = state.bankFilter.skill;
}

function filterBankSection(sectionName) {
  state.bankFilter.section = sectionName;
  state.bankFilter.domain = "All";
  state.bankFilter.skill = "All";

  // Update section pill active styles
  document.querySelectorAll(".bank-sec-btn").forEach((btn) => {
    const isCurrent = btn.dataset.sec === sectionName;
    btn.className = isCurrent
      ? "bank-sec-btn px-4 py-1.5 rounded-lg text-xs font-bold transition-all bg-slate-900 text-white shadow-xs"
      : "bank-sec-btn px-4 py-1.5 rounded-lg text-xs font-bold transition-all text-slate-700 hover:text-slate-900";
  });

  populateDomainDropdown();
  applyBankFilters();
}

function debounceBankFilter() {
  clearTimeout(bankSearchDebounceTimer);
  bankSearchDebounceTimer = setTimeout(() => {
    state.bankFilter.search = document.getElementById("bank-search-input").value.trim();
    applyBankFilters();
  }, 250);
}

function applyBankFilters() {
  state.bankFilter.domain = document.getElementById("bank-domain-select").value;
  state.bankFilter.skill = document.getElementById("bank-skill-select").value;
  state.bankFilter.status = document.getElementById("bank-status-select").value;
  loadBankView();
}

// --- LOAD QUESTION BANK VIEW (ONEPREP SQUIRCLE GRID) ---
async function loadBankView() {
  const container = document.getElementById("bank-grid-container");
  const counterText = document.getElementById("bank-counter-text");
  if (!container) return;

  container.innerHTML = `<div class="p-12 text-center text-slate-400 font-bold text-sm">Loading questions...</div>`;

  const params = new URLSearchParams();
  if (state.bankFilter.section !== "All") params.append("section", state.bankFilter.section);
  if (state.bankFilter.domain !== "All") params.append("domain", state.bankFilter.domain);
  if (state.bankFilter.skill !== "All") params.append("skill", state.bankFilter.skill);
  if (state.bankFilter.status !== "All") params.append("status", state.bankFilter.status);
  if (state.bankFilter.search) params.append("search", state.bankFilter.search);

  try {
    const res = await fetch(`/api/bank?${params.toString()}`);
    const data = await res.json();

    state.bankQuestions = data.questions || [];

    // Update Header live stats
    const totalEl = document.getElementById("header-total-count");
    if (totalEl) totalEl.textContent = data.total_in_db || 627;
    const attEl = document.getElementById("header-attempted-count");
    if (attEl) attEl.textContent = data.attempted_count || 0;
    const attSubEl = document.getElementById("header-attempts-sub");
    if (attSubEl) {
      attSubEl.textContent = data.total_attempts ? `(${data.total_attempts} att)` : "";
    }
    const solvedPill = document.getElementById("header-solved-pill");
    if (solvedPill && data.attempted_count !== undefined) {
      solvedPill.title = `${data.attempted_count || 0} unique questions solved (${data.total_attempts || data.attempted_count || 0} total practice attempts)`;
    }
    const accEl = document.getElementById("header-accuracy-count");
    if (accEl) accEl.textContent = data.accuracy !== null ? `${data.accuracy}%` : "--";
    const mistEl = document.getElementById("header-mistakes-count");
    if (mistEl) mistEl.textContent = data.active_mistakes || 0;

    const streakBadge = document.getElementById("header-streak-badge");
    if (streakBadge) {
      const streak = data.current_streak || 0;
      streakBadge.innerHTML = `🔥 ${streak} Day${streak === 1 ? "" : "s"}`;
    }

    // Update counter banner
    if (counterText) {
      counterText.textContent = `Showing ${data.total_matching} of ${data.total_in_db} questions`;
    }

    if (state.bankQuestions.length === 0) {
      container.innerHTML = `
        <div class="bg-white p-12 text-center rounded-2xl border-2 border-slate-900 shadow-[3px_3px_0px_#0f172a] space-y-2">
          <span class="text-3xl">🔍</span>
          <h3 class="font-black text-slate-900 text-base">No matching questions found</h3>
          <p class="text-xs text-slate-500">Try adjusting your filters or search keywords.</p>
        </div>
      `;
      return;
    }

    // Group questions by Section & Domain
    const groups = {};
    state.bankQuestions.forEach((q) => {
      const groupKey = `${q.section.toUpperCase()} • ${q.domain.toUpperCase()}`;
      if (!groups[groupKey]) {
        groups[groupKey] = [];
      }
      groups[groupKey].push(q);
    });

    let html = "";
    for (const groupTitle in groups) {
      const qList = groups[groupTitle];
      html += `
        <div class="bg-white p-5 rounded-2xl border-2 border-slate-900 shadow-[3px_3px_0px_#0f172a] space-y-4">
          <!-- Domain Header (OnePrep Style) -->
          <div class="flex items-center justify-between border-b-2 border-slate-900 pb-2">
            <div class="flex items-center space-x-2">
              <span class="px-2 py-0.5 bg-slate-900 text-white text-[10px] font-black rounded tracking-wider">HARD</span>
              <h3 class="text-xs sm:text-sm font-black text-slate-900 tracking-tight uppercase">${groupTitle}</h3>
            </div>
            <span class="text-xs font-black text-slate-500">${qList.length} Items</span>
          </div>

          <!-- Question Cards Row (Flex wrap squircle cards) -->
          <div class="flex flex-wrap gap-2.5 sm:gap-3.5 pt-1">
      `;

      qList.forEach((q, idx) => {
        let statusBadge = "";
        if (q.last_is_correct === 1) {
          statusBadge = `<span class="badge-status badge-correct" title="Solved Correctly">✓</span>`;
        } else if (q.last_is_correct === 0) {
          statusBadge = `<span class="badge-status badge-incorrect" title="Incorrect (Review Needed)">✕</span>`;
        }

        const flagBadge = q.is_bookmarked
          ? `<span class="badge-flag" title="Flagged for review">🚩</span>`
          : "";

        const cardNum = idx + 1;

        html += `
          <div class="oneprep-card ${q.is_bookmarked ? "is-flagged" : ""}" 
               onclick="openQuestionFromBank('${q.id}')"
               title="Question ${cardNum} • ${q.skill}">
            ${statusBadge}
            ${flagBadge}
            <span class="q-num">${cardNum}</span>
            <span class="badge-camera" title="Click to reveal step-by-step solution" onclick="event.stopPropagation(); openSolutionFromBank('${q.id}')">🎥</span>
          </div>
        `;
      });

      html += `
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
  } catch (err) {
    console.error("Failed to load bank:", err);
    container.innerHTML = `<div class="p-12 text-center text-rose-600 font-bold">Error loading questions: ${err.message}</div>`;
  }
}

// ============================================================================
// QUESTION PRACTICE & BLUEBOOK RUNNER
// ============================================================================
async function openQuestionFromBank(questionId) {
  state.sessionMode = "bank";
  const idx = state.bankQuestions.findIndex((q) => q.id === questionId);
  if (idx !== -1) {
    state.currentQuestionList = [...state.bankQuestions];
    state.currentIndex = idx;
  } else {
    state.currentQuestionList = [{ id: questionId }];
    state.currentIndex = 0;
  }

  showPracticeView();
  await loadCurrentQuestionDetails(questionId);
}

async function openSolutionFromBank(questionId) {
  await openQuestionFromBank(questionId);
  revealSolutionDirectly();
}

function showPracticeView() {
  state.activeTab = "testrunner";
  const viewIds = [
    "view-bank",
    "view-daily",
    "view-diagnostic",
    "view-rush",
    "view-challenge",
    "view-vocab",
    "view-mistakes",
    "view-errors",
    "view-analytics",
    "view-calculator"
  ];
  viewIds.forEach((id) => document.getElementById(id)?.classList.add("hidden"));
  document.getElementById("view-practice")?.classList.remove("hidden");

  // Update navbar tab styling to highlight Practice Test tab
  document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
    const isCurrent = btn.dataset.tab === "testrunner";
    btn.className = isCurrent
      ? "nav-tab-btn py-3 px-3 border-b-2 text-xs sm:text-sm text-rose-600 border-rose-600 font-bold transition-colors shrink-0 flex items-center space-x-1.5"
      : "nav-tab-btn py-3 px-3 border-b-2 text-xs sm:text-sm text-slate-500 border-transparent hover:text-slate-900 font-semibold transition-colors shrink-0 flex items-center space-x-1.5";
  });

  updatePracticeContextPill();
}

function updatePracticeContextPill() {
  const backLabel = document.getElementById("practice-back-label");
  const contextPill = document.getElementById("practice-context-pill");

  if (state.sessionMode === "mistakes") {
    if (backLabel) backLabel.textContent = "Mistakes Log";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      contextPill.textContent = `📓 Mistake Review (${state.currentIndex + 1}/${state.currentQuestionList.length})`;
    }
  } else if (state.sessionMode === "challenge") {
    if (backLabel) backLabel.textContent = "Challenge Mode";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      contextPill.textContent = `🎯 99th Percentile (${state.currentIndex + 1}/${state.currentQuestionList.length})`;
    }
  } else if (state.sessionMode === "daily_active_rw") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      const curr = (state.sessionDisplayOffset || 0) + state.currentIndex + 1;
      const tot = state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0);
      contextPill.textContent = `⚡ 📖 English Active Study (${curr}/${tot}) · Instant Retry`;
    }
  } else if (state.sessionMode === "daily_active_math") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      const curr = (state.sessionDisplayOffset || 0) + state.currentIndex + 1;
      const tot = state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0);
      contextPill.textContent = `⚡ 📐 Math Active Study (${curr}/${tot}) · Instant Retry`;
    }
  } else if (state.sessionMode === "daily_math") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      const curr = (state.sessionDisplayOffset || 0) + state.currentIndex + 1;
      const tot = state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0);
      contextPill.textContent = `📅 Math Daily Practice (${curr}/${tot})`;
    }
  } else if (state.sessionMode === "daily_rw") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      const curr = (state.sessionDisplayOffset || 0) + state.currentIndex + 1;
      const tot = state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0);
      contextPill.textContent = `📖 English Daily Practice (${curr}/${tot})`;
    }
  } else if (state.sessionMode === "diagnostic") {
    if (backLabel) backLabel.textContent = "Diagnostic & Map";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      const currentQ = state.currentQuestionList[state.currentIndex];
      const skillText = currentQ && currentQ.skill ? ` • ${currentQ.skill}` : "";
      contextPill.textContent = `🧭 Diagnostic (${state.currentIndex + 1}/${state.currentQuestionList.length})${skillText}`;
    }
  } else if (state.sessionMode === "errors") {
    if (backLabel) backLabel.textContent = "Errors Mode";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      contextPill.textContent = `🎯 Errors Mode (${state.currentIndex + 1}/${state.currentQuestionList.length}) · Beat Your Last Time`;
    }
  } else if (state.sessionMode === "daily_remediation") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      contextPill.textContent = `🔄 Mistake Remediation (${state.currentIndex + 1}/${state.currentQuestionList.length}) • ∞ Infinite Time`;
    }
  } else if (state.sessionMode === "daily") {
    if (backLabel) backLabel.textContent = "Daily Review";
    if (contextPill) {
      contextPill.classList.remove("hidden");
      contextPill.textContent = `📅 Daily Item Review`;
    }
  } else {
    if (backLabel) backLabel.textContent = "Question Bank";
    if (contextPill) contextPill.classList.add("hidden");
  }
}

async function loadCurrentQuestionDetails(questionId) {
  try {
    const res = await fetch(`/api/questions/${questionId}`);
    if (!res.ok) throw new Error("Question not found");
    const q = await res.json();

    // Preserve smart questioning reason if provided in currentQuestionList
    const listed = (state.currentQuestionList || []).find((item) => item.id === questionId);
    if (listed && listed.smart_reason) {
      q.smart_reason = listed.smart_reason;
    }

    state.currentQuestion = q;
    renderQuestion(q);
    updatePracticeContextPill();
  } catch (err) {
    console.error("Failed to load question details:", err);
  }
}

function renderQuestion(q) {
  initQuestionTelemetry(q);
  state.selectedAnswer = null;
  state.eliminatedChoices.clear();
  state.isSubmitted = false;
  state.isLocked = false;
  state.timeSpent = 0;
  state.isTimerPausedOnLock = false;
  state.isTimerManuallyPaused = false;
  state.lockedChoice = null;
  state.lockTimestamp = null;
  state.firstAttemptGraded = false;
  state.retryEliminatedChoices = new Set();

  const retryBanner = document.getElementById("practice-retry-banner");
  if (retryBanner) {
    retryBanner.classList.add("hidden");
    retryBanner.className = "hidden p-4 rounded-2xl bg-amber-50 border-2 border-amber-500 text-amber-950 flex flex-wrap items-center justify-between gap-3 shadow-md";
  }
  document.getElementById("practice-retry-reveal-btn")?.classList.add("hidden");

  showTimerLockPill(false);
  showTimerPausedPill(false);
  updatePauseButtonUI(false);
  document.getElementById("practice-paused-banner")?.classList.add("hidden");
  document.getElementById("timeout-lock-banner")?.classList.add("hidden");
  document.getElementById("spr-override-banner")?.remove();

  // Restore Flag status
  if (q.is_bookmarked) {
    state.flaggedQuestions.add(q.id);
  } else {
    state.flaggedQuestions.delete(q.id);
  }
  updateFlagButtonState();

  // Header badges
  const secBadge = document.getElementById("q-section-badge");
  if (secBadge) secBadge.textContent = q.section;
  const domBadge = document.getElementById("q-domain-badge");
  if (domBadge) domBadge.textContent = q.domain;
  const sklBadge = document.getElementById("q-skill-badge");
  if (sklBadge) sklBadge.textContent = q.skill;

  const diffBadge = document.getElementById("q-difficulty-badge");
  if (diffBadge) {
    diffBadge.textContent = `🔥 ${q.difficulty || "Hard"}`;
    diffBadge.title = `Official College Board Difficulty: ${q.difficulty || "Hard"} (Target Score Band: 680-800)`;
  }

  const smartBadge = document.getElementById("q-smart-badge");
  if (smartBadge) {
    if (q.smart_reason) {
      smartBadge.classList.remove("hidden");
      smartBadge.textContent = `🧠 ${q.smart_reason}`;
      smartBadge.title = q.smart_reason;
    } else {
      smartBadge.classList.add("hidden");
    }
  }

  // Update Next button label
  const isLast = state.currentIndex === (state.currentQuestionList ? state.currentQuestionList.length - 1 : 0);
  const nextBtn = document.getElementById("next-question-btn");
  if (nextBtn) {
    if (isLast) {
      if (state.sessionMode === "daily_active_rw" || state.sessionMode === "daily_active_math") {
        const tot = state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0);
        nextBtn.textContent = `Finish Active Study (${tot}/${tot}) ✓`;
      } else if (state.sessionMode === "daily_math" || state.sessionMode === "daily_rw") {
        const mistakeCount = (state.dailySessionMistakes || []).length;
        nextBtn.textContent = mistakeCount > 0 ? `Finish & Review Mistakes (${mistakeCount}) →` : "Finish Daily Challenge ✓";
      } else if (state.sessionMode === "daily_remediation") {
        nextBtn.textContent = "Finish Remediation ✓";
      } else if (state.sessionMode === "diagnostic") {
        nextBtn.textContent = "Finish Diagnostic ✓";
      } else {
        nextBtn.textContent = "Next →";
      }
    } else {
      nextBtn.textContent = "Next →";
    }
  }

  // Hide timeout lockdown banner and diagnose button
  document.getElementById("timeout-lock-banner")?.classList.add("hidden");
  document.getElementById("diagnose-error-btn")?.classList.add("hidden");
  if (typeof updateOverrideButtons === "function") {
    updateOverrideButtons(q);
  }

  // Reset Dalil dock to AI tab
  setDalilTab("ai");
  const dalilBox = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  if (dalilBox) {
    if (state.sessionMode === "mistakes" || (q.conversation_history && q.conversation_history.length > 0) || q.ai_diagnosis_summary) {
      if (typeof renderMistakeConversationInDalil === "function") {
        renderMistakeConversationInDalil(q);
      }
    } else {
      dalilBox.innerHTML = `
        <div class="flex items-center space-x-2 text-slate-500 font-medium">
          <span>👋</span>
          <span>Ask Dalil anything about this question, request a hint, or select a prompt chip above!</span>
        </div>
      `;
    }
  }

  // Re-enable submit button
  const submitBtn = document.getElementById("submit-answer-btn");
  if (submitBtn) {
    submitBtn.disabled = false;
    if (state.sessionMode === "daily_remediation") {
      submitBtn.textContent = "Submit Review Answer";
      submitBtn.className = "px-6 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#0f172a] transition-all";
    } else if (state.sessionMode === "mistakes") {
      submitBtn.textContent = "Submit Review Answer";
      submitBtn.className = "px-6 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#0f172a] transition-all";
    } else if (state.sessionMode === "daily_active_rw" || state.sessionMode === "daily_active_math") {
      submitBtn.textContent = "Submit Answer";
      submitBtn.className = "px-6 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#0f172a] transition-all";
    } else {
      submitBtn.textContent = "Submit Answer";
      submitBtn.className = "px-6 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#e11d48] transition-all";
    }
  }

  // Build Workspace Layout
  const workspace = document.getElementById("question-workspace-layout");
  if (!workspace) return;

  const isReadingWriting = q.section === "Reading and Writing";
  let stemHtml = q.stem_html || "";
  let promptHtml = q.prompt_html || "";

  // Render options HTML
  let optionsHtml = "";
  if (q.answer_options && q.answer_options.length > 0) {
    optionsHtml = `<div class="space-y-2.5">`;
    q.answer_options.forEach((opt) => {
      const letter = opt.letter;
      const content = opt.content_html || opt.text || "";
      const isPastUserChoice = (state.sessionMode === "mistakes" || q.user_choice) && q.user_choice === letter;
      const pastChoiceBadge = isPastUserChoice
        ? `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 ml-auto mr-1">⚠️ Your Choice</span>`
        : "";
      const extraBorder = isPastUserChoice ? "border-rose-300 bg-rose-50/40" : "border-slate-300 bg-white";
      optionsHtml += `
        <div class="choice-card p-4 rounded-xl cursor-pointer flex items-start space-x-3.5 hover:bg-slate-50 transition-colors border-2 ${extraBorder} shadow-xs"
             id="choice-${letter}" onclick="selectChoice('${letter}')">
          <span class="w-7 h-7 rounded-lg bg-slate-100 border border-slate-400 text-slate-900 text-sm font-black flex items-center justify-center shrink-0">
            ${letter}
          </span>
          <div class="text-sm sm:text-base text-slate-900 font-medium flex-1 pt-0.5 leading-relaxed">${content}</div>
          ${pastChoiceBadge}
          <button type="button" onclick="event.stopPropagation(); eliminateChoice('${letter}')" 
                  class="text-[11px] font-mono text-slate-400 hover:text-rose-600 px-1.5 py-0.5 rounded border border-transparent hover:border-slate-200" 
                  title="Cross out option (X)">
            ✕
          </button>
        </div>
      `;
    });
    optionsHtml += `</div>`;
  } else {
    const prevSprVal = (state.sessionMode === "mistakes" && q.user_choice) ? q.user_choice : "";
    const sprBadge = prevSprVal
      ? `<div class="text-[11px] text-rose-700 font-bold">⚠️ Your previous incorrect answer: <span class="font-mono bg-rose-100 px-1.5 py-0.5 rounded border border-rose-300 font-black">${safeEscapeHtml(prevSprVal)}</span></div>`
      : "";
    optionsHtml = `
      <div class="p-4 bg-slate-50 border-2 border-slate-300 rounded-xl space-y-2">
        <label class="block text-xs font-extrabold text-slate-700">Student-Produced Response (SPR):</label>
        ${sprBadge}
        <input type="text" id="spr-input" placeholder="Type your answer..." oninput="handleSprInput(this.value)" onchange="handleSprInput(this.value)" 
               class="w-48 px-3 py-2 border-2 border-slate-900 rounded-xl text-sm font-bold bg-white focus:outline-hidden focus:ring-2 focus:ring-rose-500" />
      </div>
    `;
  }

  if (isReadingWriting) {
    workspace.innerHTML = `
      <div class="split-reading-layout">
        <div class="reading-passage-pane bg-slate-50 p-6 rounded-2xl border-2 border-slate-200 shadow-xs" id="passage-container">
          <div class="text-xs font-black uppercase text-slate-500 tracking-wider mb-2">Reading Passage</div>
          <div class="text-sm sm:text-base leading-relaxed text-slate-900 space-y-3 font-normal">${promptHtml || stemHtml}</div>
        </div>
        <div class="space-y-5">
          <div class="text-base sm:text-lg font-bold text-slate-950 leading-relaxed">${promptHtml ? stemHtml : ""}</div>
          ${optionsHtml}
        </div>
      </div>
    `;
  } else {
    workspace.innerHTML = `
      <div class="space-y-6 w-full max-w-5xl">
        <div class="text-base sm:text-lg text-slate-950 leading-relaxed font-semibold bg-slate-50 p-6 rounded-2xl border-2 border-slate-200 shadow-xs">
          ${promptHtml}
          ${stemHtml}
        </div>
        ${optionsHtml}
      </div>
    `;
  }

  // Math & KaTeX Typesetting
  typesetMath(workspace);

  // Desmos calculator: restore previous work if available (mistake review), else reset blank
  if (q.desmos_state || (q.desmos_expressions && q.desmos_expressions.length > 0)) {
    if (typeof loadSavedDesmosState === "function") {
      loadSavedDesmosState(q.desmos_state, q.desmos_expressions);
    }
  } else if (typeof resetDesmos === "function") {
    resetDesmos();
  }

  // Load saved notes/highlights
  loadQuestionAnnotations(q.id);

  // Errors Mode: show last-attempt comparison panel above the question
  if (typeof renderErrorsComparisonPanel === "function") {
    renderErrorsComparisonPanel(q);
  }

  startTimer();
}

function revealSolutionDirectly() {
  const q = state.currentQuestion;
  if (!q) return;

  stopTimer();
  state.isSubmitted = true;
  state.isLocked = true;

  setDalilTab("explanation");

  const icon = document.getElementById("explanation-status-icon");
  const text = document.getElementById("explanation-status-text");
  const content = document.getElementById("explanation-content");

  if (icon) icon.textContent = "💡";
  if (text) {
    text.textContent = "Official College Board Solution";
    text.className = "font-black text-slate-900 text-base";
  }

  // Highlight correct answer
  (q.correct_answers || []).forEach((ans) => {
    const c = document.getElementById(`choice-${ans}`);
    if (c) c.classList.add("correct");
  });

  if (content) {
    content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
    typesetMath(content);
  }
}

// Choice Selection & Elimination with Smart Answer-Lock Timing
function selectChoice(letter) {
  if (state.isLocked || state.isSubmitted) return;
  if (state.eliminatedChoices.has(letter)) return;
  if (state.retryEliminatedChoices && state.retryEliminatedChoices.has(letter)) {
    if (typeof showToast === "function") {
      showToast(`Choice ${letter} is already eliminated. Pick another option!`, "info");
    }
    return;
  }

  recordUserAction("choice_selected", letter);

  const prevChoice = state.selectedAnswer;
  state.selectedAnswer = letter;
  if (typeof sounds !== "undefined") sounds.playClick();

  document.querySelectorAll(".choice-card").forEach((card) => {
    card.classList.remove("selected", "border-blue-600", "bg-blue-50");
  });

  const card = document.getElementById(`choice-${letter}`);
  if (card) {
    card.classList.add("selected", "border-blue-600", "bg-blue-50");
  }

  handleAnswerLock(letter, prevChoice);
}

let sprDebounceTimer = null;
function handleSprInput(val) {
  if (state.isLocked || state.isSubmitted) return;
  recordUserAction("spr_typed", val);
  clearTimeout(sprDebounceTimer);
  sprDebounceTimer = setTimeout(() => {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      const prev = state.selectedAnswer;
      state.selectedAnswer = trimmed;
      handleAnswerLock(trimmed, prev);
    } else if (state.isTimerPausedOnLock) {
      // Input cleared: resume active timer and add deliberation
      const now = Date.now();
      if (state.lockTimestamp) {
        const elapsedSec = Math.max(1, Math.round((now - state.lockTimestamp) / 1000));
        state.timeSpent += elapsedSec;
        state.timerSeconds = Math.max(0, state.timerSeconds - elapsedSec);
      }
      state.isTimerPausedOnLock = false;
      state.lockedChoice = null;
      state.lockTimestamp = null;
      state.selectedAnswer = null;
      updateTimerUI();
      showTimerLockPill(false);
    }
  }, 400);
}

function handleAnswerLock(newChoice, prevChoice) {
  const now = Date.now();

  // 1. First time locking an answer for this question:
  if (!state.isTimerPausedOnLock) {
    state.isTimerPausedOnLock = true;
    state.lockedChoice = newChoice;
    state.lockTimestamp = now;
    showTimerLockPill(true, state.timeSpent);
    return;
  }

  // 2. Re-selected the exact same choice already locked:
  if (state.lockedChoice === newChoice) {
    return;
  }

  // 3. User CHANGED their answer from last locked choice to a new one:
  // Add the elapsed deliberation time between the last lock and this new choice!
  if (state.lockTimestamp) {
    const elapsedSec = Math.max(1, Math.round((now - state.lockTimestamp) / 1000));
    state.timeSpent += elapsedSec;
    state.timerSeconds = Math.max(0, state.timerSeconds - elapsedSec);

    state.lockedChoice = newChoice;
    state.lockTimestamp = now;

    updateTimerUI();
    showTimerLockPill(true, state.timeSpent, `+${elapsedSec}s deliberation`);

    // Check timeout if auto-lock enabled
    if (state.timerSeconds <= 0 && state.settings.lock_on_timeout) {
      stopTimer();
      handleTimeout();
      return;
    }
  } else {
    state.lockedChoice = newChoice;
    state.lockTimestamp = now;
    showTimerLockPill(true, state.timeSpent);
  }
}

function eliminateChoice(letter) {
  if (state.isLocked || state.isSubmitted) return;
  recordUserAction("choice_eliminated", letter);

  const card = document.getElementById(`choice-${letter}`);
  if (!card) return;

  if (state.eliminatedChoices.has(letter)) {
    state.eliminatedChoices.delete(letter);
    card.classList.remove("eliminated");
  } else {
    state.eliminatedChoices.add(letter);
    card.classList.add("eliminated");
    if (state.selectedAnswer === letter) {
      // User eliminated their active locked choice: resume timer & add deliberation
      const now = Date.now();
      if (state.isTimerPausedOnLock && state.lockTimestamp) {
        const elapsedSec = Math.max(1, Math.round((now - state.lockTimestamp) / 1000));
        state.timeSpent += elapsedSec;
        state.timerSeconds = Math.max(0, state.timerSeconds - elapsedSec);
        state.isTimerPausedOnLock = false;
        state.lockedChoice = null;
        state.lockTimestamp = null;
        updateTimerUI();
        showTimerLockPill(false);
        showToast(`Choice eliminated. Timer resumed (+${elapsedSec}s deliberation).`, "info");
      }
      state.selectedAnswer = null;
      card.classList.remove("selected");
    }
  }
}

function showTimerLockPill(isLocked, seconds, extraNote = "") {
  const pill = document.getElementById("timer-lock-pill");
  const submitBtn = document.getElementById("submit-answer-btn");

  if (isLocked) {
    if (pill) {
      pill.classList.remove("hidden");
      pill.innerHTML = `🔒 <span>${seconds}s locked</span>`;
      pill.title = "Answer locked — timer paused. Take your time to review or submit!";
    }
    if (submitBtn && !state.isSubmitted) {
      submitBtn.textContent = `Submit Answer (${seconds}s)`;
    }
    if (extraNote) {
      showToast(`Answer changed: ${extraNote}. Locked at ${seconds}s.`, "info");
    }
  } else {
    if (pill) pill.classList.add("hidden");
    if (submitBtn && !state.isSubmitted) {
      submitBtn.textContent = "Submit Answer";
    }
  }
}

function setConfidence(level) {
  state.confidence = level;
  document.querySelectorAll(".confidence-pill").forEach((btn) => {
    const isCurrent = btn.dataset.conf === level;
    btn.className = isCurrent
      ? "confidence-pill px-3 py-1.5 text-xs font-bold rounded-xl border border-rose-500 bg-rose-50 text-rose-700 transition-all"
      : "confidence-pill px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-all";
  });
}

async function submitCurrentAnswer(isTimeout = false) {
  if (state.isSubmitted) return;
  stopTimer();
  state.isTimerManuallyPaused = false;
  showTimerPausedPill(false);
  updatePauseButtonUI(false);
  document.getElementById("practice-paused-banner")?.classList.add("hidden");
  const pauseBtn = document.getElementById("pause-timer-btn");
  if (pauseBtn) pauseBtn.disabled = true;

  const q = state.currentQuestion;
  if (!q) return;

  let chosen = state.selectedAnswer;
  const sprInput = document.getElementById("spr-input");
  if (sprInput) {
    chosen = sprInput.value.trim();
  }

  const correctList = (q.correct_answers || []).map((a) => String(a).trim().toUpperCase());
  let isCorrect = chosen ? isAnswerEquivalentlyCorrect(chosen, q.correct_answers) : false;

  // 0. ACTIVE STUDY MODE (Instant Feedback & Blind Retry: 1 Timer, Wrong Attempt Logged in DB, Answer Kept Secret Until Solved on Retry)
  if (state.sessionMode === "daily_active_rw" || state.sessionMode === "daily_active_math") {
    const isFirstAttempt = !state.firstAttemptGraded;

    if (isFirstAttempt) {
      if (!chosen && !isTimeout) {
        showToast("Please select an answer before submitting!", "info");
        return;
      }

      state.firstAttemptGraded = true;

      // Finalize telemetry
      const telemetry = finalizeQuestionTelemetry(q, isTimeout);
      const desmosExprs = typeof getDesmosExpressionsList === "function" ? getDesmosExpressionsList() : [];
      const desmosSt = typeof getDesmosState === "function" ? getDesmosState() : null;

      // 1. Submit FIRST official attempt to server (records in database attempts, mistake_bank, daily_logs!)
      try {
        const resp = await fetch(`/api/questions/${q.id}/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            selected_answer: chosen || "",
            time_spent_seconds: state.timeSpent,
            timed_out: isTimeout,
            confidence: state.confidence,
            timing_telemetry: telemetry,
            desmos_expressions: desmosExprs,
            desmos_state: desmosSt,
          }),
        });
        if (resp.ok) {
          const resData = await resp.json();
          if (typeof resData.is_correct === "boolean") {
            isCorrect = resData.is_correct;
          }
          if (Array.isArray(resData.correct_answers) && resData.correct_answers.length > 0) {
            q.correct_answers = resData.correct_answers;
          }
        }
        updateLiveHeaderStats();
        if (typeof refreshDailyIfActive === "function") refreshDailyIfActive();
      } catch (err) {
        console.error("Failed to submit active study attempt:", err);
      }

      if (isCorrect) {
        // Solved correctly on first attempt!
        state.isSubmitted = true;
        state.isLocked = true;
        stopTimer();
        if (typeof sounds !== "undefined") sounds.playSuccess();
        showToast("🎉 Correct on First Try! Excellent work.", "success");

        if (sprInput) {
          sprInput.classList.remove("border-rose-500", "bg-rose-50");
          sprInput.classList.add("border-emerald-600", "bg-emerald-50", "text-emerald-950");
          sprInput.disabled = true;
        }

        // Highlight correct choice
        (q.correct_answers || []).forEach((ans) => {
          const c = document.getElementById(`choice-${ans}`);
          if (c) c.classList.add("correct");
        });

        // Reveal rationale in Dalil dock
        setDalilTab("explanation");
        const icon = document.getElementById("explanation-status-icon");
        const text = document.getElementById("explanation-status-text");
        const content = document.getElementById("explanation-content");
        if (icon) icon.textContent = "✅";
        if (text) {
          text.textContent = "Correct on First Try!";
          text.className = "font-black text-emerald-600 text-base";
        }
        if (content) {
          content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
          typesetMath(content);
        }

        const submitBtn = document.getElementById("submit-answer-btn");
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Correct ✓";
          submitBtn.className = "px-6 py-2 bg-emerald-600 text-white text-xs font-extrabold rounded-xl border-2 border-emerald-700 shadow-xs";
        }
      } else {
        // Wrong on first attempt!
        // DO NOT reveal correct answer!
        // DO NOT reveal explanation!
        if (typeof sounds !== "undefined") sounds.playWarningPulse();

        if (sprInput) {
          sprInput.classList.add("border-rose-500", "bg-rose-50");
        }

        if (!state.dailySessionMistakes) state.dailySessionMistakes = [];
        if (!state.dailySessionMistakes.some((item) => item.id === q.id)) {
          state.dailySessionMistakes.push(q);
        }

        if (chosen) {
          state.retryEliminatedChoices.add(chosen);
          const c = document.getElementById(`choice-${chosen}`);
          if (c) {
            c.classList.add("incorrect", "opacity-60");
            c.classList.remove("selected", "border-blue-600", "bg-blue-50");
          }
        }

        // Show Retry Banner
        const banner = document.getElementById("practice-retry-banner");
        const bannerTitle = document.getElementById("practice-retry-title");
        const bannerMsg = document.getElementById("practice-retry-msg");
        const revealBtn = document.getElementById("practice-retry-reveal-btn");

        if (banner) {
          banner.classList.remove("hidden");
          banner.className = "p-4 rounded-2xl bg-amber-50 border-2 border-amber-500 text-amber-950 flex flex-wrap items-center justify-between gap-3 shadow-md";
        }
        const dispLabel = sprInput ? `Response "${chosen}"` : `Choice ${chosen}`;
        if (bannerTitle) bannerTitle.textContent = chosen ? `❌ ${dispLabel} is Incorrect!` : "⏱️ Time Expired / Incorrect!";
        if (bannerMsg) bannerMsg.textContent = "Your first attempt is recorded as a mistake in your records. The correct answer remains secret. Re-read the problem and try again!";
        if (revealBtn) revealBtn.classList.remove("hidden");

        // Keep Dalil explanation locked!
        setDalilTab("explanation");
        const icon = document.getElementById("explanation-status-icon");
        const text = document.getElementById("explanation-status-text");
        const content = document.getElementById("explanation-content");
        if (icon) icon.textContent = "🔒";
        if (text) {
          text.textContent = "Explanation Locked";
          text.className = "font-black text-amber-600 text-base";
        }
        if (content) {
          content.innerHTML = `<div class="p-4 bg-amber-50 rounded-xl border border-amber-300 text-amber-900 font-bold text-xs space-y-1">
            <div class="flex items-center space-x-1.5 text-amber-950 font-black">
              <span>🔒</span>
              <span>Solution &amp; Explanation Hidden</span>
            </div>
            <p>Solve the question on retry above to unlock the official College Board explanation and confirm your understanding.</p>
          </div>`;
        }

        // GRANT RETRY TIME: Start fresh countdown timer for the retry!
        state.isSubmitted = false;
        state.isLocked = false;
        state.selectedAnswer = null;
        startTimer();

        // Update submit button
        const submitBtn = document.getElementById("submit-answer-btn");
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Check Retry ↻";
          submitBtn.className = "px-6 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold rounded-xl border-2 border-amber-800 shadow-[2px_2px_0px_#78350f] transition-all";
        }
      }
      return;
    }

    // RETRY ATTEMPT
    if (!chosen) {
      showToast("Please choose or enter an answer to test your retry!", "info");
      return;
    }

    if (isCorrect) {
      // Solved on retry!
      state.isSubmitted = true;
      state.isLocked = true;
      stopTimer();
      if (typeof sounds !== "undefined") sounds.playSuccess();
      showToast("🎯 Solved on Retry! Well done persevering.", "success");

      if (sprInput) {
        sprInput.classList.remove("border-rose-500", "bg-rose-50");
        sprInput.classList.add("border-emerald-600", "bg-emerald-50", "text-emerald-950");
        sprInput.disabled = true;
      }

      // Highlight correct choice
      (q.correct_answers || []).forEach((ans) => {
        const c = document.getElementById(`choice-${ans}`);
        if (c) c.classList.add("correct");
      });

      // Update Retry Banner to emerald celebration
      const banner = document.getElementById("practice-retry-banner");
      const bannerTitle = document.getElementById("practice-retry-title");
      const bannerMsg = document.getElementById("practice-retry-msg");
      const revealBtn = document.getElementById("practice-retry-reveal-btn");
      if (banner) {
        banner.className = "p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-500 text-emerald-950 flex flex-wrap items-center justify-between gap-3 shadow-md";
      }
      if (bannerTitle) bannerTitle.textContent = "🎯 Solved on Retry!";
      if (bannerMsg) bannerMsg.textContent = "Great job figuring it out! Note: Your initial attempt was recorded as incorrect in your records.";
      if (revealBtn) revealBtn.classList.add("hidden");

      // Reveal full explanation in Dalil dock
      setDalilTab("explanation");
      const icon = document.getElementById("explanation-status-icon");
      const text = document.getElementById("explanation-status-text");
      const content = document.getElementById("explanation-content");
      if (icon) icon.textContent = "🎯";
      if (text) {
        text.textContent = "Solved on Retry (First try: Incorrect)";
        text.className = "font-black text-amber-600 text-base";
      }
      if (content) {
        content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
        typesetMath(content);
      }

      const submitBtn = document.getElementById("submit-answer-btn");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Solved on Retry ✓";
        submitBtn.className = "px-6 py-2 bg-emerald-600 text-white text-xs font-extrabold rounded-xl border-2 border-emerald-700 shadow-xs";
      }
    } else {
      // Wrong on retry again!
      if (typeof sounds !== "undefined") sounds.playWarningPulse();
      if (sprInput) {
        sprInput.classList.add("border-rose-500", "bg-rose-50");
      }
      if (chosen) {
        state.retryEliminatedChoices.add(chosen);
        const c = document.getElementById(`choice-${chosen}`);
        if (c) {
          c.classList.add("incorrect", "opacity-60");
          c.classList.remove("selected", "border-blue-600", "bg-blue-50");
        }
      }
      const bannerTitle = document.getElementById("practice-retry-title");
      const bannerMsg = document.getElementById("practice-retry-msg");
      const revealBtn = document.getElementById("practice-retry-reveal-btn");
      const dispLabel = sprInput ? `Response "${chosen}"` : `Choice ${chosen}`;
      if (bannerTitle) bannerTitle.textContent = `❌ ${dispLabel} is also incorrect.`;
      if (bannerMsg) bannerMsg.textContent = "Still not the right answer. Review carefully and try again!";
      if (revealBtn) revealBtn.classList.remove("hidden");
      state.selectedAnswer = null;
      document.querySelectorAll(".choice-card").forEach((card) => {
        card.classList.remove("selected", "border-blue-600", "bg-blue-50");
      });
    }
    return;
  }

  // 1. DAILY REMEDIATION MODE (Infinite Time, "Wrong but Understood")
  if (state.sessionMode === "daily_remediation") {
    if (isCorrect) {
      state.isSubmitted = true;
      state.isLocked = true;
      try {
        await fetch("/api/daily/remediate-attempt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question_id: q.id, success: true }),
        });
      } catch (err) {
        console.error("Failed to mark attempt as remediated:", err);
      }

      if (typeof sounds !== "undefined") sounds.playSuccess();
      showToast("🟡 Solved! Recorded as 'Wrong, but Understood' in your review log.", "success");

      const icon = document.getElementById("explanation-status-icon");
      const text = document.getElementById("explanation-status-text");
      if (icon) icon.textContent = "🟡";
      if (text) {
        text.textContent = "Solved in Review (Wrong on Test, but Understood)";
        text.className = "font-black text-amber-600 text-base";
      }

      (q.correct_answers || []).forEach((ans) => {
        const c = document.getElementById(`choice-${ans}`);
        if (c) c.classList.add("correct");
      });

      const submitBtn = document.getElementById("submit-answer-btn");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Understood ✓";
        submitBtn.className = "px-6 py-2 bg-amber-500 text-white text-xs font-extrabold rounded-xl border-2 border-amber-600 shadow-xs";
      }

      // Show solution tab (silent AI - Dalil only responds when asked)
      setDalilTab("explanation");
      const content = document.getElementById("explanation-content");
      if (content) {
        content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
        typesetMath(content);
      }

      if (typeof refreshDailyIfActive === "function") {
        refreshDailyIfActive();
      }
    } else {
      if (typeof sounds !== "undefined") sounds.playWarningPulse();
      showToast("Not quite right yet. Take your time, draw or use scratchpad, or ask Dalil for a hint!", "info");
      state.isSubmitted = false;
      state.isLocked = false;
      if (chosen) {
        const c = document.getElementById(`choice-${chosen}`);
        if (c) c.classList.add("incorrect");
      }
    }
    return;
  }

  // 2. STANDARD / TIMED SESSIONS
  state.isSubmitted = true;
  state.isLocked = true;

  // Track daily session mistakes for end-of-session remediation
  if (state.sessionMode === "daily_math" || state.sessionMode === "daily_rw") {
    if (!isCorrect) {
      if (!state.dailySessionMistakes) state.dailySessionMistakes = [];
      if (!state.dailySessionMistakes.some((item) => item.id === q.id)) {
        state.dailySessionMistakes.push(q);
      }
    }
    const isLast = state.currentIndex === (state.currentQuestionList ? state.currentQuestionList.length - 1 : 0);
    const nextBtn = document.getElementById("next-question-btn");
    if (isLast && nextBtn) {
      const count = (state.dailySessionMistakes || []).length;
      nextBtn.textContent = count > 0 ? `Finish & Review Mistakes (${count}) →` : "Finish Daily Challenge ✓";
    }
  }

  // Finalize question timing telemetry
  const telemetry = finalizeQuestionTelemetry(q, isTimeout);

  // Post attempt to server
  try {
    const desmosExprs = typeof getDesmosExpressionsList === "function" ? getDesmosExpressionsList() : [];
    const desmosSt = typeof getDesmosState === "function" ? getDesmosState() : null;

    const res = await fetch(`/api/questions/${q.id}/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        selected_answer: chosen,
        time_spent_seconds: state.timeSpent,
        timed_out: isTimeout,
        confidence: state.confidence,
        timing_telemetry: telemetry,
        desmos_expressions: desmosExprs,
        desmos_state: desmosSt,
      }),
    });
    let resData = null;
    if (res.ok) {
      resData = await res.json();
      if (typeof resData.is_correct === "boolean") {
        isCorrect = resData.is_correct;
      }
      if (Array.isArray(resData.correct_answers) && resData.correct_answers.length > 0) {
        q.correct_answers = resData.correct_answers;
      }
      if (isCorrect && state.dailySessionMistakes) {
        state.dailySessionMistakes = state.dailySessionMistakes.filter((item) => item.id !== q.id);
      }
    }

    // Spaced Repetition progression toast
    if (resData && resData.review_progression && resData.review_progression.is_review) {
      const rev = resData.review_progression;
      if (isCorrect) {
        if (rev.mastered) {
          showToast("🏆 Mastered! Question graduated from Spaced Repetition!", "success");
        } else {
          showToast(`📈 Spaced Review Passed! Advanced to Level ${rev.repetition_level} (Next review: ${rev.next_review_date})`, "success");
        }
      } else {
        showToast("⚠️ Mistake on review! Spaced repetition interval reset to Day 1 review.", "info");
      }
    }

    // Update bank item and card in real time
    state.isCorrect = isCorrect;
    q.last_is_correct = isCorrect ? 1 : 0;
    const bankItem = state.bankQuestions.find((item) => item.id === q.id);
    if (bankItem) bankItem.last_is_correct = isCorrect ? 1 : 0;

    const bankCards = document.querySelectorAll(`[onclick*="${q.id}"]`);
    bankCards.forEach((card) => {
      card.querySelector(".badge-status")?.remove();
      const statusBadge = document.createElement("span");
      statusBadge.className = isCorrect ? "badge-status badge-correct" : "badge-status badge-incorrect";
      statusBadge.title = isCorrect ? "Solved Correctly" : "Incorrect (Review Needed)";
      statusBadge.textContent = isCorrect ? "✓" : "✕";
      card.prepend(statusBadge);
    });

    updateLiveHeaderStats();
    if (typeof refreshDailyIfActive === "function") {
      refreshDailyIfActive();
    }
  } catch (err) {
    console.error("Failed to submit attempt:", err);
  }

  // Audio Cue
  if (typeof sounds !== "undefined") {
    if (isTimeout) {
      sounds.playLockdown();
    } else if (isCorrect) {
      sounds.playSuccess();
    } else {
      sounds.playWarningPulse();
    }
  }

  // Reveal rationale in Dalil dock
  setDalilTab("explanation");
  const icon = document.getElementById("explanation-status-icon");
  const text = document.getElementById("explanation-status-text");
  const content = document.getElementById("explanation-content");
  const diagnoseBtn = document.getElementById("diagnose-error-btn");

  if (isCorrect) {
    if (icon) icon.textContent = "✅";
    if (text) {
      text.textContent = "Correct!";
      text.className = "font-black text-emerald-600 text-base";
    }
    diagnoseBtn?.classList.add("hidden");
  } else {
    if (icon) icon.textContent = isTimeout ? "⏱️" : "❌";
    if (text) {
      text.textContent = isTimeout ? "Timed Out" : "Incorrect";
      text.className = "font-black text-rose-600 text-base";
    }
    diagnoseBtn?.classList.remove("hidden");
  }

  // Highlight choices
  (q.correct_answers || []).forEach((ans) => {
    const c = document.getElementById(`choice-${ans}`);
    if (c) c.classList.add("correct");
  });
  if (!isCorrect && chosen) {
    const c = document.getElementById(`choice-${chosen}`);
    if (c) c.classList.add("incorrect");
  }
  if (sprInput) {
    if (isCorrect) {
      sprInput.classList.remove("border-rose-500", "bg-rose-50");
      sprInput.classList.add("border-emerald-600", "bg-emerald-50", "text-emerald-950");
    } else {
      sprInput.classList.add("border-rose-500", "bg-rose-50");
    }
  }

  if (content) {
    content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
    typesetMath(content);
  }

  // Cache desmos graph if present
  if (typeof cacheDesmosForQuestion === "function") {
    cacheDesmosForQuestion(q.id);
  }

  // Update override / swap button state
  if (typeof updateOverrideButtons === "function") {
    updateOverrideButtons(q, isCorrect);
  }

  // Errors Mode: reveal last answer + compare this time vs last time
  if (typeof updateErrorsComparisonAfterSubmit === "function") {
    updateErrorsComparisonAfterSubmit(q, isCorrect, chosen, isTimeout);
  }
}

function revealAnswerOnGiveUp() {
  const q = state.currentQuestion;
  if (!q || state.isSubmitted) return;
  stopTimer();
  state.isSubmitted = true;
  state.isLocked = true;

  // Highlight correct choice
  (q.correct_answers || []).forEach((ans) => {
    const c = document.getElementById(`choice-${ans}`);
    if (c) c.classList.add("correct");
  });

  const banner = document.getElementById("practice-retry-banner");
  const bannerTitle = document.getElementById("practice-retry-title");
  const bannerMsg = document.getElementById("practice-retry-msg");
  const revealBtn = document.getElementById("practice-retry-reveal-btn");
  if (banner) {
    banner.className = "p-4 rounded-2xl bg-slate-100 border-2 border-slate-400 text-slate-900 flex flex-wrap items-center justify-between gap-3 shadow-md";
  }
  if (bannerTitle) bannerTitle.textContent = "💡 Solution Revealed";
  if (bannerMsg) bannerMsg.textContent = "The correct answer is highlighted in green. Study the full explanation in the Dalil dock below.";
  if (revealBtn) revealBtn.classList.add("hidden");

  // Reveal rationale
  setDalilTab("explanation");
  const icon = document.getElementById("explanation-status-icon");
  const text = document.getElementById("explanation-status-text");
  const content = document.getElementById("explanation-content");
  if (icon) icon.textContent = "💡";
  if (text) {
    text.textContent = "Solution Revealed";
    text.className = "font-black text-slate-800 text-base";
  }
  if (content) {
    content.innerHTML = q.rationale_html || q.rationale_markdown || "Explanation not provided.";
    typesetMath(content);
  }

  const submitBtn = document.getElementById("submit-answer-btn");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Revealed 💡";
  }
}

function navigateQuestion(direction) {
  const newIdx = state.currentIndex + direction;
  if (newIdx >= 0 && newIdx < state.currentQuestionList.length) {
    state.currentIndex = newIdx;
    if (typeof saveActiveStudySession === "function") saveActiveStudySession();
    const nextQ = state.currentQuestionList[newIdx];
    if (state.sessionMode === "mistakes") {
      reviewSingleMistake(nextQ.id);
    } else {
      loadCurrentQuestionDetails(nextQ.id);
    }
  } else if (direction === 1 && newIdx >= state.currentQuestionList.length) {
    handleSessionEndOfList();
  }
}

function handleSessionEndOfList() {
  if (state.sessionMode === "daily_active_rw" || state.sessionMode === "daily_active_math") {
    const secKey = state.sessionMode === "daily_active_rw" ? "rw" : "math";
    if (typeof clearActiveStudySession === "function") clearActiveStudySession(secKey);
    const mistakes = state.dailySessionMistakes || [];
    const completedCount = state.currentQuestionList ? state.currentQuestionList.length : 0;
    const tot = state.sessionDisplayTotal || completedCount;
    const firstTry = Math.max(0, completedCount - mistakes.length);
    const accPct = completedCount > 0 ? Math.round((firstTry / completedCount) * 100) : 0;
    showToast(`🎉 Active Daily Study completed! Reached ${tot}/${tot} questions completed today (${accPct}% first attempt accuracy). All missed items saved to Mistake Bank!`, "success");
    returnToActiveOrigin();
    return;
  } else if (state.sessionMode === "daily_math" || state.sessionMode === "daily_rw") {
    const mistakes = state.dailySessionMistakes || [];
    if (mistakes.length > 0) {
      startDailyRemediationFlow(mistakes);
    } else {
      showToast("🎉 Perfect Daily Challenge! All questions solved correctly.", "success");
      returnToActiveOrigin();
    }
  } else if (state.sessionMode === "daily_remediation") {
    showToast("🎉 Remediation completed! Missed questions reviewed and logged as understood.", "success");
    returnToActiveOrigin();
  } else if (state.sessionMode === "diagnostic") {
    showToast("🎉 Diagnostic complete! Your Skill Map has been updated.", "success");
    returnToActiveOrigin();
  } else if (state.sessionMode === "mistakes") {
    showToast("🎉 Mistake review session finished! Your spaced repetition progress has been saved.", "success");
    returnToActiveOrigin();
  } else if (state.sessionMode === "errors") {
    const total = state.currentQuestionList ? state.currentQuestionList.length : 0;
    const solved = (state.errorsSessionResults || []).filter((r) => r.correct).length;
    const avgDelta = (() => {
      const ds = (state.errorsSessionResults || [])
        .map((r) => r.delta)
        .filter((d) => typeof d === "number");
      if (!ds.length) return null;
      return Math.round(ds.reduce((a, b) => a + b, 0) / ds.length);
    })();
    let msg = `🎯 Errors Mode finished! ${solved}/${total} solved correctly.`;
    if (avgDelta !== null) {
      msg += avgDelta < 0 ? ` You were ${Math.abs(avgDelta)}s faster than last time on average. ⚡`
        : avgDelta > 0 ? ` You were ${avgDelta}s slower than last time on average.`
        : " Pace matched your last time exactly.";
    }
    showToast(msg, solved === total ? "success" : "info");
    state.errorsSessionResults = [];
    returnToActiveOrigin();
  } else {
    showToast("Reached the end of this question set.", "info");
  }
}

function startDailyRemediationFlow(mistakes) {
  if (!mistakes || mistakes.length === 0) {
    returnToActiveOrigin();
    return;
  }
  state.currentQuestionList = [...mistakes];
  state.currentIndex = 0;
  state.sessionMode = "daily_remediation";
  stopTimer();
  showToast(`Starting Infinite-Time Review for ${mistakes.length} missed question(s). No timer pressure!`, "info");
  showPracticeView();
  loadCurrentQuestionDetails(mistakes[0].id);
}

// ============================================================================
// PACING TIMER & BLUEBOOK CONTROLS
// ============================================================================
function startTimer() {
  stopTimer();
  state.isTimerManuallyPaused = false;
  updatePauseButtonUI(false);
  showTimerPausedPill(false);
  document.getElementById("practice-paused-banner")?.classList.add("hidden");

  const pauseBtn = document.getElementById("pause-timer-btn");
  if (pauseBtn) pauseBtn.disabled = false;

  updateTimerBadgeInHeader();

  if (state.settings.timer_mode === "untimed" || state.sessionMode === "daily_remediation") {
    document.getElementById("timer-container")?.classList.add("hidden");
    if (pauseBtn) pauseBtn.classList.add("hidden");
    return;
  }
  document.getElementById("timer-container")?.classList.remove("hidden");
  if (pauseBtn) pauseBtn.classList.remove("hidden");

  const isMath = state.currentQuestion && state.currentQuestion.section === "Math";
  state.timerTotalSeconds = state.settings.timer_mode === "custom"
    ? (state.settings.custom_timer_seconds || 120)
    : (state.settings.timer_mode === "pace"
        ? (isMath ? 71 : 64)
        : (state.settings.custom_timer_seconds || 120));

  state.timerSeconds = state.timerTotalSeconds;
  state.timeSpent = 0;
  updateTimerUI();

  runTimerInterval();
}

function runTimerInterval() {
  stopTimer();
  state.timerInterval = setInterval(() => {
    // If an answer is locked or timer is paused, pause countdown & timeSpent!
    if (state.isTimerPausedOnLock || state.isTimerManuallyPaused) {
      return;
    }

    state.timerSeconds--;
    state.timeSpent++;
    updateTimerUI();

    if (state.timerSeconds === 30 && typeof sounds !== "undefined") {
      sounds.playPacingCue();
    } else if (state.timerSeconds === 10 && typeof sounds !== "undefined") {
      sounds.playWarningPulse();
    }

    if (state.timerSeconds <= 0) {
      stopTimer();
      handleTimeout();
    }
  }, 1000);
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

let lastTimerToggleTimestamp = 0;

function toggleTimerPause() {
  const now = Date.now();
  if (now - lastTimerToggleTimestamp < 250) {
    return;
  }
  lastTimerToggleTimestamp = now;

  if (!state.currentQuestion || state.isSubmitted || state.settings.timer_mode === "untimed" || state.sessionMode === "daily_remediation") {
    return;
  }
  if (state.isTimerManuallyPaused) {
    resumeTimer();
  } else {
    pauseTimer(false);
  }
}

function pauseTimer(isAuto = false) {
  if (state.isSubmitted || !state.currentQuestion) return;
  stopTimer();
  state.isTimerManuallyPaused = true;
  updatePauseButtonUI(true);
  showTimerPausedPill(true);
  document.getElementById("practice-paused-banner")?.classList.remove("hidden");
  updateTimerUI();
  if (!isAuto) {
    showToast("Question timer paused ⏸️", "info");
  }
}

function resumeTimer() {
  if (state.isSubmitted || state.timerSeconds <= 0 || !state.currentQuestion) return;
  state.isTimerManuallyPaused = false;
  updatePauseButtonUI(false);
  showTimerPausedPill(false);
  document.getElementById("practice-paused-banner")?.classList.add("hidden");
  updateTimerUI();
  runTimerInterval();
  showToast("Timer resumed ▶️", "info");
}

function updatePauseButtonUI(isPaused) {
  const icon = document.getElementById("pause-timer-icon");
  const text = document.getElementById("pause-timer-text");
  const btn = document.getElementById("pause-timer-btn");
  if (!btn) return;

  if (isPaused) {
    if (icon) icon.textContent = "▶️";
    if (text) text.textContent = "Resume";
    btn.className = "text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-400 px-2 py-0.5 rounded-lg ml-1 flex items-center space-x-1 transition-all shadow-xs";
    btn.title = "Resume Question Timer (Press P)";
  } else {
    if (icon) icon.textContent = "⏸️";
    if (text) text.textContent = "Pause";
    btn.className = "text-[11px] font-bold text-slate-700 hover:text-slate-950 px-2 py-0.5 rounded-lg hover:bg-slate-200 border border-slate-300 ml-1 flex items-center space-x-1 transition-all";
    btn.title = "Pause Question Timer (Press P)";
  }
}

function showTimerPausedPill(show) {
  const pill = document.getElementById("timer-paused-pill");
  if (pill) {
    if (show) {
      pill.classList.remove("hidden");
    } else {
      pill.classList.add("hidden");
    }
  }
}

function updateTimerUI() {
  const display = document.getElementById("timer-display");
  const ring = document.getElementById("timer-ring");
  if (!display) return;

  const m = Math.floor(Math.max(0, state.timerSeconds) / 60);
  const s = Math.max(0, state.timerSeconds) % 60;
  display.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;

  if (state.isTimerManuallyPaused) {
    display.className = "font-mono text-sm font-extrabold text-amber-600";
  } else {
    display.className = "font-mono text-sm font-extrabold text-slate-900";
  }

  if (ring && state.timerTotalSeconds > 0) {
    const circumference = 113.097;
    const progress = Math.max(0, state.timerSeconds) / state.timerTotalSeconds;
    const offset = circumference - progress * circumference;
    ring.style.strokeDashoffset = offset;

    if (state.isTimerManuallyPaused) {
      ring.style.stroke = "#f59e0b"; // Warm amber when paused
    } else if (state.isTimerPausedOnLock) {
      ring.style.stroke = "#0284c7"; // Calm sky blue when locked
    } else if (state.timerSeconds <= 10) {
      ring.style.stroke = "#e11d48";
    } else if (state.timerSeconds <= 30) {
      ring.style.stroke = "#f59e0b";
    } else {
      ring.style.stroke = "#10b981";
    }
  }
}

function toggleTimerVisibility() {
  state.isTimerHidden = !state.isTimerHidden;
  const display = document.getElementById("timer-display");
  const hideBtn = document.getElementById("hide-timer-btn");
  if (display) {
    if (state.isTimerHidden) {
      display.classList.add("invisible");
      if (hideBtn) hideBtn.textContent = "Show";
    } else {
      display.classList.remove("invisible");
      if (hideBtn) hideBtn.textContent = "Hide";
    }
  }
}

function handleTimeout() {
  const practiceView = document.getElementById("view-practice");
  const isPracticeVisible = practiceView && !practiceView.classList.contains("hidden");

  // NEVER auto-submit if user left practice view, switched tabs, or is not on an active unsubmitted question!
  if (state.activeTab !== "testrunner" || !isPracticeVisible || !state.currentQuestion || state.isSubmitted) {
    stopTimer();
    return;
  }

  if (state.settings.lock_on_timeout) {
    document.getElementById("timeout-lock-banner")?.classList.remove("hidden");
    submitCurrentAnswer(true);
  } else {
    showToast("Time expired for this question!", "info");
  }
}

// Flags
async function toggleCurrentFlag() {
  const q = state.currentQuestion;
  if (!q) return;

  try {
    const res = await fetch(`/api/questions/${q.id}/bookmark`, { method: "POST" });
    const data = await res.json();
    const isFlagged = data.flagged !== undefined ? data.flagged : data.is_bookmarked;
    if (isFlagged) {
      state.flaggedQuestions.add(q.id);
      q.is_bookmarked = true;
      showToast("Question flagged for review 🚩", "info");
    } else {
      state.flaggedQuestions.delete(q.id);
      q.is_bookmarked = false;
      showToast("Question unflagged.", "info");
    }
    updateFlagButtonState();

    // Update in-memory bank list and card element
    const bankItem = state.bankQuestions.find((item) => item.id === q.id);
    if (bankItem) bankItem.is_bookmarked = isFlagged;

    const bankCards = document.querySelectorAll(`[onclick*="${q.id}"]`);
    bankCards.forEach((card) => {
      if (isFlagged) {
        card.classList.add("is-flagged");
        if (!card.querySelector(".badge-flag")) {
          const badge = document.createElement("span");
          badge.className = "badge-flag";
          badge.title = "Flagged for review";
          badge.textContent = "🚩";
          card.prepend(badge);
        }
      } else {
        card.classList.remove("is-flagged");
        card.querySelector(".badge-flag")?.remove();
      }
    });
  } catch (err) {
    console.error("Flag toggle failed:", err);
  }
}

function updateFlagButtonState() {
  const flagBtn = document.getElementById("flag-btn");
  if (!flagBtn || !state.currentQuestion) return;

  const isFlagged = state.flaggedQuestions.has(state.currentQuestion.id);
  if (isFlagged) {
    flagBtn.className = "px-2.5 py-1.5 border-2 border-rose-600 text-xs font-bold rounded-xl text-rose-800 bg-rose-50 shadow-[1.5px_1.5px_0px_#e11d48] transition-all";
  } else {
    flagBtn.className = "px-2.5 py-1.5 border-2 border-slate-900 text-xs font-bold rounded-xl text-slate-800 bg-white hover:bg-slate-50 shadow-[1.5px_1.5px_0px_#0f172a] transition-all";
  }
}

// ============================================================================
// DALIL AI TUTOR DOCK (API-only)
// ============================================================================
function setDalilTab(tab) {
  const btnAi = document.getElementById("dalil-tab-btn-ai") || document.getElementById("preppy-tab-btn-ai");
  const btnExp = document.getElementById("dalil-tab-btn-exp") || document.getElementById("preppy-tab-btn-exp");
  const bodyAi = document.getElementById("dalil-body-ai") || document.getElementById("preppy-body-ai");
  const bodyExp = document.getElementById("dalil-body-exp") || document.getElementById("preppy-body-exp");

  if (tab === "ai") {
    btnAi?.classList.replace("text-slate-700", "text-white");
    btnAi?.classList.add("bg-slate-900");
    btnExp?.classList.replace("text-white", "text-slate-700");
    btnExp?.classList.remove("bg-slate-900");
    bodyAi?.classList.remove("hidden");
    bodyExp?.classList.add("hidden");
  } else {
    btnExp?.classList.replace("text-slate-700", "text-white");
    btnExp?.classList.add("bg-slate-900");
    btnAi?.classList.replace("text-white", "text-slate-700");
    btnAi?.classList.remove("bg-slate-900");
    bodyExp?.classList.remove("hidden");
    bodyAi?.classList.add("hidden");
  }
}
const setPreppyTab = setDalilTab;

function getDesmosExpressionsList() {
  const exprs = [];
  try {
    const calc = typeof getActiveDesmosCalculator === "function" 
      ? getActiveDesmosCalculator() 
      : (typeof desmosCalculator !== "undefined" ? desmosCalculator : null);
    if (calc) {
      const dState = calc.getState();
      const list = dState?.expressions?.list || [];
      for (const item of list) {
        const val = item.latex || item.text;
        if (val && typeof val === "string" && val.trim().length > 0) {
          exprs.push(val.trim());
        }
      }
    }
  } catch (err) {
    console.warn("Could not read Desmos expressions:", err);
  }
  return exprs;
}

function getDesmosState() {
  try {
    const calc = typeof getActiveDesmosCalculator === "function" 
      ? getActiveDesmosCalculator() 
      : (typeof desmosCalculator !== "undefined" ? desmosCalculator : null);
    if (calc) {
      return calc.getState();
    }
  } catch (err) {
    console.warn("Could not read Desmos state:", err);
  }
  return null;
}

// ============================================================================
// DALIL PROVIDER & TEXT-TO-SPEECH (TTS) CONTROLS
// ============================================================================
function setDalilProvider(provider) {
  state.dalilProvider = "api";
  try {
    localStorage.setItem("oneprep_dalil_provider", state.dalilProvider);
  } catch (_) {}
  showToast("🤖 AI Engine: API Tutor", "info");
  updateDalilBadgeUI();
}

function updateDalilBadgeUI() {
  const badgeText = document.getElementById("dalil-engine-badge-text");
  if (badgeText) {
    badgeText.textContent = "API Tutor";
  }
}

function toggleDalilTTS() {
  state.dalilVoiceOutput = false;
  try {
    localStorage.setItem("oneprep_dalil_voice_output", "false");
  } catch (_) {}
  stopDalilSpeech();
  updateDalilTTSButtonUI();
}

function updateDalilTTSButtonUI() {
  const icon = document.getElementById("dalil-tts-icon");
  const text = document.getElementById("dalil-tts-text");
  const btn = document.getElementById("dalil-tts-btn");
  if (icon) icon.textContent = "🔇";
  if (text) text.textContent = "Voice: Off";
  if (btn) {
    btn.classList.remove("text-rose-600", "border-rose-300", "bg-rose-50");
    btn.classList.add("text-slate-700", "border-slate-300", "bg-white");
  }
}

function initDalilControls() {
  state.dalilProvider = "api";
  try {
    localStorage.setItem("oneprep_dalil_provider", "api");
  } catch (_) {}
  updateDalilBadgeUI();
  state.dalilVoiceOutput = false;
  try {
    localStorage.setItem("oneprep_dalil_voice_output", "false");
  } catch (_) {}
  stopDalilSpeech();
}

function stopDalilSpeech() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (e) {
      console.warn("speechSynthesis cancel error:", e);
    }
  }
}

function cleanTextForSpeech(text) {
  return "";
}

function speakDalilResponse(rawText) {
  // Permanently disabled per user request
  stopDalilSpeech();
  return;
}

// ============================================================================
// VOICE-TO-TEXT (WEB SPEECH RECOGNITION)
// ============================================================================

function isSpeechRecognitionAvailable() {
  return typeof window !== "undefined" && ("webkitSpeechRecognition" in window || "SpeechRecognition" in window);
}

function toggleVoiceRecording() {
  if (state.isVoiceListening) {
    stopVoiceRecording(true);
  } else {
    startVoiceRecording();
  }
}

function updateVoiceUI(isListening, statusText = "") {
  state.isVoiceListening = isListening;
  const btn = document.getElementById("dalil-voice-btn");
  const micIcon = document.getElementById("dalil-mic-icon");
  const statusBar = document.getElementById("dalil-voice-status-bar");
  const statusEl = document.getElementById("dalil-voice-status-text");

  if (isListening) {
    btn?.classList.add("dalil-mic-recording");
    if (micIcon) micIcon.textContent = "⏹️";
    if (statusBar) statusBar.classList.remove("hidden");
    if (statusEl) statusEl.textContent = statusText || "Listening... Speak clearly (click Mic or press Ctrl+B when done)";
  } else {
    btn?.classList.remove("dalil-mic-recording");
    if (micIcon) micIcon.textContent = "🎙️";
    if (statusBar) statusBar.classList.add("hidden");
  }
}

let voiceMediaRecorder = null;
function cancelVoiceInput() {
  if (state.recognitionInstance) {
    try {
      state.recognitionInstance.abort();
    } catch (_) {}
    state.recognitionInstance = null;
  }
  if (voiceMediaRecorder && voiceMediaRecorder.state !== "inactive") {
    try {
      voiceMediaRecorder.stop();
    } catch (_) {}
  }
  updateVoiceUI(false);
  showToast("🎙️ Voice input cancelled.", "info");
}

function startVoiceRecording() {
  // Barge-in: interrupt any active TTS speech
  stopDalilSpeech();

  // Switch to Dalil AI tab
  setDalilTab("ai");

  if (isSpeechRecognitionAvailable()) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      let finalTranscript = "";

      recognition.onstart = () => {
        updateVoiceUI(true, "Listening... Speak your question now!");
      };

      recognition.onresult = (event) => {
        let interimTranscript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += piece + " ";
          } else {
            interimTranscript += piece;
          }
        }
        const currentText = (finalTranscript + interimTranscript).trim();
        const input = document.getElementById("dalil-custom-input");
        if (input && currentText) {
          input.value = currentText;
        }
        const statusEl = document.getElementById("dalil-voice-status-text");
        if (statusEl && currentText) {
          statusEl.textContent = `"${currentText}"`;
        }
      };

      recognition.onerror = (event) => {
        console.warn("Speech recognition error:", event.error);
        if (event.error === "no-speech") {
          updateVoiceUI(false);
          showToast("No speech detected. Click 🎙️ or press Ctrl+B to try again.", "info");
        } else if (event.error === "not-allowed") {
          updateVoiceUI(false);
          showToast("Microphone permission denied. Please allow mic access in your browser.", "error");
        } else {
          updateVoiceUI(false);
        }
      };

      recognition.onend = () => {
        if (state.isVoiceListening) {
          const input = document.getElementById("dalil-custom-input");
          const val = input ? input.value.trim() : "";
          updateVoiceUI(false);
          if (val) {
            submitDalilCustomQuery();
          }
        } else {
          updateVoiceUI(false);
        }
      };

      state.recognitionInstance = recognition;
      recognition.start();
    } catch (err) {
      console.warn("Web Speech API failed to start:", err);
      updateVoiceUI(false);
      showToast("Speech recognition could not start. Please type your question.", "info");
    }
  } else {
    updateVoiceUI(false);
    showToast("Speech recognition is not supported in this browser. Please use Chrome or Edge.", "info");
  }
}

function stopVoiceRecording(shouldSubmit = true) {
  if (state.recognitionInstance) {
    try {
      state.recognitionInstance.stop();
    } catch (_) {}
    state.recognitionInstance = null;
  }

  updateVoiceUI(false);

  if (shouldSubmit) {
    const input = document.getElementById("dalil-custom-input");
    const val = input ? input.value.trim() : "";
    if (val) {
      submitDalilCustomQuery();
    }
  }
}

// ============================================================================
// DALIL PROMPTS & QUERIES
// ============================================================================
async function askDalilPrompt(promptType) {
  const q = state.currentQuestion;
  if (!q) {
    showToast("Open a question to consult Dalil AI.", "info");
    return;
  }

  stopDalilSpeech();
  setDalilTab("ai");
  const responseBox = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  const engineLabel = "API Tutor";
  if (responseBox) {
    responseBox.innerHTML = `
      <div class="flex items-center space-x-2.5 text-slate-700 animate-pulse font-bold">
        <span class="text-lg">🤖</span>
        <span>Dalil (${engineLabel}) is reviewing the question, your answer, and Desmos work...</span>
      </div>
    `;
  }

  const desmosExprs = getDesmosExpressionsList();
  const desmosSt = typeof getDesmosState === "function" ? getDesmosState() : null;
  const telemetry = finalizeQuestionTelemetry(q, false);

  try {
    const res = await fetch("/api/dalil/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question_id: q.id,
        prompt_type: promptType,
        user_choice: state.selectedAnswer || (q && q.user_choice),
        desmos_expressions: desmosExprs,
        desmos_state: desmosSt,
        time_spent_seconds: state.timeSpent,
        timing_telemetry: telemetry,
        provider: "api",
      }),
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) { try { detail = await res.text(); } catch (_) {} }
      throw new Error(detail);
    }
    const data = await res.json();
    renderDalilResponse(data.response || "No response generated.", data.diagnosis, data.reasoning);
    if (data.diagnosis) {
      showToast("🩺 Mistake report generated and saved to Mistake Bank.", "success");
      if (typeof loadMistakes === "function") loadMistakes();
    }
  } catch (err) {
    if (responseBox) {
      responseBox.innerHTML = `<span class="text-rose-600 font-bold">Dalil AI error: ${err.message}</span>`;
    }
  }
}
const askPreppyPrompt = askDalilPrompt;

async function submitDalilCustomQuery() {
  const q = state.currentQuestion;
  const input = document.getElementById("dalil-custom-input") || document.getElementById("preppy-custom-input");
  if (!q || !input) return;

  const query = input.value.trim();
  if (!query) return;

  stopDalilSpeech();
  setDalilTab("ai");
  const responseBox = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  const safeQuery = query.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const engineLabel = "API Tutor";
  if (responseBox) {
    responseBox.innerHTML = `
      <div class="flex items-center space-x-2.5 text-slate-700 animate-pulse font-bold">
        <span class="text-lg">🤖</span>
        <span>Dalil (${engineLabel}) is thinking: "<em>${safeQuery}</em>"...</span>
      </div>
    `;
  }

  const desmosExprs = getDesmosExpressionsList();
  const desmosSt = typeof getDesmosState === "function" ? getDesmosState() : null;
  const telemetry = finalizeQuestionTelemetry(q, false);

  try {
    const res = await fetch("/api/dalil/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question_id: q.id,
        prompt_type: "custom",
        custom_query: query,
        user_choice: state.selectedAnswer || (q && q.user_choice),
        desmos_expressions: desmosExprs,
        desmos_state: desmosSt,
        time_spent_seconds: state.timeSpent,
        timing_telemetry: telemetry,
        provider: "api",
      }),
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) { try { detail = await res.text(); } catch (_) {} }
      throw new Error(detail);
    }
    const data = await res.json();
    renderDalilResponse(data.response || "No response generated.", data.diagnosis, data.reasoning);
    input.value = "";
    if (data.diagnosis) {
      showToast("🩺 Mistake report generated and saved to Mistake Bank.", "success");
      if (typeof loadMistakes === "function") loadMistakes();
    }
  } catch (err) {
    if (responseBox) {
      responseBox.innerHTML = `<span class="text-rose-600 font-bold">Dalil AI error: ${err.message}</span>`;
    }
  }
}
const submitPreppyCustomQuery = submitDalilCustomQuery;

async function triggerDalilMistakeDiagnosis() {
  const q = state.currentQuestion;
  if (!q) {
    showToast("Please open a question first.", "info");
    return;
  }

  stopDalilSpeech();
  setDalilTab("ai");
  const responseBox = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  const engineLabel = "API Tutor";
  if (responseBox) {
    responseBox.innerHTML = `
      <div class="flex items-center space-x-3 text-slate-700 animate-pulse font-bold p-4 bg-indigo-50 rounded-xl border-2 border-indigo-200">
        <span class="text-2xl">🩺</span>
        <div>
          <div class="text-xs font-black text-indigo-950">Dalil AI (${engineLabel}) is analyzing your mistake...</div>
          <div class="text-[11px] text-slate-500 font-normal mt-0.5">Evaluating root cause, severity, timing/pacing, and test-day fix.</div>
        </div>
      </div>
    `;
  }

  const desmosExprs = getDesmosExpressionsList();
  const desmosSt = typeof getDesmosState === "function" ? getDesmosState() : null;
  const telemetry = finalizeQuestionTelemetry(q, false);

  try {
    const res = await fetch("/api/dalil/diagnose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question_id: q.id,
        user_choice: state.selectedAnswer || (q && q.user_choice),
        time_spent_seconds: state.timeSpent,
        desmos_expressions: desmosExprs,
        desmos_state: desmosSt,
        conversation_context: "",
        timing_telemetry: telemetry,
        provider: "api",
      }),
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) { try { detail = await res.text(); } catch (_) {} }
      throw new Error(detail);
    }
    const diag = await res.json();
    if (diag && diag.detail && !diag.summary) throw new Error(diag.detail);
    renderDalilDiagnosisReport(diag);
    if (typeof sounds !== "undefined") sounds.playClick();
    showToast("💾 Saved to Mistake Bank & Diagnostics!", "success");
    if (typeof loadMistakes === "function") loadMistakes();
  } catch (err) {
    if (responseBox) {
      responseBox.innerHTML = `<span class="text-rose-600 font-bold">Diagnosis error: ${err.message}</span>`;
    }
  }
}

function safeEscapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
window.safeEscapeHtml = safeEscapeHtml;
window.escapeHtml = safeEscapeHtml;
const escapeHtml = safeEscapeHtml;

function fallbackRenderMarkdown(text) {
  return text
    .replace(/^### (.*$)/gim, '<h4 class="font-black text-slate-900 text-sm sm:text-base mt-3 mb-1.5 flex items-center space-x-1.5"><span class="text-rose-600 font-black">▸</span><span>$1</span></h4>')
    .replace(/^## (.*$)/gim, '<h3 class="font-black text-slate-900 text-base sm:text-lg mt-3 mb-1.5">$1</h3>')
    .replace(/^# (.*$)/gim, '<h2 class="font-black text-slate-900 text-lg sm:text-xl mt-3 mb-1.5">$1</h2>')
    .replace(/^>\s*(.*$)/gim, '<blockquote class="border-l-4 border-rose-500 pl-3 py-1.5 my-2 bg-rose-50/60 rounded-r-lg text-slate-700 italic">$1</blockquote>')
    .replace(/\*\*(.*?)\*\*/g, '<strong class="font-black text-slate-900">$1</strong>')
    .replace(/\*(.*?)\*/g, '<em class="italic text-slate-800">$1</em>')
    .replace(/^\s*[-*]\s+(.*)$/gim, '<li class="ml-4 list-disc text-slate-800 my-0.5">$1</li>')
    .replace(/\n\n/g, '<div class="h-2.5"></div>')
    .replace(/\n/g, '<br/>');
}

function formatDalilMarkdown(markdownText, reasoningText = "") {
  if (!markdownText) return "";

  let text = markdownText;
  let thoughts = reasoningText || "";

  // 1. Separate thinking from text if embedded in <think> tags
  const thinkMatch = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (thinkMatch) {
    if (!thoughts) thoughts = thinkMatch[1].trim();
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  }

  // 2. Strip any accidental caveman prefix if present
  text = text.replace(
    /^(?:We need answer (?:to )?student|Need diagnose|Need inspect Desmos|Student selected [A-D])[\s\S]*?(?=(?:Choice [A-D]|\*\*|###|The correct|To solve|Here is|When squaring|\n\n))/i,
    ""
  ).trim();

  // 3. Tokenize and extract math to protect formulas from markdown parser
  const mathTokens = [];

  // Protect display math: $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (match, formula) => {
    const placeholder = `%%KATEX_BLOCK_${mathTokens.length}%%`;
    mathTokens.push({ formula: formula.trim(), display: true, placeholder });
    return `\n\n${placeholder}\n\n`;
  });
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (match, formula) => {
    const placeholder = `%%KATEX_BLOCK_${mathTokens.length}%%`;
    mathTokens.push({ formula: formula.trim(), display: true, placeholder });
    return `\n\n${placeholder}\n\n`;
  });

  // Protect inline math: \(...\) and $...$
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (match, formula) => {
    const placeholder = `%%KATEX_INLINE_${mathTokens.length}%%`;
    mathTokens.push({ formula: formula.trim(), display: false, placeholder });
    return placeholder;
  });
  text = text.replace(/\$([^\$\n]+?)\$/g, (match, formula) => {
    const placeholder = `%%KATEX_INLINE_${mathTokens.length}%%`;
    mathTokens.push({ formula: formula.trim(), display: false, placeholder });
    return placeholder;
  });

  // 4. Render Markdown cleanly
  let html = "";
  if (typeof marked !== "undefined" && marked.parse) {
    try {
      html = marked.parse(text, { breaks: true, gfm: true });
    } catch (mErr) {
      console.warn("Marked parse error:", mErr);
      html = fallbackRenderMarkdown(text);
    }
  } else {
    html = fallbackRenderMarkdown(text);
  }

  // Unpack any paragraphs wrapping block math
  html = html.replace(/<p>\s*(%%KATEX_BLOCK_\d+%%)\s*<\/p>/g, "$1");

  // 5. Substitute rendered KaTeX formulas into placeholders
  for (const token of mathTokens) {
    let rendered = "";
    if (typeof katex !== "undefined" && katex.renderToString) {
      try {
        rendered = katex.renderToString(token.formula, {
          displayMode: token.display,
          output: "html",
          throwOnError: false,
        });
      } catch (kErr) {
        rendered = token.display
          ? `<div class="katex-display my-2">${safeEscapeHtml(token.formula)}</div>`
          : `<span class="katex">${safeEscapeHtml(token.formula)}</span>`;
      }
    } else {
      rendered = token.display ? `$$${token.formula}$$` : `$${token.formula}$`;
    }

    // Direct replacement
    html = html.split(token.placeholder).join(rendered);
  }

  // Safety fallback: catch any stray MATH_BLOCK_ or MATH_INLINE_ placeholders if any ever persist
  html = html.replace(/(?:<em><strong>|<strong><em>|___)?(?:%%)?(?:KATEX|MATH)_(BLOCK|INLINE)_(\d+)(?:%%)?(?:<\/strong><\/em>|<\/em><\/strong>|___)?/g, (match, type, idx) => {
    const num = parseInt(idx, 10);
    if (!isNaN(num) && mathTokens[num]) {
      const token = mathTokens[num];
      if (typeof katex !== "undefined" && katex.renderToString) {
        try {
          return katex.renderToString(token.formula, { displayMode: token.display, output: "html", throwOnError: false });
        } catch (_) {}
      }
      return token.display ? `$$${token.formula}$$` : `$${token.formula}$`;
    }
    return match;
  });

  // 6. Append clean, collapsible thought accordion if reasoning exists
  if (thoughts && thoughts.trim().length > 0) {
    const safeThoughts = safeEscapeHtml(thoughts.trim());
    html += `
      <details class="dalil-thought-accordion mt-4">
        <summary>
          <span>🧠</span>
          <span class="text-xs font-black text-slate-800">Dalil's Thought Process</span>
          <span class="text-[10px] text-slate-400 font-normal ml-auto">(Click to expand raw AI reasoning)</span>
        </summary>
        <div class="dalil-thought-body">${safeThoughts}</div>
      </details>
    `;
  }

  return html;
}

function renderDalilDiagnosisReport(diag, preText = "") {
  const box = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  if (!box) return;

  const sev = diag.severity || "Moderate";
  const sevBadge = sev === "Critical"
    ? `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-rose-100 text-rose-800 border border-rose-300">🔴 Critical Severity</span>`
    : (sev === "Minor"
        ? `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">🟢 Minor Slip</span>`
        : `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-amber-100 text-amber-900 border border-amber-300">🟡 Moderate Flaw</span>`);

  let catLabel = "📘 Conceptual Flaw";
  if (diag.error_category === "pacing" || diag.short_on_time) catLabel = "⏱️ Pacing Shortage / Rushed Attempt";
  else if (diag.error_category === "misread" || diag.misread_prompt) catLabel = "👓 Misread Prompt / Conditions";
  else if (diag.error_category === "trap" || diag.fell_into_trap) catLabel = "🪤 SAT Distractor Trap";
  else if (diag.error_category === "calculation") catLabel = "🧮 Calculation Slip";

  const conceptBadge = diag.is_conceptual && diag.concept_name && diag.concept_name !== "N/A"
    ? `<div class="mt-2 text-xs font-black text-indigo-950 flex items-center space-x-1.5 bg-white p-2.5 rounded-lg border border-indigo-200">
         <span class="text-indigo-600">🎯 Concept Deficit:</span>
         <span>${safeEscapeHtml(diag.concept_name)}</span>
       </div>`
    : "";

  const pacingCritiqueHtml = diag.pacing_critique
    ? `<div class="p-2.5 bg-blue-50/80 rounded-lg border border-blue-200 text-xs text-blue-950 space-y-0.5">
         <span class="font-black text-blue-900 flex items-center space-x-1">
           <span>⏱️</span>
           <span>Pacing & Timing Diagnostic:</span>
         </span>
         <div class="font-bold">${safeEscapeHtml(diag.pacing_critique)}</div>
       </div>`
    : "";

  const cardHtml = `
    <div class="p-4 rounded-xl border-2 border-indigo-950 bg-indigo-50/70 space-y-3 mt-4 shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 pb-2.5">
        <div class="flex items-center space-x-2 flex-wrap gap-y-1">
          <span class="text-xs font-black text-slate-900 flex items-center space-x-1">
            <span>🩺</span>
            <span>Dalil Mistake Diagnostic Report</span>
          </span>
          <span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-slate-900 text-white">${catLabel}</span>
        </div>
        ${sevBadge}
      </div>

      <div class="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium">
        ${diag.summary}
      </div>

      ${conceptBadge}
      ${pacingCritiqueHtml}

      <div class="p-2.5 bg-amber-50 rounded-lg border border-amber-300 text-xs text-amber-950 space-y-0.5">
        <span class="font-black text-amber-900 flex items-center space-x-1">
          <span>💡</span>
          <span>Test-Day Actionable Rule:</span>
        </span>
        <div class="font-bold">${diag.actionable_fix}</div>
      </div>

      <div class="flex items-center justify-between text-[11px] font-bold text-slate-500 pt-1 border-t border-indigo-100">
        <span class="flex items-center space-x-1 text-emerald-700">
          <span>💾</span>
          <span>Saved into Mistake Bank & Diagnostics</span>
        </span>
        <span class="font-mono text-slate-400">🤖 ${diag.model || 'API Tutor'}</span>
      </div>
    </div>
  `;

  if (preText) {
    box.innerHTML = `<div class="text-xs sm:text-sm text-slate-800 leading-relaxed">${preText}</div>${cardHtml}`;
  } else {
    box.innerHTML = cardHtml;
  }

  typesetMath(box);
}

function renderDalilResponse(markdownText, diagnosis = null, reasoning = null) {
  const box = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  if (!box) return;

  const html = formatDalilMarkdown(markdownText, reasoning);

  if (diagnosis) {
    renderDalilDiagnosisReport(diagnosis, html);
    return;
  }

  box.innerHTML = `<div class="text-xs sm:text-sm text-slate-800 leading-relaxed">${html}</div>`;

  // Secondary Math & KaTeX pass for any remaining raw delimiters if any
  typesetMath(box);
}
const renderPreppyResponse = renderDalilResponse;

// ============================================================================
// QUESTION RUSH (ARCADE TIMED GAMEPLAY)
// ============================================================================
const rushState = {
  questions: [],
  currentIndex: 0,
  score: 0,
  combo: 1,
  maxCombo: 1,
  correctCount: 0,
  totalAttempted: 0,
  timeLeft: 60,
  totalDuration: 60,
  timerInterval: null,
  isActive: false,
  canAnswer: true,
  mode: "mixed"
};

async function loadRushLeaderboard() {
  const boardEl = document.getElementById("rush-leaderboard");
  if (!boardEl) return;

  try {
    const res = await fetch("/api/rush/leaderboard");
    const data = await res.json();
    const scores = data.scores || [];

    if (scores.length === 0) {
      boardEl.innerHTML = `<p class="text-xs text-slate-400 italic">No arcade runs recorded yet. Start a rush to set the high score!</p>`;
      return;
    }

    let html = "";
    scores.slice(0, 5).forEach((s, idx) => {
      const medal = idx === 0 ? "🥇" : (idx === 1 ? "🥈" : (idx === 2 ? "🥉" : `#${idx + 1}`));
      html += `
        <div class="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200">
          <div class="flex items-center space-x-2">
            <span class="font-bold">${medal}</span>
            <span class="font-extrabold text-slate-900">${s.player_name || "Student"}</span>
            <span class="text-[10px] text-slate-400 uppercase font-mono">(${s.mode} • ${s.time_limit}s)</span>
          </div>
          <div class="flex items-center space-x-3 font-mono">
            <span class="text-amber-600 font-bold text-xs">${s.max_combo}x combo</span>
            <span class="font-black text-rose-600 text-sm">${s.score} pts</span>
          </div>
        </div>
      `;
    });
    boardEl.innerHTML = html;
  } catch (err) {
    console.error("Leaderboard load failed:", err);
  }
}

async function startQuestionRushGame() {
  const modeSelect = document.getElementById("rush-mode-select");
  const timeSelect = document.getElementById("rush-time-select");

  rushState.mode = modeSelect ? modeSelect.value : "mixed";
  rushState.totalDuration = timeSelect ? parseInt(timeSelect.value) : 60;
  rushState.timeLeft = rushState.totalDuration;
  rushState.score = 0;
  rushState.combo = 1;
  rushState.maxCombo = 1;
  rushState.correctCount = 0;
  rushState.totalAttempted = 0;
  rushState.currentIndex = 0;
  rushState.canAnswer = true;

  try {
    const res = await fetch(`/api/rush/questions?mode=${rushState.mode}&limit=50`);
    const data = await res.json();
    rushState.questions = data.questions || [];

    if (rushState.questions.length === 0) {
      showToast("No questions available for rush mode.", "error");
      return;
    }

    // Switch screens
    document.getElementById("rush-start-screen")?.classList.add("hidden");
    document.getElementById("rush-gameover-screen")?.classList.add("hidden");
    document.getElementById("rush-play-screen")?.classList.remove("hidden");

    // Initialize HUD
    updateRushHUD();

    if (typeof sounds !== "undefined") sounds.playSuccess();

    // Start interval
    rushState.submitInFlight = false;
    if (rushState.timerInterval) clearInterval(rushState.timerInterval);
    rushState.timerInterval = setInterval(() => {
      rushState.timeLeft--;
      updateRushHUD();

      if (rushState.timeLeft <= 0) {
        endQuestionRushGame();
      }
    }, 1000);

    renderRushQuestion();
  } catch (err) {
    showToast("Error starting rush: " + err.message, "error");
  }
}

function updateRushHUD() {
  const timerText = document.getElementById("rush-timer-text");
  const timerBar = document.getElementById("rush-timer-bar");
  const scoreText = document.getElementById("rush-score-text");
  const comboBadge = document.getElementById("rush-combo-badge");

  if (timerText) timerText.textContent = `${rushState.timeLeft}s`;
  if (scoreText) scoreText.textContent = `${rushState.score} pts`;
  if (comboBadge) comboBadge.textContent = `COMBO x${rushState.combo}`;

  if (timerBar) {
    const pct = Math.max(0, (rushState.timeLeft / rushState.totalDuration) * 100);
    timerBar.style.width = `${pct}%`;
    if (rushState.timeLeft <= 10) {
      timerBar.className = "h-3 bg-rose-500 rounded-full transition-all duration-1000";
    } else if (rushState.timeLeft <= 25) {
      timerBar.className = "h-3 bg-amber-500 rounded-full transition-all duration-1000";
    } else {
      timerBar.className = "h-3 bg-emerald-500 rounded-full transition-all duration-1000";
    }
  }
}

function renderRushQuestion() {
  const q = rushState.questions[rushState.currentIndex];
  if (!q) {
    endQuestionRushGame();
    return;
  }

  document.getElementById("rush-q-section").textContent = q.section;
  document.getElementById("rush-q-skill").textContent = `${q.domain} • ${q.skill}`;

  const contentBox = document.getElementById("rush-q-content");
  const optionsBox = document.getElementById("rush-q-options");
  if (!contentBox || !optionsBox) return;

  contentBox.innerHTML = `<div>${q.prompt_html || ""} ${q.stem_html || ""}</div>`;

  let optHtml = "";
  if (q.answer_options && q.answer_options.length > 0) {
    q.answer_options.forEach((opt) => {
      optHtml += `
        <button type="button" onclick="handleRushChoice('${opt.letter}', this)" 
                class="rush-choice-btn w-full text-left p-3 rounded-xl border-2 border-slate-900 hover:bg-slate-50 font-bold text-xs flex items-center space-x-3 transition-colors">
          <span class="w-6 h-6 rounded-md bg-slate-900 text-white flex items-center justify-center font-black shrink-0">
            ${opt.letter}
          </span>
          <span class="flex-1">${opt.content_html || opt.text || ""}</span>
        </button>
      `;
    });
  } else {
    optHtml = `
      <div class="flex items-center space-x-2">
        <input type="text" id="rush-spr-input" placeholder="Type answer..." 
               class="px-4 py-2 border-2 border-slate-900 rounded-xl text-sm font-bold flex-1" 
               onkeydown="if(event.key==='Enter') handleRushChoice(this.value, this)" />
        <button type="button" onclick="handleRushChoice(document.getElementById('rush-spr-input').value, this)" 
                class="px-6 py-2 bg-slate-900 text-white rounded-xl text-xs font-black border-2 border-slate-900">
          Enter
        </button>
      </div>
    `;
  }
  optionsBox.innerHTML = optHtml;

  // Math & KaTeX
  typesetMath(contentBox);
  typesetMath(optionsBox);
}

function handleRushChoice(selectedVal, btnEl) {
  if (!rushState.canAnswer) return;
  rushState.canAnswer = false;
  rushState.totalAttempted++;

  const q = rushState.questions[rushState.currentIndex];
  if (!q) return;

  const isCorrect = isAnswerEquivalentlyCorrect(selectedVal, q.correct_answers);

  if (isCorrect) {
    if (typeof sounds !== "undefined") sounds.playSuccess();
    if (btnEl && btnEl.classList) {
      btnEl.classList.add("bg-emerald-100", "border-emerald-600", "text-emerald-950");
    }
    const points = 100 * rushState.combo;
    rushState.score += points;
    rushState.correctCount++;
    rushState.combo++;
    if (rushState.combo > rushState.maxCombo) {
      rushState.maxCombo = rushState.combo;
    }
  } else {
    if (typeof sounds !== "undefined") sounds.playWarningPulse();
    if (btnEl && btnEl.classList) {
      btnEl.classList.add("bg-rose-100", "border-rose-600", "text-rose-950");
    }
    rushState.combo = 1;
  }

  updateRushHUD();

  setTimeout(() => {
    rushState.currentIndex++;
    rushState.canAnswer = true;
    renderRushQuestion();
  }, 280);
}

async function endQuestionRushGame() {
  if (rushState.submitInFlight) return;
  rushState.submitInFlight = true;
  if (rushState.timerInterval) {
    clearInterval(rushState.timerInterval);
    rushState.timerInterval = null;
  }
  rushState.isActive = false;

  if (typeof sounds !== "undefined") sounds.playLockdown();

  document.getElementById("rush-play-screen")?.classList.add("hidden");
  document.getElementById("rush-gameover-screen")?.classList.remove("hidden");

  document.getElementById("rush-summary-score").textContent = rushState.score;
  document.getElementById("rush-summary-correct").textContent = `${rushState.correctCount} / ${rushState.totalAttempted}`;
  document.getElementById("rush-summary-combo").textContent = `x${rushState.maxCombo}`;

  try {
    await fetch("/api/rush/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        player_name: "Student",
        score: rushState.score,
        mode: rushState.mode,
        time_limit: rushState.totalDuration,
        correct_count: rushState.correctCount,
        total_attempted: rushState.totalAttempted,
        max_combo: rushState.maxCombo,
      }),
    });
    loadRushLeaderboard();
  } catch (err) {
    console.error("Score submit error:", err);
  }
}

// ============================================================================
// CHALLENGE MODE (99TH PERCENTILE DRILLS)
// ============================================================================
async function loadChallengeView() {
  const container = document.getElementById("challenge-grid-container");
  if (!container) return;

  if (state.bankQuestions.length === 0) {
    try {
      const res = await fetch("/api/bank");
      const data = await res.json();
      state.bankQuestions = data.questions || [];
    } catch (e) {}
  }

  // Filter 99th percentile questions (Nonlinear equations, Circles, Advanced Math, Synthesis)
  const challengeSkills = [
    "Nonlinear equations in one variable and systems of equations in two variables",
    "Nonlinear functions",
    "Circles",
    "Inferences",
    "Command of Evidence"
  ];

  let challengeList = state.bankQuestions.filter((q) =>
    challengeSkills.some((s) => q.skill.toLowerCase().includes(s.toLowerCase()))
  );
  if (challengeList.length < 15) {
    challengeList = state.bankQuestions.slice(0, 30);
  }

  let html = `
    <div class="flex flex-wrap gap-2.5 sm:gap-3.5 pt-1">
  `;

  challengeList.forEach((q, idx) => {
    let statusBadge = "";
    if (q.last_is_correct === 1) {
      statusBadge = `<span class="badge-status badge-correct" title="Solved Correctly">✓</span>`;
    } else if (q.last_is_correct === 0) {
      statusBadge = `<span class="badge-status badge-incorrect" title="Incorrect">✕</span>`;
    }
    const cardNum = idx + 1;

    html += `
      <div class="oneprep-card" onclick="openChallengeQuestion('${q.id}')" title="Challenge ${cardNum} • ${q.skill}">
        ${statusBadge}
        <span class="q-num">${cardNum}</span>
        <span class="badge-camera" title="Reveal Solution" onclick="event.stopPropagation(); openSolutionFromBank('${q.id}')">🎥</span>
      </div>
    `;
  });

  html += `</div>`;
  container.innerHTML = html;
}

function openChallengeQuestion(questionId) {
  state.sessionMode = "challenge";
  openQuestionFromBank(questionId);
}

function startChallengePracticeSession() {
  const challengeList = state.bankQuestions.slice(0, 10);
  state.currentQuestionList = challengeList;
  state.currentIndex = 0;
  state.sessionMode = "challenge";
  showPracticeView();
  loadCurrentQuestionDetails(challengeList[0].id);
}

// ============================================================================
// SAT VOCABULARY BANK (3D FLIP FLASHCARDS & SPEECH)
// ============================================================================
const vocabState = {
  words: [],
  filtered: [],
  currentIndex: 0,
  currentFilter: "all",
  currentMode: "flashcard",
};

async function loadVocabView() {
  try {
    const res = await fetch("/api/vocab");
    const data = await res.json();
    vocabState.words = data.words || [];

    // Update stats
    document.getElementById("vocab-stat-mastered").textContent = data.mastered_count || 0;
    document.getElementById("vocab-stat-review").textContent = data.review_count || 0;
    document.getElementById("vocab-stat-total").textContent = data.total_count || 67;

    applyVocabFilter();
  } catch (err) {
    console.error("Failed to load vocab:", err);
  }
}

function setVocabMode(mode) {
  vocabState.currentMode = mode;
  const btnFlash = document.getElementById("vocab-btn-flashcard");
  const btnList = document.getElementById("vocab-btn-list");
  const stageFlash = document.getElementById("vocab-flashcard-stage");
  const stageList = document.getElementById("vocab-list-stage");

  if (mode === "flashcard") {
    btnFlash?.classList.replace("text-slate-700", "text-white");
    btnFlash?.classList.add("bg-slate-900");
    btnList?.classList.replace("text-white", "text-slate-700");
    btnList?.classList.remove("bg-slate-900");
    stageFlash?.classList.remove("hidden");
    stageList?.classList.add("hidden");
    renderActiveVocabCard();
  } else {
    btnList?.classList.replace("text-slate-700", "text-white");
    btnList?.classList.add("bg-slate-900");
    btnFlash?.classList.replace("text-white", "text-slate-700");
    btnFlash?.classList.remove("bg-slate-900");
    stageList?.classList.remove("hidden");
    stageFlash?.classList.add("hidden");
    renderVocabList();
  }
}

function onVocabFilterChange() {
  const sel = document.getElementById("vocab-filter-select");
  vocabState.currentFilter = sel ? sel.value : "all";
  applyVocabFilter();
}

function applyVocabFilter() {
  if (vocabState.currentFilter === "all") {
    vocabState.filtered = [...vocabState.words];
  } else {
    vocabState.filtered = vocabState.words.filter((w) => w.study_status === vocabState.currentFilter);
  }

  vocabState.currentIndex = 0;
  if (vocabState.currentMode === "flashcard") {
    renderActiveVocabCard();
  } else {
    renderVocabList();
  }
}

function renderActiveVocabCard() {
  const cardEl = document.getElementById("active-vocab-card");
  if (!cardEl) return;
  cardEl.classList.remove("is-flipped");

  if (vocabState.filtered.length === 0) {
    document.getElementById("vocab-card-word").textContent = "No Words";
    document.getElementById("vocab-card-pos").textContent = "--";
    document.getElementById("vocab-card-index").textContent = "0 of 0";
    document.getElementById("vocab-card-def").textContent = "No words found in this category.";
    document.getElementById("vocab-card-sent").textContent = "";
    document.getElementById("vocab-card-mnem").textContent = "";
    return;
  }

  const w = vocabState.filtered[vocabState.currentIndex];
  document.getElementById("vocab-card-word").textContent = w.word;
  document.getElementById("vocab-card-back-word").textContent = w.word;
  document.getElementById("vocab-card-pos").textContent = w.part_of_speech || "word";
  document.getElementById("vocab-card-def").textContent = w.definition;
  document.getElementById("vocab-card-sent").textContent = `"${w.example_sentence}"`;
  document.getElementById("vocab-card-mnem").textContent = `💡 ${w.mnemonic || "Remember by SAT passage context"}`;
  document.getElementById("vocab-card-index").textContent = `Card ${vocabState.currentIndex + 1} of ${vocabState.filtered.length}`;
}

function flipActiveVocabCard() {
  const cardEl = document.getElementById("active-vocab-card");
  cardEl?.classList.toggle("is-flipped");
}

function navigateVocabCard(delta) {
  if (vocabState.filtered.length === 0) return;
  vocabState.currentIndex = (vocabState.currentIndex + delta + vocabState.filtered.length) % vocabState.filtered.length;
  renderActiveVocabCard();
}

function playVocabAudio() {
  if (vocabState.filtered.length === 0) return;
  const w = vocabState.filtered[vocabState.currentIndex];
  if ("speechSynthesis" in window) {
    const utterance = new SpeechSynthesisUtterance(w.word);
    utterance.rate = 0.9;
    utterance.lang = "en-US";
    window.speechSynthesis.speak(utterance);
  }
}

async function markCurrentVocab(status) {
  if (vocabState.filtered.length === 0) return;
  const w = vocabState.filtered[vocabState.currentIndex];

  try {
    await fetch(`/api/vocab/${w.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    w.study_status = status;
    if (typeof sounds !== "undefined") sounds.playSuccess();
    showToast(`Word marked as ${status === "mastered" ? "Mastered ✓" : "Review ↻"}`, "success");
    await loadVocabView();
    navigateVocabCard(1);
  } catch (err) {
    showToast("Error updating word status: " + err.message, "error");
  }
}

function renderVocabList() {
  const listEl = document.getElementById("vocab-list-stage");
  if (!listEl) return;

  if (vocabState.filtered.length === 0) {
    listEl.innerHTML = `<p class="p-8 text-center text-xs text-slate-400">No words match the selected filter.</p>`;
    return;
  }

  let html = `
    <table class="w-full text-left text-xs border-collapse">
      <thead>
        <tr class="border-b border-slate-200 text-[11px] font-black uppercase text-slate-500">
          <th class="py-2.5 px-3">Word</th>
          <th class="py-2.5 px-3">POS</th>
          <th class="py-2.5 px-3">Definition</th>
          <th class="py-2.5 px-3">Status</th>
          <th class="py-2.5 px-3 text-right">Actions</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-100">
  `;

  vocabState.filtered.forEach((w) => {
    let statusPill = `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-bold text-[10px]">Unseen</span>`;
    if (w.study_status === "mastered") {
      statusPill = `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">✓ Mastered</span>`;
    } else if (w.study_status === "review") {
      statusPill = `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">↻ Review</span>`;
    }

    html += `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-2.5 px-3 font-black text-slate-900">${w.word}</td>
        <td class="py-2.5 px-3 font-mono text-slate-500 italic text-[11px]">${w.part_of_speech}</td>
        <td class="py-2.5 px-3 text-slate-700 max-w-sm">${w.definition}</td>
        <td class="py-2.5 px-3">${statusPill}</td>
        <td class="py-2.5 px-3 text-right space-x-1">
          <button onclick="markWordFromList(${w.id}, 'mastered')" class="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 rounded font-black text-[10px] border border-emerald-300">
            ✓
          </button>
          <button onclick="markWordFromList(${w.id}, 'review')" class="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded font-black text-[10px] border border-amber-300">
            ↻
          </button>
        </td>
      </tr>
    `;
  });

  html += `</tbody></table>`;
  listEl.innerHTML = html;
}

async function markWordFromList(id, status) {
  try {
    await fetch(`/api/vocab/${id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    showToast(`Status updated!`, "success");
    await loadVocabView();
  } catch (err) {
    showToast("Error updating word: " + err.message, "error");
  }
}

// ============================================================================
// DIGITAL SAT SCORE CALCULATOR (2-STAGE ADAPTIVE ROUTING)
// ============================================================================
function initScoreCalculator() {
  onScoreSliderChange();
}

function onScoreSliderChange() {
  const rwM1 = parseInt(document.getElementById("slider-rw-m1")?.value || "22");
  const rwM2 = parseInt(document.getElementById("slider-rw-m2")?.value || "22");
  const mathM1 = parseInt(document.getElementById("slider-math-m1")?.value || "19");
  const mathM2 = parseInt(document.getElementById("slider-math-m2")?.value || "19");

  // Update slider text displays
  const rwM1El = document.getElementById("calc-rw-m1-text");
  const rwM2El = document.getElementById("calc-rw-m2-text");
  const rwRawEl = document.getElementById("calc-rw-raw-text");
  const mathM1El = document.getElementById("calc-math-m1-text");
  const mathM2El = document.getElementById("calc-math-m2-text");
  const mathRawEl = document.getElementById("calc-math-raw-text");

  if (rwM1El) rwM1El.textContent = `${rwM1} / 27`;
  if (rwM2El) rwM2El.textContent = `${rwM2} / 27`;
  if (rwRawEl) rwRawEl.textContent = `${rwM1 + rwM2} / 54`;

  if (mathM1El) mathM1El.textContent = `${mathM1} / 22`;
  if (mathM2El) mathM2El.textContent = `${mathM2} / 22`;
  if (mathRawEl) mathRawEl.textContent = `${mathM1 + mathM2} / 44`;

  // Official College Board Adaptive Routing
  const rwRoutedHard = rwM1 >= 15;
  const mathRoutedHard = mathM1 >= 13;

  // Reading & Writing Scaled Score (200 - 800)
  let rwScaled = 200;
  if (rwRoutedHard) {
    const rawTotal = rwM1 + rwM2;
    rwScaled = Math.min(800, Math.max(460, 460 + Math.round((rawTotal - 15) * (340 / 39))));
  } else {
    const rawTotal = rwM1 + rwM2;
    rwScaled = Math.min(610, Math.max(200, 200 + Math.round(rawTotal * (410 / 41))));
  }
  rwScaled = Math.round(rwScaled / 10) * 10;

  // Math Scaled Score (200 - 800)
  let mathScaled = 200;
  if (mathRoutedHard) {
    const rawTotal = mathM1 + mathM2;
    mathScaled = Math.min(800, Math.max(470, 470 + Math.round((rawTotal - 13) * (330 / 31))));
  } else {
    const rawTotal = mathM1 + mathM2;
    mathScaled = Math.min(620, Math.max(200, 200 + Math.round(rawTotal * (420 / 34))));
  }
  mathScaled = Math.round(mathScaled / 10) * 10;

  const totalScore = rwScaled + mathScaled;

  // Percentile Estimation based on College Board Curve
  let percentile = "99th+";
  if (totalScore >= 1530) percentile = "99th";
  else if (totalScore >= 1480) percentile = "98th";
  else if (totalScore >= 1420) percentile = "95th";
  else if (totalScore >= 1360) percentile = "91st";
  else if (totalScore >= 1300) percentile = "86th";
  else if (totalScore >= 1240) percentile = "80th";
  else if (totalScore >= 1180) percentile = "72nd";
  else if (totalScore >= 1120) percentile = "63rd";
  else if (totalScore >= 1060) percentile = "54th";
  else if (totalScore >= 1000) percentile = "44th";
  else if (totalScore >= 900) percentile = "28th";
  else percentile = "15th";

  // Update DOM displays
  const totalEl = document.getElementById("calc-total-display");
  const rwEl = document.getElementById("calc-rw-display");
  const mathEl = document.getElementById("calc-math-display");
  const pctEl = document.getElementById("calc-percentile-display");
  const rwRouteBadge = document.getElementById("calc-rw-route-badge");
  const mathRouteBadge = document.getElementById("calc-math-route-badge");

  if (totalEl) totalEl.textContent = totalScore;
  if (rwEl) rwEl.textContent = rwScaled;
  if (mathEl) mathEl.textContent = mathScaled;
  if (pctEl) pctEl.textContent = percentile;

  if (rwRouteBadge) {
    rwRouteBadge.textContent = rwRoutedHard ? "Hard Mod 2 (Max 800)" : "Easy Mod 2 (Capped ~610)";
    rwRouteBadge.className = rwRoutedHard ? "text-[10px] text-emerald-400 block" : "text-[10px] text-amber-400 block";
  }
  if (mathRouteBadge) {
    mathRouteBadge.textContent = mathRoutedHard ? "Hard Mod 2 (Max 800)" : "Easy Mod 2 (Capped ~620)";
    mathRouteBadge.className = mathRoutedHard ? "text-[10px] text-emerald-400 block" : "text-[10px] text-amber-400 block";
  }
}

// ============================================================================
// MISTAKES LOG & SPACED REPETITION (SM-2)
// ============================================================================
async function loadMistakes() {
  const container = document.getElementById("mistakes-container");
  if (!container) return;

  container.innerHTML = `<div class="p-8 text-center text-slate-400 font-bold text-xs">Loading mistake bank & spaced repetition queue...</div>`;

  try {
    const status = state.mistakeFilter?.status || "all";
    const section = state.mistakeFilter?.section || "All";
    const res = await fetch(`/api/mistakes?status=${encodeURIComponent(status)}&section=${encodeURIComponent(section)}`);
    const data = await res.json();
    allMistakesList = data.mistakes || [];

    // Update stats badge elements in the banner & filter tabs
    if (data.stats) {
      const allCountEl = document.getElementById("mstat-all-count");
      const dueCountEl = document.getElementById("mstat-due-count");
      const schedCountEl = document.getElementById("mstat-sched-count");
      const mastCountEl = document.getElementById("mstat-mast-count");
      const topDueBadge = document.getElementById("mistakes-due-badge");
      const practiceDueLabel = document.getElementById("practice-mistakes-btn-label");

      const dueCount = data.stats.due_today || 0;
      const totalCount = data.stats.total_active || 0;
      const schedCount = data.stats.scheduled || 0;
      const mastCount = data.stats.mastered || 0;

      if (allCountEl) allCountEl.textContent = totalCount;
      if (dueCountEl) dueCountEl.textContent = dueCount;
      if (schedCountEl) schedCountEl.textContent = schedCount;
      if (mastCountEl) mastCountEl.textContent = mastCount;

      if (topDueBadge) {
        if (dueCount > 0) {
          topDueBadge.classList.remove("hidden");
          topDueBadge.textContent = `${dueCount} Due Today`;
        } else {
          topDueBadge.classList.add("hidden");
        }
      }
      if (practiceDueLabel) {
        practiceDueLabel.textContent = dueCount > 0 ? `Practice Due Today (${dueCount})` : "Practice Due Today";
      }
    }

    renderMistakesList();
  } catch (err) {
    container.innerHTML = `<div class="p-8 text-center text-rose-600 font-bold text-xs">Error loading mistakes: ${err.message}</div>`;
  }
}

function filterMistakesStatus(status) {
  if (!state.mistakeFilter) state.mistakeFilter = { section: "All", status: "all" };
  state.mistakeFilter.status = status;

  const statusMap = {
    all: "mstatus-all-btn",
    due: "mstatus-due-btn",
    scheduled: "mstatus-sched-btn",
    mastered: "mstatus-mast-btn",
  };

  document.querySelectorAll(".mistake-status-btn").forEach((btn) => {
    btn.className = "mistake-status-btn px-3 py-1 rounded-lg text-xs font-bold text-slate-700 hover:text-slate-900";
  });

  const activeBtn = document.getElementById(statusMap[status] || "mstatus-all-btn");
  if (activeBtn) {
    activeBtn.className = "mistake-status-btn px-3 py-1 rounded-lg text-xs font-black bg-slate-900 text-white shadow-xs";
  }

  loadMistakes();
}

function filterMistakesSection(sec) {
  if (!state.mistakeFilter) state.mistakeFilter = { section: "All", status: "all" };
  state.mistakeFilter.section = sec;
  document.querySelectorAll(".mistake-sec-btn").forEach((btn) => {
    const isCurrent = btn.dataset.msec === sec;
    btn.className = isCurrent
      ? "mistake-sec-btn px-3 py-1 rounded-lg text-xs font-bold bg-slate-900 text-white"
      : "mistake-sec-btn px-3 py-1 rounded-lg text-xs font-bold text-slate-700 hover:text-slate-900";
  });
  loadMistakes();
}

function renderSm2MiniStepper(level, isMastered) {
  const steps = [
    { label: "1d", name: "Day 1 (24h)" },
    { label: "3d", name: "Day 3 (72h)" },
    { label: "7d", name: "Day 7 (1 Wk)" },
    { label: "14d", name: "Day 14 (2 Wks)" },
    { label: "30d", name: "Day 30 (1 Mo)" },
    { label: "🏆", name: "Mastered" },
  ];

  const currentLvl = Math.max(0, Math.min(Number(level) || 0, 5));
  let html = `<div class="flex items-center space-x-1" title="SM-2 Retention Curve: Day 1 → 3 → 7 → 14 → 30 → Mastered">`;

  steps.forEach((s, idx) => {
    let chipClass = "";
    if (isMastered) {
      chipClass = "bg-emerald-600 text-white border-emerald-700";
    } else if (idx < currentLvl) {
      chipClass = "bg-emerald-100 text-emerald-800 border-emerald-300 font-black";
    } else if (idx === currentLvl) {
      chipClass = "bg-rose-600 text-white border-slate-900 font-black ring-2 ring-rose-300 shadow-xs";
    } else {
      chipClass = "bg-slate-100 text-slate-400 border-slate-200";
    }

    html += `<span class="px-1.5 py-0.5 text-[9px] font-black rounded border ${chipClass}" title="${s.name}">${s.label}</span>`;
    if (idx < steps.length - 1) {
      html += `<span class="text-[8px] text-slate-300 font-bold">&rsaquo;</span>`;
    }
  });

  html += `</div>`;
  return html;
}

function renderMistakesList() {
  const container = document.getElementById("mistakes-container");
  if (!container) return;

  const filtered = allMistakesList || [];

  if (filtered.length === 0) {
    const currentStatus = state.mistakeFilter?.status || "all";
    let emptyMsg = "No active mistakes found. Solve questions to automatically track tricky items here with SM-2 spaced repetition.";
    if (currentStatus === "due") {
      emptyMsg = "No questions due for review right now! Check back tomorrow or explore other question sets.";
    } else if (currentStatus === "mastered") {
      emptyMsg = "No mastered questions yet. Keep practicing your spaced reviews to graduate them to Mastered status!";
    }

    container.innerHTML = `
      <div class="p-10 text-center rounded-xl bg-slate-50 border border-slate-200 space-y-2">
        <span class="text-3xl">🎉</span>
        <h4 class="font-black text-slate-900 text-sm">Mistake Bank Queue Clean!</h4>
        <p class="text-xs text-slate-500 max-w-md mx-auto">${emptyMsg}</p>
      </div>
    `;
    return;
  }

  let html = "";
  filtered.forEach((m) => {
    const errorBadge = m.error_tag
      ? `<span class="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-extrabold rounded-md border border-amber-300">🏷️ ${m.error_tag}</span>`
      : "";

    // User Choice Pill
    const userChoiceBadge = m.user_choice
      ? `<span class="px-2 py-0.5 bg-rose-50 text-rose-800 text-[10px] font-black rounded-md border border-rose-200">⚠️ Your Choice: ${safeEscapeHtml(m.user_choice)}</span>`
      : "";

    // Desmos work pill
    let desmosPill = "";
    const hasDesmosExprs = Array.isArray(m.desmos_expressions) && m.desmos_expressions.length > 0;
    const hasDesmosState = m.desmos_state && Object.keys(m.desmos_state).length > 0;
    if (hasDesmosExprs || hasDesmosState) {
      const countLabel = hasDesmosExprs ? `${m.desmos_expressions.length} Desmos Eqn(s)` : "Desmos Graph";
      desmosPill = `
        <button type="button" onclick="previewMistakeDesmos('${m.id}')" 
                class="px-2 py-0.5 bg-sky-50 text-sky-800 hover:bg-sky-100 text-[10px] font-black rounded-md border border-sky-300 transition-colors cursor-pointer"
                title="Click to view question with saved Desmos work restored">
          🧮 ${countLabel} Saved
        </button>
      `;
    }

    // Due Status Badge
    let dueStatusBadge = "";
    if (m.mastered) {
      dueStatusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">🏆 Mastered</span>`;
    } else if (m.is_due_today) {
      dueStatusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-600 text-white border border-rose-700 animate-pulse">🚨 DUE TODAY</span>`;
    } else {
      const days = m.days_until_due !== undefined ? m.days_until_due : 1;
      dueStatusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">⏳ In ${days}d (${m.next_review_date || "Soon"})</span>`;
    }

    // Stepper HTML
    const stepperHtml = renderSm2MiniStepper(m.repetition_level, m.mastered);

    // Dalil AI Diagnosis Banner
    let aiDiagHtml = "";
    if (m.ai_diagnosis_summary) {
      const sev = m.ai_severity || "Moderate";
      const sevPill = sev === "Critical"
        ? `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">🔴 Critical Severity</span>`
        : (sev === "Minor"
            ? `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">🟢 Minor Slip</span>`
            : `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">🟡 Moderate Flaw</span>`);

      const ruleText = m.ai_actionable_fix ? `<div class="text-[11px] text-amber-950 font-bold mt-1 bg-amber-50 p-2 rounded-md border border-amber-200">💡 Rule: ${m.ai_actionable_fix}</div>` : "";
      const timingCritiqueText = m.pacing_critique
        ? `<div class="text-[11px] text-indigo-900 font-bold mt-1 bg-indigo-100/70 p-2 rounded-md border border-indigo-200">⏱️ Timing Feedback: ${m.pacing_critique}</div>`
        : "";

      aiDiagHtml = `
        <div class="mt-2 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs space-y-1">
          <div class="flex items-center justify-between">
            <span class="font-black text-indigo-950 flex items-center space-x-1">
              <span>🩺</span>
              <span>Dalil Mistake Diagnosis:</span>
            </span>
            ${sevPill}
          </div>
          <p class="text-slate-700 leading-relaxed font-medium">${m.ai_diagnosis_summary}</p>
          ${timingCritiqueText}
          ${ruleText}
        </div>
      `;
    }

    // Detailed Timing & Pacing Telemetry
    let timingHtml = "";
    if (m.time_spent_seconds !== null && m.time_spent_seconds !== undefined && m.time_spent_seconds > 0) {
      const tSpent = Math.round(m.time_spent_seconds);
      const flag = m.pacing_flag || (tSpent < 20 ? "rushed" : (tSpent > 95 ? "overtime" : "optimal"));
      let flagBadge = "";
      if (flag === "rushed") {
        flagBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">⚡ Rushed (${tSpent}s)</span>`;
      } else if (flag === "hesitant") {
        const pauseSec = m.first_action_seconds ? Math.round(m.first_action_seconds) : 0;
        flagBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">⏳ Late Start (${pauseSec}s pause)</span>`;
      } else if (flag === "second_guessed") {
        flagBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-300">🔄 Switched Choice (${tSpent}s)</span>`;
      } else if (flag === "overtime" || flag === "timeout") {
        flagBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-orange-100 text-orange-900 border border-orange-300">🐢 Overtime (${tSpent}s)</span>`;
      } else {
        flagBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-slate-100 text-slate-800 border border-slate-300">⏱️ ${tSpent}s solved</span>`;
      }

      const extraPills = [];
      if (m.first_action_seconds !== null && m.first_action_seconds !== undefined && m.first_action_seconds > 0) {
        extraPills.push(`First move at ${Math.round(m.first_action_seconds)}s`);
      }
      if (m.first_typed_seconds !== null && m.first_typed_seconds !== undefined && m.first_typed_seconds > 0) {
        extraPills.push(`Typed at ${Math.round(m.first_typed_seconds)}s`);
      }
      if (m.choice_switches && m.choice_switches > 0) {
        extraPills.push(`Changed choice ${m.choice_switches}x`);
      }

      const extraText = extraPills.length > 0 ? `<span class="text-[10px] text-slate-500 font-semibold">• ${extraPills.join(" • ")}</span>` : "";

      timingHtml = `
        <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
          ${flagBadge}
          ${extraText}
        </div>
      `;
    }

    // Chat turns indicator
    let chatBadge = "";
    if (m.conversation_history && Array.isArray(m.conversation_history) && m.conversation_history.length > 0) {
      chatBadge = `<span class="text-[10px] font-extrabold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">💬 ${m.conversation_history.length} discussion turn(s) with Dalil</span>`;
    }

    html += `
      <div class="p-4 rounded-xl border-2 border-slate-900 bg-white flex flex-col gap-2 shadow-[2px_2px_0px_#0f172a]">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 bg-slate-900 text-white text-[10px] font-black rounded uppercase">${m.section}</span>
              <span class="text-xs font-black text-slate-900">${m.domain} &bull; ${m.skill}</span>
              ${errorBadge}
              ${userChoiceBadge}
              ${desmosPill}
              ${chatBadge}
            </div>
            <div class="flex flex-wrap items-center gap-3 pt-1">
              <div class="flex items-center space-x-1.5">
                <span class="text-[10px] font-bold text-slate-500">Spaced Stage:</span>
                ${stepperHtml}
              </div>
              <div class="flex items-center space-x-1.5">
                ${dueStatusBadge}
                <span class="text-xs text-slate-500">&bull; Missed <strong>${m.incorrect_count || 1}</strong> time(s)</span>
              </div>
            </div>
            ${timingHtml}
          </div>
          <div class="flex items-center space-x-2 flex-wrap gap-1">
            <button onclick="askDalilOnMistake('${m.id}')" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-lg border-2 border-slate-900 shadow-[1.5px_1.5px_0px_#0f172a] flex items-center space-x-1.5 transition-all" title="Ask Dalil about this mistake (voice or text)">
              <span>🤖</span>
              <span>Ask Dalil</span>
            </button>
            <button onclick="markMistakeMastered('${m.id}')" class="px-3 py-1.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-black rounded-lg border border-emerald-300 transition-colors" title="Graduate this mistake as mastered">
              ✓ Mastered
            </button>
            <button onclick="reviewSingleMistake('${m.id}')" class="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-black rounded-lg">
              Review
            </button>
          </div>
        </div>
        ${aiDiagHtml}
      </div>
    `;
  });
  container.innerHTML = html;
  typesetMath(container);
}

function renderMistakeConversationInDalil(details) {
  setDalilTab("ai");
  const box = document.getElementById("dalil-response-box") || document.getElementById("preppy-response-box");
  if (!box) return;

  let html = "";

  // Prior Diagnosis Card if present
  if (details.ai_diagnosis_summary) {
    const sev = details.ai_severity || "Moderate";
    const sevBadge = sev === "Critical" 
      ? `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">🔴 Critical</span>`
      : (sev === "Minor" 
          ? `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">🟢 Minor</span>`
          : `<span class="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">🟡 Moderate</span>`);

    html += `
      <div class="p-3 bg-indigo-50/90 rounded-xl border-2 border-indigo-200 text-xs space-y-2 mb-3 shadow-xs">
        <div class="flex items-center justify-between">
          <span class="font-black text-indigo-950 flex items-center space-x-1.5">
            <span>🩺</span>
            <span>Saved Mistake Diagnosis</span>
          </span>
          ${sevBadge}
        </div>
        <p class="text-slate-800 font-medium leading-relaxed">${details.ai_diagnosis_summary}</p>
        ${details.ai_actionable_fix ? `<div class="text-[11px] text-amber-950 font-bold bg-amber-100/80 p-2 rounded-lg border border-amber-300">💡 Rule: ${details.ai_actionable_fix}</div>` : ""}
      </div>
    `;
  }

  // Saved Conversation History if present
  if (details.conversation_history && Array.isArray(details.conversation_history) && details.conversation_history.length > 0) {
    html += `<div class="space-y-2 mb-3">`;
    html += `<div class="text-[10px] font-black uppercase tracking-wider text-slate-400">Previous Dalil Discussion:</div>`;
    details.conversation_history.forEach((msg) => {
      const isUser = msg.role === "user";
      if (isUser) {
        html += `
          <div class="flex items-start space-x-2 justify-end">
            <div class="p-2.5 rounded-xl bg-slate-900 text-white text-xs max-w-[85%] font-medium">
              ${safeEscapeHtml(msg.text)}
            </div>
            <span class="text-xs">👤</span>
          </div>
        `;
      } else {
        html += `
          <div class="flex items-start space-x-2 justify-start">
            <span class="text-xs">🤖</span>
            <div class="p-2.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-900 text-xs max-w-[85%] font-medium">
              ${safeEscapeHtml(msg.text)}
            </div>
          </div>
        `;
      }
    });
    html += `</div>`;
  }

  // Prompt invitation
  html += `
    <div class="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center space-x-2">
      <span>💡</span>
      <span>Ask Dalil why your choice was wrong, discuss Desmos equations, or press <kbd class="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px] font-bold">Ctrl+B</kbd> to talk.</span>
    </div>
  `;

  box.innerHTML = html;
  typesetMath(box);
}

function startMistakePracticeSession(onlyDue = false) {
  if (!allMistakesList || allMistakesList.length === 0) {
    showToast("Your mistake bank is already clean!", "info");
    return;
  }
  let filtered = allMistakesList;
  if (state.mistakeFilter?.section && state.mistakeFilter.section !== "All") {
    filtered = filtered.filter((m) => m.section === state.mistakeFilter.section);
  }
  if (onlyDue) {
    filtered = filtered.filter((m) => m.is_due_today && !m.mastered);
    if (filtered.length === 0) {
      showToast("🎉 All caught up! No mistakes are due for review today.", "info");
      return;
    }
  }
  if (filtered.length === 0) {
    showToast("No mistakes matching selected filter.", "info");
    return;
  }

  state.currentQuestionList = [...filtered];
  state.currentIndex = 0;
  state.sessionMode = "mistakes";
  showPracticeView();
  reviewSingleMistake(state.currentQuestionList[0].id);
}

async function reviewSingleMistake(questionId, focusDalil = false) {
  try {
    const res = await fetch(`/api/mistakes/${questionId}/details`);
    if (res.ok) {
      const details = await res.json();
      if (!state.currentQuestionList || state.currentQuestionList.length === 0 || !state.currentQuestionList.some((q) => q.id === questionId)) {
        state.currentQuestionList = [details];
        state.currentIndex = 0;
      }
      state.sessionMode = "mistakes";
      showPracticeView();
      state.currentQuestion = details;
      renderQuestion(details);

      // Restore Desmos work if available
      if (details.desmos_state || (details.desmos_expressions && details.desmos_expressions.length > 0)) {
        if (typeof loadSavedDesmosState === "function") {
          loadSavedDesmosState(details.desmos_state, details.desmos_expressions);
        }
      }

      // Restore past Dalil diagnosis & conversation
      renderMistakeConversationInDalil(details);

      if (focusDalil) {
        setDalilTab("ai");
        const input = document.getElementById("dalil-custom-input") || document.getElementById("preppy-custom-input");
        if (input) {
          input.focus();
          input.placeholder = "Ask Dalil about your previous mistake or Desmos equations...";
        }
        showToast("💬 Dalil loaded your previous mistake context & Desmos work! Type or press Ctrl+B to speak.", "info");
      }
      return;
    }
  } catch (err) {
    console.warn("Falling back to standard loader for mistake:", err);
  }

  // Fallback
  state.currentQuestionList = (allMistakesList || []).filter((m) => m.id === questionId);
  state.currentIndex = 0;
  state.sessionMode = "mistakes";
  showPracticeView();
  loadCurrentQuestionDetails(questionId);
}

async function askDalilOnMistake(questionId) {
  await reviewSingleMistake(questionId, true);
}

const callDalilOnMistake = askDalilOnMistake;

async function previewMistakeDesmos(questionId) {
  await reviewSingleMistake(questionId, false);
  if (typeof openDesmos === "function") {
    openDesmos();
  }
}

async function markMistakeMastered(questionId) {
  try {
    const res = await fetch(`/api/mistakes/${questionId}/master`, { method: "POST" });
    if (res.ok) {
      showToast("Question marked as Mastered! Graduated from mistake queue.", "success");
      await loadMistakes();
      if (typeof loadBankView === "function") await loadBankView();
    }
  } catch (err) {
    showToast("Failed to update status: " + err.message, "error");
  }
}

// ============================================================================
// STICKY NOTES, ANNOTATIONS & SIMILAR DRILLS
// ============================================================================
function togglePassageNotes() {
  const container = document.getElementById("passage-notes-container");
  const toggleBtn = document.getElementById("toggle-notes-btn");
  if (!container) return;

  const isHidden = container.classList.toggle("hidden");
  if (!isHidden) {
    toggleBtn?.classList.add("bg-amber-100", "text-amber-900", "border-amber-400");
    document.getElementById("passage-notes-textarea")?.focus();
  } else {
    toggleBtn?.classList.remove("bg-amber-100", "text-amber-900", "border-amber-400");
  }
}

function onNotesInputChanged() {
  const badge = document.getElementById("notes-save-badge");
  if (badge) badge.textContent = "Saving...";

  clearTimeout(notesSaveDebounceTimer);
  notesSaveDebounceTimer = setTimeout(async () => {
    await saveCurrentAnnotations();
    if (badge) badge.textContent = "Autosaved ✓";
  }, 500);
}

async function saveCurrentAnnotations() {
  const q = state.currentQuestion;
  if (!q) return;

  const notesText = document.getElementById("passage-notes-textarea")?.value || "";
  try {
    await fetch(`/api/questions/${q.id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: notesText }),
    });
  } catch (err) {
    console.error("Failed to save notes:", err);
  }
}

async function loadQuestionAnnotations(questionId) {
  try {
    const res = await fetch(`/api/questions/${questionId}/annotations`);
    const data = await res.json();
    const textarea = document.getElementById("passage-notes-textarea");
    if (textarea) {
      textarea.value = data.notes || "";
    }
    const container = document.getElementById("passage-notes-container");
    const toggleBtn = document.getElementById("toggle-notes-btn");
    if (data.notes && data.notes.trim()) {
      container?.classList.remove("hidden");
      toggleBtn?.classList.add("bg-amber-100", "text-amber-900", "border-amber-400");
    } else {
      container?.classList.add("hidden");
      toggleBtn?.classList.remove("bg-amber-100", "text-amber-900", "border-amber-400");
    }
  } catch (err) {
    console.warn("No saved annotations:", err);
  }
}

async function launchSimilarDrill() {
  const q = state.currentQuestion;
  if (!q) return;

  try {
    const res = await fetch(`/api/questions/${q.id}/similar?limit=3`);
    const data = await res.json();
    const similar = data.similar || [];
    if (similar.length === 0) {
      showToast("No other questions found in this specific skill.", "info");
      return;
    }
    state.currentQuestionList = similar;
    state.currentIndex = 0;
    state.sessionMode = "bank";
    showToast(`Loaded ${similar.length} similar Hard questions for targeted drill!`, "success");
    loadCurrentQuestionDetails(similar[0].id);
  } catch (err) {
    showToast("Error loading similar questions: " + err.message, "error");
  }
}

function openErrorDiagnosisModal() {
  document.getElementById("error-diagnosis-modal")?.classList.remove("hidden");
}

async function submitErrorTag(tag) {
  document.getElementById("error-diagnosis-modal")?.classList.add("hidden");
  const q = state.currentQuestion;
  if (!q) return;

  try {
    await fetch(`/api/questions/${q.id}/tag_error`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error_tag: tag }),
    });
    showToast(`Mistake tagged as: ${tag}`, "success");
  } catch (err) {
    console.error("Failed to tag error:", err);
    showToast("Failed to save error tag: " + err.message, "error");
  }
}

// ============================================================================
// SETTINGS & PROGRESS RESET
// ============================================================================
function openSettingsModal() {
  document.getElementById("settings-modal")?.classList.remove("hidden");

  const modeSelect = document.getElementById("settings-timer-mode");
  const customSecs = document.getElementById("settings-custom-secs");
  const lockToggle = document.getElementById("settings-lock-toggle");
  const soundToggle = document.getElementById("settings-sound-toggle");

  const curMode = state.settings.timer_mode || "custom";
  const curSecs = state.settings.custom_timer_seconds || 120;

  if (modeSelect) modeSelect.value = curMode;
  if (customSecs) customSecs.value = curSecs;
  if (lockToggle) lockToggle.checked = state.settings.lock_on_timeout !== false;
  if (soundToggle) soundToggle.checked = state.settings.sound_enabled !== false;

  updateTimerPresetUI(curSecs);
  updateCustomSecsFormatted(curSecs);
  onTimerModeSelectChange();
  loadBackupsList();
}

function setTimerPreset(seconds) {
  const input = document.getElementById("settings-custom-secs");
  const modeSelect = document.getElementById("settings-timer-mode");
  if (input) {
    input.value = seconds;
  }
  if (modeSelect) {
    modeSelect.value = "custom";
  }
  updateTimerPresetUI(seconds);
  updateCustomSecsFormatted(seconds);
  onTimerModeSelectChange();
}

function onCustomSecsInput(val) {
  const secs = parseInt(val) || 0;
  const modeSelect = document.getElementById("settings-timer-mode");
  if (modeSelect) {
    modeSelect.value = "custom";
  }
  updateTimerPresetUI(secs);
  updateCustomSecsFormatted(secs);
  onTimerModeSelectChange();
}

function updateTimerPresetUI(currentSecs) {
  document.querySelectorAll(".preset-timer-btn").forEach((btn) => {
    const btnSecs = parseInt(btn.dataset.secs);
    if (btnSecs === currentSecs) {
      btn.className = "preset-timer-btn px-2 py-1 text-[10px] font-black rounded-lg border-2 border-rose-600 bg-rose-50 text-rose-700 transition-all shadow-xs";
    } else {
      btn.className = "preset-timer-btn px-2 py-1 text-[10px] font-bold rounded-lg border border-slate-300 hover:border-slate-900 bg-white hover:bg-slate-100 text-slate-700 transition-all";
    }
  });
}

function updateCustomSecsFormatted(seconds) {
  const label = document.getElementById("custom-secs-formatted");
  if (!label) return;
  const secs = parseInt(seconds) || 0;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  label.textContent = `${m} min ${String(s).padStart(2, "0")} sec`;
}

function onTimerModeSelectChange() {
  const mode = document.getElementById("settings-timer-mode")?.value;
  const hintText = document.getElementById("settings-timer-hint");
  if (mode === "pace") {
    if (hintText) hintText.textContent = "⏱️ Official SAT pace automatically allocates 71s for Math questions and 64s for Reading & Writing questions.";
  } else if (mode === "untimed") {
    if (hintText) hintText.textContent = "⏱️ Untimed mode hides the countdown timer entirely for relaxed practice.";
  } else {
    if (hintText) hintText.textContent = "⏱️ Custom timer applied across all questions. Default is 2 minutes (120s).";
  }
}

function formatTimerBadge(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (s === 0) return `${m} min`;
  return `${m}m ${s}s`;
}

function updateTimerBadgeInHeader() {
  const badge = document.getElementById("timer-mode-badge");
  if (!badge) return;
  if (state.settings.timer_mode === "untimed") {
    badge.textContent = "Untimed";
  } else if (state.settings.timer_mode === "pace") {
    badge.textContent = "SAT Pace";
  } else {
    badge.textContent = formatTimerBadge(state.settings.custom_timer_seconds || 120);
  }
}

function applyTimerSettingsImmediately() {
  updateTimerBadgeInHeader();

  if (state.settings.timer_mode === "untimed" || state.sessionMode === "daily_remediation") {
    document.getElementById("timer-container")?.classList.add("hidden");
    const pauseBtn = document.getElementById("pause-timer-btn");
    if (pauseBtn) pauseBtn.classList.add("hidden");
    stopTimer();
    return;
  }

  document.getElementById("timer-container")?.classList.remove("hidden");
  const pauseBtn = document.getElementById("pause-timer-btn");
  if (pauseBtn) pauseBtn.classList.remove("hidden");

  if (state.currentQuestion && !state.isSubmitted && state.activeTab === "testrunner") {
    const isMath = state.currentQuestion.section === "Math";
    const newTotal = state.settings.timer_mode === "custom"
      ? (state.settings.custom_timer_seconds || 120)
      : (state.settings.timer_mode === "pace"
          ? (isMath ? 71 : 64)
          : (state.settings.custom_timer_seconds || 120));

    state.timerTotalSeconds = newTotal;
    if (state.timeSpent < newTotal) {
      state.timerSeconds = newTotal - state.timeSpent;
    } else {
      state.timerSeconds = newTotal;
      state.timeSpent = 0;
    }

    updateTimerUI();

    if (!state.isTimerManuallyPaused && !state.isTimerPausedOnLock) {
      runTimerInterval();
    }
  }
}

async function confirmResetProgress() {
  const confirmed = confirm(
    "Start a fresh practice session?\n\n" +
    "All your current question attempts, selected answers, solve times, difficulty, topic, skill, and mistakes will be safely backed up automatically before starting fresh.\n\n" +
    "No data will be lost!"
  );
  if (!confirmed) return;

  try {
    const res = await fetch("/api/reset", { method: "POST" });
    const data = await res.json();
    showToast(
      data.total_backed_up > 0
        ? `✅ Run backed up (${data.total_backed_up} questions saved). Fresh practice run started!`
        : "✅ Fresh practice run started!",
      "success"
    );
    document.getElementById("settings-modal")?.classList.add("hidden");
    await loadBankView();
    if (typeof loadAnalyticsDashboard === "function") await loadAnalyticsDashboard();
    await loadBackupsList();
  } catch (err) {
    showToast("Error starting fresh: " + err.message, "error");
  }
}

async function loadBackupsList() {
  const container = document.getElementById("backups-history-list");
  const countBadge = document.getElementById("backups-count-badge");
  if (!container) return;

  try {
    const res = await fetch("/api/backups");
    const data = await res.json();
    const backups = data.backups || [];

    if (countBadge) countBadge.textContent = `${backups.length} archived`;

    if (backups.length === 0) {
      container.innerHTML = `
        <div class="py-3 text-center text-slate-400 text-[11px]">
          No previous runs backed up yet. When you click "Start Fresh", each session is permanently archived here.
        </div>
      `;
      return;
    }

    let html = "";
    backups.forEach((b) => {
      html += `
        <div class="p-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
          <div>
            <span class="font-bold text-slate-900 block text-[11px]">${b.display_time || b.timestamp}</span>
            <span class="text-[10px] text-slate-500">${b.total_attempts} Qs solved • ${b.accuracy}% acc • ${b.avg_speed}s avg</span>
          </div>
          <button onclick="inspectBackupAttempts('${b.backup_id}')" class="px-2 py-1 bg-white hover:bg-slate-100 text-slate-700 text-[10px] font-bold rounded-lg border border-slate-300">
            View JSON
          </button>
        </div>
      `;
    });
    container.innerHTML = html;
  } catch (err) {
    console.error("Failed to load backups list:", err);
  }
}

function inspectBackupAttempts(backupId) {
  window.open(`/api/backups/${backupId}`, "_blank");
}

async function saveAppSettings() {
  const timer_mode = document.getElementById("settings-timer-mode").value;
  let custom_timer_seconds = parseInt(document.getElementById("settings-custom-secs").value);
  if (isNaN(custom_timer_seconds) || custom_timer_seconds < 15) {
    custom_timer_seconds = 120;
  }
  const lock_on_timeout = document.getElementById("settings-lock-toggle").checked ? "true" : "false";
  const sound_enabled = document.getElementById("settings-sound-toggle").checked ? "true" : "false";

  state.settings.timer_mode = timer_mode;
  state.settings.custom_timer_seconds = custom_timer_seconds;
  state.settings.lock_on_timeout = lock_on_timeout === "true";
  state.settings.sound_enabled = sound_enabled === "true";
  if (typeof sounds !== "undefined") {
    sounds.enabled = state.settings.sound_enabled;
  }

  try {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ 
        timer_mode, 
        custom_timer_seconds: String(custom_timer_seconds), 
        lock_on_timeout, 
        sound_enabled 
      }),
    });
  } catch (err) {
    console.warn("Failed to persist settings:", err);
  }

  document.getElementById("settings-modal")?.classList.add("hidden");

  // Immediately apply timer to active question and header
  applyTimerSettingsImmediately();

  const formattedTime = formatTimerBadge(custom_timer_seconds);
  showToast(
    timer_mode === "untimed"
      ? "Preferences saved! Untimed mode enabled ⏱️"
      : (timer_mode === "pace"
          ? "Preferences saved! Official SAT Pace enabled ⏱️"
          : `Preferences saved! Timer set to ${formattedTime} per question ⏱️`),
    "success"
  );
}

function showToast(message, type = "success") {
  let toast = document.getElementById("app-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "app-toast";
    toast.className = "fixed bottom-6 right-6 z-50 flex items-center space-x-2 px-4 py-2.5 rounded-xl border-2 border-slate-900 shadow-[3px_3px_0px_#0f172a] text-xs font-black transition-all duration-200 transform translate-y-20 opacity-0";
    document.body.appendChild(toast);
  }

  const icon = type === "success" ? "✅" : (type === "error" ? "❌" : "ℹ️");
  const bg = type === "success" ? "bg-emerald-100 text-emerald-900" : (type === "error" ? "bg-rose-100 text-rose-900" : "bg-blue-100 text-blue-900");

  toast.className = `fixed bottom-6 right-6 z-50 flex items-center space-x-2 px-4 py-2.5 rounded-xl border-2 border-slate-900 shadow-[3px_3px_0px_#0f172a] text-xs font-black transition-all duration-200 ${bg}`;
  toast.innerHTML = `<span>${icon}</span><span>${message}</span>`;

  setTimeout(() => {
    toast.classList.remove("translate-y-20", "opacity-0");
  }, 10);

  clearTimeout(toast.timeoutId);
  toast.timeoutId = setTimeout(() => {
    toast.classList.add("translate-y-20", "opacity-0");
  }, 3200);
}

function initKeyboardShortcuts() {
  window.addEventListener("keydown", (e) => {
    // Global Ctrl+B shortcut for Dalil Voice input
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      toggleVoiceRecording();
      return;
    }

    // Global F11 shortcut for Fullscreen Focus Mode
    if (e.key === "F11") {
      e.preventDefault();
      toggleFullscreenFocusMode();
      return;
    }

    if (["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) return;

    if (state.activeTab === "testrunner" || !document.getElementById("view-practice").classList.contains("hidden")) {
      if (["a", "b", "c", "d"].includes(e.key.toLowerCase())) {
        selectChoice(e.key.toUpperCase());
      } else if (e.key.toLowerCase() === "f") {
        toggleCurrentFlag();
      } else if (e.key.toLowerCase() === "p") {
        toggleTimerPause();
      } else if (e.key.toLowerCase() === "j" || e.key === "ArrowLeft") {
        navigateQuestion(-1);
      } else if (e.key.toLowerCase() === "k" || e.key === "ArrowRight") {
        navigateQuestion(1);
      } else if (e.key === "Enter") {
        submitCurrentAnswer();
      }
    }
  });
}


async function updateLiveHeaderStats() {
  try {
    const res = await fetch("/api/bank?limit=1");
    const data = await res.json();
    const totalEl = document.getElementById("header-total-count");
    if (totalEl) totalEl.textContent = data.total_in_db || 627;
    const attEl = document.getElementById("header-attempted-count");
    if (attEl) attEl.textContent = data.attempted_count || 0;
    const attSubEl = document.getElementById("header-attempts-sub");
    if (attSubEl) {
      attSubEl.textContent = data.total_attempts ? `(${data.total_attempts} att)` : "";
    }
    const solvedPill = document.getElementById("header-solved-pill");
    if (solvedPill && data.attempted_count !== undefined) {
      solvedPill.title = `${data.attempted_count || 0} unique questions solved (${data.total_attempts || data.attempted_count || 0} total practice attempts)`;
    }
    const accEl = document.getElementById("header-accuracy-count");
    if (accEl) accEl.textContent = data.accuracy !== null ? `${data.accuracy}%` : "--";
    const mistEl = document.getElementById("header-mistakes-count");
    if (mistEl) mistEl.textContent = data.active_mistakes || 0;

    const streakBadge = document.getElementById("header-streak-badge");
    if (streakBadge) {
      const streak = data.current_streak || 0;
      streakBadge.innerHTML = `🔥 ${streak} Day${streak === 1 ? "" : "s"}`;
    }
  } catch (err) {
    console.warn("Could not refresh live header stats:", err);
  }
}

// ============================================================================
// FULLSCREEN ZEN FOCUS MODE (Distraction-Free Experience)
// ============================================================================
function initFullscreenListener() {
  const events = ["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"];
  events.forEach((evt) => {
    document.addEventListener(evt, onFullscreenChange);
  });
}

function isFullscreenActive() {
  return !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

function onFullscreenChange() {
  const isFull = isFullscreenActive();
  const body = document.body;
  const hud = document.getElementById("fullscreen-hud");
  const mainBtnIcon = document.getElementById("fullscreen-icon");
  const mainBtnLabel = document.getElementById("fullscreen-label");
  const mainFocusBtn = document.getElementById("fullscreen-focus-btn");
  const practiceBtn = document.getElementById("practice-fullscreen-btn");

  if (isFull) {
    body.classList.add("fullscreen-focus-mode");
    if (hud) hud.classList.remove("hidden");
    if (mainBtnIcon) mainBtnIcon.textContent = "⤢";
    if (mainBtnLabel) mainBtnLabel.textContent = "Exit Focus";
    if (mainFocusBtn) {
      mainFocusBtn.classList.add("bg-slate-900", "text-white");
      mainFocusBtn.classList.remove("bg-white", "text-slate-800");
    }
    if (practiceBtn) {
      practiceBtn.classList.add("bg-slate-900", "text-white");
      practiceBtn.classList.remove("bg-white", "text-slate-800");
    }
    showToast("⛶ Fullscreen Focus Mode Active • Distraction-free exam view. Press Esc or F11 to exit.", "info");
  } else {
    body.classList.remove("fullscreen-focus-mode", "show-tabs-in-focus");
    if (hud) hud.classList.add("hidden");
    if (mainBtnIcon) mainBtnIcon.textContent = "⛶";
    if (mainBtnLabel) mainBtnLabel.textContent = "Focus Mode";
    if (mainFocusBtn) {
      mainFocusBtn.classList.remove("bg-slate-900", "text-white");
      mainFocusBtn.classList.add("bg-white", "text-slate-800");
    }
    if (practiceBtn) {
      practiceBtn.classList.remove("bg-slate-900", "text-white");
      practiceBtn.classList.add("bg-white", "text-slate-800");
    }
  }
}

async function toggleFullscreenFocusMode() {
  if (!isFullscreenActive()) {
    try {
      const el = document.documentElement;
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else if (el.msRequestFullscreen) {
        await el.msRequestFullscreen();
      }
    } catch (err) {
      console.warn("Fullscreen request error:", err);
      // Fallback for environments where browser restricts requestFullscreen
      const body = document.body;
      const isClassActive = body.classList.toggle("fullscreen-focus-mode");
      const hud = document.getElementById("fullscreen-hud");
      if (hud) hud.classList.toggle("hidden", !isClassActive);
      const mainBtnLabel = document.getElementById("fullscreen-label");
      if (mainBtnLabel) mainBtnLabel.textContent = isClassActive ? "Exit Focus" : "Focus Mode";
      showToast(isClassActive ? "⛶ Focus Mode Active (Browser fullscreen simulated)" : "Focus Mode Disabled", "info");
    }
  } else {
    await exitFullscreenFocusMode();
  }
}

async function exitFullscreenFocusMode() {
  try {
    if (document.exitFullscreen && document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (document.webkitExitFullscreen && document.webkitFullscreenElement) {
      await document.webkitExitFullscreen();
    } else if (document.msExitFullscreen && document.msFullscreenElement) {
      await document.msExitFullscreen();
    }
  } catch (err) {
    console.warn("Exit fullscreen error:", err);
  }
  document.body.classList.remove("fullscreen-focus-mode", "show-tabs-in-focus");
  document.getElementById("fullscreen-hud")?.classList.add("hidden");
  const mainBtnIcon = document.getElementById("fullscreen-icon");
  const mainBtnLabel = document.getElementById("fullscreen-label");
  if (mainBtnIcon) mainBtnIcon.textContent = "⛶";
  if (mainBtnLabel) mainBtnLabel.textContent = "Focus Mode";
  const mainFocusBtn = document.getElementById("fullscreen-focus-btn");
  if (mainFocusBtn) {
    mainFocusBtn.classList.remove("bg-slate-900", "text-white");
    mainFocusBtn.classList.add("bg-white", "text-slate-800");
  }
  const practiceBtn = document.getElementById("practice-fullscreen-btn");
  if (practiceBtn) {
    practiceBtn.classList.remove("bg-slate-900", "text-white");
    practiceBtn.classList.add("bg-white", "text-slate-800");
  }
}

function toggleNavTabsInFocus() {
  const body = document.body;
  const isShown = body.classList.toggle("show-tabs-in-focus");
  const icon = document.getElementById("toggle-tabs-icon");
  const text = document.getElementById("toggle-tabs-text");
  if (icon) icon.textContent = isShown ? "🙈" : "👁️";
  if (text) text.textContent = isShown ? "Hide Tabs" : "Show Tabs";
}

// ============================================================================
// AI QUESTION DOCTOR & DATASET REPAIR FLOW
// ============================================================================

let currentDoctorAuditData = null;

async function checkCurrentQuestionWithAI() {
  const q = state.currentQuestion;
  if (!q || !q.id) {
    showToast("Please open a question first before checking.", "info");
    return;
  }

  // Open modal in loading state
  const modal = document.getElementById("question-doctor-modal");
  if (!modal) return;
  modal.classList.remove("hidden");

  const loadingEl = document.getElementById("doctor-loading");
  const pristineEl = document.getElementById("doctor-pristine");
  const issuesEl = document.getElementById("doctor-issues-found");
  const approveBtn = document.getElementById("doctor-approve-btn");

  if (loadingEl) loadingEl.classList.remove("hidden");
  if (pristineEl) pristineEl.classList.add("hidden");
  if (issuesEl) issuesEl.classList.add("hidden");
  if (approveBtn) approveBtn.classList.add("hidden");

  // Extract exact screen DOM HTML and visible plain text
  const workspaceEl = document.getElementById("question-workspace-layout");
  const renderedHtml = workspaceEl ? workspaceEl.innerHTML : "";
  const renderedText = workspaceEl ? workspaceEl.innerText : "";

  try {
    const res = await fetch("/api/question/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question_id: q.id,
        rendered_html: renderedHtml,
        rendered_text: renderedText,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Server error: ${res.status}`);
    }

    const data = await res.json();
    currentDoctorAuditData = data;

    if (loadingEl) loadingEl.classList.add("hidden");

    if (data.status === "pristine" || !data.issues || data.issues.length === 0) {
      if (pristineEl) {
        pristineEl.classList.remove("hidden");
        const sumEl = document.getElementById("doctor-pristine-summary");
        if (sumEl) sumEl.textContent = data.summary || "No OCR defects, broken MathML/LaTeX formulas, diagram mismatches, or rationale discrepancies were detected. This question is 100% verified!";
      }
    } else {
      // Issues found
      if (issuesEl) issuesEl.classList.remove("hidden");
      if (approveBtn) approveBtn.classList.remove("hidden");

      // Set issues count badge & summary
      const countBadge = document.getElementById("doctor-issues-count-badge");
      if (countBadge) countBadge.textContent = `${data.issues.length} issue(s) detected`;
      const sumText = document.getElementById("doctor-issues-summary");
      if (sumText) sumText.textContent = data.summary || (`Issues were detected and repaired by ${data.engine || 'AI Doctor'}.`);

      // Render issues list
      const listEl = document.getElementById("doctor-issues-list");
      if (listEl) {
        listEl.innerHTML = (data.issues || []).map((iss) => {
          const typeColors = {
            ocr: "bg-amber-100 text-amber-900 border-amber-300",
            math_formatting: "bg-rose-100 text-rose-900 border-rose-300",
            diagram_mismatch: "bg-purple-100 text-purple-900 border-purple-300",
            typo: "bg-blue-100 text-blue-900 border-blue-300",
            rationale_discrepancy: "bg-orange-100 text-orange-900 border-orange-300",
          };
          const badgeClass = typeColors[iss.type] || "bg-slate-100 text-slate-900 border-slate-300";
          const typeName = (iss.type || "defect").replace(/_/g, " ").toUpperCase();
          const locName = (iss.location || "question").replace(/_/g, " ").toUpperCase();
          return `
            <div class="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-1">
              <div class="flex items-center space-x-2">
                <span class="px-2 py-0.5 rounded text-[10px] font-black border ${badgeClass}">${typeName}</span>
                <span class="text-[10px] font-bold text-slate-500 uppercase tracking-wider">📍 ${locName}</span>
              </div>
              <p class="text-xs text-slate-800 font-medium leading-relaxed">${safeEscapeHtml(iss.description || "")}</p>
            </div>
          `;
        }).join("");
      }

      // Populate Tab 1: Live Repaired Preview
      renderDoctorLivePreview(data.repaired_question);

      // Populate Tab 2: Side-by-Side Diff
      renderDoctorDiff(data);

      // Default to preview tab
      switchDoctorTab("preview");
    }
  } catch (err) {
    console.error("AI Doctor audit failed:", err);
    if (loadingEl) loadingEl.classList.add("hidden");
    alert(`AI Question Doctor could not complete the audit: ${err.message}`);
    closeQuestionDoctorModal();
  }
}

function renderDoctorLivePreview(rq) {
  const container = document.getElementById("doctor-live-preview-container");
  if (!container || !rq) return;

  let optionsHtml = "";
  const opts = rq.answer_options || [];
  if (opts.length > 0) {
    optionsHtml = `<div class="space-y-2 pt-2">`;
    opts.forEach((opt) => {
      const isCorrect = (rq.correct_answers || []).includes(opt.letter);
      const border = isCorrect ? "border-emerald-500 bg-emerald-50/50" : "border-slate-200 bg-white";
      const checkMark = isCorrect ? `<span class="ml-auto text-xs font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300">✓ Correct Answer</span>` : "";
      optionsHtml += `
        <div class="p-3 rounded-xl border-2 ${border} flex items-start space-x-3 text-xs">
          <span class="w-6 h-6 rounded-lg bg-slate-100 border border-slate-300 text-slate-900 font-black flex items-center justify-center shrink-0">
            ${opt.letter}
          </span>
          <div class="flex-1 font-medium text-slate-900 pt-0.5">${opt.content_html || opt.text || ""}</div>
          ${checkMark}
        </div>
      `;
    });
    optionsHtml += `</div>`;
  } else {
    const caStr = (rq.correct_answers || []).join(" or ");
    optionsHtml = `
      <div class="p-3 rounded-xl bg-slate-100 border border-slate-300 text-xs font-bold text-slate-800 flex items-center justify-between">
        <span>Student-Produced Response (SPR)</span>
        <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono">Answer: ${caStr || "N/A"}</span>
      </div>
    `;
  }

  const promptPart = rq.prompt_html ? `<div class="p-4 bg-white rounded-xl border border-slate-200 text-xs text-slate-800 leading-relaxed font-normal mb-3">${rq.prompt_html}</div>` : "";
  const stemPart = `<div class="text-sm font-semibold text-slate-900 leading-relaxed">${rq.stem_html || ""}</div>`;
  const rationalePart = rq.rationale_html ? `
    <div class="mt-4 p-4 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-1">
      <div class="text-[11px] font-black uppercase text-indigo-900 tracking-wider">Official Explanation</div>
      <div class="text-xs text-indigo-950 font-normal leading-relaxed">${rq.rationale_html}</div>
    </div>
  ` : "";

  container.innerHTML = `
    ${promptPart}
    ${stemPart}
    ${optionsHtml}
    ${rationalePart}
  `;

  typesetMath(container);
}

function renderDoctorDiff(data) {
  const origEl = document.getElementById("doctor-diff-original");
  const repEl = document.getElementById("doctor-diff-repaired");
  const explEl = document.getElementById("doctor-explanation-text");

  if (explEl) {
    explEl.textContent = data.explanation_of_changes || data.summary || "Cleaned OCR artifacts and restored mathematical equations.";
  }

  const orig = data.original_question || {};
  const rep = data.repaired_question || {};

  function formatQSummary(qObj) {
    const lines = [];
    if (qObj.prompt_html) lines.push(`[PROMPT]\n${qObj.prompt_html.trim()}\n`);
    if (qObj.stem_html) lines.push(`[STEM]\n${qObj.stem_html.trim()}\n`);
    const opts = qObj.answer_options || [];
    if (opts.length > 0) {
      lines.push(`[OPTIONS]`);
      opts.forEach(o => lines.push(`  (${o.letter}) ${o.content_html || o.text || ""}`));
      lines.push("");
    }
    if (qObj.correct_answers) lines.push(`[CORRECT ANSWER]: ${(qObj.correct_answers || []).join(", ")}\n`);
    if (qObj.rationale_html) lines.push(`[RATIONALE]\n${qObj.rationale_html.trim()}`);
    return lines.join("\n");
  }

  if (origEl) origEl.textContent = formatQSummary(orig);
  if (repEl) repEl.textContent = formatQSummary(rep);
}

function switchDoctorTab(tab) {
  const previewTab = document.getElementById("doctor-tab-preview");
  const diffTab = document.getElementById("doctor-tab-diff");
  const previewBtn = document.getElementById("doctor-tab-btn-preview");
  const diffBtn = document.getElementById("doctor-tab-btn-diff");

  if (tab === "preview") {
    previewTab?.classList.remove("hidden");
    diffTab?.classList.add("hidden");
    previewBtn?.classList.add("border-indigo-600", "text-indigo-700");
    previewBtn?.classList.remove("border-transparent", "text-slate-500");
    diffBtn?.classList.remove("border-indigo-600", "text-indigo-700");
    diffBtn?.classList.add("border-transparent", "text-slate-500");
    const container = document.getElementById("doctor-live-preview-container");
    if (container) typesetMath(container);
  } else {
    previewTab?.classList.add("hidden");
    diffTab?.classList.remove("hidden");
    diffBtn?.classList.add("border-indigo-600", "text-indigo-700");
    diffBtn?.classList.remove("border-transparent", "text-slate-500");
    previewBtn?.classList.remove("border-indigo-600", "text-indigo-700");
    previewBtn?.classList.add("border-transparent", "text-slate-500");
  }
}

function closeQuestionDoctorModal() {
  document.getElementById("question-doctor-modal")?.classList.add("hidden");
  currentDoctorAuditData = null;
}

async function approveAndSaveQuestionRepair() {
  if (!currentDoctorAuditData || !currentDoctorAuditData.repaired_question) {
    showToast("No active repair to approve.", "error");
    return;
  }

  const q = state.currentQuestion;
  if (!q || !q.id) return;

  const approveBtn = document.getElementById("doctor-approve-btn");
  const originalText = approveBtn ? approveBtn.innerHTML : "";
  if (approveBtn) {
    approveBtn.disabled = true;
    approveBtn.innerHTML = `<span>⏳</span><span>Saving to Dataset...</span>`;
  }

  try {
    const res = await fetch("/api/question/repair/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question_id: q.id,
        repaired_question: currentDoctorAuditData.repaired_question,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Failed to apply repair");
    }

    const resData = await res.json();
    const updatedQ = resData.question;

    if (!updatedQ) {
      throw new Error("Server returned empty updated question payload.");
    }

    // 1. Update in-memory state
    state.currentQuestion = updatedQ;

    // 2. Update in active question list
    if (state.currentQuestionList && Array.isArray(state.currentQuestionList)) {
      const idx = state.currentQuestionList.findIndex(item => item.id === updatedQ.id || item.question_id === updatedQ.question_id);
      if (idx !== -1) {
        state.currentQuestionList[idx] = updatedQ;
      }
    }

    // 3. Update in bank/allQuestions cache if present
    if (state.allQuestions && Array.isArray(state.allQuestions)) {
      const idx = state.allQuestions.findIndex(item => item.id === updatedQ.id || item.question_id === updatedQ.question_id);
      if (idx !== -1) {
        state.allQuestions[idx] = updatedQ;
      }
    }

    // 4. Close modal and re-render question immediately
    closeQuestionDoctorModal();
    renderQuestion(updatedQ);

    // 5. Sound & notification
    if (typeof sounds !== "undefined" && sounds.playCorrect) {
      sounds.playCorrect();
    }
    showToast("✅ Question permanently repaired and updated in dataset & database!", "success");

  } catch (err) {
    console.error("Failed to approve repair:", err);
    alert(`Could not save repair: ${err.message}`);
    if (approveBtn) {
      approveBtn.disabled = false;
      approveBtn.innerHTML = originalText;
    }
  }
}

// ============================================================================
// ACTIVE STUDY SESSION PERSISTENCE & RESUME HELPERS
// ============================================================================

function getSavedActiveStudySession(secKey) {
  try {
    const raw = localStorage.getItem(`oneprep_active_study_${secKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const todayStr = new Date().toISOString().slice(0, 10);
    if (parsed.date !== todayStr) {
      localStorage.removeItem(`oneprep_active_study_${secKey}`);
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function saveActiveStudySession() {
  if (!state.sessionMode) return;
  if (state.sessionMode !== "daily_active_rw" && state.sessionMode !== "daily_active_math") return;
  const secKey = state.sessionMode === "daily_active_rw" ? "rw" : "math";
  const todayStr = new Date().toISOString().slice(0, 10);
  try {
    const payload = {
      date: todayStr,
      sessionMode: state.sessionMode,
      section: state.dailySection,
      questionList: state.currentQuestionList,
      currentIndex: state.currentIndex,
      sessionDisplayOffset: state.sessionDisplayOffset || 0,
      sessionDisplayTotal: state.sessionDisplayTotal || (state.currentQuestionList ? state.currentQuestionList.length : 0),
      dailySessionMistakes: state.dailySessionMistakes || [],
    };
    localStorage.setItem(`oneprep_active_study_${secKey}`, JSON.stringify(payload));
  } catch (e) {
    console.warn("Could not save active study session to localStorage:", e);
  }
}

function clearActiveStudySession(secKey) {
  try {
    localStorage.removeItem(`oneprep_active_study_${secKey}`);
  } catch (e) {}
}

window.getSavedActiveStudySession = getSavedActiveStudySession;
window.saveActiveStudySession = saveActiveStudySession;
window.clearActiveStudySession = clearActiveStudySession;

// ============================================================================
// RESULT OVERRIDE & SWAP CONTROLLER (Manually Mark Right <-> Wrong)
// ============================================================================
function updateOverrideButtons(q, isCorrectOverride) {
  let isCorrect = null;
  if (typeof isCorrectOverride === "boolean") {
    isCorrect = isCorrectOverride;
  } else if (q && typeof q.last_is_correct === "number") {
    isCorrect = q.last_is_correct === 1;
  } else if (typeof state.isCorrect === "boolean" && state.isSubmitted) {
    isCorrect = state.isCorrect;
  }

  const postBtn = document.getElementById("post-submit-swap-btn");
  const postLabel = document.getElementById("post-submit-swap-label");
  const actionBtn = document.getElementById("action-override-swap-btn");
  const actionLabel = document.getElementById("action-override-swap-label");
  const expBtn = document.getElementById("explanation-override-swap-btn");
  const expLabel = document.getElementById("explanation-override-swap-label");

  if (isCorrect === null) {
    postBtn?.classList.add("hidden");
    actionBtn?.classList.add("hidden");
    expBtn?.classList.add("hidden");
    return;
  }

  const isGreen = !isCorrect; // If currently wrong, button should offer swapping to correct (green)
  const labelText = isCorrect ? "Swap to Incorrect" : "Swap to Correct";

  const applyBtnStyle = (btn, labelEl) => {
    if (!btn) return;
    btn.classList.remove("hidden");
    if (labelEl) labelEl.textContent = labelText;

    if (isGreen) {
      btn.className = btn.className
        .replace(/bg-rose-[^\s]+/g, "")
        .replace(/text-rose-[^\s]+/g, "")
        .replace(/border-rose-[^\s]+/g, "")
        .replace(/hover:bg-rose-[^\s]+/g, "");
      btn.classList.add("bg-emerald-50", "text-emerald-800", "border-emerald-400", "hover:bg-emerald-100");
    } else {
      btn.className = btn.className
        .replace(/bg-emerald-[^\s]+/g, "")
        .replace(/text-emerald-[^\s]+/g, "")
        .replace(/border-emerald-[^\s]+/g, "")
        .replace(/hover:bg-emerald-[^\s]+/g, "");
      btn.classList.add("bg-rose-50", "text-rose-800", "border-rose-400", "hover:bg-rose-100");
    }
  };

  applyBtnStyle(postBtn, postLabel);
  applyBtnStyle(actionBtn, actionLabel);
  applyBtnStyle(expBtn, expLabel);
}

function promptOverrideCorrection() {
  const q = state.currentQuestion;
  if (!q) return;

  const isCurrentlyCorrect = (typeof state.isCorrect === "boolean")
    ? state.isCorrect
    : (q.last_is_correct === 1);
  const targetIsCorrect = !isCurrentlyCorrect;
  state._pendingOverrideTarget = targetIsCorrect;

  const modal = document.getElementById("modal-override-confirm");
  const desc = document.getElementById("override-confirm-description");
  const curBadge = document.getElementById("override-preview-current");
  const tgtBadge = document.getElementById("override-preview-target");
  const btn = document.getElementById("override-confirm-action-btn");
  const btnText = document.getElementById("override-confirm-btn-text");

  const safeEscape = typeof safeEscapeHtml === "function" ? safeEscapeHtml : (s) => String(s || "");

  if (desc) {
    const qDesc = q.skill || q.section || "this question";
    const qTypeDesc = q.question_type === "spr" ? "Free Response (SPR)" : "Question";
    desc.innerHTML = `You are about to override the grading for ${qTypeDesc} <strong>${safeEscape(qDesc)}</strong>. Are you sure you want to swap the result?`;
  }

  if (curBadge) {
    curBadge.textContent = isCurrentlyCorrect ? "✅ Correct" : "❌ Incorrect";
    curBadge.className = isCurrentlyCorrect
      ? "px-2 py-0.5 rounded-md font-black bg-emerald-100 text-emerald-900 border border-emerald-300"
      : "px-2 py-0.5 rounded-md font-black bg-rose-100 text-rose-900 border border-rose-300";
  }

  if (tgtBadge) {
    tgtBadge.textContent = targetIsCorrect ? "✅ Correct (100% credit)" : "❌ Incorrect (Needs Review)";
    tgtBadge.className = targetIsCorrect
      ? "px-2 py-0.5 rounded-md font-black bg-emerald-100 text-emerald-900 border border-emerald-300"
      : "px-2 py-0.5 rounded-md font-black bg-rose-100 text-rose-900 border border-rose-300";
  }

  if (btnText) {
    btnText.textContent = targetIsCorrect ? "Confirm Swap to Correct" : "Confirm Swap to Incorrect";
  }

  if (btn) {
    btn.disabled = false;
    if (targetIsCorrect) {
      btn.className = "px-4 py-2 rounded-xl text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer";
    } else {
      btn.className = "px-4 py-2 rounded-xl text-xs font-black text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer";
    }
  }

  modal?.classList.remove("hidden");
}

function closeOverrideConfirmModal() {
  document.getElementById("modal-override-confirm")?.classList.add("hidden");
}

async function confirmOverrideCorrection() {
  const q = state.currentQuestion;
  if (!q) return;

  const targetIsCorrect = state._pendingOverrideTarget;
  const btn = document.getElementById("override-confirm-action-btn");
  const btnText = document.getElementById("override-confirm-btn-text");

  if (btn) btn.disabled = true;
  if (btnText) btnText.textContent = "Updating...";

  try {
    const res = await fetch(`/api/questions/${encodeURIComponent(q.id)}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_correct: targetIsCorrect }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Server failed to update attempt");
    }

    const data = await res.json();

    // 1. Update internal application state
    state.isCorrect = targetIsCorrect;
    q.last_is_correct = targetIsCorrect ? 1 : 0;
    const bankItem = state.bankQuestions?.find((item) => item.id === q.id);
    if (bankItem) bankItem.last_is_correct = targetIsCorrect ? 1 : 0;

    // 2. Update bank cards
    const bankCards = document.querySelectorAll(`[onclick*="${q.id}"]`);
    bankCards.forEach((card) => {
      card.querySelector(".badge-status")?.remove();
      const statusBadge = document.createElement("span");
      statusBadge.className = targetIsCorrect ? "badge-status badge-correct" : "badge-status badge-incorrect";
      statusBadge.title = targetIsCorrect ? "Solved Correctly (Overridden)" : "Incorrect (Overridden)";
      statusBadge.textContent = targetIsCorrect ? "✓" : "✕";
      card.prepend(statusBadge);
    });

    // 3. Update Dalil explanation dock status
    const icon = document.getElementById("explanation-status-icon");
    const text = document.getElementById("explanation-status-text");
    if (icon) icon.textContent = targetIsCorrect ? "✅" : "❌";
    if (text) {
      text.textContent = targetIsCorrect ? "Correct! (Overridden)" : "Incorrect (Overridden)";
      text.className = targetIsCorrect ? "font-black text-emerald-600 text-base" : "font-black text-rose-600 text-base";
    }

    // 4. Update Tag Mistake button visibility
    const diagnoseBtn = document.getElementById("diagnose-error-btn");
    if (diagnoseBtn) {
      if (targetIsCorrect) {
        diagnoseBtn.classList.add("hidden");
      } else {
        diagnoseBtn.classList.remove("hidden");
      }
    }

    // 5. Update Free Response (SPR) input styling and add status banner
    const sprInput = document.getElementById("spr-input");
    if (sprInput) {
      if (targetIsCorrect) {
        sprInput.classList.remove("border-rose-500", "bg-rose-50");
        sprInput.classList.add("border-emerald-600", "bg-emerald-50", "text-emerald-950");
      } else {
        sprInput.classList.remove("border-emerald-600", "bg-emerald-50", "text-emerald-950");
        sprInput.classList.add("border-rose-500", "bg-rose-50");
      }

      let sprBanner = document.getElementById("spr-override-banner");
      if (!sprBanner && sprInput.parentElement) {
        sprBanner = document.createElement("div");
        sprBanner.id = "spr-override-banner";
        sprInput.parentElement.appendChild(sprBanner);
      }
      if (sprBanner) {
        if (targetIsCorrect) {
          sprBanner.className = "mt-2 p-2.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-black flex items-center space-x-2";
          sprBanner.innerHTML = `<span>✅</span><span>Free Response accepted as Correct! (Overridden — 100% Credit Given)</span>`;
        } else {
          sprBanner.className = "mt-2 p-2.5 rounded-xl bg-rose-100 border border-rose-300 text-rose-900 text-xs font-black flex items-center space-x-2";
          sprBanner.innerHTML = `<span>❌</span><span>Marked as Incorrect (Added to Mistake Bank)</span>`;
        }
      }
    }

    // 6. If Multiple Choice, toggle choice highlights
    if (state.selectedAnswer) {
      const chosenCard = document.getElementById(`choice-${state.selectedAnswer}`);
      if (chosenCard) {
        if (targetIsCorrect) {
          chosenCard.classList.remove("incorrect");
          chosenCard.classList.add("correct");
        } else {
          chosenCard.classList.remove("correct");
          chosenCard.classList.add("incorrect");
        }
      }
    }

    // 7. Update Retry Banner if visible
    const retryBanner = document.getElementById("practice-retry-banner");
    const retryTitle = document.getElementById("practice-retry-title");
    const retryMsg = document.getElementById("practice-retry-msg");
    if (retryBanner && !retryBanner.classList.contains("hidden")) {
      if (targetIsCorrect) {
        retryBanner.className = "p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-500 text-emerald-950 flex flex-wrap items-center justify-between gap-3 shadow-md";
        if (retryTitle) retryTitle.textContent = "🎯 Marked Correct (Overridden)";
        if (retryMsg) retryMsg.textContent = "Your response has been approved and granted full credit.";
        document.getElementById("practice-retry-reveal-btn")?.classList.add("hidden");
      } else {
        retryBanner.className = "p-4 rounded-2xl bg-amber-50 border-2 border-amber-500 text-amber-950 flex flex-wrap items-center justify-between gap-3 shadow-md";
        if (retryTitle) retryTitle.textContent = "❌ Marked Incorrect";
        if (retryMsg) retryMsg.textContent = "Your response is marked incorrect and logged for review.";
      }
    }

    // 8. Update Submit Button text
    const submitBtn = document.getElementById("submit-answer-btn");
    if (submitBtn) {
      if (targetIsCorrect) {
        submitBtn.textContent = "Correct ✓";
        submitBtn.className = "px-6 py-2 bg-emerald-600 text-white text-xs font-extrabold rounded-xl border-2 border-emerald-700 shadow-xs";
      } else {
        submitBtn.textContent = "Incorrect ✕";
        submitBtn.className = "px-6 py-2 bg-rose-600 text-white text-xs font-extrabold rounded-xl border-2 border-rose-700 shadow-xs";
      }
    }

    // 9. Update all override buttons to offer next swap
    updateOverrideButtons(q, targetIsCorrect);

    // 10. Update header & daily stats live
    updateLiveHeaderStats();
    if (typeof refreshDailyIfActive === "function") {
      refreshDailyIfActive();
    }

    // 11. Sound & Toast
    if (typeof sounds !== "undefined") {
      if (targetIsCorrect) sounds.playSuccess();
      else sounds.playWarningPulse();
    }

    showToast(
      targetIsCorrect
        ? "🎉 Result swapped to Correct! Accuracy and Daily log updated."
        : "⚠️ Result swapped to Incorrect and synced to Mistake Bank.",
      targetIsCorrect ? "success" : "info"
    );

    closeOverrideConfirmModal();
  } catch (err) {
    console.error("Failed to override correction:", err);
    showToast(`Error: ${err.message}`, "error");
    if (btn) btn.disabled = false;
    if (btnText) btnText.textContent = targetIsCorrect ? "Confirm Swap to Correct" : "Confirm Swap to Incorrect";
  }
}

window.updateOverrideButtons = updateOverrideButtons;
window.promptOverrideCorrection = promptOverrideCorrection;
window.closeOverrideConfirmModal = closeOverrideConfirmModal;
window.confirmOverrideCorrection = confirmOverrideCorrection;

// ============================================================================
// ERRORS MODE — all past errors: sort, solve, and compare against last attempt
// ============================================================================
(function () {
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function fmtTime(sec) {
    if (sec == null || isNaN(sec)) return "—";
    const s = Math.round(Number(sec));
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "—";
      const now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      if (sameDay) return `Today ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      return d.toLocaleDateString([], { month: "short", day: "numeric" });
    } catch (e) {
      return "—";
    }
  }

  // ---- data loading -------------------------------------------------------
  async function loadErrorsView() {
    const container = document.getElementById("errors-list-container");
    const statsRow = document.getElementById("errors-stats-row");
    if (container) container.innerHTML = `<div class="p-10 text-center rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-500">Loading your error history…</div>`;

    try {
      const { sort, section } = state.errorsView;
      const url = `/api/errors/list?sort=${encodeURIComponent(sort)}&section=${encodeURIComponent(section)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.errorsView.list = data.questions || [];
      state.errorsView.stats = data.stats || {};
      // Drop picks whose questions no longer exist in the (possibly re-sectioned) list
      const knownIds = new Set(state.errorsView.list.map((q) => q.id));
      state.errorsView.picked = new Set(
        Array.from(state.errorsView.picked).filter((id) => knownIds.has(id))
      );
      renderErrorsStats();
      renderErrorsList();
      loadErrorsAnalytics();
    } catch (err) {
      console.error("Failed to load errors view:", err);
      if (container) {
        container.innerHTML = `<div class="p-10 text-center rounded-xl bg-rose-50 border-2 border-rose-300">
          <div class="font-black text-rose-900 text-sm">Failed to load error history</div>
          <div class="text-xs text-rose-700 mt-1">${esc(err.message)}</div>
          <button onclick="loadErrorsView()" class="mt-3 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black rounded-xl border-2 border-slate-900">Retry</button>
        </div>`;
      }
    }
  }

  function renderErrorsStats() {
    const row = document.getElementById("errors-stats-row");
    if (!row) return;
    const s = state.errorsView.stats || {};
    const tiles = [
      { label: "Questions You Missed", value: s.questions_with_errors, sub: "got wrong at least once", icon: "🎯", tint: "bg-rose-50 text-rose-800 border-rose-200" },
      { label: "Fixed Since", value: s.conquered, sub: "missed, then solved", icon: "🛠️", tint: "bg-emerald-50 text-emerald-800 border-emerald-200" },
      { label: "Still Never Solved", value: s.never_solved, sub: "wrong every time", icon: "🔥", tint: "bg-amber-50 text-amber-900 border-amber-200" },
      { label: "Never Attempted", value: s.never_attempted, sub: "not started yet", icon: "🌱", tint: "bg-slate-100 text-slate-800 border-slate-300" },
      { label: "Wrong Answers Logged", value: s.total_wrong_answers, sub: "total wrong tries", icon: "❌", tint: "bg-rose-50 text-rose-800 border-rose-200" },
      { label: "Due For Review", value: s.due_for_review, sub: "ready to re-solve", icon: "📅", tint: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    ];
    row.innerHTML = tiles.map((t) => `
      <div class="p-3 rounded-xl border ${t.tint}">
        <div class="flex items-center space-x-1.5 text-[10px] font-black uppercase tracking-wider opacity-80">
          <span>${t.icon}</span><span>${esc(t.label)}</span>
        </div>
        <div class="text-2xl font-black font-mono mt-1">${t.value == null ? "—" : t.value}</div>
        <div class="text-[10px] font-semibold opacity-70 mt-0.5">${esc(t.sub)}</div>
      </div>
    `).join("");
  }

  // ---- client-side filters (status + search) ------------------------------
  function getFilteredErrors() {
    const { list, status, search } = state.errorsView;
    let out = list;
    if (status === "never_solved") out = out.filter((q) => q.right_count === 0);
    else if (status === "recurring") out = out.filter((q) => q.wrong_count >= 2);
    else if (status === "due") out = out.filter((q) => q.is_due);

    const term = String(search || "").trim().toLowerCase();
    if (term) {
      out = out.filter((q) =>
        [q.id, q.section, q.domain, q.skill, q.error_tag].some(
          (v) => v && String(v).toLowerCase().includes(term)
        )
      );
    }
    return out;
  }

  function getPickedErrors() {
    const byId = new Map(state.errorsView.list.map((q) => [q.id, q]));
    return Array.from(state.errorsView.picked)
      .map((id) => byId.get(id))
      .filter(Boolean);
  }

  function updateErrorsStartLabel() {
    const btnLabel = document.getElementById("errors-start-btn-label");
    if (!btnLabel) return;
    const pickedN = getPickedErrors().length;
    const filteredN = getFilteredErrors().length;
    if (pickedN > 0) btnLabel.textContent = `Drill ${pickedN} Picked Error${pickedN === 1 ? "" : "s"}`;
    else btnLabel.textContent = filteredN ? `Drill All ${filteredN} Filtered Errors` : "No Errors To Drill";
  }

  window.setErrorsSearch = function (term) {
    state.errorsView.search = term;
    renderErrorsList();
  };

  window.toggleErrorsPick = function (qid) {
    const picked = state.errorsView.picked;
    if (picked.has(qid)) picked.delete(qid);
    else picked.add(qid);
    renderErrorsList();
  };

  // ---- Question-Bank style tile grid (grouped by SECTION • DOMAIN) --------
  function renderErrorsList() {
    const container = document.getElementById("errors-list-container");
    const counterText = document.getElementById("errors-counter-text");
    if (!container) return;

    const items = getFilteredErrors();
    const total = state.errorsView.list.length;
    if (counterText) counterText.textContent = `Showing ${items.length} of ${total} errors`;
    updateErrorsStartLabel();

    if (!items.length) {
      container.innerHTML = `<div class="p-10 text-center rounded-xl bg-slate-50 border border-slate-200">
        <div class="text-3xl">🎉</div>
        <div class="font-black text-slate-900 text-sm mt-2">No errors match this filter</div>
        <div class="text-xs text-slate-500 mt-1">Try a different section, status filter, or search.</div>
      </div>`;
      return;
    }

    // Group by Section & Domain (like the Question Bank); current sort order kept inside groups
    const groups = {};
    items.forEach((q) => {
      const key = `${(q.section || "").toUpperCase()} • ${(q.domain || "").toUpperCase()}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(q);
    });

    const picked = state.errorsView.picked;
    let html = "";
    for (const groupTitle in groups) {
      const gList = groups[groupTitle];
      html += `
        <div class="bg-white p-5 rounded-2xl border-2 border-slate-900 shadow-[3px_3px_0px_#0f172a] space-y-4">
          <div class="flex items-center justify-between border-b-2 border-slate-900 pb-2">
            <div class="flex items-center space-x-2">
              <span class="px-2 py-0.5 bg-slate-900 text-white text-[10px] font-black rounded tracking-wider">ERR</span>
              <h3 class="text-xs sm:text-sm font-black text-slate-900 tracking-tight uppercase">${esc(groupTitle)}</h3>
            </div>
            <span class="text-xs font-black text-slate-500">${gList.length} Items</span>
          </div>
          <div class="flex flex-wrap gap-2.5 sm:gap-3.5 pt-1">
      `;

      gList.forEach((q, idx) => {
        const cardNum = idx + 1;
        const isPicked = picked.has(q.id);
        const rightStr = String(q.right_count);
        const wrongStr = String(q.wrong_count);
        const tooltip = [
          `#${cardNum} • ${q.skill || ""}`,
          `✅ ${rightStr} right · ❌ ${wrongStr} wrong (${q.accuracy}% acc)`,
          `Last attempt: ${fmtDate(q.last_attempt_at)} ${q.last_is_correct === true ? "✅" : "❌"}`,
          `Last time taken: ${fmtTime(q.last_time_seconds)}`,
          q.last_wrong_answer && String(q.last_wrong_answer).trim()
            ? `Last wrong answer: ${String(q.last_wrong_answer).trim()}`
            : "",
          q.error_tag ? `🏷️ ${q.error_tag}` : "",
          q.is_due ? "📅 Due for review" : "",
          q.mastered ? "🏆 Mastered" : "",
        ].filter(Boolean).join("\n");

        html += `
          <div class="oneprep-card ${isPicked ? "is-picked" : ""}"
               onclick="startErrorsPracticeSingle('${esc(q.id)}')"
               title="${esc(tooltip)}">
            <span class="badge-count badge-count-right" data-len="${rightStr.length}" title="${q.right_count} right tries">${rightStr}</span>
            <span class="badge-count badge-count-wrong" data-len="${wrongStr.length}" title="${q.wrong_count} wrong tries">${wrongStr}</span>
            <span class="q-num">${cardNum}</span>
            <span class="badge-pick" title="${isPicked ? "Picked — click to remove" : "Pick for batch drill"}" onclick="event.stopPropagation(); toggleErrorsPick('${esc(q.id)}')">${isPicked ? "✓" : "+"}</span>
          </div>
        `;
      });

      html += `
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
  }

  // ---- analytics ----------------------------------------------------------
  let errorsDomainChart = null;
  let errorsTrendChart = null;

  window.toggleErrorsAnalytics = function () {
    const body = document.getElementById("errors-analytics-body");
    const btn = document.getElementById("errors-analytics-toggle");
    if (!body) return;
    const hidden = body.classList.toggle("hidden");
    if (btn) btn.textContent = hidden ? "Show" : "Hide";
  };

  async function loadErrorsAnalytics() {
    try {
      const res = await fetch("/api/errors/analytics");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderErrorsAnalyticsSummary(data.summary || {});
      renderErrorsDomainChart(data.domain_breakdown || []);
      renderErrorsTrendChart(data.weekly_trend || []);
      renderErrorsRecurringList(data.recurring_wrong_answers || []);
      renderErrorsHotspotsList(data.never_solved_domains || []);
    } catch (err) {
      console.error("Failed to load errors analytics:", err);
    }
  }

  function renderErrorsAnalyticsSummary(s) {
    const row = document.getElementById("errors-analytics-summary");
    if (!row) return;

    const saved = s.avg_time_saved_seconds;
    const savedTxt = saved == null ? "—"
      : saved > 0 ? `⚡ ${fmtTime(saved)} faster`
      : saved < 0 ? `🐌 ${fmtTime(Math.abs(saved))} slower`
      : "⏱️ Same pace";
    const savedSub = saved == null ? "No re-solves compared yet"
      : `${s.faster_count ?? 0} faster · ${s.slower_count ?? 0} slower`;

    const recAcc = s.recovery_accuracy;
    const recTint = recAcc == null ? "bg-slate-100 text-slate-800 border-slate-300"
      : recAcc >= 70 ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : recAcc >= 40 ? "bg-amber-50 text-amber-900 border-amber-200"
      : "bg-rose-50 text-rose-800 border-rose-200";

    const tiles = [
      {
        icon: "🏆",
        label: "Errors Conquered",
        value: `${s.conquered ?? 0} / ${s.erred_questions ?? 0}`,
        sub: `Last attempt correct · +${s.fixed_recently ?? 0} this week`,
        tint: "bg-emerald-50 text-emerald-800 border-emerald-200",
      },
      {
        icon: "📈",
        label: "Recovery Accuracy",
        value: recAcc == null ? "—" : `${recAcc}%`,
        sub: `On ${s.recovery_attempts ?? 0} re-attempts after an error`,
        tint: recTint,
      },
      {
        icon: "⚡",
        label: "Avg Time Saved",
        value: savedTxt,
        sub: savedSub,
        tint: "bg-indigo-50 text-indigo-800 border-indigo-200",
      },
      {
        icon: "🔥",
        label: "Never Solved",
        value: s.never_solved ?? 0,
        sub: `${s.recurring ?? 0} recurring (missed 2+ times)`,
        tint: "bg-rose-50 text-rose-800 border-rose-200",
      },
    ];

    row.innerHTML = tiles.map((t) => `
      <div class="p-3 rounded-xl border ${t.tint}">
        <div class="flex items-center space-x-1.5 text-[10px] font-black uppercase tracking-wider opacity-80">
          <span>${t.icon}</span><span>${esc(t.label)}</span>
        </div>
        <div class="text-xl font-black font-mono mt-1">${t.value}</div>
        <div class="text-[10px] font-semibold opacity-70 mt-0.5">${esc(t.sub)}</div>
      </div>
    `).join("");
  }

  function recoveryColor(acc) {
    if (acc == null) return "#94a3b8";
    if (acc >= 70) return "#10b981";
    if (acc >= 40) return "#f59e0b";
    return "#f43f5e";
  }

  function renderErrorsDomainChart(rows) {
    const canvas = document.getElementById("errors-domain-chart");
    if (!canvas || typeof Chart === "undefined") return;

    if (errorsDomainChart) {
      errorsDomainChart.destroy();
      errorsDomainChart = null;
    }

    if (!rows || rows.length === 0) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = "12px sans-serif";
      ctx.fillStyle = "#94a3b8";
      ctx.textAlign = "center";
      ctx.fillText("No error data yet — start drilling your errors!", canvas.width / 2, canvas.height / 2);
      return;
    }

    const top = rows.slice(0, 8);
    const labels = top.map((r) => `${r.section === "Math" ? "M" : "R&W"} · ${r.domain}`);
    const values = top.map((r) => (r.recovery_accuracy == null ? 0 : r.recovery_accuracy));

    errorsDomainChart = new Chart(canvas, {
      type: "bar",
      data: {
        labels: labels,
        datasets: [
          {
            label: "Recovery Accuracy %",
            data: values,
            backgroundColor: top.map((r) => recoveryColor(r.recovery_accuracy)),
            borderColor: "#0f172a",
            borderWidth: 1.5,
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              afterLabel: (ctx) => {
                const r = top[ctx.dataIndex];
                return `${r.wrong_total} wrong · ${r.recovery_attempts} re-attempts`;
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            max: 100,
            ticks: { callback: (v) => `${v}%`, font: { weight: "bold" } },
            grid: { color: "rgba(15, 23, 42, 0.06)" },
          },
          y: {
            ticks: { font: { size: 10, weight: "bold" } },
            grid: { display: false },
          },
        },
      },
    });
  }

  function renderErrorsTrendChart(rows) {
    const canvas = document.getElementById("errors-trend-chart");
    if (!canvas || typeof Chart === "undefined") return;

    if (errorsTrendChart) {
      errorsTrendChart.destroy();
      errorsTrendChart = null;
    }

    if (!rows || rows.length === 0) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = "12px sans-serif";
      ctx.fillStyle = "#94a3b8";
      ctx.textAlign = "center";
      ctx.fillText("Re-solve some errors to build your weekly trend.", canvas.width / 2, canvas.height / 2);
      return;
    }

    const labels = rows.map((r) => {
      try {
        const d = new Date(r.week_start + "T00:00:00");
        return isNaN(d.getTime()) ? r.week_start : d.toLocaleDateString([], { month: "short", day: "numeric" });
      } catch (e) {
        return r.week_start;
      }
    });

    errorsTrendChart = new Chart(canvas, {
      type: "line",
      data: {
        labels: labels,
        datasets: [
          {
            label: "Re-solve Accuracy %",
            data: rows.map((r) => r.accuracy),
            borderColor: "#6366f1",
            backgroundColor: "rgba(99, 102, 241, 0.12)",
            fill: true,
            tension: 0.35,
            borderWidth: 3,
            pointBackgroundColor: "#4f46e5",
            pointBorderColor: "#ffffff",
            pointBorderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6,
          },
          {
            label: "Mastery Target (80%)",
            data: rows.map(() => 80),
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
        interaction: { mode: "index", intersect: false },
        plugins: {
          tooltip: {
            callbacks: {
              afterBody: (items) => {
                const r = rows[items[0].dataIndex];
                return `${r.correct}/${r.attempts} re-attempts correct`;
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            max: 100,
            ticks: { callback: (v) => `${v}%`, font: { weight: "bold" } },
            grid: { color: "rgba(15, 23, 42, 0.06)" },
          },
          x: { ticks: { font: { weight: "bold" } }, grid: { display: false } },
        },
      },
    });
  }

  function renderErrorsRecurringList(rows) {
    const list = document.getElementById("errors-recurring-list");
    const countEl = document.getElementById("errors-recurring-count");
    if (!list) return;
    if (countEl) countEl.textContent = rows.length ? `(${rows.length})` : "";

    if (!rows.length) {
      list.innerHTML = `<div class="text-xs font-bold text-slate-400 py-3 text-center">🎉 No repeated wrong answers — you don't have sticky misconceptions!</div>`;
      return;
    }

    list.innerHTML = rows.map((r) => `
      <div class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white border border-slate-200">
        <div class="min-w-0">
          <div class="text-[11px] font-black text-slate-800 truncate">${esc(r.skill || "Unknown skill")}</div>
          <div class="text-[10px] font-semibold text-slate-400">${esc(r.section || "")}${r.section && r.domain ? " · " : ""}${esc(r.domain || "")}</div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span class="px-2 py-1 rounded-lg bg-rose-100 text-rose-900 font-mono text-[11px] font-black border border-rose-300">chose ${esc(r.wrong_answer)} × ${r.times_chosen}</span>
          <button onclick="startErrorsPracticeSingle('${esc(r.question_id)}')" type="button" class="px-2 py-1 bg-slate-900 hover:bg-slate-700 text-white text-[10px] font-black rounded-lg transition-colors">Solve</button>
        </div>
      </div>
    `).join("");
  }

  function renderErrorsHotspotsList(rows) {
    const list = document.getElementById("errors-hotspots-list");
    if (!list) return;

    if (!rows.length) {
      list.innerHTML = `<div class="text-xs font-bold text-slate-400 py-3 text-center">🎉 No never-solved questions — everything has a correct attempt!</div>`;
      return;
    }

    const max = Math.max(...rows.map((r) => r.question_count), 1);
    list.innerHTML = rows.map((r) => `
      <div class="p-2 rounded-lg bg-white border border-slate-200">
        <div class="flex items-center justify-between gap-2">
          <div class="text-[11px] font-black text-slate-800 truncate">${esc(r.domain)}</div>
          <span class="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-900 font-mono text-[11px] font-black border border-rose-300 shrink-0">${r.question_count}</span>
        </div>
        <div class="text-[10px] font-semibold text-slate-400">${esc(r.section || "")}</div>
        <div class="h-1.5 mt-1 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full bg-rose-400" style="width: ${Math.round((r.question_count / max) * 100)}%"></div>
        </div>
      </div>
    `).join("");
  }

  // ---- filter controls ----------------------------------------------------
  window.setErrorsSort = function (sort) {
    state.errorsView.sort = sort;
    document.querySelectorAll(".errors-sort-btn").forEach((b) => {
      const on = b.dataset.esort === sort;
      b.className = `errors-sort-btn px-3 py-1 rounded-lg text-xs ${on ? "font-black bg-slate-900 text-white" : "font-bold text-slate-700 hover:text-slate-900"}`;
    });
    loadErrorsView();
  };

  window.setErrorsSection = function (section) {
    state.errorsView.section = section;
    document.querySelectorAll(".errors-sec-btn").forEach((b) => {
      const on = b.dataset.esec === section;
      b.className = `errors-sec-btn px-3 py-1 rounded-lg text-xs ${on ? "font-black bg-slate-900 text-white" : "font-bold text-slate-700 hover:text-slate-900"}`;
    });
    loadErrorsView();
  };

  window.setErrorsStatus = function (status) {
    state.errorsView.status = status;
    document.querySelectorAll(".errors-status-btn").forEach((b) => {
      const on = b.dataset.estat === status;
      b.className = `errors-status-btn px-3 py-1 rounded-lg text-xs ${on ? "font-black bg-slate-900 text-white" : "font-bold text-slate-700 hover:text-slate-900"}`;
    });
    renderErrorsList();
  };

  // ---- session starters ---------------------------------------------------
  function startErrorsSession(list, label) {
    if (!list || !list.length) {
      showToast("No questions to drill with the current filters.", "info");
      return;
    }
    // Deep-copy only the fields the practice engine + comparison panel need
    state.currentQuestionList = list.map((q) => ({ ...q }));
    state.currentIndex = 0;
    state.sessionMode = "errors";
    state.dailySessionMistakes = [];
    state.sessionDisplayOffset = 0;
    state.sessionDisplayTotal = list.length;
    state.errorsSessionResults = [];
    showPracticeView();
    updatePracticeContextPill();
    showToast(`🎯 ${label}: ${list.length} question${list.length === 1 ? "" : "s"}. Compare against your last attempt!`, "info");
    loadCurrentQuestionDetails(list[0].id);
  }

  window.startErrorsPracticeSession = function () {
    const picked = getPickedErrors();
    let list;
    let label;
    if (picked.length) {
      list = picked;
      label = "Picked Errors";
      // Picked set acts as a queue — clear it once drilled
      state.errorsView.picked.clear();
    } else {
      list = getFilteredErrors();
      label = "Filtered Errors";
    }
    startErrorsSession(list, label);
  };

  window.startErrorsPracticeSingle = function (questionId) {
    const q = state.errorsView.list.find((x) => x.id === questionId);
    if (!q) {
      showToast("That error isn't in the loaded list — refresh and try again.", "error");
      return;
    }
    startErrorsSession([q], "Single Error");
  };

  window.loadErrorsView = loadErrorsView;

  // ---- in-practice comparison panel ---------------------------------------
  function currentCompareEntry(qid) {
    const found = (state.currentQuestionList || []).find((x) => x.id === qid);
    return found || null;
  }

  window.renderErrorsComparisonPanel = function (q) {
    const panel = document.getElementById("errors-compare-panel");
    if (!panel) return;

    if (state.sessionMode !== "errors") {
      panel.classList.add("hidden");
      stopErrorsLiveCompare();
      return;
    }

    const e = currentCompareEntry(q.id);
    if (!e) {
      panel.classList.add("hidden");
      stopErrorsLiveCompare();
      return;
    }

    panel.classList.remove("hidden");

    const rec = document.getElementById("ecp-record");
    if (rec) rec.textContent = `✅ ${e.right_count} Right · ❌ ${e.wrong_count} Wrong`;

    const lastTime = document.getElementById("ecp-last-time");
    if (lastTime) lastTime.textContent = `⏱️ Last time: ${fmtTime(e.last_time_seconds)}`;

    // Last result — but NOT the last answer (revealed after you answer)
    const lastRes = document.getElementById("ecp-last-result");
    if (lastRes) {
      if (e.last_is_correct === true) {
        lastRes.textContent = "Last attempt: ✅ Correct";
        lastRes.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-emerald-100 text-emerald-900 border-emerald-300";
      } else if (e.last_is_correct === false) {
        lastRes.textContent = e.last_timed_out ? "Last attempt: ⏱️ Timed Out" : "Last attempt: ❌ Wrong";
        lastRes.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-rose-100 text-rose-900 border-rose-300";
      } else {
        lastRes.textContent = "Last attempt: —";
        lastRes.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-slate-100 text-slate-600 border-slate-300";
      }
    }

    // Show WHEN you last got it wrong (not the answer — that stays hidden)
    const lastWrong = document.getElementById("ecp-last-wrong");
    if (lastWrong) {
      if (e.last_wrong_at) {
        lastWrong.textContent = `❌ Last wrong: ${fmtDate(e.last_wrong_at)}${e.last_wrong_time_seconds != null ? ` (${fmtTime(e.last_wrong_time_seconds)})` : ""}`;
        lastWrong.classList.remove("hidden");
      } else {
        lastWrong.classList.add("hidden");
      }
    }

    // Reset the revealable bits for a fresh attempt
    const delta = document.getElementById("ecp-delta");
    if (delta) {
      delta.classList.add("hidden");
      delta.textContent = "";
    }

    const hint = document.getElementById("ecp-hint");
    if (hint) {
      hint.textContent = "Your last answer is hidden until you submit. Beat the clock below — the live comparison tracks you against your last time.";
    }

    const live = document.getElementById("ecp-live");
    if (live) live.textContent = `⏱️ 0s / ${fmtTime(e.last_time_seconds)}`;

    stopErrorsLiveCompare();
    state.errorsCompareTimer = setInterval(() => {
      const liveEl = document.getElementById("ecp-live");
      if (!liveEl || state.isSubmitted) return;
      const now = state.timeSpent || 0;
      const last = e.last_time_seconds;
      liveEl.textContent = `⏱️ ${fmtTime(now)} / ${fmtTime(last)}`;
      if (last == null) return;
      const d = Math.round(now - last);
      if (d < -10) liveEl.className = "px-3 py-1.5 rounded-lg bg-emerald-100 font-mono text-xs font-black border border-emerald-300";
      else if (d > 10) liveEl.className = "px-3 py-1.5 rounded-lg bg-rose-100 font-mono text-xs font-black border border-rose-300";
      else liveEl.className = "px-3 py-1.5 rounded-lg bg-amber-100 font-mono text-xs font-black border border-amber-300";
    }, 1000);
  };

  function stopErrorsLiveCompare() {
    if (state.errorsCompareTimer) {
      clearInterval(state.errorsCompareTimer);
      state.errorsCompareTimer = null;
    }
  }

  window.updateErrorsComparisonAfterSubmit = function (q, isCorrect, chosen, isTimeout) {
    if (state.sessionMode !== "errors") return;

    const e = currentCompareEntry(q.id);
    const delta = document.getElementById("ecp-delta");
    const live = document.getElementById("ecp-live");
    const hint = document.getElementById("ecp-hint");
    stopErrorsLiveCompare();

    if (!e) return;

    const thisTime = Math.round(state.timeSpent || 0);
    const lastTime = e.last_time_seconds;
    const diff = lastTime != null ? Math.round(thisTime - lastTime) : null;

    if (live) {
      live.textContent = `⏱️ This time: ${fmtTime(thisTime)} · Last: ${fmtTime(lastTime)}`;
      live.className = "px-3 py-1.5 rounded-lg bg-white font-mono text-xs font-black border border-indigo-300";
    }

    if (delta && diff !== null) {
      delta.classList.remove("hidden");
      if (diff < 0) {
        delta.textContent = `⚡ ${Math.abs(diff)}s faster than last time`;
        delta.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-emerald-100 text-emerald-900 border-emerald-300";
      } else if (diff > 0) {
        delta.textContent = `🐌 ${diff}s slower than last time`;
        delta.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-rose-100 text-rose-900 border-rose-300";
      } else {
        delta.textContent = "🎯 Exactly your last time";
        delta.className = "px-2.5 py-1 rounded-lg text-xs font-black border bg-amber-100 text-amber-900 border-amber-300";
      }
    }

    // NOW reveal what you answered last time
    const lastWrong = document.getElementById("ecp-last-wrong");
    if (lastWrong) {
      const prevAns = e.last_wrong_answer && String(e.last_wrong_answer).trim() ? String(e.last_wrong_answer).trim() : "—";
      lastWrong.textContent = `🔒 Was: ${prevAns}`;
      lastWrong.classList.remove("hidden");
      lastWrong.classList.add("bg-indigo-200", "text-indigo-950", "border-indigo-400");
    }

    if (hint) {
      const sameAns = e.last_wrong_answer && chosen && String(e.last_wrong_answer).trim().toUpperCase() === String(chosen).trim().toUpperCase();
      let msg = `You answered ${chosen ? String(chosen).trim().toUpperCase() : "—"} · `;
      msg += isTimeout ? "⏱️ timed out" : isCorrect ? "✅ correct" : "❌ incorrect";
      if (!isCorrect && sameAns) msg += " — same wrong answer as last time, so the misconception is still there.";
      else if (!isCorrect) msg += ` — different from last time (${prevAnsLabel(e)}), so something shifted.`;
      else if (e.right_count > 0) msg += " — you've now solved this one before.";
      hint.textContent = msg;
    }

    // Record for the end-of-session summary
    if (!state.errorsSessionResults) state.errorsSessionResults = [];
    state.errorsSessionResults.push({
      id: q.id,
      correct: !!isCorrect,
      delta: diff,
      thisTime,
      lastTime,
    });
  };

  function prevAnsLabel(e) {
    const v = e.last_wrong_answer && String(e.last_wrong_answer).trim();
    return v ? v : "no recorded answer";
  }
})();

window.setErrorsSort = window.setErrorsSort;
window.setErrorsSection = window.setErrorsSection;
window.setErrorsStatus = window.setErrorsStatus;
window.startErrorsPracticeSession = window.startErrorsPracticeSession;
window.startErrorsPracticeSingle = window.startErrorsPracticeSingle;
window.loadErrorsView = window.loadErrorsView;
window.setErrorsSearch = window.setErrorsSearch;
window.toggleErrorsPick = window.toggleErrorsPick;
window.toggleErrorsAnalytics = window.toggleErrorsAnalytics;
window.renderErrorsComparisonPanel = window.renderErrorsComparisonPanel;
window.updateErrorsComparisonAfterSubmit = window.updateErrorsComparisonAfterSubmit;


