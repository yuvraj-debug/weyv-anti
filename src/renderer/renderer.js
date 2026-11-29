'use strict';

/**
 * Glue: owns the animation loop, the widget chrome, and the drag interaction.
 * Audio analysis lives in audio.js and painting lives in visualizers.js.
 */

const { STYLES, THEMES, themeById, trackStyleById } = window.PulsePresets;
const { AudioEngine, listInputs, cleanLabel, BAND_COUNT } = window.PulseAudio;
const visualizers = window.PulseVisualizers;

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const artfield = document.getElementById('artfield');
const track = document.getElementById('track');
const trackArt = document.getElementById('trackArt');
const trackTitle = document.getElementById('trackTitle');
const trackArtist = document.getElementById('trackArtist');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');
const toast = document.getElementById('toast');

const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
const engine = new AudioEngine();

let settings = null;
let theme = themeById('nebula');

// Scratch buffers reused every frame so the loop allocates nothing.
const displayBands = new Float32Array(BAND_COUNT);
const displayPeaks = new Float32Array(BAND_COUNT);
const displayWave = new Float32Array(256);

let idleMix = 1;
let audioReady = false;
let restartToken = 0;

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

/* ------------------------------------------------------------------- canvas */

let stageHeight = 0;
let trackInset = 0;
let isOnBattery = false;

function updatePowerMode() {
  const isPowerSaving = isOnBattery || !!settings?.performanceMode;
  window.PulseVisualizers?.setLowPowerMode(isPowerSaving);
  resizeCanvas();
}

window.pulse.isBattery?.().then((bat) => {
  isOnBattery = !!bat;
  updatePowerMode();
});

window.pulse.onBattery?.((bat) => {
  isOnBattery = !!bat;
  updatePowerMode();
});

function resizeCanvas() {
  const isPowerSaving = isOnBattery || !!settings?.performanceMode;
  const maxDpr = isPowerSaving ? 1.5 : 2.5;
  const dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
  const rect = stage.getBoundingClientRect();
  frame.width = rect.width;
  stageHeight = rect.height;
  frame.height = rect.height;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

new ResizeObserver(resizeCanvas).observe(stage);

/* -------------------------------------------------------------- idle motion */


/* ---------------------------------------------------------------- main loop */

// Animation constants are written per 60fps frame; this rescales them to how
// long the frame actually took, so motion looks identical on a small widget
// at 70fps and a full-screen saver at 45.
let lastFrameAt = 0;

function frameStep(time) {
  const dt = lastFrameAt ? Math.min(50, Math.max(4, time - lastFrameAt)) : 16.667;
  lastFrameAt = time;
  return dt / 16.667;
}
let fpsFrames = 0;
let fpsAt = 0;
let paused = false;
// While a game is being played: stop drawing, or draw slowly (main/gaming.js).
let gaming = { pause: false, slow: false };
let lastDrawAt = 0;

/**
 * Drawing a transparent window is far more expensive than the maths behind
 * it, so the loop decides whether this frame is worth painting at all: not
 * while the widget is buried under other windows, and no faster than the
 * configured rate. Idle music gets a slower rate still, since the ambient
 * animation drifts too slowly to notice.
 */
function shouldDraw(time) {
  if (paused || gaming.pause || !settings) return false;
  let target = settings.frameRate > 0 ? settings.frameRate : 60;
  // Performance mode: 15 a second while a game is being played.
  if (gaming.slow) target = Math.min(target, 15);
  const isPowerSaving = isOnBattery || !!settings?.performanceMode;
  const idleCap = isPowerSaving ? 16 : 22;
  const rate = idleMix > 0.85 ? Math.min(target, idleCap) : target;
  if (time - lastDrawAt < 1000 / rate - 1) return false;
  lastDrawAt = time;
  return true;
}

function render(time) {
  requestAnimationFrame(render);
  if (frame.width === 0 || !shouldDraw(time)) return;
  if (window.pulse.isDev) {
    fpsFrames++;
    if (!fpsAt) fpsAt = time;
    if (time - fpsAt >= 2000) {
      console.log(`fps ${((fpsFrames * 1000) / (time - fpsAt)).toFixed(1)} · ${canvas.width}x${canvas.height}`);
      fpsFrames = 0;
      fpsAt = time;
    }
  }


  if (audioReady) engine.update();

  const idle = !audioReady || engine.silent;
  // Ease between live and ambient so transitions are never abrupt.
  idleMix += ((idle ? 1 : 0) - idleMix) * (1 - Math.pow(1 - 0.045, frameStep(time)));

  if (idleMix > 0.002) {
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
  } else {
    displayBands.set(engine.bands);
    displayPeaks.set(engine.peaks);
    displayWave.set(engine.wave);
  }

  const live = 1 - idleMix;
  frame.level = engine.level * live + 0.12 * idleMix;
  frame.bass = engine.bass * live + 0.10 * idleMix;
  frame.mid = engine.mid * live + 0.08 * idleMix;
  frame.treble = engine.treble * live + 0.06 * idleMix;
  frame.beat = engine.beat * live;
  frame.time = time;
  reportBeat(live);
  frame.theme = theme;
  frame.glow = settings ? settings.glow : true;
  frame.density = settings ? settings.density : 1;
  frame.height = stageHeight - trackInset;
  frame.cover = nowPlaying.playing && nowPlaying.art ? trackArt : null;

  ctx.clearRect(0, 0, frame.width, stageHeight);
  const draw = visualizers[settings?.style] || visualizers.bars;
  draw(frame);

}

requestAnimationFrame(render);

let seenBeatAt = 0;

/** Hand each kick on to the clock and the lyrics, so the widgets move together. */
function reportBeat(live) {
  if (engine.lastBeatAt === seenBeatAt) return;
  seenBeatAt = engine.lastBeatAt;
  const clockWants = settings.clockEnabled && settings.clockBeat;
  const lyricsWant = settings.lyricsEnabled && (settings.lyricsBeat || (settings.lyricsMotion || 'none') !== 'none');
  if (live < 0.5 || !(clockWants || lyricsWant)) return;
  window.pulse.reportBeat(Math.min(1, 0.45 + engine.bass));
}

/* ----------------------------------------------------------------- settings */

// The cover's colours, for Mood sync (Pro), worked out once per cover.
let moodTheme = null;
let moodArt = '';

function readMood(art) {
  if (art === moodArt) return;
  moodArt = art;
  moodTheme = null;
  if (settings) applyTheme(settings);
  if (!art || !window.WeyvCoverPalette) return;
  const image = new Image();
  image.onload = () => {
    if (moodArt !== art) return;
    try {
      moodTheme = window.WeyvCoverPalette.fromImage(image);
    } catch {
      moodTheme = null;
    }
    if (settings) applyTheme(settings);
  };
  image.src = art;
}

function applyTheme(config) {
  // "Album colours" is the visualizer's own choice; Mood sync applies it everywhere.
  theme = (config.moodSync || config.theme === 'art') && moodTheme ? moodTheme : themeById(config.theme, config.accent);
  const root = document.documentElement.style;
  root.setProperty('--tint', theme.tint);
  root.setProperty('--glow', theme.glow);
  // The backdrop is an optional layer, faded as a whole by this one value.
  root.setProperty('--backdrop', String(Number(config.cardOpacity) || 0));
}

function applySettings(next, previous) {
  settings = next;
  applyTheme(next);
  updatePowerMode();
  // Locked: no hover controls, no resize grip, and input is ignored.
  stage.classList.toggle('is-locked', !!next.locked);
  engine.setSensitivity(next.sensitivity);
  engine.setSmoothing(next.smoothing);
  if (engine.setBassBoost && next.bassBoost !== undefined) engine.setBassBoost(next.bassBoost);
  if (engine.setTrebleBoost && next.trebleBoost !== undefined) engine.setTrebleBoost(next.trebleBoost);
  applyNowPlaying();

  if (!previous || previous.source !== next.source) startAudio(next.source);
}

/* -------------------------------------------------------------------- audio */

async function startAudio(source) {
  const token = ++restartToken;
  audioReady = false;

  const status = await engine.start(source);
  if (token !== restartToken) return; // a newer request superseded this one

  audioReady = status.ok;
  window.pulse.onLoopbackStart?.((info) => {
    audioReady = true;
  });
  engine.setSensitivity(settings.sensitivity);
  engine.setSmoothing(settings.smoothing);
  if (engine.setBassBoost && settings.bassBoost !== undefined) engine.setBassBoost(settings.bassBoost);
  if (engine.setTrebleBoost && settings.trebleBoost !== undefined) engine.setTrebleBoost(settings.trebleBoost);
  window.pulse.reportAudio(status);
  publishDevices();

  if (!status.ok) showToast('No system audio — pick a source in the tray');
  else if (status.failures?.length && status.kind !== 'loopback') {
    // Worth saying out loud: the widget is not showing what the speakers play.
    showToast(`System audio unavailable — using ${status.message}`);
  }
}

/** Device labels only exist once permission has been granted, so publish late. */
async function publishDevices() {
  try {
    const inputs = await listInputs();
    // Nameless devices are useless in a menu; leave them out until a grant
    // fills the labels in, which happens after the first successful capture.
    window.pulse.reportDevices(
      inputs.filter((d) => d.label).map((d) => ({ deviceId: d.deviceId, label: cleanLabel(d.label) })),
    );
  } catch (err) {
    console.warn('[audio] could not enumerate devices:', err.message);
  }
}

/* ---------------------------------------------------------------- chrome UI */

let toastTimer = null;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 1600);
}

function cycle(list, currentId) {
  const index = list.findIndex((item) => item.id === currentId);
  return list[(index + 1) % list.length];
}

const LAYER_CYCLE = [
  { id: 'desktop', label: 'On the desktop' },
  { id: 'top', label: 'Always on top' },
  { id: 'normal', label: 'Normal window' },
];

controls.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || !settings) return;

  switch (button.dataset.action) {
    case 'style': {
      const next = cycle(STYLES, settings.style);
      await window.pulse.setSettings({ style: next.id });
      showToast(next.label);
      break;
    }
    case 'theme': {
      // Album colours first, then the presets.
      const next = cycle([{ id: 'art', label: 'Album colours' }, ...THEMES], settings.theme);
      await window.pulse.setSettings({ theme: next.id });
      showToast(next.label);
      break;
    }
    case 'layer': {
      const next = cycle(LAYER_CYCLE, settings.layer);
      showToast(next.label);
      await window.pulse.setSettings({ layer: next.id });
      break;
    }
    case 'settings':
      window.pulse.openDashboard('visualizer');
      break;
    case 'hide':
      window.pulse.hide();
      break;
    default:
      break;
  }
});

// Double-clicking the card is the quickest way to flip through styles.
stage.addEventListener('dblclick', async (event) => {
  if (event.target.closest('button') || !settings || settings.locked) return;
  const next = cycle(STYLES, settings.style);
  await window.pulse.setSettings({ style: next.id });
  showToast(next.label);
});

/* --------------------------------------------------------------------- drag */

let dragging = false;
let pendingPoint = null;
let dragFrame = 0;

function flushDrag() {
  dragFrame = 0;
  if (dragging && pendingPoint) window.pulse.dragMove(pendingPoint);
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button')) return;
  // Silently: a locked widget should behave like part of the wallpaper.
  if (settings?.locked) return;
  dragging = true;
  pendingPoint = null;
  stage.classList.add('is-dragging');
  stage.setPointerCapture(event.pointerId);
  window.pulse.dragStart({ x: event.screenX, y: event.screenY });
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
  if (pendingPoint) window.pulse.dragMove(pendingPoint);
  window.pulse.dragEnd();
}

stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', () => endDrag());

/* ------------------------------------------------------------------- resize */

/**
 * Drag the corner grip to resize. The window is not natively resizable, so
 * the main process applies the new bounds and the stored size becomes custom.
 */
let resizing = null;
let resizeFrame = 0;

function flushResize() {
  resizeFrame = 0;
  if (resizing && resizing.pending) window.pulse.resize(resizing.pending);
}

grip.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
  if (event.button !== 0 || settings?.locked) return;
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
  if (resizing.pending) window.pulse.resize(resizing.pending);
  resizing = null;
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
  }
  if (event && grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
}

grip.addEventListener('pointerup', endResize);
grip.addEventListener('pointercancel', endResize);

/* ------------------------------------------------------------------- wiring */

/* -------------------------------------------------------------- now playing */

let nowPlaying = { playing: false };

/**
 * Paint whatever Windows says is playing: art as a soft field behind the
 * visualizer, title and artist along the bottom.
 */
function applyNowPlaying() {
  if (!settings) return;

  // Halo already puts the cover in the middle, so the line underneath is left off.
  const show = settings.showTrack && nowPlaying.playing && settings.style !== 'halo';
  const layout = trackStyleById(settings.trackStyle);
  track.classList.toggle('is-visible', !!show);
  // Each layout is a different height, so the visualizer has to give up a
  // matching amount of room.
  for (const entry of window.PulsePresets.TRACK_STYLES) {
    track.classList.toggle('track--' + entry.id, entry.id === layout.id);
  }
  trackInset = show ? layout.inset : 0;

  const art = nowPlaying.playing ? nowPlaying.art : '';
  trackArt.toggleAttribute('hidden', !art);
  if (art && trackArt.src !== art) trackArt.src = art;

  const field = settings.artBackdrop && art;
  artfield.classList.toggle('is-visible', !!field);
  artfield.style.backgroundImage = field ? `url("${art}")` : '';

  if (!show) return;
  setLine(trackTitle, nowPlaying.title || nowPlaying.app || '');
  setLine(trackArtist, nowPlaying.artist || nowPlaying.album || '');
}

/** Set a line's text and start it scrolling only if it actually overflows. */
function setLine(span, text) {
  if (span.textContent !== text) span.textContent = text;
  const line = span.parentElement;
  // Measure after layout settles, otherwise the widths are stale.
  requestAnimationFrame(() => {
    const overflow = span.scrollWidth - line.clientWidth;
    line.classList.toggle('is-marquee', overflow > 4);
    line.style.setProperty('--shift', overflow > 4 ? `${-overflow - 6}px` : '0px');
  });
}

window.pulse.onNowPlaying((state) => {
  nowPlaying = state || { playing: false };
  applyNowPlaying();
  readMood(nowPlaying.playing ? nowPlaying.art || '' : '');
});

/* ------------------------------------------------------------------- wiring */

window.pulse.onCovered((value) => {
  paused = !!value;
});

window.pulse.onGaming((value) => {
  gaming = value || { pause: false, slow: false };
});

window.pulse.onSettingsChanged((next) => applySettings(next, settings));

window.pulse.getSettings().then(async (initial) => {
  applySettings(initial, null);
  resizeCanvas();
  nowPlaying = (await window.pulse.watchNowPlaying()) || { playing: false };
  applyNowPlaying();
  readMood(nowPlaying.playing ? nowPlaying.art || '' : '');
});
