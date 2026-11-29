'use strict';

/**
 * One page for every information widget: Now playing, Listening stats,
 * Calendar, Weather and the System monitor. Which one is in the URL (?kind=player), and it is
 * also the settings prefix and the box-widget.js IPC prefix. The card itself
 * is DOM (cards.js); the canvas behind it only paints the glow that follows
 * the beat. It handles like the other boxes: drag anywhere to move, the
 * corner grip to resize, double-click for its settings.
 */

const kind = new URLSearchParams(location.search).get('kind');
const key = (name) => kind + name;

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const host = document.getElementById('card');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');
const { rgba } = window.PulseVisualizers.helpers;

host.classList.add(`icard--${kind}`);
const card = window.WeyvInfoCards.create(kind, host);
let themeKey = '';

const live = window.WeyvLive.start({
  canvas,
  frameRate: () => 30,
  idleRate: 10,
  draw(frame, api) {
    const s = api.settings();
    const { ctx, width: w, height: h } = frame;
    ctx.clearRect(0, 0, w, h);
    const theme = api.themeFor('widget');
    const signature = theme.stops.join() + theme.glow;
    if (signature !== themeKey) {
      themeKey = signature;
      stage.style.setProperty('--accent', theme.stops[Math.min(1, theme.stops.length - 1)]);
      stage.style.setProperty('--accent-2', theme.stops[theme.stops.length - 1]);
      stage.style.setProperty('--glow', theme.glow);
    }
    const pulse = s[key('Pulse')] !== false;
    const beat = pulse ? Math.min(1, frame.beat * 0.8 + frame.bass * 0.35) : 0;
    stage.style.setProperty('--beat', beat.toFixed(3));
    card.tick?.(frame.time);
    if (!pulse || w < 2) return;
    // A soft light behind the card that swells on the kick. An ellipse the
    // shape of the box, gone by the time it reaches the edges, so the box
    // never shows.
    const strength = Math.min(0.55, 0.06 + beat * 0.32 + frame.level * 0.08);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(w / 2, h / 2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, rgba(theme.glow, strength));
    g.addColorStop(0.5, rgba(theme.glow, strength * 0.45));
    g.addColorStop(1, rgba(theme.glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  },
  onSettings(next) {
    stage.classList.toggle('is-locked', !!next[key('Locked')]);
    host.classList.toggle('is-glass', next[key('Style')] === 'glass');
    host.classList.toggle('is-tilted', !!next[key('Tilt')]);
    host.classList.toggle('is-tilt-right', next[key('TiltSide')] === 'right');
    card.settings?.(next);
  },
  onNowPlaying(state) {
    card.nowPlaying?.(state);
  },
});

if (kind === 'player') {
  window.pulse.getTimeline().then((t) => card.timeline(t));
  window.pulse.onTimeline((t) => card.timeline(t));
}
if (kind === 'stats') {
  window.pulse.getStats().then((v) => card.stats(v));
  window.pulse.onStats((v) => card.stats(v));
}
if (kind === 'weather') {
  window.pulse.getWeather(false).then((v) => card.weather(v));
  window.pulse.onWeather((v) => card.weather(v));
}
if (kind === 'monitor') {
  window.pulse.getMonitor().then((v) => card.monitor(v));
  window.pulse.onMonitor((v) => card.monitor(v));
}

const locked = () => !!live.settings()?.[key('Locked')];

/* ---------------------------------------------------------------- controls */

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !live.settings()) return;
  const action = button.dataset.action;
  if (action === 'settings') window.pulse.openDashboard(kind);
  if (action === 'lock') window.pulse.setSettings({ [key('Locked')]: true });
  if (action === 'hide') window.pulse.setSettings({ [key('Enabled')]: false });
});

stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('button') || locked()) return;
  window.pulse.openDashboard(kind);
});

/* -------------------------------------------------------------------- move */

let dragging = false;
let pendingPoint = null;
let dragFrame = 0;

function flushDrag() {
  dragFrame = 0;
  if (dragging && pendingPoint) window.pulse.boxDragMove(kind, pendingPoint);
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button') || locked()) return;
  dragging = true;
  pendingPoint = null;
  stage.classList.add('is-dragging');
  stage.setPointerCapture(event.pointerId);
  window.pulse.boxDragStart(kind, { x: event.screenX, y: event.screenY });
});

stage.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  pendingPoint = { x: event.screenX, y: event.screenY };
  if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
});

function endDrag(event) {
  if (!dragging) return;
  dragging = false;
  stage.classList.remove('is-dragging');
  if (event?.pointerId !== undefined && stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  if (pendingPoint) window.pulse.boxDragMove(kind, pendingPoint);
  window.pulse.boxDragEnd(kind);
}

stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', () => endDrag());

/* ------------------------------------------------------------------ resize */

let resizing = null;
let resizeFrame = 0;

function flushResize() {
  resizeFrame = 0;
  if (resizing && resizing.pending) window.pulse.boxResize(kind, resizing.pending);
}

grip.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
  if (event.button !== 0 || locked()) return;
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
  if (resizing.pending) window.pulse.boxResize(kind, resizing.pending);
  resizing = null;
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
  }
  if (event && grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
}

grip.addEventListener('pointerup', endResize);
grip.addEventListener('pointercancel', endResize);
