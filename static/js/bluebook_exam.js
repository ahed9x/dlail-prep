/**
 * Elite Bluebook Digital SAT Exam Engine & PC Lockdown Guard
 * ==========================================================
 * Authentic Bluebook testing experience:
 * - Official module structure: 1 or 2 modules per section (English: 27 Qs / 32m; Math: 22 Qs / 35m)
 * - Inescapable Fullscreen PC Lockdown Mode with trap shields & key interception
 * - No answers/rationales displayed during exam (revealed strictly upon full submission)
 * - Module navigation, Question Navigator Grid, Mark for Review, ABC Option Eliminator
 * - Module Review Screen, 10-Minute Section Break, Pause Exam (screen hidden)
 * - Final Scaled SAT Scoring (400-1600) & Comprehensive Question Rationale Review
 */

const BluebookExam = (function () {
  // Internal State
  const state = {
    session: null,
    currentModuleIdx: 0,
    currentQuestionIdx: 0,
    responses: {}, // { [qId]: { selected_answer, time_spent_seconds, marked_for_review, timed_out, telemetry } }
    eliminatedChoices: {}, // { [qId]: Set<letter> }
    moduleSecondsRemaining: 0,
    timerInterval: null,
    isTimerHidden: false,
    isPaused: false,
    isLockdownActive: false,
    isInReviewMode: false,
    isInBreakMode: false,
    breakSecondsRemaining: 0,
    breakInterval: null,
    currentQuestionStartTime: null,
    questionTimeAccumulator: {}, // { [qId]: number }
    activeTool: null, // "eliminator" | "highlighter" | null
    passageHighlights: {}, // { [qId]: innerHTML string }
    eliminateMode: false,
  };

  // --------------------------------------------------------------------------
  // 1. INESCAPABLE PC LOCKDOWN & SECURITY CONTROLLER
  // --------------------------------------------------------------------------

  function engageLockdown() {
    state.isLockdownActive = true;

    // 1. Request Fullscreen
    const el = document.documentElement;
    if (el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: "hide" }).catch((err) => {
        console.warn("Fullscreen request error:", err);
      });
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
    } else if (el.mozRequestFullScreen) {
      el.mozRequestFullScreen();
    }

    // 2. Intercept Keys in Window Capture Phase
    window.addEventListener("keydown", handleLockdownKeydown, true);

    // 3. Monitor Fullscreen Exits
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);

    // 4. Trap Unload
    window.addEventListener("beforeunload", handleBeforeUnload);

    // 5. Monitor Window Blur / Tab Switching
    window.addEventListener("blur", handleWindowBlur);
  }

  function disengageLockdown() {
    state.isLockdownActive = false;

    window.removeEventListener("keydown", handleLockdownKeydown, true);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
    window.removeEventListener("beforeunload", handleBeforeUnload);
    window.removeEventListener("blur", handleWindowBlur);

    // Hide any shields
    const shield = document.getElementById("bluebook-lockdown-shield");
    if (shield) shield.classList.add("hidden");

    // Exit fullscreen
    if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
  }

  function handleLockdownKeydown(e) {
    if (!state.isLockdownActive) return;

    // Block Escape (cannot exit fullscreen)
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block F11 (manual toggle)
    if (e.key === "F11") {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block Refresh (F5, Ctrl+R, Ctrl+Shift+R)
    if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R"))) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block Close & New Tab (Ctrl+W, Ctrl+N, Ctrl+T)
    if ((e.ctrlKey || e.metaKey) && ["w", "W", "t", "T", "n", "N"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block DevTools (F12, Ctrl+Shift+I, Ctrl+Shift+J)
    if (e.key === "F12" || ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "I", "j", "J", "c", "C"].includes(e.key))) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block Alt+Left / Alt+Right browser back
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Block Backspace outside text inputs
    if (e.key === "Backspace") {
      const tag = (e.target && e.target.tagName) || "";
      if (tag !== "INPUT" && tag !== "TEXTAREA") {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    }
  }

  function handleFullscreenChange() {
    if (!state.isLockdownActive) return;

    const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
    const shield = document.getElementById("bluebook-lockdown-shield");

    if (!isFull) {
      // User exited fullscreen (e.g. held Esc in Chrome) -> show inescapable shield
      if (shield) shield.classList.remove("hidden");
      // Try immediate re-request
      reRequestFullscreen();
    } else {
      if (shield) shield.classList.add("hidden");
    }
  }

  function handleWindowBlur() {
    if (!state.isLockdownActive) return;
    const shield = document.getElementById("bluebook-lockdown-shield");
    if (shield && (!document.fullscreenElement && !document.webkitFullscreenElement)) {
      shield.classList.remove("hidden");
    }
  }

  function handleBeforeUnload(e) {
    if (!state.isLockdownActive) return;
    e.preventDefault();
    e.returnValue = "EXAM IN PROGRESS: Your test is locked. If you close this tab, your answers will not be saved!";
    return e.returnValue;
  }

  function reRequestFullscreen() {
    const el = document.documentElement;
    if (el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: "hide" }).then(() => {
        const shield = document.getElementById("bluebook-lockdown-shield");
        if (shield) shield.classList.add("hidden");
      }).catch(() => {});
    }
  }

  // --------------------------------------------------------------------------
  // 2. TIMERS & PAUSE CONTROLLER
  // --------------------------------------------------------------------------

  function startModuleTimer() {
    clearInterval(state.timerInterval);

    state.timerInterval = setInterval(() => {
      if (state.isPaused || state.isInBreakMode) return;

      if (state.moduleSecondsRemaining > 0) {
        state.moduleSecondsRemaining--;
        updateTimerDisplay();

        // 5-Minute Warning: unhide timer and flash alert
        if (state.moduleSecondsRemaining === 300) {
          state.isTimerHidden = false;
          showFiveMinuteAlert();
        }
      } else {
        // Module time expired
        clearInterval(state.timerInterval);
        onModuleTimeExpired();
      }
    }, 1000);

    updateTimerDisplay();
  }

  function updateTimerDisplay() {
    const timerTextEl = document.getElementById("bb-timer-display");
    if (!timerTextEl) return;

    if (state.isTimerHidden) {
      timerTextEl.textContent = "Timer Hidden";
      return;
    }

    const mins = Math.floor(state.moduleSecondsRemaining / 60);
    const secs = state.moduleSecondsRemaining % 60;
    timerTextEl.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    // Danger color when under 5 minutes
    if (state.moduleSecondsRemaining <= 300) {
      timerTextEl.classList.add("text-rose-600");
    } else {
      timerTextEl.classList.remove("text-rose-600");
    }
  }

  function toggleTimerVisibility() {
    state.isTimerHidden = !state.isTimerHidden;
    const hideBtn = document.getElementById("bb-timer-hide-btn");
    if (hideBtn) hideBtn.textContent = state.isTimerHidden ? "Show" : "Hide";
    updateTimerDisplay();
  }

  function showFiveMinuteAlert() {
    const banner = document.getElementById("bb-five-minute-banner");
    if (banner) {
      banner.classList.remove("hidden");
      setTimeout(() => banner.classList.add("hidden"), 10000);
    }
  }

  function pauseExam() {
    if (state.isPaused) return;
    accumulateActiveQuestionTime();
    state.isPaused = true;
    const overlay = document.getElementById("bluebook-pause-overlay");
    if (overlay) overlay.classList.remove("hidden");
  }

  function resumeExam() {
    if (!state.isPaused) return;
    state.isPaused = false;
    state.currentQuestionStartTime = Date.now();
    const overlay = document.getElementById("bluebook-pause-overlay");
    if (overlay) overlay.classList.add("hidden");
  }

  function onModuleTimeExpired() {
    accumulateActiveQuestionTime();
    showToast("⏱️ Time is up for this module! Directing to review...", "info");
    showModuleReviewScreen(true);
  }

  // --------------------------------------------------------------------------
  // 3. SESSION INITIALIZATION & FLOW
  // --------------------------------------------------------------------------

  async function launchDailyExam(rwCount, mathCount) {
    try {
      const launchBtn = document.getElementById("bb-launch-practice-btn");
      if (launchBtn) {
        launchBtn.disabled = true;
        launchBtn.innerHTML = `<span>⏳</span><span>Generating Bluebook Lockdown Test...</span>`;
      }

      const res = await fetch("/api/bluebook/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rw_modules: rwCount, math_modules: mathCount }),
      });

      if (!res.ok) throw new Error("Failed to generate Bluebook exam session");
      const sessionData = await res.json();

      if (!sessionData.modules || sessionData.modules.length === 0) {
        alert("No questions found for the selected module configuration.");
        return;
      }

      state.session = sessionData;
      state.currentModuleIdx = 0;
      state.currentQuestionIdx = 0;
      state.responses = {};
      state.eliminatedChoices = {};
      state.questionTimeAccumulator = {};
      state.isPaused = false;
      state.isInReviewMode = false;
      state.isInBreakMode = false;

      // Hide dashboard / main views
      hideAllMainViews();
      const examView = document.getElementById("bluebook-exam-container");
      if (examView) examView.classList.remove("hidden");

      // Engage Lockdown Mode
      engageLockdown();

      // Start Module 1
      loadModule(0);
    } catch (err) {
      console.error("Bluebook Exam Launch Error:", err);
      alert("Failed to start Bluebook exam: " + err.message);
    } finally {
      const launchBtn = document.getElementById("bb-launch-practice-btn");
      if (launchBtn) {
        launchBtn.disabled = false;
        launchBtn.innerHTML = `<span>🚀</span><span>START BLUEBOOK DAILY PRACTICE (ENTER LOCKDOWN)</span>`;
      }
    }
  }

  function hideAllMainViews() {
    document.querySelectorAll("main section").forEach((s) => s.classList.add("hidden"));
    const navTabs = document.getElementById("main-nav-tabs");
    if (navTabs) navTabs.classList.add("hidden");
    const topBar = document.querySelector("header");
    if (topBar) topBar.classList.add("hidden");
  }

  function showAllMainViews() {
    const navTabs = document.getElementById("main-nav-tabs");
    if (navTabs) navTabs.classList.remove("hidden");
    const topBar = document.querySelector("header");
    if (topBar) topBar.classList.remove("hidden");
  }

  function loadModule(modIdx) {
    state.currentModuleIdx = modIdx;
    state.currentQuestionIdx = 0;
    state.isInReviewMode = false;
    state.isInBreakMode = false;

    const currentMod = state.session.modules[modIdx];
    state.moduleSecondsRemaining = currentMod.duration_seconds;

    // Update Header
    updateHeaderUI();

    // Render First Question
    renderCurrentQuestion();

    // Start Timer
    startModuleTimer();
  }

  function updateHeaderUI() {
    const currentMod = state.session.modules[state.currentModuleIdx];
    const titleEl = document.getElementById("bb-header-title");
    const moduleBadgeEl = document.getElementById("bb-header-module-badge");

    if (titleEl) titleEl.textContent = currentMod.title;
    if (moduleBadgeEl) {
      moduleBadgeEl.textContent = `${currentMod.section} · Module ${currentMod.module_number} of ${currentMod.total_modules_in_section}`;
    }

    // Reference Sheet & Calculator availability (Math only)
    const isMath = currentMod.section === "Math";
    const refBtn = document.getElementById("bb-ref-sheet-btn");
    const desmosBtn = document.getElementById("bb-calc-btn");
    const annotateBtn = document.getElementById("bb-highlighter-toggle-btn");
    if (refBtn) refBtn.style.display = isMath ? "inline-flex" : "none";
    if (desmosBtn) desmosBtn.style.display = isMath ? "inline-flex" : "none";
    if (annotateBtn) annotateBtn.style.display = isMath ? "none" : "inline-flex";

    if (!isMath && typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }
  }

  // --------------------------------------------------------------------------
  // 4. QUESTION RENDERING & INTERACTIONS
  // --------------------------------------------------------------------------

  function getCurrentQuestion() {
    if (!state.session) return null;
    const mod = state.session.modules[state.currentModuleIdx];
    if (!mod || !mod.questions) return null;
    return mod.questions[state.currentQuestionIdx];
  }

  function accumulateActiveQuestionTime() {
    if (!state.currentQuestionStartTime) return;
    const now = Date.now();
    const elapsedSec = (now - state.currentQuestionStartTime) / 1000.0;
    const q = getCurrentQuestion();
    if (q) {
      state.questionTimeAccumulator[q.id] = (state.questionTimeAccumulator[q.id] || 0) + elapsedSec;
    }
    state.currentQuestionStartTime = null;
  }

  function renderCurrentQuestion() {
    accumulateActiveQuestionTime();
    state.currentQuestionStartTime = Date.now();

    const q = getCurrentQuestion();
    if (!q) return;

    // Switch view to question container
    document.getElementById("bb-question-stage")?.classList.remove("hidden");
    document.getElementById("bb-module-review-stage")?.classList.add("hidden");
    document.getElementById("bb-break-stage")?.classList.add("hidden");
    document.getElementById("bb-results-stage")?.classList.add("hidden");
    document.getElementById("bb-practice-missed-stage")?.classList.add("hidden");

    // Question Number & Total
    const currentMod = state.session.modules[state.currentModuleIdx];
    const totalInMod = currentMod.questions.length;
    const qNum = state.currentQuestionIdx + 1;

    const navTracker = document.getElementById("bb-nav-tracker-btn");
    if (navTracker) {
      navTracker.innerHTML = `
        <span class="font-bold text-slate-800">Question ${qNum} of ${totalInMod}</span>
        <span class="text-xs text-slate-400">⌃</span>
      `;
    }

    // Mark for Review state
    const isMarked = !!(state.responses[q.id] && state.responses[q.id].marked_for_review);

    // Build Question Layout
    const workspace = document.getElementById("bb-question-workspace");
    if (!workspace) return;

    const isRW = q.section === "Reading and Writing";
    const promptHtml = q.prompt_html || "";
    const stemHtml = q.stem_html || "";
    const existingChoice = state.responses[q.id]?.selected_answer || "";
    const eliminated = state.eliminatedChoices[q.id] || new Set();

    // Render Answer Choices / SPR
    let optionsHtml = "";
    if (q.answer_options && q.answer_options.length > 0) {
      optionsHtml = `<div class="space-y-3 pt-1">`;
      q.answer_options.forEach((opt) => {
        const letter = opt.letter;
        const content = opt.content_html || opt.text || "";
        const isSelected = existingChoice === letter;
        const isEliminated = eliminated.has(letter);

        const cardClasses = isSelected
          ? "border-[#0070d2] bg-[#f0f7ff] bb-selected ring-1 ring-[#0070d2]/30"
          : isEliminated
          ? "border-slate-200 bg-slate-50 bb-eliminated"
          : "border-slate-300 bg-white hover:bg-slate-50/80";

        const letterClasses = isSelected
          ? "bg-[#0070d2] text-white border-[#0070d2]"
          : isEliminated
          ? "bg-slate-100 text-slate-400 border-slate-300"
          : "bg-white text-slate-800 border-slate-400";

        const showCross = state.eliminateMode || isEliminated;

        optionsHtml += `
          <div class="bb-choice-card w-full p-3.5 sm:p-4 rounded-xl border ${cardClasses} cursor-pointer flex items-start space-x-3.5 transition-all select-none"
               id="bb-choice-${letter}" onclick="BluebookExam.selectChoice('${letter}')">
            <div class="bb-choice-letter w-7 h-7 rounded-full border text-xs sm:text-sm font-bold flex items-center justify-center shrink-0 ${letterClasses}">
              ${letter}
            </div>
            <div class="text-sm sm:text-[15px] ${isSelected ? 'text-slate-950 font-semibold' : isEliminated ? 'text-slate-400' : 'text-slate-800 font-normal'} flex-1 pt-0.5 leading-relaxed">
              ${content}
            </div>
            <button type="button" onclick="event.stopPropagation(); BluebookExam.toggleEliminateChoice('${letter}')"
                    class="text-xs px-2 py-1 rounded-md border font-sans font-bold transition-colors ${showCross ? '' : 'opacity-0 hover:opacity-100'} ${isEliminated ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 opacity-100' : 'text-slate-400 border-transparent hover:border-slate-300 hover:text-slate-700'}"
                    title="${isEliminated ? 'Restore choice' : 'Cross out choice (Eliminate)'}">
              ✕
            </button>
          </div>
        `;
      });
      optionsHtml += `</div>`;
    } else {
      // SPR Input Card
      optionsHtml = `
        <div class="p-6 bg-slate-50 border border-slate-300 rounded-2xl space-y-4 mt-2">
          <label class="block text-xs font-bold text-slate-900 uppercase tracking-wider">
            Student-Produced Response
          </label>
          <div class="space-y-2">
            <input type="text" id="bb-spr-input" value="${safeEscape(existingChoice)}"
                   placeholder="Enter answer"
                   oninput="BluebookExam.handleSprInput(this.value)"
                   class="w-full sm:w-64 px-4 py-2.5 border-2 border-slate-900 rounded-xl text-lg font-bold bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0070d2] font-mono" />
            <div id="bb-spr-preview" class="text-xs font-mono font-bold text-indigo-600 h-4"></div>
          </div>
          <div class="text-[11px] text-slate-600 leading-normal space-y-1 bg-white p-3 rounded-xl border border-slate-200">
            <div class="font-bold text-slate-800">Entering your answer:</div>
            <div>• Fractions: use a slash (e.g. <span class="font-mono font-bold">7/2</span>)</div>
            <div>• Decimals: use a period (e.g. <span class="font-mono font-bold">3.5</span>)</div>
            <div>• Negative answers: start with a minus (e.g. <span class="font-mono font-bold">-4</span>)</div>
          </div>
        </div>
      `;
    }

    if (isRW) {
      const savedPassage = state.passageHighlights[q.id];
      const passageBody = savedPassage || promptHtml || stemHtml;
      workspace.innerHTML = `
        <div class="h-full flex flex-col md:flex-row overflow-hidden divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <!-- Left Column: Authentic College Board Passage Stimulus (50%) -->
          <div id="bb-passage-col" class="w-full md:w-1/2 h-full overflow-y-auto px-6 py-6 sm:px-12 sm:py-9 bg-white select-text">
            <div class="max-w-prose mx-auto bb-passage-text space-y-4" id="bb-passage-content">
              ${passageBody}
            </div>
          </div>

          <!-- Right Column: Question Stem & Answer Choices (50%) -->
          <div id="bb-question-col" class="w-full md:w-1/2 h-full overflow-y-auto px-6 py-6 sm:px-10 sm:py-8 bg-white flex flex-col justify-between">
            <div class="space-y-6">
              <!-- Top Row Header in Right Column: [1] Square, Mark for Review, Eliminate Choices -->
              <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div class="flex items-center space-x-3">
                  <div class="w-7 h-7 bg-slate-950 text-white font-bold text-xs sm:text-sm flex items-center justify-center rounded-xs shadow-2xs">
                    ${qNum}
                  </div>
                  <label class="flex items-center space-x-1.5 cursor-pointer px-2.5 py-1 rounded-md hover:bg-slate-100 transition-colors select-none ${isMarked ? 'bg-amber-50 text-amber-900 border border-amber-300' : 'text-slate-600'}">
                    <input type="checkbox" onchange="BluebookExam.toggleMarkForReview()" ${isMarked ? "checked" : ""} class="w-3.5 h-3.5 rounded text-indigo-600 cursor-pointer">
                    <span class="text-xs font-semibold">Mark for Review</span>
                    <span class="text-xs">🚩</span>
                  </label>
                </div>

                <button type="button" onclick="BluebookExam.toggleEliminateMode()" class="px-2.5 py-1 rounded-md text-xs font-semibold ${state.eliminateMode ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'} transition-colors flex items-center space-x-1">
                  <span>(✕)</span>
                  <span class="hidden sm:inline">Eliminate choices</span>
                </button>
              </div>

              <!-- Question Task / Stem -->
              <div class="font-sans font-bold text-[15px] sm:text-[16px] text-slate-900 leading-snug">
                ${promptHtml ? stemHtml : ""}
              </div>

              <!-- Choices -->
              ${optionsHtml}
            </div>
          </div>
        </div>
      `;

      // Setup passage highlighter selection listener
      initPassageHighlighterListener();

    } else {
      // Math Layout (Clean 50/50 Split Screen)
      workspace.innerHTML = `
        <div class="h-full flex flex-col md:flex-row overflow-hidden divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <!-- Left Column: Math Problem Statement & SVG Figures (50%) -->
          <div id="bb-math-col" class="w-full md:w-1/2 h-full overflow-y-auto px-6 py-6 sm:px-12 sm:py-9 bg-white select-text">
            <div class="max-w-prose mx-auto space-y-4 text-[15px] sm:text-[16px] text-slate-900 leading-relaxed font-normal">
              ${promptHtml || stemHtml}
            </div>
          </div>

          <!-- Right Column: Question Stem, Choices / SPR (50%) -->
          <div id="bb-question-col" class="w-full md:w-1/2 h-full overflow-y-auto px-6 py-6 sm:px-10 sm:py-8 bg-white flex flex-col justify-between">
            <div class="space-y-6">
              <!-- Top Row Header in Right Column -->
              <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div class="flex items-center space-x-3">
                  <div class="w-7 h-7 bg-slate-950 text-white font-bold text-xs sm:text-sm flex items-center justify-center rounded-xs shadow-2xs">
                    ${qNum}
                  </div>
                  <label class="flex items-center space-x-1.5 cursor-pointer px-2.5 py-1 rounded-md hover:bg-slate-100 transition-colors select-none ${isMarked ? 'bg-amber-50 text-amber-900 border border-amber-300' : 'text-slate-600'}">
                    <input type="checkbox" onchange="BluebookExam.toggleMarkForReview()" ${isMarked ? "checked" : ""} class="w-3.5 h-3.5 rounded text-indigo-600 cursor-pointer">
                    <span class="text-xs font-semibold">Mark for Review</span>
                    <span class="text-xs">🚩</span>
                  </label>
                </div>

                ${q.answer_options && q.answer_options.length > 0 ? `
                  <button type="button" onclick="BluebookExam.toggleEliminateMode()" class="px-2.5 py-1 rounded-md text-xs font-semibold ${state.eliminateMode ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'} transition-colors flex items-center space-x-1">
                    <span>(✕)</span>
                    <span class="hidden sm:inline">Eliminate choices</span>
                  </button>
                ` : ''}
              </div>

              <!-- Question Stem if prompt was on left -->
              ${promptHtml ? `<div class="font-sans font-bold text-[15px] sm:text-[16px] text-slate-900 leading-snug">${stemHtml}</div>` : ''}

              <!-- Options or SPR -->
              ${optionsHtml}
            </div>
          </div>
        </div>
      `;
    }

    // Typeset MathML / KaTeX
    if (typeof typesetMath === "function") {
      typesetMath(workspace);
    }

    // Navigation buttons state
    const prevBtn = document.getElementById("bb-nav-prev-btn");
    const nextBtn = document.getElementById("bb-nav-next-btn");
    if (prevBtn) prevBtn.disabled = state.currentQuestionIdx === 0;
    if (nextBtn) {
      const isLast = state.currentQuestionIdx === totalInMod - 1;
      nextBtn.innerHTML = isLast ? `<span>Review Module</span> <span>→</span>` : `<span>Next</span> <span>→</span>`;
    }

    // Update Popover Grid Active Indicator
    updateQuestionNavigatorGrid();
  }

  function selectChoice(letter) {
    const q = getCurrentQuestion();
    if (!q) return;

    if (!state.responses[q.id]) {
      state.responses[q.id] = { question_id: q.id, marked_for_review: false };
    }

    // If already selected, deselecting is allowed in Bluebook by clicking again? No, standard SAT radio clicks select
    state.responses[q.id].selected_answer = letter;

    // Capture Desmos expressions if student used calculator
    if (typeof getDesmosExpressionsList === "function") {
      const exprs = getDesmosExpressionsList();
      if (exprs && exprs.length > 0) {
        state.responses[q.id].desmos_expressions = exprs;
      }
    }

    // Remove eliminated if student picks it
    if (state.eliminatedChoices[q.id]) {
      state.eliminatedChoices[q.id].delete(letter);
    }

    renderCurrentQuestion();
  }

  function handleSprInput(val) {
    const q = getCurrentQuestion();
    if (!q) return;

    if (!state.responses[q.id]) {
      state.responses[q.id] = { question_id: q.id, marked_for_review: false };
    }
    state.responses[q.id].selected_answer = val.trim();

    // Capture Desmos expressions if student used calculator
    if (typeof getDesmosExpressionsList === "function") {
      const exprs = getDesmosExpressionsList();
      if (exprs && exprs.length > 0) {
        state.responses[q.id].desmos_expressions = exprs;
      }
    }

    // Fraction preview
    const previewEl = document.getElementById("bb-spr-preview");
    if (previewEl) {
      if (val.includes("/")) {
        previewEl.textContent = `Fraction: ${val}`;
      } else {
        previewEl.textContent = "";
      }
    }
  }

  function toggleEliminateChoice(letter) {
    const q = getCurrentQuestion();
    if (!q) return;

    if (!state.eliminatedChoices[q.id]) {
      state.eliminatedChoices[q.id] = new Set();
    }

    if (state.eliminatedChoices[q.id].has(letter)) {
      state.eliminatedChoices[q.id].delete(letter);
    } else {
      state.eliminatedChoices[q.id].add(letter);
      // If student eliminates currently selected choice, clear it
      if (state.responses[q.id]?.selected_answer === letter) {
        state.responses[q.id].selected_answer = null;
      }
    }

    renderCurrentQuestion();
  }

  function toggleMarkForReview() {
    const q = getCurrentQuestion();
    if (!q) return;

    if (!state.responses[q.id]) {
      state.responses[q.id] = { question_id: q.id, marked_for_review: false };
    }

    const currentMark = !!state.responses[q.id].marked_for_review;
    state.responses[q.id].marked_for_review = !currentMark;

    renderCurrentQuestion();
  }

  function toggleEliminateMode() {
    state.eliminateMode = !state.eliminateMode;
    renderCurrentQuestion();
  }

  function toggleHighlighterMode() {
    state.activeTool = state.activeTool === "highlighter" ? null : "highlighter";
    const btn = document.getElementById("bb-highlighter-toggle-btn");
    if (btn) {
      if (state.activeTool === "highlighter") {
        btn.classList.add("bg-amber-100", "text-amber-900", "border-amber-400");
        btn.classList.remove("bg-white", "text-slate-700", "border-slate-300");
      } else {
        btn.classList.remove("bg-amber-100", "text-amber-900", "border-amber-400");
        btn.classList.add("bg-white", "text-slate-700", "border-slate-300");
      }
    }
  }

  function initPassageHighlighterListener() {
    const passageCol = document.getElementById("bb-passage-col");
    const tooltip = document.getElementById("bb-highlighter-tooltip");
    if (!passageCol || !tooltip) return;

    passageCol.onmouseup = function () {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        tooltip.classList.add("hidden");
        return;
      }

      const text = sel.toString().trim();
      if (!text) {
        tooltip.classList.add("hidden");
        return;
      }

      const range = sel.getRangeAt(0);
      if (!passageCol.contains(range.commonAncestorContainer)) {
        tooltip.classList.add("hidden");
        return;
      }

      const rect = range.getBoundingClientRect();
      tooltip.style.top = `${Math.max(10, rect.top - 42)}px`;
      tooltip.style.left = `${Math.max(10, rect.left + (rect.width / 2) - 65)}px`;
      tooltip.classList.remove("hidden");
    };
  }

  function applyPassageHighlight() {
    const tooltip = document.getElementById("bb-highlighter-tooltip");
    if (tooltip) tooltip.classList.add("hidden");

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);

    const passageCol = document.getElementById("bb-passage-col");
    if (!passageCol || !passageCol.contains(range.commonAncestorContainer)) return;

    try {
      const mark = document.createElement("mark");
      mark.className = "bb-highlight";
      mark.appendChild(range.extractContents());
      range.insertNode(mark);
      sel.removeAllRanges();

      const q = getCurrentQuestion();
      const contentEl = document.getElementById("bb-passage-content");
      if (q && contentEl) {
        state.passageHighlights[q.id] = contentEl.innerHTML;
      }
    } catch (e) {
      console.warn("Highlighter apply error:", e);
    }
  }

  function clearPassageHighlight() {
    const tooltip = document.getElementById("bb-highlighter-tooltip");
    if (tooltip) tooltip.classList.add("hidden");

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);

    const passageCol = document.getElementById("bb-passage-col");
    if (!passageCol) return;

    const marks = passageCol.querySelectorAll("mark.bb-highlight");
    marks.forEach((mark) => {
      if (sel.isCollapsed ? mark.contains(range.startContainer) : (sel.containsNode ? sel.containsNode(mark, true) : true)) {
        const parent = mark.parentNode;
        while (mark.firstChild) {
          parent.insertBefore(mark.firstChild, mark);
        }
        parent.removeChild(mark);
        parent.normalize();
      }
    });

    sel.removeAllRanges();

    const q = getCurrentQuestion();
    const contentEl = document.getElementById("bb-passage-content");
    if (q && contentEl) {
      state.passageHighlights[q.id] = contentEl.innerHTML;
    }
  }

  // --------------------------------------------------------------------------
  // 5. NAVIGATION & QUESTION NAVIGATOR POPOVER
  // --------------------------------------------------------------------------

  function navigateQuestion(delta) {
    const currentMod = state.session.modules[state.currentModuleIdx];
    const totalInMod = currentMod.questions.length;
    const targetIdx = state.currentQuestionIdx + delta;

    if (targetIdx >= 0 && targetIdx < totalInMod) {
      state.currentQuestionIdx = targetIdx;
      renderCurrentQuestion();
    } else if (targetIdx >= totalInMod) {
      // Clicked Next on the last question -> go to Module Review Screen
      showModuleReviewScreen();
    }
  }

  function jumpToQuestion(idx) {
    const currentMod = state.session.modules[state.currentModuleIdx];
    if (idx >= 0 && idx < currentMod.questions.length) {
      state.currentQuestionIdx = idx;
      closeQuestionNavigatorPopover();
      renderCurrentQuestion();
    }
  }

  function toggleQuestionNavigatorPopover() {
    const popover = document.getElementById("bb-nav-popover");
    if (!popover) return;
    const isHidden = popover.classList.contains("hidden");
    if (isHidden) {
      updateQuestionNavigatorGrid();
      popover.classList.remove("hidden");
    } else {
      popover.classList.add("hidden");
    }
  }

  function closeQuestionNavigatorPopover() {
    const popover = document.getElementById("bb-nav-popover");
    if (popover) popover.classList.add("hidden");
  }

  function updateQuestionNavigatorGrid() {
    const gridContainer = document.getElementById("bb-nav-popover-grid");
    if (!gridContainer) return;

    const currentMod = state.session.modules[state.currentModuleIdx];
    let html = "";

    currentMod.questions.forEach((q, idx) => {
      const resp = state.responses[q.id];
      const isAnswered = resp && resp.selected_answer && resp.selected_answer.trim() !== "";
      const isFlagged = resp && resp.marked_for_review;
      const isCurrent = idx === state.currentQuestionIdx;

      let btnClass = "relative w-9 h-9 rounded-sm font-bold text-xs flex items-center justify-center transition-all ";

      if (isCurrent) {
        btnClass += "border-2 border-slate-900 ring-2 ring-[#0070d2] font-black ";
      } else {
        btnClass += "border border-slate-300 ";
      }

      if (isAnswered) {
        btnClass += "bg-slate-900 text-white border-slate-900 ";
      } else {
        btnClass += "bg-white text-slate-800 hover:bg-slate-100 ";
      }

      const flagRibbon = isFlagged
        ? `<span class="absolute -top-1 -right-1 text-[10px]" title="Marked for Review">🚩</span>`
        : "";

      html += `
        <button type="button" onclick="BluebookExam.jumpToQuestion(${idx})" class="${btnClass}">
          <span>${idx + 1}</span>
          ${flagRibbon}
        </button>
      `;
    });

    gridContainer.innerHTML = html;
  }

  // --------------------------------------------------------------------------
  // 6. MODULE REVIEW SCREEN & SECTION BREAK
  // --------------------------------------------------------------------------

  function showModuleReviewScreen(isAutoTimeout = false) {
    accumulateActiveQuestionTime();
    state.isInReviewMode = true;
    closeQuestionNavigatorPopover();
    if (typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }

    document.getElementById("bb-question-stage")?.classList.add("hidden");
    document.getElementById("bb-module-review-stage")?.classList.remove("hidden");
    document.getElementById("bb-break-stage")?.classList.add("hidden");
    document.getElementById("bb-results-stage")?.classList.add("hidden");

    const currentMod = state.session.modules[state.currentModuleIdx];
    const isLastModule = state.currentModuleIdx === state.session.modules.length - 1;

    // Header subtext
    document.getElementById("bb-review-title").textContent = `Check Your Work — ${currentMod.title}`;
    const nextBtn = document.getElementById("bb-confirm-advance-btn");
    if (nextBtn) {
      nextBtn.innerHTML = isLastModule
        ? `<span>Submit Final Practice</span> <span>✓</span>`
        : `<span>Next Module</span> <span>→</span>`;
    }

    // Grid of all questions
    const reviewGrid = document.getElementById("bb-review-grid");
    if (!reviewGrid) return;

    let html = "";
    currentMod.questions.forEach((q, idx) => {
      const resp = state.responses[q.id];
      const isAnswered = resp && resp.selected_answer && resp.selected_answer.trim() !== "";
      const isFlagged = resp && resp.marked_for_review;

      const borderCol = isAnswered ? "border-indigo-600 bg-indigo-50/50" : "border-slate-300 bg-white";
      const statusPill = isAnswered
        ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">Answered</span>`
        : `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">Unanswered</span>`;
      const flagPill = isFlagged
        ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">🚩 For Review</span>`
        : "";

      html += `
        <div onclick="BluebookExam.jumpToQuestion(${idx})" class="cursor-pointer p-4 rounded-xl border-2 ${borderCol} hover:scale-[1.02] transition-transform shadow-2xs flex flex-col justify-between space-y-2">
          <div class="flex items-center justify-between">
            <span class="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono font-black text-xs flex items-center justify-center">
              ${idx + 1}
            </span>
            ${flagPill}
          </div>
          <div class="flex items-center justify-between pt-1">
            ${statusPill}
            <span class="text-[11px] text-indigo-700 font-bold hover:underline">Edit →</span>
          </div>
        </div>
      `;
    });

    reviewGrid.innerHTML = html;
  }

  function advanceToNextModuleOrSubmit() {
    const isLastModule = state.currentModuleIdx === state.session.modules.length - 1;

    if (isLastModule) {
      // Submitting entire practice set
      const confirmed = confirm(
        "Are you sure you want to finish and submit your entire Bluebook daily practice? Your scores and full question rationale will be calculated."
      );
      if (!confirmed) return;
      submitEntirePracticeSession();
    } else {
      const nextModIdx = state.currentModuleIdx + 1;
      const currentMod = state.session.modules[state.currentModuleIdx];
      const nextMod = state.session.modules[nextModIdx];

      const confirmed = confirm(
        `Are you sure you want to advance to the next module? You will NOT be able to return to ${currentMod.title}.`
      );
      if (!confirmed) return;

      // Check if scheduled 10-minute break applies (transitioning from Reading & Writing to Math)
      if (currentMod.section === "Reading and Writing" && nextMod.section === "Math") {
        showBreakScreen(nextModIdx);
      } else {
        loadModule(nextModIdx);
      }
    }
  }

  function showBreakScreen(nextModIdx) {
    state.isInBreakMode = true;
    state.breakSecondsRemaining = state.session.break_duration_seconds || 600; // 10 minutes
    if (typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }

    document.getElementById("bb-question-stage")?.classList.add("hidden");
    document.getElementById("bb-module-review-stage")?.classList.add("hidden");
    document.getElementById("bb-break-stage")?.classList.remove("hidden");
    document.getElementById("bb-results-stage")?.classList.add("hidden");

    clearInterval(state.breakInterval);
    updateBreakTimerDisplay();

    state.breakInterval = setInterval(() => {
      if (state.breakSecondsRemaining > 0) {
        state.breakSecondsRemaining--;
        updateBreakTimerDisplay();
      } else {
        clearInterval(state.breakInterval);
        resumeFromBreak(nextModIdx);
      }
    }, 1000);

    const resumeBtn = document.getElementById("bb-resume-from-break-btn");
    if (resumeBtn) {
      resumeBtn.onclick = () => {
        clearInterval(state.breakInterval);
        resumeFromBreak(nextModIdx);
      };
    }
  }

  function updateBreakTimerDisplay() {
    const el = document.getElementById("bb-break-timer-display");
    if (!el) return;
    const mins = Math.floor(state.breakSecondsRemaining / 60);
    const secs = state.breakSecondsRemaining % 60;
    el.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function resumeFromBreak(nextModIdx) {
    state.isInBreakMode = false;
    loadModule(nextModIdx);
  }

  // --------------------------------------------------------------------------
  // 7. SUBMISSION & RESULTS REVIEW DASHBOARD
  // --------------------------------------------------------------------------

  async function submitEntirePracticeSession() {
    accumulateActiveQuestionTime();
    clearInterval(state.timerInterval);
    clearInterval(state.breakInterval);
    if (typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }

    // Disengage PC Lockdown
    disengageLockdown();

    // Prepare payload
    const allQuestions = [];
    state.session.modules.forEach((mod) => {
      mod.questions.forEach((q) => {
        const resp = state.responses[q.id] || {};
        const timeSpent = Math.max(1.0, state.questionTimeAccumulator[q.id] || 45.0);

        allQuestions.push({
          question_id: q.id,
          selected_answer: resp.selected_answer || null,
          time_spent_seconds: timeSpent,
          marked_for_review: !!resp.marked_for_review,
          timed_out: false,
          error_tag: "Conceptual Gap",
          telemetry: {
            total_time_seconds: timeSpent,
            pacing_flag: timeSpent > 90 ? "slow" : timeSpent < 35 ? "rushed" : "optimal",
          },
          desmos_expressions: resp.desmos_expressions || [],
        });
      });
    });

    try {
      showToast("Grading responses & syncing results...", "info");
      const res = await fetch("/api/bluebook/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: state.session.session_id,
          responses: allQuestions,
        }),
      });

      if (!res.ok) throw new Error("Failed to submit exam session");
      const resultsData = await res.json();

      renderResultsDashboard(resultsData);
    } catch (err) {
      console.error("Submission error:", err);
      alert("Error submitting exam: " + err.message);
    }
  }

  function renderResultsDashboard(data) {
    document.getElementById("bb-question-stage")?.classList.add("hidden");
    document.getElementById("bb-module-review-stage")?.classList.add("hidden");
    document.getElementById("bb-break-stage")?.classList.add("hidden");
    document.getElementById("bb-practice-missed-stage")?.classList.add("hidden");
    document.getElementById("bb-results-stage")?.classList.remove("hidden");

    // Composite & Section Scores
    const totalScoreEl = document.getElementById("bb-res-composite-score");
    if (totalScoreEl) totalScoreEl.textContent = data.composite_score || "--";

    const rwScoreEl = document.getElementById("bb-res-rw-score");
    if (rwScoreEl) rwScoreEl.textContent = data.rw_score ? `${data.rw_score}` : "N/A";

    const rwBreakdownEl = document.getElementById("bb-res-rw-breakdown");
    if (rwBreakdownEl) {
      if (data.rw_total > 0) {
        rwBreakdownEl.textContent = `${data.rw_incorrect} Wrong · ${data.rw_correct} Correct`;
      } else {
        rwBreakdownEl.textContent = "Not taken";
      }
    }

    const mathScoreEl = document.getElementById("bb-res-math-score");
    if (mathScoreEl) mathScoreEl.textContent = data.math_score ? `${data.math_score}` : "N/A";

    const mathBreakdownEl = document.getElementById("bb-res-math-breakdown");
    if (mathBreakdownEl) {
      if (data.math_total > 0) {
        mathBreakdownEl.textContent = `${data.math_incorrect} Wrong · ${data.math_correct} Correct`;
      } else {
        mathBreakdownEl.textContent = "Not taken";
      }
    }

    const accEl = document.getElementById("bb-res-accuracy");
    if (accEl) accEl.textContent = `${data.accuracy_pct}%`;

    const solvedEl = document.getElementById("bb-res-correct-count");
    if (solvedEl) solvedEl.textContent = `${data.total_correct} / ${data.total_questions}`;

    const timeEl = document.getElementById("bb-res-avg-time");
    if (timeEl) timeEl.textContent = `${data.avg_time_per_question}s`;

    // Practice Missed Hero Banner
    const missedHero = document.getElementById("bb-res-practice-missed-hero");
    const missedPill = document.getElementById("bb-res-missed-count-pill");
    const missedBtn = document.getElementById("bb-start-practice-missed-btn");

    state.lastEvaluationResults = data;
    state.missedQuestions = (data.questions || [])
      .filter((q) => q.is_answered && !q.is_correct)
      .map((q) => ({
        ...q,
        current_retry_answer: "",
        retry_eliminated: new Set(),
        solved_on_retry: false,
        retry_attempts_count: 0,
        unlocked_correct_answers: null,
        unlocked_rationale_html: null,
        unlocked_rationale_markdown: null,
      }));
    state.currentMissedIdx = 0;

    if (data.total_incorrect > 0) {
      if (missedHero) missedHero.classList.remove("hidden");
      if (missedPill) missedPill.textContent = `${data.total_incorrect} Questions Missed`;
      if (missedBtn) missedBtn.innerHTML = `<span>🎯 Practice Missed Questions (${data.total_incorrect})</span><span>→</span>`;
    } else {
      if (missedHero) missedHero.classList.add("hidden");
    }

    // Render Evaluated Question Browser
    renderResultsQuestionList(data.questions, "all");
  }

  function renderResultsQuestionList(questions, filter) {
    const listContainer = document.getElementById("bb-results-questions-list");
    if (!listContainer) return;

    let filtered = questions;
    if (filter === "mistakes") {
      filtered = questions.filter((q) => q.is_answered && !q.is_correct && !q.solved_on_retry);
    } else if (filter === "correct") {
      filtered = questions.filter((q) => q.is_correct || q.solved_on_retry);
    } else if (filter === "flagged") {
      filtered = questions.filter((q) => q.marked_for_review);
    } else if (filter === "unanswered") {
      filtered = questions.filter((q) => !q.is_answered);
    }

    if (filtered.length === 0) {
      listContainer.innerHTML = `<div class="p-8 text-center text-slate-400 text-sm">No questions match this filter.</div>`;
      return;
    }

    let html = "";
    filtered.forEach((q) => {
      const isCorr = q.is_correct || q.solved_on_retry;
      const statusBadge = !q.is_answered
        ? `<span class="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-500 border border-slate-200">Skipped / Unanswered</span>`
        : q.is_correct
        ? `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">✓ Correct</span>`
        : q.solved_on_retry
        ? `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-teal-100 text-teal-800 border border-teal-300">✓ Solved on Retry</span>`
        : `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-rose-100 text-rose-800 border border-rose-300">✕ Missed in Exam</span>`;

      const userAns = q.user_answer || `<span class="italic text-slate-400">Skipped</span>`;

      let answerBlockHtml = "";
      if (isCorr) {
        const corrAns = (q.correct_answers || []).join(", ") || "N/A";
        answerBlockHtml = `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono pt-1">
            <div class="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
              <span class="font-bold">Your Exam Answer:</span> <span class="font-black text-sm">${userAns}</span>
            </div>
            <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800">
              <span class="font-bold">Correct Answer:</span> <span class="font-black text-sm text-indigo-700">${corrAns}</span>
            </div>
          </div>

          <!-- Question Content & Rationale Collapsible -->
          <details class="text-xs text-slate-700 pt-2 border-t border-slate-100 cursor-pointer">
            <summary class="font-bold text-indigo-600 hover:text-indigo-800">View Question & Solution Explanation</summary>
            <div class="mt-3 p-4 bg-slate-50 rounded-xl space-y-3 border border-slate-200 text-sm">
              <div class="font-medium text-slate-900">${q.prompt_html || ""} ${q.stem_html || ""}</div>
              <div class="p-3 bg-white rounded-lg border border-slate-200 text-slate-700 leading-relaxed font-sans">
                <span class="font-black text-xs block text-slate-900 mb-1">Official Solution Rationale:</span>
                ${q.rationale_html || q.rationale_markdown || "No rationale provided."}
              </div>
            </div>
          </details>
        `;
      } else if (!q.is_answered) {
        answerBlockHtml = `
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 font-sans">
            <span class="font-bold text-slate-700">Status:</span> Skipped / Not Attempted (Not counted as a mistake and does not impact your accuracy).
          </div>
        `;
      } else {
        // Locked state: Do NOT reveal correct answer or explanation!
        answerBlockHtml = `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono pt-1">
            <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900">
              <span class="font-bold">Your Exam Answer:</span> <span class="font-black text-sm">${userAns}</span>
            </div>
            <div class="p-2.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-600 flex items-center justify-between">
              <div>
                <span class="font-bold">Correct Answer:</span> <span class="font-black text-xs text-rose-700 ml-1">🔒 Locked</span>
              </div>
              <span class="text-[10px] text-slate-500 font-semibold">Hidden until solved</span>
            </div>
          </div>
          <div class="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
            <span class="text-xs text-slate-500 font-medium">Re-attempt this question in Practice Missed mode to unlock the answer and solution.</span>
            <button onclick="BluebookExam.practiceSingleMissed('${q.id}')" type="button" class="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-xl shadow-2xs transition-all flex items-center space-x-1 shrink-0">
              <span>🎯 Re-Attempt Now</span>
              <span>→</span>
            </button>
          </div>
        `;
      }

      html += `
        <div class="bg-white p-5 rounded-2xl border-2 border-slate-900 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div class="flex items-center space-x-2">
              <span class="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono font-black text-xs flex items-center justify-center">
                ${q.index}
              </span>
              <span class="text-xs font-black text-slate-700">${q.section}</span>
              <span class="text-xs font-semibold text-slate-500">· ${q.domain}</span>
            </div>
            <div class="flex items-center space-x-2">
              <span class="text-xs font-mono font-bold text-slate-500">${q.time_spent_seconds}s</span>
              ${statusBadge}
            </div>
          </div>
          ${answerBlockHtml}
        </div>
      `;
    });

    listContainer.innerHTML = html;
    if (typeof typesetMath === "function") {
      typesetMath(listContainer);
    }
  }

  function filterResultsQuestions(filter) {
    document.querySelectorAll(".bb-res-filter-btn").forEach((btn) => {
      btn.classList.toggle("bg-slate-900", btn.dataset.filter === filter);
      btn.classList.toggle("text-white", btn.dataset.filter === filter);
      btn.classList.toggle("bg-white", btn.dataset.filter !== filter);
      btn.classList.toggle("text-slate-700", btn.dataset.filter !== filter);
    });

    if (state.lastEvaluationResults && state.lastEvaluationResults.questions) {
      renderResultsQuestionList(state.lastEvaluationResults.questions, filter);
    }
  }

  // --------------------------------------------------------------------------
  // 7B. PRACTICE MISSED QUESTIONS MODE
  // --------------------------------------------------------------------------

  function startPracticeMissed() {
    if (!state.missedQuestions || state.missedQuestions.length === 0) {
      showToast("No missed questions to practice!", "success");
      return;
    }
    document.getElementById("bb-results-stage")?.classList.add("hidden");
    document.getElementById("bb-practice-missed-stage")?.classList.remove("hidden");
    state.currentMissedIdx = 0;
    renderActiveMissedQuestion();
  }

  function practiceSingleMissed(questionId) {
    if (!state.missedQuestions || state.missedQuestions.length === 0) return;
    const idx = state.missedQuestions.findIndex((q) => q.id === questionId);
    if (idx !== -1) {
      state.currentMissedIdx = idx;
    }
    document.getElementById("bb-results-stage")?.classList.add("hidden");
    document.getElementById("bb-practice-missed-stage")?.classList.remove("hidden");
    renderActiveMissedQuestion();
  }

  function exitPracticeMissedToResults() {
    if (typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }
    document.getElementById("bb-practice-missed-stage")?.classList.add("hidden");
    document.getElementById("bb-results-stage")?.classList.remove("hidden");
    if (state.lastEvaluationResults && state.lastEvaluationResults.questions) {
      renderResultsQuestionList(state.lastEvaluationResults.questions, "all");
    }
  }

  function navigateMissedQuestion(delta) {
    const nextIdx = state.currentMissedIdx + delta;
    if (nextIdx >= 0 && nextIdx < state.missedQuestions.length) {
      state.currentMissedIdx = nextIdx;
      renderActiveMissedQuestion();
    }
  }

  function jumpToMissedQuestion(idx) {
    if (idx >= 0 && idx < state.missedQuestions.length) {
      state.currentMissedIdx = idx;
      renderActiveMissedQuestion();
    }
  }

  function renderActiveMissedQuestion() {
    if (!state.missedQuestions || state.missedQuestions.length === 0) return;
    const currentQ = state.missedQuestions[state.currentMissedIdx];
    const totalMissed = state.missedQuestions.length;

    // Calculator availability in missed practice (Math only)
    const isMath = currentQ.section === "Math";
    const desmosBtn = document.getElementById("bb-calc-btn");
    if (desmosBtn) desmosBtn.style.display = isMath ? "inline-flex" : "none";
    const missedCalcBtn = document.getElementById("bb-missed-calc-btn");
    if (missedCalcBtn) missedCalcBtn.classList.toggle("hidden", !isMath);
    if (!isMath && typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }

    // Progress pill
    const progressPill = document.getElementById("bb-missed-progress-pill");
    const solvedCount = state.missedQuestions.filter((q) => q.solved_on_retry).length;
    if (progressPill) {
      progressPill.textContent = `Question ${state.currentMissedIdx + 1} of ${totalMissed} · (${solvedCount}/${totalMissed} Solved)`;
    }

    // Quick jump navigator pills
    const navPillsContainer = document.getElementById("bb-missed-nav-pills");
    if (navPillsContainer) {
      navPillsContainer.innerHTML = state.missedQuestions
        .map((mq, i) => {
          const isActive = i === state.currentMissedIdx;
          const isSolved = mq.solved_on_retry;
          let pillCls = "";
          if (isSolved) {
            pillCls = isActive
              ? "bg-emerald-600 text-white font-black border-2 border-slate-900 ring-2 ring-emerald-500 shadow-xs"
              : "bg-emerald-100 text-emerald-900 font-bold border border-emerald-400 hover:bg-emerald-200";
          } else {
            pillCls = isActive
              ? "bg-slate-900 text-white font-black border-2 border-slate-900 ring-2 ring-indigo-500 shadow-xs"
              : "bg-white text-slate-800 font-bold border border-slate-300 hover:bg-slate-50";
          }
          const icon = isSolved ? "✓" : "✕";
          return `
            <button onclick="BluebookExam.jumpToMissedQuestion(${i})" type="button" class="px-3 py-1.5 rounded-xl text-xs flex items-center space-x-1.5 transition-all ${pillCls}">
              <span>${icon} Q${mq.index}</span>
            </button>
          `;
        })
        .join("");
    }

    // Meta badges
    const numEl = document.getElementById("bb-missed-q-number");
    if (numEl) numEl.textContent = currentQ.index;

    const secEl = document.getElementById("bb-missed-section-name");
    if (secEl) secEl.textContent = currentQ.section;

    const domEl = document.getElementById("bb-missed-domain-name");
    if (domEl) domEl.textContent = currentQ.domain + (currentQ.skill ? ` · ${currentQ.skill}` : "");

    const statusBadge = document.getElementById("bb-missed-status-badge");
    if (statusBadge) {
      statusBadge.innerHTML = currentQ.solved_on_retry
        ? `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">✓ Solved on Retry</span>`
        : `<span class="px-2.5 py-1 rounded-lg text-xs font-black bg-rose-100 text-rose-800 border border-rose-300">✕ Attempt ${currentQ.retry_attempts_count + 1}</span>`;
    }

    // Prompt, Stem, Assets
    const promptEl = document.getElementById("bb-missed-prompt");
    if (promptEl) promptEl.innerHTML = currentQ.prompt_html || "";

    const stemEl = document.getElementById("bb-missed-stem");
    if (stemEl) stemEl.innerHTML = currentQ.stem_html || "";

    const assetsEl = document.getElementById("bb-missed-assets");
    if (assetsEl) {
      if (currentQ.assets && currentQ.assets.length > 0) {
        assetsEl.innerHTML = currentQ.assets
          .map((a) => {
            const raw = a.local_path || a.name || "";
            const fname = String(raw).split(/[\\/]/).pop() || "asset";
            const esc = fname.replace(/"/g, "&quot;");
            return `<img src="/assets/${esc}" alt="${esc}" class="max-w-md mx-auto rounded-lg border border-slate-200 shadow-2xs my-2">`;
          })
          .join("");
      } else {
        assetsEl.innerHTML = "";
      }
    }

    // Options Container (MCQ or SPR)
    const optionsContainer = document.getElementById("bb-missed-options-container");
    const isSpr = (currentQ.question_type || "").toLowerCase() === "spr";

    if (optionsContainer) {
      if (isSpr) {
        const val = currentQ.current_retry_answer || "";
        const disabledAttr = currentQ.solved_on_retry ? "disabled" : "";
        optionsContainer.innerHTML = `
          <div class="space-y-2 max-w-sm">
            <label class="block text-xs font-black text-slate-700 uppercase tracking-wider">
              Student-Produced Response (Enter fraction, decimal, or integer):
            </label>
            <input type="text" id="bb-missed-spr-input" ${disabledAttr} value="${val}"
                   placeholder="e.g. 7/12 or 3.75"
                   oninput="BluebookExam.handleMissedSprInput(this.value)"
                   onkeydown="if(event.key==='Enter') BluebookExam.checkCurrentMissedAnswer()"
                   class="w-full px-4 py-3 border-2 ${currentQ.solved_on_retry ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-slate-900 bg-white text-slate-900'} rounded-xl font-mono text-lg font-black focus:outline-none focus:ring-2 focus:ring-indigo-500">
          </div>
        `;
      } else {
        const choices = currentQ.answer_options || [];
        const isSolved = currentQ.solved_on_retry;
        let optHtml = "";
        choices.forEach((opt) => {
          const letter = opt.letter;
          const isSelected = currentQ.current_retry_answer === letter;
          const isEliminated = currentQ.retry_eliminated.has(letter);
          const isUnlockedCorrect = isSolved && (currentQ.unlocked_correct_answers || []).includes(letter);

          let rowBorder = "border-slate-200 bg-white hover:border-slate-400";
          if (isSelected) {
            rowBorder = "border-indigo-600 bg-indigo-50/50 shadow-2xs ring-2 ring-indigo-500";
          }
          if (isUnlockedCorrect) {
            rowBorder = "border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500";
          }
          if (isEliminated) {
            rowBorder = "opacity-40 border-slate-200 bg-slate-50 line-through";
          }

          const disableClick = isSolved ? "pointer-events-none" : "";

          optHtml += `
            <div class="flex items-center space-x-2 group">
              <div onclick="BluebookExam.selectMissedChoice('${letter}')"
                   class="flex-1 flex items-start space-x-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all ${rowBorder} ${disableClick}">
                <span class="w-6 h-6 rounded-md font-mono font-black text-xs flex items-center justify-center shrink-0 ${isSelected ? 'bg-indigo-600 text-white' : isUnlockedCorrect ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-800'}">
                  ${letter}
                </span>
                <div class="text-sm font-medium text-slate-900 pt-0.5 leading-snug flex-1">
                  ${opt.content_html || opt.text || ""}
                </div>
              </div>
              ${!isSolved ? `
                <button onclick="event.stopPropagation(); BluebookExam.toggleEliminateMissedChoice('${letter}')" type="button"
                        title="Eliminate Option"
                        class="p-2.5 rounded-xl border border-slate-200 hover:border-slate-400 text-slate-400 hover:text-rose-600 transition-colors">
                  ✕
                </button>
              ` : ''}
            </div>
          `;
        });
        optionsContainer.innerHTML = optHtml;
      }
    }

    // Feedback banner
    const feedbackBanner = document.getElementById("bb-missed-feedback-banner");
    if (feedbackBanner) {
      feedbackBanner.classList.add("hidden");
      feedbackBanner.textContent = "";
    }

    // Rationale box (only visible if solved on retry!)
    const rationaleBox = document.getElementById("bb-missed-rationale-box");
    if (rationaleBox) {
      if (currentQ.solved_on_retry) {
        rationaleBox.classList.remove("hidden");
        const ansSpan = document.getElementById("bb-missed-unlocked-answer");
        if (ansSpan) ansSpan.textContent = (currentQ.unlocked_correct_answers || []).join(", ");
        const ratContent = document.getElementById("bb-missed-unlocked-rationale");
        if (ratContent) ratContent.innerHTML = currentQ.unlocked_rationale_html || currentQ.unlocked_rationale_markdown || "Official rationale unlocked.";
      } else {
        rationaleBox.classList.add("hidden");
      }
    }

    // Buttons
    const prevBtn = document.getElementById("bb-missed-prev-btn");
    if (prevBtn) prevBtn.disabled = state.currentMissedIdx === 0;

    const nextBtn = document.getElementById("bb-missed-next-btn");
    if (nextBtn) nextBtn.disabled = state.currentMissedIdx === totalMissed - 1;

    const checkBtn = document.getElementById("bb-missed-check-btn");
    if (checkBtn) {
      if (currentQ.solved_on_retry) {
        checkBtn.disabled = true;
        checkBtn.innerHTML = `<span>✓ Solved</span>`;
        checkBtn.className = "px-6 py-2.5 bg-emerald-600 text-white text-xs font-black rounded-xl border-2 border-slate-900 opacity-80 cursor-default";
      } else {
        checkBtn.disabled = false;
        checkBtn.innerHTML = `<span>Check My Answer</span><span>✓</span>`;
        checkBtn.className = "px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-xl border-2 border-slate-900 shadow-[2px_2px_0px_#0f172a] transition-all flex items-center space-x-1.5 cursor-pointer";
      }
    }

    // Check all solved card
    const allSolvedCard = document.getElementById("bb-missed-all-solved-card");
    if (allSolvedCard) {
      const allDone = state.missedQuestions.every((q) => q.solved_on_retry);
      allSolvedCard.classList.toggle("hidden", !allDone);
    }

    // Typeset Math
    const cardEl = document.getElementById("bb-missed-card");
    if (cardEl && typeof typesetMath === "function") {
      typesetMath(cardEl);
    }
  }

  function selectMissedChoice(letter) {
    const currentQ = state.missedQuestions[state.currentMissedIdx];
    if (!currentQ || currentQ.solved_on_retry) return;
    currentQ.current_retry_answer = letter;
    renderActiveMissedQuestion();
  }

  function toggleEliminateMissedChoice(letter) {
    const currentQ = state.missedQuestions[state.currentMissedIdx];
    if (!currentQ || currentQ.solved_on_retry) return;
    if (currentQ.retry_eliminated.has(letter)) {
      currentQ.retry_eliminated.delete(letter);
    } else {
      currentQ.retry_eliminated.add(letter);
      if (currentQ.current_retry_answer === letter) {
        currentQ.current_retry_answer = "";
      }
    }
    renderActiveMissedQuestion();
  }

  function handleMissedSprInput(val) {
    const currentQ = state.missedQuestions[state.currentMissedIdx];
    if (!currentQ || currentQ.solved_on_retry) return;
    currentQ.current_retry_answer = val;
  }

  async function checkCurrentMissedAnswer() {
    const currentQ = state.missedQuestions[state.currentMissedIdx];
    if (!currentQ || currentQ.solved_on_retry) return;

    const ans = (currentQ.current_retry_answer || "").trim();
    if (!ans) {
      showToast("Please choose or enter an answer first.", "warning");
      return;
    }

    currentQ.retry_attempts_count++;

    const feedbackBanner = document.getElementById("bb-missed-feedback-banner");
    const checkBtn = document.getElementById("bb-missed-check-btn");
    if (checkBtn) checkBtn.disabled = true;

    try {
      const res = await fetch("/api/bluebook/check-retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: state.session?.session_id,
          question_id: currentQ.id,
          selected_answer: ans,
        }),
      });

      if (!res.ok) throw new Error("Server error verifying answer");
      const data = await res.json();

      if (data.is_correct) {
        // Solved correctly!
        currentQ.solved_on_retry = true;
        currentQ.unlocked_correct_answers = data.correct_answers;
        currentQ.unlocked_rationale_html = data.rationale_html;
        currentQ.unlocked_rationale_markdown = data.rationale_markdown;

        // Also update in lastEvaluationResults so if they return to dashboard, it shows solved!
        if (state.lastEvaluationResults && state.lastEvaluationResults.questions) {
          const qObj = state.lastEvaluationResults.questions.find((q) => q.id === currentQ.id);
          if (qObj) {
            qObj.solved_on_retry = true;
            qObj.correct_answers = data.correct_answers;
            qObj.rationale_html = data.rationale_html;
            qObj.rationale_markdown = data.rationale_markdown;
          }
        }

        renderActiveMissedQuestion();

        if (feedbackBanner) {
          feedbackBanner.classList.remove("hidden", "bg-rose-50", "border-rose-400", "text-rose-950");
          feedbackBanner.classList.add("bg-emerald-50", "border-emerald-400", "text-emerald-950");
          feedbackBanner.innerHTML = `<span>🎉</span><span><strong>Correct!</strong> You solved it! The explanation is now unlocked below.</span>`;
        }

        showToast("✓ Correct! Question solved!", "success");
      } else {
        // Incorrect attempt - DO NOT reveal answer!
        renderActiveMissedQuestion();

        if (feedbackBanner) {
          feedbackBanner.classList.remove("hidden", "bg-emerald-50", "border-emerald-400", "text-emerald-950");
          feedbackBanner.classList.add("bg-rose-50", "border-rose-400", "text-rose-950");
          feedbackBanner.innerHTML = `<span>❌</span><span><strong>Incorrect, try again!</strong> Re-read the question carefully and try a different approach.</span>`;
        }

        const card = document.getElementById("bb-missed-card");
        if (card) {
          card.classList.add("animate-pulse");
          setTimeout(() => card.classList.remove("animate-pulse"), 600);
        }
      }
    } catch (err) {
      console.error("Error checking retry:", err);
      alert("Error checking answer: " + err.message);
    } finally {
      if (checkBtn && !currentQ.solved_on_retry) checkBtn.disabled = false;
    }
  }

  function exitExamToDashboard() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    if (state.breakInterval) {
      clearInterval(state.breakInterval);
      state.breakInterval = null;
    }
    state.isPaused = false;
    state.isInBreakMode = false;
    disengageLockdown();
    if (typeof closeBluebookDesmos === "function") {
      closeBluebookDesmos();
    }
    const examView = document.getElementById("bluebook-exam-container");
    if (examView) examView.classList.add("hidden");
    showAllMainViews();
    if (typeof switchTab === "function") switchTab("daily");
    if (typeof loadDailyReviewView === "function") loadDailyReviewView();
  }

  // --------------------------------------------------------------------------
  // 8. HELPERS & MODALS
  // --------------------------------------------------------------------------

  function openDirectionsModal() {
    const modal = document.getElementById("bb-directions-modal");
    if (!modal) return;
    const currentMod = state.session ? state.session.modules[state.currentModuleIdx] : null;
    const isMath = currentMod ? currentMod.section === "Math" : false;

    const rwSection = document.getElementById("bb-directions-rw");
    const mathSection = document.getElementById("bb-directions-math");
    if (rwSection) rwSection.classList.toggle("hidden", isMath);
    if (mathSection) mathSection.classList.toggle("hidden", !isMath);

    modal.classList.remove("hidden");
  }

  function closeDirectionsModal() {
    const modal = document.getElementById("bb-directions-modal");
    if (modal) modal.classList.add("hidden");
  }

  function safeEscape(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  // Public Interface
  return {
    launchDailyExam,
    selectChoice,
    handleSprInput,
    toggleEliminateChoice,
    toggleEliminateMode,
    toggleHighlighterMode,
    applyPassageHighlight,
    clearPassageHighlight,
    toggleMarkForReview,
    navigateQuestion,
    jumpToQuestion,
    toggleQuestionNavigatorPopover,
    closeQuestionNavigatorPopover,
    toggleTimerVisibility,
    pauseExam,
    resumeExam,
    reRequestFullscreen,
    advanceToNextModuleOrSubmit,
    openDirectionsModal,
    closeDirectionsModal,
    filterResultsQuestions,
    startPracticeMissed,
    practiceSingleMissed,
    exitPracticeMissedToResults,
    navigateMissedQuestion,
    jumpToMissedQuestion,
    selectMissedChoice,
    toggleEliminateMissedChoice,
    handleMissedSprInput,
    checkCurrentMissedAnswer,
    exitExamToDashboard,
  };
})();

// Attach to window
window.BluebookExam = BluebookExam;

// Global Module Selection Helpers for Daily Studio
let selectedRwModules = 1;
let selectedMathModules = 1;

function setBluebookModuleSelection(sec, count) {
  if (sec === "rw") {
    selectedRwModules = count;
    const badge = document.getElementById("bb-rw-choice-badge");
    if (badge) {
      badge.textContent = count === 0 ? "Skipped" : `${count} Module${count > 1 ? "s" : ""}`;
      badge.className = count === 0 ? "px-2 py-0.5 text-xs font-black rounded-md bg-slate-200 text-slate-700" : "px-2 py-0.5 text-xs font-black rounded-md bg-rose-600 text-white";
    }
    document.querySelectorAll("#bb-rw-module-selector .bb-mod-btn").forEach((btn) => {
      const v = parseInt(btn.dataset.val, 10);
      if (v === count) {
        btn.className = "bb-mod-btn px-3 py-2.5 rounded-xl border-2 border-rose-600 bg-rose-100 text-xs font-black text-rose-900 ring-2 ring-rose-500 transition-all text-center";
      } else {
        btn.className = "bb-mod-btn px-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-xs font-bold text-slate-700 hover:border-slate-400 transition-all text-center";
      }
    });
  } else if (sec === "math") {
    selectedMathModules = count;
    const badge = document.getElementById("bb-math-choice-badge");
    if (badge) {
      badge.textContent = count === 0 ? "Skipped" : `${count} Module${count > 1 ? "s" : ""}`;
      badge.className = count === 0 ? "px-2 py-0.5 text-xs font-black rounded-md bg-slate-200 text-slate-700" : "px-2 py-0.5 text-xs font-black rounded-md bg-indigo-600 text-white";
    }
    document.querySelectorAll("#bb-math-module-selector .bb-mod-btn").forEach((btn) => {
      const v = parseInt(btn.dataset.val, 10);
      if (v === count) {
        btn.className = "bb-mod-btn px-3 py-2.5 rounded-xl border-2 border-indigo-600 bg-indigo-100 text-xs font-black text-indigo-900 ring-2 ring-indigo-500 transition-all text-center";
      } else {
        btn.className = "bb-mod-btn px-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-xs font-bold text-slate-700 hover:border-slate-400 transition-all text-center";
      }
    });
  }

  // Update summary counts
  const totalQuestions = (selectedRwModules * 27) + (selectedMathModules * 22);
  const totalMinutes = (selectedRwModules * 32) + (selectedMathModules * 35);
  const hasBreak = selectedRwModules > 0 && selectedMathModules > 0;

  const totalQsEl = document.getElementById("bb-summary-total-qs");
  if (totalQsEl) totalQsEl.textContent = `${totalQuestions} Questions`;

  const totalTimeEl = document.getElementById("bb-summary-total-time");
  if (totalTimeEl) totalTimeEl.textContent = `${totalMinutes} Mins`;

  const breakEl = document.getElementById("bb-summary-break-info");
  if (breakEl) breakEl.textContent = hasBreak ? "10 Minutes" : "None";

  const launchBtn = document.getElementById("bb-launch-practice-btn");
  if (launchBtn) {
    if (totalQuestions === 0) {
      launchBtn.disabled = true;
      launchBtn.classList.add("opacity-50", "pointer-events-none");
    } else {
      launchBtn.disabled = false;
      launchBtn.classList.remove("opacity-50", "pointer-events-none");
    }
  }
}

function launchSelectedBluebookPractice() {
  if (selectedRwModules === 0 && selectedMathModules === 0) {
    alert("Please select at least 1 module for English or Math.");
    return;
  }
  BluebookExam.launchDailyExam(selectedRwModules, selectedMathModules);
}

window.setBluebookModuleSelection = setBluebookModuleSelection;
window.launchSelectedBluebookPractice = launchSelectedBluebookPractice;

