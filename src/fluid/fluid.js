'use strict';

/**
 * The fluid widget: a box of liquid, smoke or particles (scene.js) that the
 * music stirs and the mouse plays with. It handles like the lyrics box,
 * except that the box itself is the toy: moving the mouse over it stirs, and
 * moving is done from the move button in the hover controls instead.
 */

const { FLUID_MODES } = window.PulsePresets;

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');

const scene = window.WeyvFluidScene.create();

const live = window.WeyvLive.start({
  canvas,
  draw(frame, api) {
    const s = api.settings();
    frame.theme = api.themeFor(s.fluidColorMode, s.fluidColors);
    scene.draw(frame.ctx, frame, s, frame.theme);
  },
  // Fluid has to keep moving after the music stops, so idle stays smooth.
  idleRate: 40,
  onSettings(next) {
    stage.classList.toggle('is-locked', !!next.fluidLocked);
  },
});

/* ------------------------------------------------------------------- stir */

let last = null;

stage.addEventListener('pointermove', (event) => {
  const settings = live.settings();
  if (!settings || !settings.fluidMouse || dragging) {
    last = null;
    return;
  }
  const point = { x: event.offsetX, y: event.offsetY };
  if (last) scene.stir(point.x, point.y, point.x - last.x, point.y - last.y, (event.buttons & 1) === 1);
  last = point;
});

stage.addEventListener('pointerleave', () => {
  last = null;
});

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button')) return;
  stage.setPointerCapture(event.pointerId);
});

/* ---------------------------------------------------------------- controls */

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  const settings = live.settings();
  if (!button || !settings) return;
  const action = button.dataset.action;
  if (action === 'mode') {
    const index = FLUID_MODES.findIndex((mode) => mode.id === settings.fluidMode);
    window.pulse.setSettings({ fluidMode: FLUID_MODES[(index + 1) % FLUID_MODES.length].id });
  }
  if (action === 'settings') window.pulse.openDashboard('fluid');
  if (action === 'lock') window.pulse.setSettings({ fluidLocked: true });
  if (action === 'hide') window.pulse.setSettings({ fluidEnabled: false });
});

stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('button') || live.settings()?.fluidLocked) return;
  window.pulse.openDashboard('fluid');
});

/* -------------------------------------------------------------------- move */

const mover = controls.querySelector('[data-action="move"]');
let dragging = false;
let pendingPoint = null;
let dragFrame = 0;

function flushDrag() {
  dragFrame = 0;
  if (dragging && pendingPoint) window.pulse.boxDragMove('fluid', pendingPoint);
}

mover.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || live.settings()?.fluidLocked) return;
  event.stopPropagation();
  dragging = true;
  pendingPoint = null;
  stage.classList.add('is-dragging');
  mover.setPointerCapture(event.pointerId);
  window.pulse.boxDragStart('fluid', { x: event.screenX, y: event.screenY });
});

mover.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  pendingPoint = { x: event.screenX, y: event.screenY };
  if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
});

function endDrag(event) {
  if (!dragging) return;
  dragging = false;
  stage.classList.remove('is-dragging');
  if (event?.pointerId !== undefined && mover.hasPointerCapture(event.pointerId)) mover.releasePointerCapture(event.pointerId);
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  if (pendingPoint) window.pulse.boxDragMove('fluid', pendingPoint);
  window.pulse.boxDragEnd('fluid');
}

mover.addEventListener('pointerup', endDrag);
mover.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', () => endDrag());

/* ------------------------------------------------------------------ resize */

let resizing = null;
let resizeFrame = 0;

function flushResize() {
  resizeFrame = 0;
  if (resizing && resizing.pending) window.pulse.boxResize('fluid', resizing.pending);
}

grip.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
  if (event.button !== 0 || live.settings()?.fluidLocked) return;
  resizing = { mouseX: event.screenX, mouseY: event.screenY, width: window.innerWidth, height: window.innerHeight, pending: null };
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
  if (resizing.pending) window.pulse.boxResize('fluid', resizing.pending);
  resizing = null;
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
  }
  if (event && grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
}

grip.addEventListener('pointerup', endResize);
grip.addEventListener('pointercancel', endResize);
