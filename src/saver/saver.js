'use strict';

/**
 * The screen saver.
 *
 * Same audio engine, same drawing routines and same themes as the widget, laid
 * out for a whole display: cover art as room light, a clock, and the track in
 * full size. Any real input dismisses it.
 */

const { themeById, saverThemeFor, SCENES } = window.PulsePresets;
const { AudioEngine, BAND_COUNT } = window.PulseAudio;
const visualizers = window.PulseVisualizers;
const scenes = window.PulseScenes;

const canvas = document.getElementById('canvas');
const artfield = document.getElementById('artfield');
const track = document.getElementById('track');
const trackArt = document.getElementById('trackArt');
const trackTitle = document.getElementById('trackTitle');
const trackArtist = document.getElementById('trackArtist');
const trackSource = document.getElementById('trackSource');
const clock = document.getElementById('clock');
const clockTime = document.getElementById('clockTime');
const clockDate = document.getElementById('clockDate');
const hint = document.getElementById('hint');

const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
const engine = new AudioEngine();

let settings = null;
let theme = themeById('nebula');
let nowPlaying = { playing: false };
let audioReady = false;
let leaving = false;

const displayBands = new Float32Array(BAND_COUNT);
const displayPeaks = new Float32Array(BAND_COUNT);
const displayWave = new Float32Array(256);
let idleMix = 1;

const frame = {
  ctx,
  width: 0,
  height: 0,
  bands: displayBands,
  peaks: displayPeaks,
  wave: displayWave,
  level: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  beat: 0,
  time: 0,
  theme,
  glow: true,
  density: 1,
};

/* ------------------------------------------------------------------ canvas */

// Room for the clock above and the track below.
const TOP_INSET = 0.2;
const BOTTOM_INSET = 0.24;

let viewport = { width: 0, height: 0 };

function resize() {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  viewport = { width: window.innerWidth, height: window.innerHeight };
  canvas.width = Math.round(viewport.width * dpr);
  canvas.height = Math.round(viewport.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener('resize', resize);
resize();

/* -------------------------------------------------------------------- loop */


// Dev-only frame timing: the saver covers far more pixels than the widget,
// so it is the one place where the drawing cost actually matters.
let frames = 0;
let lastReport = 0;

function reportFps(time) {
  frames++;
  if (!lastReport) lastReport = time;
  if (time - lastReport < 2000) return;
  const fps = (frames * 1000) / (time - lastReport);
  console.log(
    `fps ${fps.toFixed(1)} · ${canvas.width}x${canvas.height} · ${saverStyle()} · ` +
      `${audioReady ? engine.status.message : 'no audio'}`,
  );
  frames = 0;
  lastReport = time;
}

// Animation constants are written per 60fps frame; this rescales them to how
// long the frame actually took, so motion looks identical on a small widget
// at 70fps and a full-screen saver at 45.
let lastFrameAt = 0;

function frameStep(time) {
  const dt = lastFrameAt ? Math.min(50, Math.max(4, time - lastFrameAt)) : 16.667;
  lastFrameAt = time;
  return dt / 16.667;
}
// A full screen costs far more to paint than a widget, so the saver honours
// the same frame-rate setting.
let lastDrawAt = 0;

function shouldDraw(time) {
  if (!settings) return false;
  const target = settings.frameRate > 0 ? settings.frameRate : 1000;
  const rate = idleMix > 0.85 ? Math.min(target, 24) : target;
  if (time - lastDrawAt < 1000 / rate - 1) return false;
  lastDrawAt = time;
  return true;
}

function render(time) {
  requestAnimationFrame(render);
  if (!viewport.width || !shouldDraw(time)) return;

  if (window.pulse.isDev) reportFps(time);

  if (audioReady) engine.update();
  const idle = !audioReady || engine.silent;
  idleMix += ((idle ? 1 : 0) - idleMix) * (1 - Math.pow(1 - 0.045, frameStep(time)));

  const live = 1 - idleMix;
  visualizers.fillAmbient(displayBands, displayPeaks, displayWave, time);
  if (audioReady && live > 0) {
    for (let i = 0; i < BAND_COUNT; i++) {
      displayBands[i] = displayBands[i] * idleMix + engine.bands[i] * live;
      displayPeaks[i] = displayPeaks[i] * idleMix + engine.peaks[i] * live;
    }
    for (let i = 0; i < displayWave.length; i++) {
      displayWave[i] = displayWave[i] * idleMix + engine.wave[i] * live;
    }
  }

  frame.level = engine.level * live + 0.12 * idleMix;
  frame.bass = engine.bass * live + 0.1 * idleMix;
  frame.mid = engine.mid * live + 0.08 * idleMix;
  frame.treble = engine.treble * live + 0.06 * idleMix;
  frame.beat = engine.beat * live;
  frame.time = time;
  frame.theme = theme;
  frame.glow = settings.glow;
  frame.density = settings.density;

  const style = saverStyle();

  // Scenes are built for the whole display and clear (or fade) it themselves.
  if (scenes[style]) {
    frame.width = viewport.width;
    frame.height = viewport.height;
    scenes[style](frame);
    return;
  }

  // Draw into the middle band of the screen, between clock and track.
  const top = viewport.height * TOP_INSET;
  frame.width = viewport.width;
  frame.height = viewport.height * (1 - TOP_INSET - BOTTOM_INSET);

  ctx.clearRect(0, 0, viewport.width, viewport.height);
  ctx.save();
  ctx.translate(0, top);
  (visualizers[style] || visualizers.bars)(frame);
  ctx.restore();
}

function saverStyle() {
  if (!settings) return 'bars';
  if (settings.saverStyle === 'follow') return settings.style;
  if (settings.saverStyle === 'shuffle') return shuffled;
  return settings.saverStyle;
}

/* ----------------------------------------------------------------- shuffle */

// Long enough to settle into a scene, short enough to see a few in one break.
const SHUFFLE_MS = 90 * 1000;
const SWAP_FADE_MS = 700;

let shuffled = pickScene(null);

function pickScene(current) {
  const pool = SCENES.map((s) => s.id).filter((id) => id !== current);
  return pool[Math.floor(Math.random() * pool.length)];
}

// Dip the canvas out, swap while it is dark, bring it back: a hard cut from
// one scene to another is jarring on a screen nobody is touching.
setInterval(() => {
  if (!settings || settings.saverStyle !== 'shuffle') return;
  canvas.classList.add('is-swapping');
  setTimeout(() => {
    shuffled = pickScene(shuffled);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    canvas.classList.remove('is-swapping');
  }, SWAP_FADE_MS);
}, SHUFFLE_MS);

requestAnimationFrame(render);

/* ---------------------------------------------------------------- contents */

function applySettings(next) {
  settings = next;
  theme = saverThemeFor(next);
  document.documentElement.style.setProperty('--saver-background', next.saverBackground || '#000000');
  engine.setSensitivity(next.sensitivity);
  engine.setSmoothing(next.smoothing);
  clock.hidden = !next.saverClock;
  applyNowPlaying();
}

function applyNowPlaying() {
  if (!settings) return;

  const art = nowPlaying.playing ? nowPlaying.art : '';
  track.classList.toggle('is-visible', !!nowPlaying.playing);
  trackArt.toggleAttribute('hidden', !art);
  if (art && trackArt.src !== art) trackArt.src = art;

  artfield.classList.toggle('is-visible', !!(settings.artBackdrop && art));
  artfield.style.backgroundImage = art && settings.artBackdrop ? `url("${art}")` : '';

  if (!nowPlaying.playing) return;
  trackTitle.textContent = nowPlaying.title || '';
  trackArtist.textContent = nowPlaying.artist || nowPlaying.album || '';
  trackSource.textContent = nowPlaying.app || '';
}

function tickClock() {
  const now = new Date();
  clockTime.textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  clockDate.textContent = now.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

tickClock();
setInterval(tickClock, 1000 * 15);

/* --------------------------------------------------------------- dismissal */

/**
 * Windows delivers a flurry of stray input as the saver appears, and a resting
 * mouse still jitters a pixel or two, so ignore the first moment and require
 * real movement.
 */
const GRACE_MS = 1200;
const MOVE_THRESHOLD = 12;

const startedAt = performance.now();
let origin = null;

function dismiss() {
  if (leaving) return;
  leaving = true;
  document.body.classList.add('is-leaving');
  setTimeout(() => window.pulse.exitScreenSaver(), 200);
}

function onMove(event) {
  if (performance.now() - startedAt < GRACE_MS) return;
  if (!origin) {
    origin = { x: event.screenX, y: event.screenY };
    return;
  }
  const moved = Math.hypot(event.screenX - origin.x, event.screenY - origin.y);
  if (moved > MOVE_THRESHOLD) dismiss();
}

window.addEventListener('mousemove', onMove);
window.addEventListener('wheel', () => {
  if (performance.now() - startedAt > GRACE_MS) dismiss();
});
for (const name of ['mousedown', 'keydown', 'touchstart']) {
  window.addEventListener(name, () => {
    if (performance.now() - startedAt > 400) dismiss();
  });
}

/* ----------------------------------------------------------------- startup */

window.pulse.onSettingsChanged(applySettings);
window.pulse.onNowPlaying((state) => {
  nowPlaying = state || { playing: false };
  applyNowPlaying();
});

(async () => {
  applySettings(await window.pulse.getSettings());
  document.body.classList.add('is-ready');
  setTimeout(() => hint.classList.add('is-faded'), 4000);

  nowPlaying = (await window.pulse.watchNowPlaying()) || { playing: false };
  applyNowPlaying();

  const status = await engine.start(settings.source);
  audioReady = status.ok;
  engine.setSensitivity(settings.sensitivity);
  engine.setSmoothing(settings.smoothing);
})();
