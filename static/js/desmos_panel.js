/**
 * Desmos Graphing Calculator Controller (Authentic College Board Bluebook & Practice Modes)
 * =========================================================================================
 * Clean, standard Digital SAT graphing calculator matching official College Board interface.
 * - Docked side-by-side split pane in standard Practice mode.
 * - Authentic floating, draggable, resizable window in Bluebook Exam mode.
 * - Alt+D shortcut, expressions persistence across math questions, and instant state read.
 */

let desmosCalculator = null;
let bbDesmosCalculator = null;
let isDesmosOpen = false;
let isBbDesmosOpen = false;
const desmosQuestionCache = {};

function isBluebookActive() {
  const bb = document.getElementById("bluebook-exam-container");
  return !!(bb && !bb.classList.contains("hidden"));
}

function getActiveDesmosCalculator() {
  if (isBluebookActive() && bbDesmosCalculator) {
    return bbDesmosCalculator;
  }
  return desmosCalculator;
}

function initDesmos() {
  // 1. Initialize Standard Practice Mode Calculator if container exists
  ensurePracticeDesmos();

  // 2. Initialize Bluebook Draggable Window & Controls
  initBluebookDesmosWindow();

  // 3. Bind Practice View Buttons (also backed by onclick in HTML)
  document.getElementById("toggle-desmos-btn")?.addEventListener("click", () => togglePracticeDesmos());
  document.getElementById("close-desmos-btn")?.addEventListener("click", () => closePracticeDesmos());
  document.getElementById("reset-desmos-btn")?.addEventListener("click", () => resetPracticeDesmos());

  // 4. Global Keyboard Shortcut: Alt + D
  window.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "d" || e.key === "D" || e.code === "KeyD")) {
      e.preventDefault();
      if (isBluebookActive()) {
        const desmosBtn = document.getElementById("bb-calc-btn");
        const missedStage = document.getElementById("bb-practice-missed-stage");
        const isMissedActive = missedStage && !missedStage.classList.contains("hidden");

        if (isMissedActive) {
          const secEl = document.getElementById("bb-missed-section-name");
          if (!secEl || secEl.textContent.trim() === "Math") {
            toggleBluebookDesmos();
          }
        } else if (desmosBtn && desmosBtn.style.display !== "none") {
          toggleBluebookDesmos();
        }
      } else {
        togglePracticeDesmos();
      }
    }
  });
}

function ensurePracticeDesmos() {
  const container = document.getElementById("desmos-calculator-container");
  if (!container) return;

  if (typeof Desmos === "undefined") {
    // If Desmos API script hasn't finished loading yet from CDN, poll and retry
    if (!container.dataset.loadingPoll) {
      container.dataset.loadingPoll = "true";
      let attempts = 0;
      const interval = setInterval(() => {
        attempts++;
        if (typeof Desmos !== "undefined") {
          clearInterval(interval);
          delete container.dataset.loadingPoll;
          createPracticeDesmos(container);
        } else if (attempts > 30) {
          clearInterval(interval);
          delete container.dataset.loadingPoll;
          console.warn("Desmos CDN took too long to load.");
        }
      }, 200);
    }
    return;
  }

  if (!desmosCalculator) {
    createPracticeDesmos(container);
  }
}

function createPracticeDesmos(container) {
  if (!container || typeof Desmos === "undefined" || desmosCalculator) return;
  try {
    container.innerHTML = "";
    desmosCalculator = Desmos.GraphingCalculator(container, {
      keypad: true,
      expressions: true,
      settingsMenu: true,
      zoomButtons: true,
      border: false,
      fontSize: 14,
    });

    desmosCalculator.observeEvent("change", () => {
      if (typeof recordUserAction === "function") {
        try {
          const exprList = desmosCalculator.getExpressions() || [];
          const valid = exprList.filter((e) => e.latex && e.latex.trim().length > 0);
          if (valid.length > 0) {
            const last = valid[valid.length - 1].latex;
            recordUserAction("desmos_typed", last);
          }
        } catch (err) {}
      }
    });

    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => {
        if (desmosCalculator && isDesmosOpen) {
          desmosCalculator.resize();
        }
      });
      ro.observe(container);
    }

    setTimeout(() => {
      if (desmosCalculator) desmosCalculator.resize();
    }, 50);
  } catch (e) {
    console.warn("Standard Desmos creation note:", e);
  }
}

// ============================================================================
// BLUEBOOK EXAM FLOATING DESMOS CONTROLLER
// ============================================================================

function initBluebookDesmosWindow() {
  const winEl = document.getElementById("bb-desmos-window");
  const handleEl = document.getElementById("bb-desmos-header");
  const bbContainer = document.getElementById("bb-desmos-calculator-container");

  // Draggable Handle
  if (winEl && handleEl) {
    makeDraggable(winEl, handleEl);
  }

  // Buttons
  document.getElementById("bb-desmos-close-btn")?.addEventListener("click", () => closeBluebookDesmos());
  document.getElementById("bb-desmos-reset-btn")?.addEventListener("click", () => resetBluebookDesmos());

  // Pre-initialize calculator if container exists and Desmos is loaded
  if (bbContainer && typeof Desmos !== "undefined" && !bbDesmosCalculator) {
    try {
      bbDesmosCalculator = Desmos.GraphingCalculator(bbContainer, {
        keypad: true,
        expressions: true,
        settingsMenu: true,
        zoomButtons: true,
        border: false,
        fontSize: 14,
      });

      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          if (bbDesmosCalculator && isBbDesmosOpen) {
            bbDesmosCalculator.resize();
          }
        });
        ro.observe(bbContainer);
      }
    } catch (e) {
      console.warn("Bluebook Desmos pre-init note:", e);
    }
  }
}

function makeDraggable(winEl, handleEl) {
  if (!winEl || !handleEl) return;
  let isDragging = false;
  let startX = 0, startY = 0;
  let initialLeft = 0, initialTop = 0;

  function startDrag(clientX, clientY) {
    isDragging = true;
    startX = clientX;
    startY = clientY;
    const rect = winEl.getBoundingClientRect();
    initialLeft = rect.left;
    initialTop = rect.top;

    winEl.style.left = `${initialLeft}px`;
    winEl.style.top = `${initialTop}px`;
    winEl.style.right = "auto";
    winEl.style.bottom = "auto";
  }

  function moveDrag(clientX, clientY) {
    if (!isDragging) return;
    const dx = clientX - startX;
    const dy = clientY - startY;

    let newLeft = initialLeft + dx;
    let newTop = initialTop + dy;

    // Viewport bounding
    const maxLeft = Math.max(10, window.innerWidth - winEl.offsetWidth - 10);
    const maxTop = Math.max(52, window.innerHeight - 80);

    newLeft = Math.max(10, Math.min(newLeft, maxLeft));
    newTop = Math.max(52, Math.min(newTop, maxTop));

    winEl.style.left = `${newLeft}px`;
    winEl.style.top = `${newTop}px`;
  }

  function endDrag() {
    isDragging = false;
  }

  handleEl.addEventListener("mousedown", (e) => {
    if (e.target.closest("button") || e.target.closest("input")) return;
    startDrag(e.clientX, e.clientY);

    const onMouseMove = (ev) => moveDrag(ev.clientX, ev.clientY);
    const onMouseUp = () => {
      endDrag();
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    e.preventDefault();
  });

  handleEl.addEventListener("touchstart", (e) => {
    if (e.target.closest("button") || e.target.closest("input")) return;
    const t = e.touches[0];
    startDrag(t.clientX, t.clientY);
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!isDragging) return;
    const t = e.touches[0];
    moveDrag(t.clientX, t.clientY);
  }, { passive: true });

  window.addEventListener("touchend", () => {
    endDrag();
  });

  window.addEventListener("resize", () => {
    if (winEl && isBbDesmosOpen && winEl.style.left) {
      const curLeft = parseInt(winEl.style.left, 10);
      const maxLeft = Math.max(10, window.innerWidth - winEl.offsetWidth - 10);
      if (curLeft > maxLeft) {
        winEl.style.left = `${maxLeft}px`;
      }
    }
  });
}

function openBluebookDesmos() {
  const winEl = document.getElementById("bb-desmos-window");
  const bbBtn = document.getElementById("bb-calc-btn");
  if (!winEl) return;

  // Ensure Desmos instance is ready
  if (typeof Desmos !== "undefined" && !bbDesmosCalculator) {
    const bbContainer = document.getElementById("bb-desmos-calculator-container");
    if (bbContainer) {
      bbDesmosCalculator = Desmos.GraphingCalculator(bbContainer, {
        keypad: true,
        expressions: true,
        settingsMenu: true,
        zoomButtons: true,
        border: false,
        fontSize: 14,
      });

      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          if (bbDesmosCalculator && isBbDesmosOpen) {
            bbDesmosCalculator.resize();
          }
        });
        ro.observe(bbContainer);
      }
    }
  }

  winEl.classList.remove("hidden");
  isBbDesmosOpen = true;

  if (bbBtn) {
    bbBtn.classList.add("bg-slate-900", "text-white", "border-slate-900");
    bbBtn.classList.remove("bg-white", "text-slate-700");
  }

  if (bbDesmosCalculator) {
    setTimeout(() => bbDesmosCalculator.resize(), 50);
    setTimeout(() => bbDesmosCalculator.resize(), 200);
  }
}

function closeBluebookDesmos() {
  const winEl = document.getElementById("bb-desmos-window");
  const bbBtn = document.getElementById("bb-calc-btn");
  if (!winEl) return;

  winEl.classList.add("hidden");
  isBbDesmosOpen = false;

  if (bbBtn) {
    bbBtn.classList.remove("bg-slate-900", "text-white", "border-slate-900");
    bbBtn.classList.add("bg-white", "text-slate-700");
  }
}

function toggleBluebookDesmos() {
  if (isBbDesmosOpen) {
    closeBluebookDesmos();
  } else {
    openBluebookDesmos();
  }
}

function resetBluebookDesmos() {
  if (bbDesmosCalculator) {
    try {
      bbDesmosCalculator.setBlank();
    } catch (e) {
      console.warn("Could not reset Bluebook Desmos:", e);
    }
  }
}

// ============================================================================
// PRACTICE VIEW DOCKED DESMOS CONTROLLER
// ============================================================================

function togglePracticeDesmos() {
  const pane = document.getElementById("desmos-stage-pane");
  if (!pane) return;
  const isCurrentlyHidden = pane.classList.contains("hidden-desmos") || pane.style.display === "none";
  if (isCurrentlyHidden) {
    openPracticeDesmos();
  } else {
    closePracticeDesmos();
  }
}

function openPracticeDesmos() {
  const pane = document.getElementById("desmos-stage-pane");
  const toggleBtn = document.getElementById("toggle-desmos-btn");
  if (!pane) return;

  pane.classList.remove("hidden-desmos");
  isDesmosOpen = true;

  if (toggleBtn) {
    toggleBtn.classList.add("bg-slate-900", "text-white", "border-slate-900");
    toggleBtn.classList.remove("bg-white", "text-slate-800");
  }

  ensurePracticeDesmos();

  if (desmosCalculator) {
    setTimeout(() => desmosCalculator.resize(), 50);
    setTimeout(() => desmosCalculator.resize(), 150);
    setTimeout(() => desmosCalculator.resize(), 300);
  }
}

function closePracticeDesmos() {
  const pane = document.getElementById("desmos-stage-pane");
  const toggleBtn = document.getElementById("toggle-desmos-btn");
  if (!pane) return;

  pane.classList.add("hidden-desmos");
  isDesmosOpen = false;

  if (toggleBtn) {
    toggleBtn.classList.remove("bg-slate-900", "text-white");
    toggleBtn.classList.add("bg-white", "text-slate-800");
  }
}

function resetPracticeDesmos() {
  if (desmosCalculator) {
    try {
      desmosCalculator.setBlank();
    } catch (e) {
      console.warn("Could not reset Practice Desmos:", e);
    }
  }
  for (const k in desmosQuestionCache) {
    delete desmosQuestionCache[k];
  }
}

// ============================================================================
// ROUTING UNIFIED INTERFACES (Seamlessly auto-detects current active view)
// ============================================================================

function toggleDesmos() {
  if (isBluebookActive()) {
    toggleBluebookDesmos();
  } else {
    togglePracticeDesmos();
  }
}

function openDesmos() {
  if (isBluebookActive()) {
    openBluebookDesmos();
  } else {
    openPracticeDesmos();
  }
}

function closeDesmos() {
  if (isBluebookActive()) {
    closeBluebookDesmos();
  } else {
    closePracticeDesmos();
  }
}

function resetDesmos() {
  if (isBluebookActive()) {
    resetBluebookDesmos();
  } else {
    resetPracticeDesmos();
  }
}

function cacheDesmosForQuestion(qid) {
  // Fresh blank calculator per question in practice mode
}

function restoreDesmosForQuestion(qid) {
  // Fresh blank calculator per question in practice mode
}

function loadSavedDesmosState(savedState, expressionsList) {
  const calc = getActiveDesmosCalculator();
  if (!calc) {
    initDesmos();
  }
  const activeCalc = getActiveDesmosCalculator();
  if (!activeCalc) return false;

  try {
    if (savedState && typeof savedState === "object" && Object.keys(savedState).length > 0) {
      activeCalc.setState(savedState);
      openDesmos();
      return true;
    } else if (expressionsList && Array.isArray(expressionsList) && expressionsList.length > 0) {
      activeCalc.setBlank();
      expressionsList.forEach((latex, idx) => {
        if (latex && typeof latex === "string" && latex.trim().length > 0) {
          activeCalc.setExpression({ id: `saved_expr_${idx + 1}`, latex: latex.trim() });
        }
      });
      openDesmos();
      return true;
    }
  } catch (err) {
    console.warn("Could not restore saved Desmos state:", err);
  }
  return false;
}

// Expose globally for other controllers & Bluebook exam
window.initDesmos = initDesmos;
window.isBluebookActive = isBluebookActive;
window.getActiveDesmosCalculator = getActiveDesmosCalculator;
window.toggleDesmos = toggleDesmos;
window.openDesmos = openDesmos;
window.closeDesmos = closeDesmos;
window.resetDesmos = resetDesmos;
window.openBluebookDesmos = openBluebookDesmos;
window.closeBluebookDesmos = closeBluebookDesmos;
window.toggleBluebookDesmos = toggleBluebookDesmos;
window.resetBluebookDesmos = resetBluebookDesmos;
window.togglePracticeDesmos = togglePracticeDesmos;
window.openPracticeDesmos = openPracticeDesmos;
window.closePracticeDesmos = closePracticeDesmos;
window.resetPracticeDesmos = resetPracticeDesmos;
window.loadSavedDesmosState = loadSavedDesmosState;
