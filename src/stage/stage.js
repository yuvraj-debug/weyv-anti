'use strict';

/**
 * Full-screen visualizer: a "now playing" layer for Spotify or whatever else
 * is playing.
 *
 * The current track's cover fills the display, the visualizer draws over it
 * (by default in colours pulled from the cover), and media controls float at
 * the bottom until the mouse goes still. Unlike the screen saver it is meant
 * to be used, so input does not dismiss it: Esc or the exit button does.
 */

const { STYLES, THEMES, themeById } = window.PulsePresets;
const { AudioEngine, BAND_COUNT } = window.PulseAudio;
const visualizers = window.PulseVisualizers;

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
const covers = [$('coverA'), $('coverB')];
const art = $('art');
const artImage = $('artImage');
const field = $('field');
const track = $('track');
const empty = $('empty');
const controls = $('controls');
const toast = $('toast');

const rippleCanvas = $('ripples');
const backdropCanvas = $('backdrop');
const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
const rippleCtx = rippleCanvas.getContext('2d', { alpha: true, desynchronized: true });
const backdropCtx = backdropCanvas.getContext('2d', { alpha: true, desynchronized: true });
const backgrounds = window.WeyvStageBackgrounds;
const artworkCanvas = $('artwork');
const artworkCtx = artworkCanvas.getContext('2d', { alpha: true, desynchronized: true });
const artwork = window.WeyvStageArtwork;
const engine = new AudioEngine();

let settings = null;
let nowPlaying = { playing: false };
let audioReady = false;
let leaving = false;

// Colours taken from the current cover; null when there is none.
let artTheme = null;
let theme = themeById('nebula');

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

// The first entry is the default: the visualizer takes the cover's colours.
const THEME_CHOICES = [{ id: 'art', label: 'Album colours' }, ...THEMES];

/* ------------------------------------------------------------------ canvas */

let viewport = { width: 0, height: 0 };

/**
 * Everything above the track text is centred in the room that text leaves,
 * rather than pinned to fixed fractions of the screen: the ring is as wide as
 * that space allows and cannot run off the top, and the cover sits with it.
 *
 * `artCentre` drives .art through --art-top, so canvas and cover cannot drift
 * apart. Measured from the real elements, so a wrapped title or an unusual
 * display shape moves everything together.
 */
const layout = { artCentre: 0, artSize: 0, top: 0, height: 0, ringHeight: 0, coverSize: 0 };

// The room the composition has: down to the track text while it is on screen,
// the whole display once it fades out. Measuring the element is a layout read,
// so it is done on change, not per frame; `room` then eases between the two so
// the visualizer glides to the middle instead of jumping.
let activeRoom = 0;
let room = 0;

function measureRoom() {
  if (!viewport.height) return;
  activeRoom = Math.max(viewport.height * 0.3, $('bottom').getBoundingClientRect().top - viewport.height * 0.02);
  if (!room) room = activeRoom;
}

function targetRoom() {
  return document.body.classList.contains('is-idle') ? viewport.height : activeRoom;
}

function easeRoom(step) {
  const target = targetRoom();
  if (Math.abs(target - room) < 0.5) {
    room = target;
    return false;
  }
  room += (target - room) * (1 - Math.pow(1 - 0.1, step));
  return true;
}

function updateLayout() {
  if (!viewport.height) return;
  const gap = viewport.height * 0.02;

  // Sizes come from the room the text leaves, positions from the room of the
  // moment: hiding the text slides the composition to the middle of the screen
  // at the size it already had, rather than growing it.
  const sizeRoom = activeRoom || room;

  // The cover's own size, then — for the ring — shrunk to sit inside it: the
  // ring's spokes start at 0.26 of the short side and grow outwards. The cover
  // is a disc, so its own radius is all that has to clear that circle.
  let size = Math.min(360, Math.max(150, viewport.height * 0.26));
  if (stageStyle() === 'ring') {
    const radius = 0.26 * Math.min(viewport.width, sizeRoom);
    size = Math.min(size, Math.max(120, (radius - 14) * 2));
  }
  document.documentElement.style.setProperty('--art-size', `${Math.round(size)}px`);
  layout.artSize = size;
  const artHalf = size / 2;

  if (stageStyle() === 'ring') {
    // The ring is symmetric about the cover, so centring the cover centres it.
    layout.ringHeight = sizeRoom;
    layout.artCentre = room / 2;
  } else {
    // Cover above, visualizer below: one group, centred together.
    const band = Math.max(viewport.height * 0.12, (sizeRoom - artHalf * 2 - gap) * 0.55);
    const group = artHalf * 2 + gap + band;
    layout.artCentre = Math.max(artHalf + gap, (room - group) / 2 + artHalf);
    layout.top = layout.artCentre + artHalf + gap;
    layout.height = band;
  }

  // Album art mode: the cover as large as the room allows, centred in it.
  layout.coverSize = Math.max(160, Math.min(sizeRoom * 0.8, viewport.width * 0.7));
  if (showingArtwork()) layout.artCentre = room / 2;

  document.documentElement.style.setProperty('--art-top', `${Math.round(layout.artCentre)}px`);
}

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  viewport = { width: window.innerWidth, height: window.innerHeight };
  canvas.width = Math.round(viewport.width * dpr);
  canvas.height = Math.round(viewport.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rippleCanvas.width = canvas.width;
  rippleCanvas.height = canvas.height;
  rippleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  backdropCanvas.width = canvas.width;
  backdropCanvas.height = canvas.height;
  backdropCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  artworkCanvas.width = canvas.width;
  artworkCanvas.height = canvas.height;
  artworkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  backgrounds.reset();
  measureRoom();
  updateLayout();
}

window.addEventListener('resize', resize);
resize();

/* -------------------------------------------------------------------- loop */

let lastFrameAt = 0;
let lastDrawAt = 0;
let lastPulse = 0;

function frameStep(time) {
  const dt = lastFrameAt ? Math.min(50, Math.max(4, time - lastFrameAt)) : 16.667;
  lastFrameAt = time;
  return dt / 16.667;
}

function shouldDraw(time) {
  if (!settings) return false;
  const target = settings.frameRate > 0 ? settings.frameRate : 1000;
  const rate = idleMix > 0.85 ? Math.min(target, 30) : target;
  if (time - lastDrawAt < 1000 / rate - 1) return false;
  lastDrawAt = time;
  return true;
}

function stageStyle() {
  if (!settings || !settings.stageStyle || settings.stageStyle === 'follow') return settings ? settings.style : 'bars';
  return settings.stageStyle;
}

function stageMode() {
  return settings && settings.stageMode === 'artwork' ? 'artwork' : 'visualizer';
}

/** Album art mode with a cover to show; without one it falls back to the visualizer. */
function showingArtwork() {
  return stageMode() === 'artwork' && artwork.hasImage();
}

let artworkDirty = false;

function drawArtwork(time) {
  if (!showingArtwork() && !artworkDirty) return;
  artworkCtx.clearRect(0, 0, viewport.width, viewport.height);
  artworkDirty = stageMode() === 'artwork' && artwork.draw(artworkCtx, {
    width: viewport.width,
    height: viewport.height,
    cx: viewport.width / 2,
    cy: layout.artCentre,
    size: layout.coverSize,
    maxWidth: viewport.width * 0.86,
    bass: frame.bass,
    level: frame.level,
    treble: frame.treble,
    pulse: beatPulse,
    time,
  });
}

function render(time) {
  requestAnimationFrame(render);
  if (!viewport.width || !shouldDraw(time)) return;

  if (audioReady) engine.update();
  const step = frameStep(time);
  const idle = !audioReady || engine.silent;
  idleMix += ((idle ? 1 : 0) - idleMix) * (1 - Math.pow(1 - 0.045, step));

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

  // The cover swells a touch on the bass; only touch the style when it moves.
  const pulse = Math.round(frame.bass * live * 100) / 100;
  if (Math.abs(pulse - lastPulse) >= 0.01) {
    lastPulse = pulse;
    document.body.style.setProperty('--pulse', pulse);
  }

  // Glide to the middle of the screen while the track text is hidden.
  if (easeRoom(step)) updateLayout();

  const style = stageStyle();
  ctx.clearRect(0, 0, viewport.width, viewport.height);

  const artworkMode = showingArtwork();
  if (document.body.classList.contains('is-artwork') !== artworkMode) {
    document.body.classList.toggle('is-artwork', artworkMode);
    updateLayout();
  }

  onBeatFrame(time, step);
  drawBackdrop(step, time);
  drawArtwork(time);

  // Behind the visualizer, so the bars and the ring stay crisp on top of it.
  // Still run in album art mode: no new ripples start there, but one already
  // in flight has to finish and clear rather than freeze on screen.
  drawRipples(time);
  if (artworkMode) return;

  ctx.save();
  frame.width = viewport.width;
  if (style === 'ring') {
    // The ring orbits the cover: its box keeps its size and follows that centre.
    frame.height = layout.ringHeight;
    ctx.translate(0, layout.artCentre - layout.ringHeight / 2);
  } else {
    // Everything else rises between the cover and the track text.
    frame.height = layout.height;
    ctx.translate(0, layout.top);
  }
  (visualizers[style] || visualizers.bars)(frame);
  ctx.restore();
}

requestAnimationFrame(render);

/* ----------------------------------------------------------------- ripples */

/**
 * A soft ring leaves the cover on every bass hit and fades as it widens.
 *
 * Each one is a radial gradient that fades to nothing on both sides of the
 * ring, not a stroked circle: a stroke keeps a hard edge however much shadow
 * it is given, and a real blur filter would cost a full-screen pass a frame.
 */
const RIPPLE_LIFE_MS = 1300;
const RIPPLE_GAP_MS = 190;
const MAX_RIPPLES = 4;

// How far over its running average the low end has to swell to count as a hit,
// and how far back under before the next one can fire.
const RIPPLE_TRIGGER = 1.22;
const RIPPLE_REARM = 1.06;

const ripples = [];
let lastRippleAt = 0;
let bassAverage = 0;
let armed = true;
let beatPulse = 0;

/**
 * Ripples ride the same signal as the ring's inner disc, which "breathes with
 * the low end" — `frame.bass`, continuous — rather than the analyser's beat
 * flag. The flag fires on its own detector and drifts out of step with what
 * the disc is visibly doing, which reads as the ripples being off the beat.
 */
function onBeatFrame(time, step) {
  if (!settings) return;

  // Whatever the beat drives — the ripples, the black hole's pull — decays
  // from the last hit, so everything on screen moves together.
  beatPulse = Math.max(0, beatPulse - 0.055 * step);

  // A running average of the low end, over roughly the last second.
  const follow = 1 - Math.pow(1 - 0.035, step);
  bassAverage += (frame.bass - bassAverage) * follow;

  const floor = Math.max(0.05, bassAverage);
  if (!armed) {
    // One hit, one ripple: the swell has to subside before the next can fire.
    if (frame.bass < floor * RIPPLE_REARM) armed = true;
    return;
  }

  if (frame.bass < floor * RIPPLE_TRIGGER || frame.bass < 0.1) return;
  if (time - lastRippleAt < RIPPLE_GAP_MS) return;

  armed = false;
  lastRippleAt = time;
  // Harder hits throw a stronger ring, and pull harder on the gas.
  const strength = Math.min(1, 0.45 + (frame.bass / floor - 1) * 1.1);
  beatPulse = strength;

  if (settings.stageRipple === false || showingArtwork()) return;
  if (ripples.length >= MAX_RIPPLES) ripples.shift();
  ripples.push({ start: time, strength });
}

/* --------------------------------------------------------------- backdrop */

let backdropDirty = false;

/** A drawn backdrop (the black hole); 'cover' leaves it to the CSS layers. */
function drawBackdrop(step, time) {
  const choice = (settings && settings.stageBackground) || 'cover';
  const draw = choice !== 'cover' ? backgrounds[choice] : null;
  document.body.classList.toggle('has-backdrop', !!draw);

  if (!draw) {
    if (backdropDirty) {
      backdropCtx.clearRect(0, 0, viewport.width, viewport.height);
      backdropDirty = false;
    }
    return;
  }
  backdropDirty = true;

  draw(backdropCtx, {
    width: viewport.width,
    height: viewport.height,
    cx: viewport.width / 2,
    cy: layout.artCentre,
    core: Math.max(40, (showingArtwork() ? layout.coverSize : layout.artSize) / 2),
    bass: frame.bass,
    level: frame.level,
    pulse: beatPulse,
    step,
    time,
    theme,
  });
}

let rippleCanvasDirty = false;

function drawRipples(time) {
  if (!ripples.length) {
    // Only worth a clear once, after the last one has gone.
    if (rippleCanvasDirty) {
      rippleCtx.clearRect(0, 0, viewport.width, viewport.height);
      rippleCanvasDirty = false;
    }
    return;
  }
  rippleCtx.clearRect(0, 0, viewport.width, viewport.height);
  rippleCanvasDirty = true;

  const cx = viewport.width / 2;
  const cy = layout.artCentre;
  const inner = layout.artSize / 2 || viewport.height * 0.13;
  const spread = Math.max(viewport.width, viewport.height) * 0.42;

  rippleCtx.save();
  rippleCtx.globalCompositeOperation = 'lighter';
  for (let i = ripples.length - 1; i >= 0; i--) {
    const ripple = ripples[i];
    const t = (time - ripple.start) / RIPPLE_LIFE_MS;
    if (t >= 1) {
      ripples.splice(i, 1);
      continue;
    }

    // Fast out of the cover, then coasting: an impact, not a pulse.
    const eased = 1 - Math.pow(1 - t, 2.4);
    const radius = inner + eased * spread;
    const fade = Math.pow(1 - t, 1.9) * 0.55 * ripple.strength;
    // It softens as it travels, the way a real ripple loses its edge.
    const band = 26 + t * 150;

    const outer = radius + band;
    const gradient = rippleCtx.createRadialGradient(cx, cy, Math.max(0, radius - band), cx, cy, outer);
    gradient.addColorStop(0, rgbaOf(theme.glow, 0));
    gradient.addColorStop(0.42, rgbaOf(theme.glow, fade * 0.45));
    gradient.addColorStop(0.55, rgbaOf(theme.glow, fade));
    gradient.addColorStop(0.72, rgbaOf(theme.glow, fade * 0.35));
    gradient.addColorStop(1, rgbaOf(theme.glow, 0));

    rippleCtx.fillStyle = gradient;
    rippleCtx.fillRect(cx - outer, cy - outer, outer * 2, outer * 2);
  }
  rippleCtx.restore();
}

function rgbaOf(hex, alpha) {
  const value = hex.replace('#', '');
  const int = parseInt(value.length === 3 ? value.split('').map((c) => c + c).join('') : value, 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}

/* ------------------------------------------------------------------ colour */

function applyTheme() {
  if (!settings) return;
  const choice = settings.stageTheme || 'art';
  theme = choice === 'art' ? artTheme || themeById(settings.theme, settings.accent) : themeById(choice);

  const root = document.documentElement.style;
  root.setProperty('--field-a', theme.stops[0]);
  root.setProperty('--field-b', theme.stops[1]);
  root.setProperty('--field-c', theme.stops[2] || theme.stops[1]);
}

/* ---------------------------------------------------------------- contents */

let shownArt = '';
let activeCover = 0;

function showCover(source) {
  if (source === shownArt) return;
  shownArt = source;

  if (!source) {
    covers.forEach((cover) => cover.classList.remove('is-visible'));
    art.classList.remove('is-visible');
    artwork.setImage(null);
    artTheme = null;
    applyTheme();
    field.classList.add('is-visible');
    return;
  }

  // Load it first, so the cross-fade never shows a half-decoded image.
  const image = new Image();
  image.onload = () => {
    if (shownArt !== source) return;
    const next = 1 - activeCover;
    covers[next].style.backgroundImage = `url("${source}")`;
    covers[next].classList.add('is-visible');
    covers[activeCover].classList.remove('is-visible');
    activeCover = next;
    artImage.src = source;
    art.classList.add('is-visible');
    field.classList.remove('is-visible');
    artwork.setImage(image);
    try {
      artTheme = window.WeyvCoverPalette.fromImage(image);
    } catch (error) {
      console.warn('[stage] could not read cover colours:', error.message);
      artTheme = null;
    }
    applyTheme();
  };
  image.src = source;
}

/*
 * A sharper cover, looked up by the main process (see src/main/artwork.js).
 * The session's own thumbnail shows until it arrives. The lookup waits a
 * moment after a track change: the thumbnail can land a beat after the title,
 * and the main process checks candidates against it; skipping through tracks
 * also should not fire a search for each.
 */
const HI_RES_DELAY_MS = 700;
let hiResKey = '';
let hiResArt = '';
let hiResTimer = 0;

function trackKey(state) {
  return state.playing ? [state.title, state.artist, state.album].join('|') : '';
}

function requestHiRes() {
  const key = trackKey(nowPlaying);
  if (key === hiResKey) return;
  hiResKey = key;
  hiResArt = '';
  clearTimeout(hiResTimer);
  if (!key || !window.pulse.lookupArtwork) return;

  hiResTimer = setTimeout(async () => {
    const { title, artist, album, app, art: thumbnail } = nowPlaying;
    let result = null;
    try {
      result = await window.pulse.lookupArtwork({ title, artist, album, app, art: thumbnail });
    } catch (error) {
      console.warn('[stage] artwork lookup failed:', error.message);
    }
    if (!result || hiResKey !== key) return;
    hiResArt = result.art;
    if (window.pulse.isDev) console.log(`[stage] hi-res cover from ${result.source}: ${result.width}×${result.height}`);
    applyNowPlaying();
  }, HI_RES_DELAY_MS);
}

function applyNowPlaying() {
  const playing = !!nowPlaying.playing;
  track.classList.toggle('is-visible', playing);
  empty.classList.toggle('is-visible', !playing);
  document.body.classList.toggle('is-paused', playing && nowPlaying.status !== 'Playing');
  requestHiRes();
  showCover(playing ? hiResArt || nowPlaying.art || '' : '');

  if (!playing) return;
  $('trackTitle').textContent = nowPlaying.title || '';
  $('trackArtist').textContent = [nowPlaying.artist, nowPlaying.album].filter(Boolean).join(' · ');
  $('trackSource').textContent = nowPlaying.app || '';
  document.title = nowPlaying.title ? `${nowPlaying.title} · Weyv` : 'Weyv';
  // A longer title can wrap to another line and lift the text block.
  measureRoom();
  updateLayout();
}

function applySettings(next) {
  const before = settings;
  settings = next;
  // A new backdrop starts from an empty field rather than the old one's trails.
  if (!before || before.stageBackground !== next.stageBackground) backgrounds.reset();
  engine.setSensitivity(next.sensitivity);
  engine.setSmoothing(next.smoothing);
  applyTheme();
  // Ring and the linear styles want different room, so a style change moves things.
  measureRoom();
  updateLayout();
}

/* ----------------------------------------------------------------- actions */

let toastTimer = 0;

function showToast(text) {
  toast.textContent = text;
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 1400);
}

function cycle(list, id) {
  const index = list.findIndex((item) => item.id === id);
  return list[(index + 1) % list.length];
}

function media(name) {
  window.pulse.mediaCommand(name);
  // Flip the button now; the helper confirms (or corrects) a moment later.
  if (name === 'play-pause' && nowPlaying.playing) document.body.classList.toggle('is-paused');
}

function exit() {
  if (leaving) return;
  leaving = true;
  document.body.classList.add('is-leaving');
  setTimeout(() => window.pulse.exitStage(), 180);
}

async function run(action) {
  if (!settings) return;
  switch (action) {
    case 'play-pause':
    case 'next':
    case 'previous':
      media(action);
      break;
    case 'mode': {
      const next = stageMode() === 'artwork' ? 'visualizer' : 'artwork';
      await window.pulse.setSettings({ stageMode: next });
      showToast(next === 'artwork' ? 'Album art' : 'Visualizer');
      break;
    }
    case 'style': {
      const next = cycle(STYLES, stageStyle());
      canvas.classList.add('is-swapping');
      await window.pulse.setSettings({ stageStyle: next.id });
      setTimeout(() => canvas.classList.remove('is-swapping'), 180);
      showToast(next.label);
      break;
    }
    case 'theme': {
      const next = cycle(THEME_CHOICES, settings.stageTheme || 'art');
      await window.pulse.setSettings({ stageTheme: next.id });
      showToast(next.label);
      break;
    }
    case 'exit':
      exit();
      break;
    default:
      break;
  }
}

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button) run(button.dataset.action);
});

const KEYS = {
  ' ': 'play-pause',
  MediaPlayPause: 'play-pause',
  ArrowRight: 'next',
  MediaTrackNext: 'next',
  ArrowLeft: 'previous',
  MediaTrackPrevious: 'previous',
  a: 'mode',
  v: 'style',
  c: 'theme',
  Escape: 'exit',
  f: 'exit',
};

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const action = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  event.preventDefault();
  run(action);
});

/* -------------------------------------------------------------------- idle */

// Controls and cursor fade out once the mouse has been still for a moment,
// but never while it rests on a control.
const IDLE_MS = 2600;
let idleTimer = 0;

function wake() {
  document.body.classList.remove('is-idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!controls.matches(':hover')) document.body.classList.add('is-idle');
    else wake();
  }, IDLE_MS);
}

window.addEventListener('mousemove', wake);
window.addEventListener('mousedown', wake);

/* ----------------------------------------------------------------- startup */

window.pulse.onSettingsChanged(applySettings);
window.pulse.onNowPlaying((state) => {
  nowPlaying = state || { playing: false };
  applyNowPlaying();
});

(async () => {
  applySettings(await window.pulse.getSettings());
  field.classList.add('is-visible');
  document.body.classList.add('is-ready');
  wake();

  nowPlaying = (await window.pulse.watchNowPlaying()) || { playing: false };
  applyNowPlaying();

  const status = await engine.start(settings.source);
  audioReady = status.ok;
  if (!status.ok) showToast('No system audio');
  engine.setSensitivity(settings.sensitivity);
  engine.setSmoothing(settings.smoothing);
})();
