'use strict';

/**
 * The desktop clock window.
 *
 * A container like the visualizer widget's: the window is a box the user
 * drags and resizes, and the clock is scaled to fill it. The drag and resize
 * handling below is the visualizer's (src/renderer/renderer.js), unchanged
 * apart from the IPC names, so the two widgets behave the same way.
 */

const stage = document.getElementById('stage');
const fit = document.getElementById('fit');
const face = document.getElementById('face');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');

let settings = null;

/* -------------------------------------------------------------------- paint */

/**
 * Draw the face at its natural size, then scale it to fill the box, leaving a
 * margin for its shadow and glow to fall off into.
 */
function paint() {
  if (!settings) return;
  window.WeyvClock.render(face, { ...settings, clockScale: 1 }, new Date());

  const align = settings.clockAlign || 'left';
  stage.classList.toggle('is-locked', !!settings.clockLocked);
  fit.classList.toggle('is-center', align === 'center');
  fit.classList.toggle('is-right', align === 'right');

  const width = window.innerWidth;
  const height = window.innerHeight;
  const margin = Math.min(width, height) * 0.1;
  const natural = { width: face.offsetWidth || 1, height: face.offsetHeight || 1 };
  const scale = Math.max(0.05, Math.min((width - margin * 2) / natural.width, (height - margin * 2) / natural.height));

  fit.style.padding = margin + 'px';
  face.style.transformOrigin = align === 'right' ? 'right center' : align === 'center' ? 'center' : 'left center';
  face.style.transform = `scale(${scale})`;
}

/** Tick on the second boundary, so seconds never lag the system clock. */
function tick() {
  paint();
  setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

window.addEventListener('resize', paint);

// Kicks heard by the visualizer or the wallpaper, relayed by the main process.
window.pulse.onBeat((strength) => {
  if (settings?.clockBeat) window.WeyvClock.pulse(face, strength);
});

/* ----------------------------------------------------------------- controls */

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !settings) return;
  if (button.dataset.action === 'settings') window.pulse.openDashboard('clock');
  if (button.dataset.action === 'lock') window.pulse.setSettings({ clockLocked: true });
  if (button.dataset.action === 'hide') window.pulse.setSettings({ clockEnabled: false });
});

// Double-click opens the clock's settings.
stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('button') || !settings || settings.clockLocked) return;
  window.pulse.openDashboard('clock');
});

/* --------------------------------------------------------------------- drag */

let dragging = false;
let pendingPoint = null;
let dragFrame = 0;

function flushDrag() {
  dragFrame = 0;
  if (dragging && pendingPoint) window.pulse.clockDragMove(pendingPoint);
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button')) return;
  if (settings?.clockLocked) return;
  dragging = true;
  pendingPoint = null;
  stage.classList.add('is-dragging');
  stage.setPointerCapture(event.pointerId);
  window.pulse.clockDragStart({ x: event.screenX, y: event.screenY });
});

stage.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  pendingPoint = { x: event.screenX, y: event.screenY };
  // Coalesce to one IPC message per frame; pointermove can fire far faster.
  if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
});

function endDrag(event) {
  if (!dragging) return;
  dragging = false;
  stage.classList.remove('is-dragging');
  if (event?.pointerId !== undefined && stage.hasPointerCapture(event.pointerId)) {
    stage.releasePointerCapture(event.pointerId);
  }
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  if (pendingPoint) window.pulse.clockDragMove(pendingPoint);
  window.pulse.clockDragEnd();
}

stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', () => endDrag());

/* ------------------------------------------------------------------- resize */

/**
 * Drag the corner grip to resize. The window is not natively resizable, so
 * the main process applies the new bounds.
 */
let resizing = null;
let resizeFrame = 0;

function flushResize() {
  resizeFrame = 0;
  if (resizing && resizing.pending) window.pulse.clockResize(resizing.pending);
}

grip.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
  if (event.button !== 0 || settings?.clockLocked) return;
  resizing = {
    mouseX: event.screenX,
    mouseY: event.screenY,
    width: window.innerWidth,
    height: window.innerHeight,
    pending: null,
  };
  grip.setPointerCapture(event.pointerId);
});

grip.addEventListener('pointermove', (event) => {
  if (!resizing) return;
  resizing.pending = {
    width: resizing.width + (event.screenX - resizing.mouseX),
    height: resizing.height + (event.screenY - resizing.mouseY),
  };
  if (!resizeFrame) resizeFrame = requestAnimationFrame(flushResize);
});

function endResize(event) {
  if (!resizing) return;
  if (resizing.pending) window.pulse.clockResize(resizing.pending);
  resizing = null;
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
  }
  if (event && grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
}

grip.addEventListener('pointerup', endResize);
grip.addEventListener('pointercancel', endResize);

/* ------------------------------------------------------------------ startup */

window.pulse.onSettingsChanged((next) => {
  settings = next;
  paint();
});

window.pulse.getSettings().then((initial) => {
  settings = initial;
  document.fonts.ready.then(paint);
  tick();
});
