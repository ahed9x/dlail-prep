/**
 * Passage Text Highlighter & Notes Engine
 * =======================================
 * Allows highlighting text in reading passages with floating color controls and persistent notes.
 */

let activeQuestionId = null;

function initHighlighter() {
  document.addEventListener("selectionchange", handleTextSelection);

  // Close floating popover when clicking elsewhere
  document.addEventListener("mousedown", (e) => {
    const popover = document.getElementById("highlight-popover");
    if (popover && !popover.contains(e.target) && !e.target.closest("#passage-container") && !e.target.closest("#question-workspace-layout")) {
      popover.classList.add("hidden");
    }
  });
}

function handleTextSelection() {
  const selection = window.getSelection();
  const popover = document.getElementById("highlight-popover");
  if (!popover) return;

  if (!selection || selection.isCollapsed || !selection.toString().trim()) {
    return;
  }

  const range = selection.getRangeAt(0);
  const container = document.getElementById("passage-container") || document.querySelector(".reading-passage-pane") || document.getElementById("question-workspace-layout");

  // Only trigger if selection is inside reading passage/stimulus
  if (!container || !container.contains(range.commonAncestorContainer)) {
    return;
  }

  const rect = range.getBoundingClientRect();
  popover.style.left = `${Math.max(10, rect.left + rect.width / 2 - 80)}px`;
  popover.style.top = `${Math.max(10, rect.top - 48 + window.scrollY)}px`;
  popover.classList.remove("hidden");
}

function applyHighlight(color) {
  const selection = window.getSelection();
  const popover = document.getElementById("highlight-popover");
  if (!selection || selection.isCollapsed) return;

  const range = selection.getRangeAt(0);
  const span = document.createElement("mark");
  span.className = `sat-highlight highlight-${color} rounded px-0.5`;
  span.textContent = selection.toString();

  range.deleteContents();
  range.insertNode(span);

  selection.removeAllRanges();
  if (popover) popover.classList.add("hidden");

  saveCurrentAnnotations();
}

function removeHighlight() {
  const selection = window.getSelection();
  const popover = document.getElementById("highlight-popover");
  if (!selection || selection.isCollapsed) return;

  const node = selection.anchorNode.parentElement;
  if (node && node.tagName === "MARK") {
    const parent = node.parentNode;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
  }

  if (popover) popover.classList.add("hidden");
  saveCurrentAnnotations();
}

async function saveCurrentAnnotations() {
  if (!state.currentQuestion) return;
  const qid = state.currentQuestion.id;
  const notesText = document.getElementById("passage-notes-textarea")?.value || "";

  // Extract highlights
  const highlights = [];
  document.querySelectorAll(".sat-highlight").forEach((el, idx) => {
    highlights.push({
      text: el.textContent,
      className: el.className,
    });
  });

  try {
    await fetch(`/api/questions/${qid}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ highlights, notes_text: notesText }),
    });
  } catch (e) {
    console.warn("Failed to autosave notes:", e);
  }
}

async function loadQuestionAnnotations(qid) {
  activeQuestionId = qid;
  const notesArea = document.getElementById("passage-notes-textarea");
  const notesBtn = document.getElementById("toggle-notes-btn");
  if (notesArea) notesArea.value = "";

  try {
    const res = await fetch(`/api/questions/${qid}/notes`);
    const data = await res.json();
    if (notesArea && data.notes_text) {
      notesArea.value = data.notes_text;
    }
    if (notesBtn) {
      if (data.notes_text && data.notes_text.trim().length > 0) {
        notesBtn.classList.add("bg-amber-50", "text-amber-800", "border-amber-400");
      } else {
        notesBtn.classList.remove("bg-amber-50", "text-amber-800", "border-amber-400");
      }
    }
  } catch (e) {}
}
