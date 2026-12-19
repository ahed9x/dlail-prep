/**
 * Dalil Prep - Daily Review & Diagnostic Skill Map Controller
 * Seamlessly integrates daily goal setting, section practice, diagnostic tests,
 * and the continuous 30-skill competency matrix.
 */

// Diagnostic Map Internal State
const diagState = {
  data: null,
  activeStatusFilter: "all",
  activeSectionFilter: "all",
};

// ============================================================================
// 1. DAILY REVIEW CONTROLLER
// ============================================================================

/**
 * Load today's analytics, goals, streak, and recent attempts.
 */
async function loadDailyReviewView() {
  try {
    const res = await fetch("/api/daily/analytics");
    if (!res.ok) throw new Error("Failed to fetch daily analytics");
    const data = await res.json();

    // Format and display today's date
    const todayBadge = document.getElementById("daily-today-badge");
    if (todayBadge) {
      const now = new Date();
      const dateStr = now.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      todayBadge.textContent = dateStr;
    }

    // Streak badge
    const streakEl = document.getElementById("daily-streak-text");
    if (streakEl) {
      const days = data.streak_days || 0;
      streakEl.textContent = `${days} Day${days === 1 ? "" : "s"}`;
    }

    // Math Daily Quota & Progress
    const mathGoal = data.daily_math_goal || 10;
    const mathSolved = data.today_math_total || 0;
    const mathAcc = data.today_math_accuracy;
    const mathPct = Math.min(100, Math.round((mathSolved / Math.max(1, mathGoal)) * 100));

    const mathPill = document.getElementById("daily-math-status-pill");
    if (mathPill) mathPill.textContent = `${mathSolved} / ${mathGoal}`;

    const mathPctEl = document.getElementById("daily-math-pct");
    if (mathPctEl) mathPctEl.textContent = `${mathPct}%`;

    const mathBar = document.getElementById("daily-math-progress-bar");
    if (mathBar) mathBar.style.width = `${mathPct}%`;

    const mathSolvedEl = document.getElementById("daily-math-solved");
    if (mathSolvedEl) mathSolvedEl.textContent = mathSolved;

    const mathAccEl = document.getElementById("daily-math-acc");
    if (mathAccEl) mathAccEl.textContent = mathAcc !== null ? `${mathAcc}%` : "--%";

    const mathGoalDisp = document.getElementById("daily-math-goal-display");
    if (mathGoalDisp) mathGoalDisp.textContent = `${mathGoal} Qs`;

    const mathGoalInput = document.getElementById("daily-math-goal-input");
    if (mathGoalInput && document.activeElement !== mathGoalInput) {
      mathGoalInput.value = mathGoal;
    }

    // Reading & Writing Daily Quota & Progress
    const rwGoal = data.daily_rw_goal || 10;
    const rwSolved = data.today_rw_total || 0;
    const rwAcc = data.today_rw_accuracy;
    const rwPct = Math.min(100, Math.round((rwSolved / Math.max(1, rwGoal)) * 100));

    const rwPill = document.getElementById("daily-rw-status-pill");
    if (rwPill) rwPill.textContent = `${rwSolved} / ${rwGoal}`;

    const rwPctEl = document.getElementById("daily-rw-pct");
    if (rwPctEl) rwPctEl.textContent = `${rwPct}%`;

    const rwBar = document.getElementById("daily-rw-progress-bar");
    if (rwBar) rwBar.style.width = `${rwPct}%`;

    const rwSolvedEl = document.getElementById("daily-rw-solved");
    if (rwSolvedEl) rwSolvedEl.textContent = rwSolved;

    const rwAccEl = document.getElementById("daily-rw-acc");
    if (rwAccEl) rwAccEl.textContent = rwAcc !== null ? `${rwAcc}%` : "--%";

    const rwGoalDisp = document.getElementById("daily-rw-goal-display");
    if (rwGoalDisp) rwGoalDisp.textContent = `${rwGoal} Qs`;

    const rwGoalInput = document.getElementById("daily-rw-goal-input");
    if (rwGoalInput && document.activeElement !== rwGoalInput) {
      rwGoalInput.value = rwGoal;
    }

    // Update Active Study Action Buttons (Continue Remaining vs Start Fresh)
    const todayIso = new Date().toISOString().slice(0, 10);

    // Reading & Writing button update
    const rwBtnText = document.getElementById("start-rw-active-text");
    const rwFreshBtn = document.getElementById("fresh-rw-active-btn");
    const savedRw = typeof getSavedActiveStudySession === "function" ? getSavedActiveStudySession("rw") : null;
    const rwRemaining = Math.max(0, rwGoal - rwSolved);

    if (savedRw && savedRw.date === todayIso && savedRw.questionList && savedRw.currentIndex < savedRw.questionList.length) {
      const curr = (savedRw.sessionDisplayOffset || 0) + savedRw.currentIndex + 1;
      const tot = savedRw.sessionDisplayTotal || savedRw.questionList.length;
      const left = savedRw.questionList.length - savedRw.currentIndex;
      if (rwBtnText) rwBtnText.textContent = `CONTINUE ENGLISH ACTIVE STUDY (Q ${curr}/${tot} · ${left} Left)`;
      if (rwFreshBtn) {
        rwFreshBtn.classList.remove("hidden");
        rwFreshBtn.textContent = `🔄 Start Fresh ${rwGoal}-Question Session Instead`;
      }
    } else if (rwSolved > 0 && rwRemaining > 0) {
      if (rwBtnText) rwBtnText.textContent = `CONTINUE ENGLISH ACTIVE STUDY (Q ${rwSolved + 1}/${rwGoal} · ${rwRemaining} Left)`;
      if (rwFreshBtn) {
        rwFreshBtn.classList.remove("hidden");
        rwFreshBtn.textContent = `🔄 Start Fresh ${rwGoal}-Question Session Instead`;
      }
    } else if (rwSolved >= rwGoal && rwGoal > 0) {
      if (rwBtnText) rwBtnText.textContent = `GOAL COMPLETED (${rwSolved}/${rwGoal}) · Practice More Qs`;
      if (rwFreshBtn) rwFreshBtn.classList.add("hidden");
    } else {
      if (rwBtnText) rwBtnText.textContent = `START ENGLISH ACTIVE STUDY (INSTANT RETRY)`;
      if (rwFreshBtn) rwFreshBtn.classList.add("hidden");
    }

    // Math button update
    const mathBtnText = document.getElementById("start-math-active-text");
    const mathFreshBtn = document.getElementById("fresh-math-active-btn");
    const savedMath = typeof getSavedActiveStudySession === "function" ? getSavedActiveStudySession("math") : null;
    const mathRemaining = Math.max(0, mathGoal - mathSolved);

    if (savedMath && savedMath.date === todayIso && savedMath.questionList && savedMath.currentIndex < savedMath.questionList.length) {
      const curr = (savedMath.sessionDisplayOffset || 0) + savedMath.currentIndex + 1;
      const tot = savedMath.sessionDisplayTotal || savedMath.questionList.length;
      const left = savedMath.questionList.length - savedMath.currentIndex;
      if (mathBtnText) mathBtnText.textContent = `CONTINUE MATH ACTIVE STUDY (Q ${curr}/${tot} · ${left} Left)`;
      if (mathFreshBtn) {
        mathFreshBtn.classList.remove("hidden");
        mathFreshBtn.textContent = `🔄 Start Fresh ${mathGoal}-Question Session Instead`;
      }
    } else if (mathSolved > 0 && mathRemaining > 0) {
      if (mathBtnText) mathBtnText.textContent = `CONTINUE MATH ACTIVE STUDY (Q ${mathSolved + 1}/${mathGoal} · ${mathRemaining} Left)`;
      if (mathFreshBtn) {
        mathFreshBtn.classList.remove("hidden");
        mathFreshBtn.textContent = `🔄 Start Fresh ${mathGoal}-Question Session Instead`;
      }
    } else if (mathSolved >= mathGoal && mathGoal > 0) {
      if (mathBtnText) mathBtnText.textContent = `GOAL COMPLETED (${mathSolved}/${mathGoal}) · Practice More Qs`;
      if (mathFreshBtn) mathFreshBtn.classList.add("hidden");
    } else {
      if (mathBtnText) mathBtnText.textContent = `START MATH ACTIVE STUDY (INSTANT RETRY)`;
      if (mathFreshBtn) mathFreshBtn.classList.add("hidden");
    }

    // Overall Today Performance Barometer
    const totalGoal = data.daily_goal || mathGoal + rwGoal;
    const totalSolved = data.today_total || 0;
    const totalCorrect = data.today_correct || 0;
    const totalAcc = data.today_accuracy;
    const avgPace = data.avg_speed || 0;
    const overallPct = Math.min(100, Math.round((totalSolved / Math.max(1, totalGoal)) * 100));

    const goalPill = document.getElementById("daily-overall-goal-pill");
    if (goalPill) goalPill.textContent = `Target: ${totalGoal} Questions`;

    const statTotal = document.getElementById("daily-stat-total");
    if (statTotal) statTotal.textContent = totalSolved;

    const statGoal = document.getElementById("daily-stat-goal");
    if (statGoal) statGoal.textContent = `/ ${totalGoal}`;

    const statAcc = document.getElementById("daily-stat-acc");
    if (statAcc) statAcc.textContent = totalAcc !== null ? `${totalAcc}%` : "--%";

    const statPace = document.getElementById("daily-stat-pace");
    if (statPace) statPace.textContent = avgPace > 0 ? `${avgPace}s` : "--s";

    const statUnderstood = document.getElementById("daily-stat-understood");
    if (statUnderstood) statUnderstood.textContent = data.today_understood || 0;

    const statCorrect = document.getElementById("daily-stat-correct");
    if (statCorrect) statCorrect.textContent = totalCorrect;

    const statTotalMini = document.getElementById("daily-stat-total-mini");
    if (statTotalMini) statTotalMini.textContent = `/ ${totalSolved}`;

    const overallPctEl = document.getElementById("daily-overall-pct");
    if (overallPctEl) overallPctEl.textContent = `${overallPct}%`;

    // Multi-segment progress bar
    const mathBarSeg = document.getElementById("daily-math-bar-segment");
    const rwBarSeg = document.getElementById("daily-rw-bar-segment");
    if (mathBarSeg && rwBarSeg) {
      const mathShare = Math.min(100, Math.round((mathSolved / Math.max(1, totalGoal)) * 100));
      const rwShare = Math.min(100 - mathShare, Math.round((rwSolved / Math.max(1, totalGoal)) * 100));
      mathBarSeg.style.width = `${mathShare}%`;
      rwBarSeg.style.width = `${rwShare}%`;
    }

    // Render Today Attempts Log Table
    renderTodayAttemptsLog(data.recent_today_attempts || []);
  } catch (err) {
    console.error("Failed to load daily review view:", err);
  }
}

/**
 * Render today's attempts table in the daily review view.
 */
function renderTodayAttemptsLog(attempts) {
  const container = document.getElementById("daily-attempts-container");
  const countBadge = document.getElementById("daily-log-count-badge");
  if (!container) return;

  if (countBadge) {
    countBadge.textContent = `${attempts.length} Attempt${attempts.length === 1 ? "" : "s"} Today`;
  }

  if (!attempts || attempts.length === 0) {
    container.innerHTML = `
      <div class="py-10 text-center text-slate-400 text-xs sm:text-sm">
        No questions attempted today yet. Hit <strong class="text-slate-700">"Start Math"</strong> or <strong class="text-slate-700">"Start English"</strong> above to launch your daily session!
      </div>
    `;
    return;
  }

  let html = `
    <table class="w-full text-left border-collapse text-xs">
      <thead>
        <tr class="border-b-2 border-slate-900 bg-slate-100 text-slate-700 uppercase font-black tracking-wider text-[11px]">
          <th class="py-2.5 px-3">#</th>
          <th class="py-2.5 px-3">Question ID</th>
          <th class="py-2.5 px-3">Subject & Skill</th>
          <th class="py-2.5 px-3 text-center">Your Answer</th>
          <th class="py-2.5 px-3 text-center">Correct</th>
          <th class="py-2.5 px-3 text-center">Result</th>
          <th class="py-2.5 px-3 text-center">Time</th>
          <th class="py-2.5 px-3 text-right">Action</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-200 font-medium">
  `;

  attempts.forEach((att, idx) => {
    const isCorrect = att.is_correct === 1;
    const isMath = att.section === "Math";
    const chosen = att.selected_answer || "--";
    const correctList = Array.isArray(att.correct_answers) ? att.correct_answers.join(", ") : (att.correct_answers || "--");
    const secColor = isMath ? "bg-indigo-50 text-indigo-800 border-indigo-200" : "bg-rose-50 text-rose-800 border-rose-200";
    const secIcon = isMath ? "📐" : "📖";

    html += `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-2.5 px-3 font-mono font-bold text-slate-400">${idx + 1}</td>
        <td class="py-2.5 px-3">
          <button onclick="reviewQuestionWithDalil('${att.question_id}')" class="font-mono font-extrabold text-slate-900 hover:text-rose-600 underline">
            ${att.question_id}
          </button>
        </td>
        <td class="py-2.5 px-3">
          <div class="flex items-center space-x-1.5 flex-wrap gap-y-1">
            <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${secColor}">
              ${secIcon} ${att.section}
            </span>
            <span class="text-slate-800 font-bold">${att.skill || "General"}</span>
          </div>
        </td>
        <td class="py-2.5 px-3 text-center font-mono font-black ${isCorrect ? 'text-emerald-700' : 'text-rose-700'}">
          ${chosen}
        </td>
        <td class="py-2.5 px-3 text-center font-mono font-bold text-slate-600">
          ${correctList}
        </td>
        <td class="py-2.5 px-3 text-center">
          ${
            isCorrect
              ? '<span class="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-extrabold border border-emerald-300">✓ Correct</span>'
              : (att.remediation_status === 'understood'
                  ? '<span class="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-extrabold border border-amber-300" title="Wrong on first attempt, remediated and understood in review">🟡 Understood</span>'
                  : '<span class="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-extrabold border border-rose-300">✕ Incorrect</span>')
          }
        </td>
        <td class="py-2.5 px-3 text-center font-mono text-slate-600">
          ${att.time_spent_seconds ? `${att.time_spent_seconds}s` : "--"}
        </td>
        <td class="py-2.5 px-3 text-right">
          <button onclick="reviewQuestionWithDalil('${att.question_id}')" class="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-bold border border-slate-900 shadow-xs flex items-center space-x-1 ml-auto">
            <span>🤖</span>
            <span>Ask Dalil</span>
          </button>
        </td>
      </tr>
    `;
  });

  html += "</tbody></table>";
  container.innerHTML = html;
}

/**
 * Save user custom daily goals from input fields.
 */
async function saveDailyGoalsFromInputs() {
  const mathInput = document.getElementById("daily-math-goal-input");
  const rwInput = document.getElementById("daily-rw-goal-input");
  const feedback = document.getElementById("daily-save-feedback");

  const mathGoal = mathInput ? Math.max(1, parseInt(mathInput.value, 10) || 10) : 10;
  const rwGoal = rwInput ? Math.max(1, parseInt(rwInput.value, 10) || 10) : 10;

  try {
    const res = await fetch("/api/daily/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ math_goal: mathGoal, rw_goal: rwGoal }),
    });
    if (!res.ok) throw new Error("Failed to save goals");

    if (feedback) {
      feedback.classList.remove("hidden");
      setTimeout(() => feedback.classList.add("hidden"), 2500);
    }

    // Refresh view
    await loadDailyReviewView();
  } catch (err) {
    console.error("Failed to update daily targets:", err);
    alert("Could not update daily targets. Please try again.");
  }
}

/**
 * Start a curated daily practice session for a section (Math or Reading and Writing).
 */
async function startDailyPractice(section, forceFresh = false) {
  try {
    const isMath = section === "Math";
    const mathInput = document.getElementById("daily-math-goal-input");
    const rwInput = document.getElementById("daily-rw-goal-input");
    const defaultGoal = isMath
      ? (mathInput ? parseInt(mathInput.value, 10) || 10 : 10)
      : (rwInput ? parseInt(rwInput.value, 10) || 10 : 10);

    const solvedPill = document.getElementById(isMath ? "daily-math-status-pill" : "daily-rw-status-pill");
    let todaySolved = 0;
    if (solvedPill && solvedPill.textContent) {
      const match = solvedPill.textContent.match(/^(\d+)\s*\//);
      if (match) todaySolved = parseInt(match[1], 10) || 0;
    }

    const todayRemaining = Math.max(0, defaultGoal - todaySolved);
    const isContinuingRemaining = !forceFresh && todaySolved > 0 && todayRemaining > 0;
    // Clamp to the API's max (200) so a large/corrupt goal can never 422 the request.
    const fetchLimit = Math.min(200, Math.max(1, isContinuingRemaining ? todayRemaining : defaultGoal));

    const res = await fetch(`/api/daily/section-questions?section=${encodeURIComponent(section)}&limit=${fetchLimit}`);
    if (!res.ok) throw new Error("Failed to load section daily questions");
    const data = await res.json();
    const questions = data.questions || [];

    if (questions.length === 0) {
      alert(`No practice questions found for ${section}.`);
      return;
    }

    if (typeof state !== "undefined") {
      state.currentQuestionList = questions;
      state.currentIndex = 0;
      state.sessionMode = isMath ? "daily_math" : "daily_rw";
      state.dailySessionMistakes = [];
      state.dailySection = section;
      state.sessionDisplayOffset = isContinuingRemaining ? todaySolved : 0;
      state.sessionDisplayTotal = isContinuingRemaining ? defaultGoal : questions.length;

      const currDisplay = (state.sessionDisplayOffset || 0) + 1;
      const totDisplay = state.sessionDisplayTotal;

      if (typeof showToast === "function") {
        const msg = isContinuingRemaining
          ? `📅 Continuing ${isMath ? "Math" : "English"} Challenge: Question ${currDisplay} of ${totDisplay} (${todayRemaining} remaining)`
          : `📅 Starting ${isMath ? "Math" : "English"} Daily Challenge: ${questions.length} Questions`;
        showToast(msg, "info");
      }

      if (typeof showPracticeView === "function") showPracticeView();
      if (typeof loadCurrentQuestionDetails === "function") {
        await loadCurrentQuestionDetails(questions[0].id);
      }
    }
  } catch (err) {
    console.error("Failed to start daily practice:", err);
    alert("Failed to start daily practice session.");
  }
}

/**
 * Start Active Daily Study Practice with Instant Feedback & Blind Retry.
 * Tailored specifically for English (or Math) daily study:
 * - 1 timer per question
 * - Instant grading feedback
 * - If incorrect: logged into DB/mistake bank as wrong, correct answer stays hidden,
 *   fresh retry timer is granted so student re-reads and solves it themselves!
 * - Supports seamless session resume if user navigates away or continues remaining quota.
 */
async function startActiveStudyPractice(section, forceFresh = false) {
  try {
    const isMath = section === "Math";
    const secKey = isMath ? "math" : "rw";
    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. Check for existing in-progress session in memory or localStorage
    const savedSession = !forceFresh && typeof getSavedActiveStudySession === "function"
      ? getSavedActiveStudySession(secKey)
      : null;

    if (savedSession && savedSession.date === todayIso && savedSession.questionList && savedSession.currentIndex < savedSession.questionList.length) {
      if (typeof state !== "undefined") {
        state.currentQuestionList = savedSession.questionList;
        state.currentIndex = savedSession.currentIndex;
        state.sessionMode = isMath ? "daily_active_math" : "daily_active_rw";
        state.isInstantRetryMode = true;
        state.dailySessionMistakes = savedSession.dailySessionMistakes || [];
        state.dailySection = section;
        state.sessionDisplayOffset = savedSession.sessionDisplayOffset || 0;
        state.sessionDisplayTotal = savedSession.sessionDisplayTotal || savedSession.questionList.length;

        const currDisplay = (state.sessionDisplayOffset || 0) + state.currentIndex + 1;
        const totDisplay = state.sessionDisplayTotal || state.currentQuestionList.length;

        if (typeof showToast === "function") {
          showToast(`⚡ Resuming Active ${isMath ? "Math" : "English"} Study: Question ${currDisplay} of ${totDisplay}`, "info");
        }
        if (typeof showPracticeView === "function") showPracticeView();
        if (typeof loadCurrentQuestionDetails === "function") {
          await loadCurrentQuestionDetails(state.currentQuestionList[state.currentIndex].id);
        }
        return;
      }
    }

    // 2. Determine goal & remaining quota for today
    const mathInput = document.getElementById("daily-math-goal-input");
    const rwInput = document.getElementById("daily-rw-goal-input");
    const defaultGoal = isMath
      ? (mathInput ? parseInt(mathInput.value, 10) || 10 : 10)
      : (rwInput ? parseInt(rwInput.value, 10) || 10 : 10);

    // Check today's solved count from status pill
    const solvedPill = document.getElementById(isMath ? "daily-math-status-pill" : "daily-rw-status-pill");
    let todaySolved = 0;
    if (solvedPill && solvedPill.textContent) {
      const match = solvedPill.textContent.match(/^(\d+)\s*\//);
      if (match) todaySolved = parseInt(match[1], 10) || 0;
    }

    const todayRemaining = Math.max(0, defaultGoal - todaySolved);
    const isContinuingRemaining = !forceFresh && todaySolved > 0 && todayRemaining > 0;
    // Clamp to the API's max (200) so a large/corrupt goal can never 422 the request.
    const fetchLimit = Math.min(200, Math.max(1, isContinuingRemaining ? todayRemaining : defaultGoal));

    const res = await fetch(`/api/daily/section-questions?section=${encodeURIComponent(section)}&limit=${fetchLimit}`);
    if (!res.ok) throw new Error("Failed to load section questions for active study");
    const data = await res.json();
    const questions = data.questions || [];

    if (questions.length === 0) {
      alert(`No practice questions found for ${section}.`);
      return;
    }

    if (typeof state !== "undefined") {
      state.currentQuestionList = questions;
      state.currentIndex = 0;
      state.sessionMode = isMath ? "daily_active_math" : "daily_active_rw";
      state.isInstantRetryMode = true;
      state.dailySessionMistakes = [];
      state.dailySection = section;
      state.sessionDisplayOffset = isContinuingRemaining ? todaySolved : 0;
      state.sessionDisplayTotal = isContinuingRemaining ? defaultGoal : questions.length;

      if (typeof saveActiveStudySession === "function") {
        saveActiveStudySession();
      }

      const currDisplay = (state.sessionDisplayOffset || 0) + 1;
      const totDisplay = state.sessionDisplayTotal;

      if (typeof showToast === "function") {
        const msg = isContinuingRemaining
          ? `⚡ Continuing Active ${isMath ? "Math" : "English"} Study: Question ${currDisplay} of ${totDisplay} (${todayRemaining} remaining)`
          : `⚡ Starting Active ${isMath ? "Math" : "English"} Study: ${questions.length} Questions (Instant Feedback & Blind Retry)`;
        showToast(msg, "info");
      }
      if (typeof showPracticeView === "function") showPracticeView();
      if (typeof loadCurrentQuestionDetails === "function") {
        await loadCurrentQuestionDetails(questions[0].id);
      }
    }
  } catch (err) {
    console.error("Failed to start active study practice:", err);
    alert("Failed to start active study practice session.");
  }
}

// ============================================================================
// 2. DIAGNOSTIC ASSESSMENT CONTROLLER
// ============================================================================

/**
 * Start diagnostic assessment covering every skill in Math (19) or R&W (11).
 */
async function startDiagnosticTest(section) {
  try {
    const isMath = section === "Math";
    const radioName = isMath ? "diag-math-depth" : "diag-rw-depth";
    const checkedRadio = document.querySelector(`input[name="${radioName}"]:checked`);
    const perSkill = checkedRadio ? parseInt(checkedRadio.value, 10) || 1 : 1;

    const res = await fetch(`/api/diagnostic/questions?section=${encodeURIComponent(section)}&per_skill=${perSkill}`);
    if (!res.ok) throw new Error("Failed to load diagnostic questions");
    const data = await res.json();
    const questions = data.questions || [];

    if (questions.length === 0) {
      alert(`No diagnostic questions available for ${section}.`);
      return;
    }

    if (typeof state !== "undefined") {
      state.currentQuestionList = questions;
      state.currentIndex = 0;
      state.sessionMode = "diagnostic";
      state.diagnosticSection = section;

      if (typeof showPracticeView === "function") showPracticeView();
      if (typeof loadCurrentQuestionDetails === "function") {
        await loadCurrentQuestionDetails(questions[0].id);
      }
    }
  } catch (err) {
    console.error("Failed to start diagnostic test:", err);
    alert("Failed to launch diagnostic assessment.");
  }
}

// ============================================================================
// 3. CONTINUOUS SKILL COMPETENCY MAP CONTROLLER
// ============================================================================

/**
 * Load continuous 30-skill competency map and update barometer & badges.
 */
async function loadDiagnosticView() {
  try {
    const res = await fetch("/api/skills/competency-map");
    if (!res.ok) throw new Error("Failed to load competency map");
    const data = await res.json();
    diagState.data = data;

    // Update Barometer status counts
    const masteredEl = document.getElementById("comp-count-mastered");
    if (masteredEl) masteredEl.textContent = data.mastered || 0;

    const profEl = document.getElementById("comp-count-proficient");
    if (profEl) profEl.textContent = data.proficient || 0;

    const devEl = document.getElementById("comp-count-developing");
    if (devEl) devEl.textContent = data.developing || 0;

    const critEl = document.getElementById("comp-count-critical");
    if (critEl) critEl.textContent = data.critical || 0;

    const unassEl = document.getElementById("comp-count-unassessed");
    if (unassEl) unassEl.textContent = data.unassessed || 0;

    // Calculate section coverage badges (how many skills attempted > 0)
    let mathTotalSkills = 0, mathAssessed = 0;
    let rwTotalSkills = 0, rwAssessed = 0;

    (data.domains || []).forEach((d) => {
      const isMath = d.section === "Math";
      (d.skills || []).forEach((s) => {
        if (isMath) {
          mathTotalSkills++;
          if (s.attempts > 0) mathAssessed++;
        } else {
          rwTotalSkills++;
          if (s.attempts > 0) rwAssessed++;
        }
      });
    });

    const mathCovBadge = document.getElementById("diag-math-coverage-badge");
    if (mathCovBadge) mathCovBadge.textContent = `${mathAssessed} / ${mathTotalSkills || 19} Skills Tested`;

    const rwCovBadge = document.getElementById("diag-rw-coverage-badge");
    if (rwCovBadge) rwCovBadge.textContent = `${rwAssessed} / ${rwTotalSkills || 11} Skills Tested`;

    // Render Matrix Cards
    renderCompetencyMatrix();
  } catch (err) {
    console.error("Failed to load competency map:", err);
  }
}

/**
 * Filter competency matrix by status (all, mastered, proficient, developing, critical, unassessed).
 */
function filterCompetencyMap(status) {
  diagState.activeStatusFilter = status;

  document.querySelectorAll(".comp-filter-btn").forEach((btn) => {
    const isCurrent = btn.dataset.status === status;
    if (isCurrent) {
      btn.className = "comp-filter-btn px-3 py-1 rounded-lg text-xs font-black bg-slate-900 text-white shadow-xs";
    } else {
      btn.className = "comp-filter-btn px-3 py-1 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-300 hover:border-slate-900";
    }
  });

  renderCompetencyMatrix();
}

/**
 * Filter competency matrix by section (all, Math, Reading and Writing).
 */
function filterCompetencySection(sec) {
  diagState.activeSectionFilter = sec;

  document.querySelectorAll(".comp-sec-btn").forEach((btn) => {
    const isCurrent = btn.dataset.sec === sec;
    if (isCurrent) {
      btn.className = "comp-sec-btn px-3 py-1 rounded-lg text-xs font-bold bg-slate-900 text-white";
    } else {
      btn.className = "comp-sec-btn px-3 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200";
    }
  });

  renderCompetencyMatrix();
}

/**
 * Render the interactive skill cards grouped by domain.
 */
function renderCompetencyMatrix() {
  const container = document.getElementById("diagnostic-matrix-container");
  if (!container || !diagState.data) return;

  const { domains } = diagState.data;
  const statusFilter = diagState.activeStatusFilter;
  const sectionFilter = diagState.activeSectionFilter;

  // Filter domains and their skills
  const filteredDomains = [];

  domains.forEach((dom) => {
    if (sectionFilter !== "all" && dom.section !== sectionFilter) return;

    const matchedSkills = (dom.skills || []).filter((s) => {
      if (statusFilter === "all") return true;
      return s.status === statusFilter;
    });

    if (matchedSkills.length > 0) {
      filteredDomains.push({
        ...dom,
        skills: matchedSkills,
      });
    }
  });

  if (filteredDomains.length === 0) {
    container.innerHTML = `
      <div class="py-12 text-center text-slate-400 text-xs sm:text-sm">
        No skills match the selected filter criteria. Try clicking <strong class="text-slate-700">"All"</strong> above.
      </div>
    `;
    return;
  }

  let html = "";

  filteredDomains.forEach((dom) => {
    const isMath = dom.section === "Math";
    const secColor = isMath ? "bg-indigo-100 text-indigo-800 border-indigo-300" : "bg-rose-100 text-rose-800 border-rose-300";
    const secIcon = isMath ? "📐" : "📖";

    html += `
      <div class="p-5 bg-slate-50/60 rounded-2xl border-2 border-slate-300 space-y-4">
        
        <!-- Domain Header -->
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div class="flex items-center space-x-2">
            <span class="px-2 py-0.5 text-xs font-black rounded-md border ${secColor}">
              ${secIcon} ${dom.section}
            </span>
            <h4 class="text-base font-black text-slate-900">${dom.domain}</h4>
          </div>
          <span class="text-xs font-bold text-slate-500">
            ${dom.skills.length} Skill${dom.skills.length === 1 ? "" : "s"}
          </span>
        </div>

        <!-- Skills Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
    `;

    dom.skills.forEach((s) => {
      // Badge styling based on status
      let badgeHtml = "";
      let barColor = "bg-slate-400";
      let cardBorder = "border-slate-300";

      switch (s.status) {
        case "mastered":
          badgeHtml = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">🟢 Mastered</span>';
          barColor = "bg-emerald-600";
          cardBorder = "border-emerald-300";
          break;
        case "proficient":
          badgeHtml = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-300">🔵 Proficient</span>';
          barColor = "bg-blue-600";
          break;
        case "developing":
          badgeHtml = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">🟡 Developing</span>';
          barColor = "bg-amber-500";
          cardBorder = "border-amber-300";
          break;
        case "critical":
          badgeHtml = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">🔴 Critical Need</span>';
          barColor = "bg-rose-600";
          cardBorder = "border-rose-400";
          break;
        default:
          badgeHtml = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-slate-100 text-slate-600 border border-slate-300">⚪ Unassessed</span>';
          barColor = "bg-slate-300";
          break;
      }

      const accDisp = s.accuracy !== null ? `${s.accuracy}%` : "--%";
      const accWidth = s.accuracy !== null ? `${s.accuracy}%` : "0%";
      const speedDisp = s.avg_speed !== null ? `${s.avg_speed}s` : "--s";
      const cleanSkill = s.skill.replace(/'/g, "\\'");

      html += `
        <div class="bg-white p-4 rounded-xl border-2 ${cardBorder} shadow-xs space-y-3 flex flex-col justify-between hover:shadow-sm transition-all">
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <h5 class="text-xs sm:text-sm font-black text-slate-900 leading-snug">${s.skill}</h5>
              ${badgeHtml}
            </div>

            <!-- Accuracy Meter -->
            <div class="space-y-1">
              <div class="flex justify-between text-[11px] font-bold text-slate-500">
                <span>Accuracy</span>
                <span class="font-mono text-slate-900 font-extrabold">${accDisp}</span>
              </div>
              <div class="w-full h-2 bg-slate-100 rounded-full border border-slate-200 overflow-hidden">
                <div class="h-full ${barColor} rounded-full" style="width: ${accWidth}"></div>
              </div>
            </div>

            <!-- Solved Count & Speed -->
            <div class="flex items-center justify-between text-[11px] text-slate-500 font-medium pt-1">
              <span>✍️ <strong>${s.attempts}</strong> attempted (${s.correct} correct)</span>
              <span>⏱️ <strong>${speedDisp}</strong></span>
            </div>
          </div>

          <!-- Quick Action: Drill Skill -->
          <div class="pt-2 border-t border-slate-100 flex items-center space-x-2">
            <button onclick="startSkillDrill('${cleanSkill}')" class="flex-1 py-1.5 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold border border-slate-900 shadow-xs flex items-center justify-center space-x-1 transition-all">
              <span>🎯</span>
              <span>Drill Skill</span>
            </button>
            <button onclick="practiceSkillInBank('${cleanSkill}', '${dom.section}', '${dom.domain}')" class="py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold border border-slate-300" title="Filter in Question Bank">
              🗂️
            </button>
          </div>
        </div>
      `;
    });

    html += `
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

// ============================================================================
// 4. REVIEW QUESTION WITH DALIL (FROM LOG / ASSESSMENTS)
// ============================================================================

/**
 * Open a specific question directly in practice view with explanation and Dalil ready.
 */
async function reviewQuestionWithDalil(questionId) {
  try {
    if (typeof state !== "undefined") {
      state.currentQuestionList = [{ id: questionId }];
      state.currentIndex = 0;
      state.sessionMode = "daily";

      if (typeof showPracticeView === "function") showPracticeView();
      if (typeof loadCurrentQuestionDetails === "function") {
        await loadCurrentQuestionDetails(questionId);
      }
      if (typeof revealSolutionDirectly === "function") {
        revealSolutionDirectly();
      }
    }
  } catch (err) {
    console.error("Failed to review question with Dalil:", err);
  }
}

/**
 * Silently refresh Daily or Diagnostic data if user is currently viewing them.
 */
function refreshDailyIfActive() {
  if (typeof state === "undefined") return;
  if (state.activeTab === "daily") {
    loadDailyReviewView();
  } else if (state.activeTab === "diagnostic") {
    loadDiagnosticView();
  }
}
