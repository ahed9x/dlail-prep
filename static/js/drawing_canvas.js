/**
 * Scratchpad & Canvas Drawing Overlay (Production High-Precision Engine)
 * =====================================================================
 * Supports mouse, touch, Apple Pencil / stylus using PointerEvents.
 * Smooth continuous Bézier/line strokes, dot-grid background, eraser, and color picking.
 */

let canvas = null;
let ctx = null;
let isDrawing = false;
let currentTool = "pen"; // 'pen' or 'eraser'
let currentColor = "#0f172a";
let penWidth = 2.5;
let eraserWidth = 26;
let lastX = 0;
let lastY = 0;

function initDrawingCanvas() {
  canvas = document.getElementById("scratchpad-canvas");
  if (!canvas) return;

  ctx = canvas.getContext("2d");

  // Use PointerEvents for unified, ultra-reliable mouse, stylus, and touch input
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("pointerleave", onPointerUp);

  // Prevent touch screen gestures from scrolling while drawing
  canvas.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  window.addEventListener("resize", () => {
    const container = document.getElementById("scratchpad-container");
    if (container && !container.classList.contains("hidden")) {
      resizeCanvas(true);
    }
  });
}

function resizeCanvas(preserveContent = false) {
  if (!canvas) return;
  const container = document.getElementById("scratchpad-container");
  if (!container || container.classList.contains("hidden")) return;

  let temp = null;
  if (preserveContent && canvas.width > 0 && canvas.height > 0) {
    temp = document.createElement("canvas");
    temp.width = canvas.width;
    temp.height = canvas.height;
    const tempCtx = temp.getContext("2d");
    tempCtx.drawImage(canvas, 0, 0);
  }

  const rect = canvas.getBoundingClientRect();
  const width = Math.floor(rect.width || container.clientWidth || 700);
  const height = Math.floor(rect.height || container.clientHeight || 360);

  if (width <= 0 || height <= 0) return;

  canvas.width = width;
  canvas.height = height;

  if (ctx) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (temp) {
      ctx.drawImage(temp, 0, 0);
    }
  }
}

function getPointerCoords(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

function onPointerDown(e) {
  if (!canvas || !ctx) return;
  isDrawing = true;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (_) {}

  const pos = getPointerCoords(e);
  lastX = pos.x;
  lastY = pos.y;

  // Single click dot
  if (currentTool === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, eraserWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = currentColor;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, penWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function onPointerMove(e) {
  if (!isDrawing || !ctx) return;
  const pos = getPointerCoords(e);

  if (currentTool === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineWidth = eraserWidth;
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = currentColor;
    ctx.lineWidth = penWidth;
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  }

  lastX = pos.x;
  lastY = pos.y;
}

function onPointerUp(e) {
  if (!isDrawing) return;
  isDrawing = false;
  try {
    canvas.releasePointerCapture(e.pointerId);
  } catch (_) {}
}

function clearCanvas() {
  if (ctx && canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

function setDrawingTool(tool, color = "#0f172a") {
  currentTool = tool;
  currentColor = color;
  const penBtn = document.getElementById("canvas-pen-btn");
  const eraserBtn = document.getElementById("canvas-eraser-btn");

  if (tool === "pen") {
    penBtn?.classList.add("bg-rose-50", "text-rose-600", "border-rose-400");
    eraserBtn?.classList.remove("bg-rose-50", "text-rose-600", "border-rose-400");
  } else {
    eraserBtn?.classList.add("bg-rose-50", "text-rose-600", "border-rose-400");
    penBtn?.classList.remove("bg-rose-50", "text-rose-600", "border-rose-400");
  }
}

function toggleCanvas() {
  const container = document.getElementById("scratchpad-container");
  const toggleBtn = document.getElementById("toggle-scratchpad-btn");
  if (!container) return;

  const isHidden = container.classList.toggle("hidden");
  if (!isHidden) {
    requestAnimationFrame(() => {
      resizeCanvas(false);
    });
    toggleBtn?.classList.add("bg-rose-100", "text-rose-900", "border-rose-400");
  } else {
    toggleBtn?.classList.remove("bg-rose-100", "text-rose-900", "border-rose-400");
  }
}
