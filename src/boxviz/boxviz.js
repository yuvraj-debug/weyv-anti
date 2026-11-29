'use strict';

/**
 * One page for every box visualizer: Orb, Vinyl and Waterfall. Which one is
 * in the URL (?kind=orb), and it is also the settings prefix (orbEnabled,
 * orbLocked, …) and the box-widget.js IPC prefix. It handles like the lyrics
 * box: drag anywhere to move, the corner grip to resize, double-click for
 * its settings.
 */

const kind = new URLSearchParams(location.search).get('kind');
const key = (name) => kind + name;

// The setting the "next look" button cycles, and its choices.
const LOOKS = {
  orb: ['orbMode', window.PulsePresets.ORB_MODES],
  vinyl: ['vinylRecord', window.PulsePresets.VINYL_RECORDS],
  waterfall: ['waterfallStyle', window.PulsePresets.WATERFALL_STYLES],
  scope: ['scopeMode', window.PulsePresets.SCOPE_MODES],
  particles: ['particlesMode', window.PulsePresets.PARTICLE_MODES],
  terrain: ['terrainStyle', window.PulsePresets.TERRAIN_STYLES],
  meters: ['metersStyle', window.PulsePresets.METER_STYLES],
  snow: ['snowStyle', window.PulsePresets.SNOW_STYLES],
};

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');

const scene = window.WeyvBoxViz.create(kind);

const live = window.WeyvLive.start({
  canvas,
  draw(frame, api) {
    const s = api.settings();
    frame.theme = api.themeFor(s[key('ColorMode')], s[key('Colors')]);
    frame.track = api.nowPlaying();
    scene.draw(frame.ctx, frame, s, frame.theme, api.artImage());
  },
  // Smooth between songs too: the record winds down to a stop, the orb keeps turning.
  idleRate: 30,
  onSettings(next) {
    stage.classList.toggle('is-locked', !!next[key('Locked')]);
  },
});

const locked = () => !!live.settings()?.[key('Locked')];

/* ---------------------------------------------------------------- controls */

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  const settings = live.settings();
  if (!button || !settings) return;
  const action = button.dataset.action;
  if (action === 'mode') {
    const [setting, entries] = LOOKS[kind];
    const index = entries.findIndex((entry) => entry.id === settings[setting]);
    window.pulse.setSettings({ [setting]: entries[(index + 1) % entries.length].id });
  }
  if (action === 'settings') window.pulse.openDashboard(kind);
  if (action === 'lock') window.pulse.setSettings({ [key('Locked')]: true });
  if (action === 'hide') window.pulse.setSettings({ [key('Enabled')]: false });
});

stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('button') || locked()) return;
  window.pulse.openDashboard(kind);
});

/* ------------------------------------------------- click to play or pause */

// The record is also a button: a click on it (not a drag, not a double-click)
// plays or pauses whatever is playing. It works on a locked record too.
if (kind === 'vinyl') {
  const DRAG_SLOP = 4;        // px the mouse may wander and still count as a click
  const DOUBLE_CLICK_MS = 260; // wait this long, in case it is a double-click for settings
  let press = null;
  let toggleTimer = null;

  stage.addEventListener('pointerdown', (event) => {
    press = event.button === 0 && !event.target.closest('button') ? { x: event.screenX, y: event.screenY } : null;
  });

  stage.addEventListener('pointerup', (event) => {
    const start = press;
    press = null;
    if (!start || live.settings()?.vinylClick === false) return;
    if (Math.hypot(event.screenX - start.x, event.screenY - start.y) > DRAG_SLOP) return;
    // The second click of a double-click.
    if (toggleTimer) return;
    toggleTimer = setTimeout(() => {
      toggleTimer = null;
      window.pulse.mediaCommand('play-pause');
    }, DOUBLE_CLICK_MS);
  });

  stage.addEventListener('dblclick', () => {
    clearTimeout(toggleTimer);
    toggleTimer = null;
  });
}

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
