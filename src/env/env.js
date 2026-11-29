'use strict';

/**
 * Environments: a whole world behind the desktop icons that reads the music
 * and picks itself.
 *
 * While a song plays it keeps a slow running read of four things: how full
 * the sound is, how fast the kicks come, how bright (treble-heavy) it is and
 * how hard it punches. That lands nearest one of the moods in ENV_MOODS, and
 * each mood is a screen saver scene in its own colours. A new song gets a
 * fresh read; mid-song it only moves when the music has clearly changed, and
 * every move is a slow crossfade.
 */

const { ENV_MOODS, gradientTheme } = window.PulsePresets;
const scenes = window.PulseScenes;

const canvas = document.getElementById('canvas');
const outgoing = document.getElementById('outgoing');
const outCtx = outgoing.getContext('2d', { alpha: false });

const FADE_MS = 2600;
const FIRST_READ_MS = 6000;     // music heard on a new song before choosing
const REREAD_MS = 14000;        // how often the choice is revisited mid-song
const moodById = (id) => ENV_MOODS.find((mood) => mood.id === id) || ENV_MOODS[0];

/*
 * Where each mood sits in feature space:
 * [fullness, kicks per minute / 200, brightness, punch]. The nearest one wins.
 */
const PROTOTYPES = {
  calm: [0.2, 0.08, 0.36, 0.12],
  dreamy: [0.3, 0.2, 0.56, 0.16],
  moody: [0.32, 0.3, 0.22, 0.26],
  groove: [0.4, 0.5, 0.36, 0.4],
  drive: [0.46, 0.6, 0.46, 0.46],
  energetic: [0.52, 0.66, 0.52, 0.62],
  intense: [0.6, 0.78, 0.4, 0.78],
};
const WEIGHTS = [1.3, 1.6, 0.9, 1];

let current = moodById('calm');
let fading = null;          // { mood, theme, started }
let theme = gradientTheme(current.stops);

/* ---------------------------------------------------------------- reading */

const read = {
  fullness: 0.2,
  bright: 0.4,
  punch: 0.1,
  levelAvg: 0,
  beats: [],
  lastBeatAt: 0,
  heard: 0,                 // ms of music heard since the song changed
  nextCheckAt: FIRST_READ_MS,
  pending: null,            // a mood that has to win twice in a row to be taken
};

function ease(value, target, seconds, step) {
  const k = 1 - Math.exp(-(step / 60) / seconds);
  return value + (target - value) * k;
}

function listen(frame) {
  if (frame.live < 0.5) return;
  const { bands, step } = frame;
  let sum = 0;
  for (let i = 0; i < bands.length; i++) sum += bands[i];
  read.fullness = ease(read.fullness, sum / bands.length, 5, step);
  const brightness = frame.treble / (frame.bass + frame.treble + 0.001);
  read.bright = ease(read.bright, brightness, 6, step);
  read.levelAvg = ease(read.levelAvg, frame.level, 1.5, step);
  read.punch = ease(read.punch, Math.min(1, Math.abs(frame.level - read.levelAvg) * 4), 4, step);

  if (frame.beatAt && frame.beatAt !== read.lastBeatAt) {
    read.lastBeatAt = frame.beatAt;
    read.beats.push(frame.beatAt);
  }
  const cutoff = frame.time - 12000;
  while (read.beats.length && read.beats[0] < cutoff) read.beats.shift();
  read.heard += step * 16.667;
}

function classify() {
  const perMinute = read.beats.length * 5;
  const features = [read.fullness, Math.min(1, perMinute / 200), read.bright, read.punch];
  let best = null;
  let bestDistance = Infinity;
  for (const [id, proto] of Object.entries(PROTOTYPES)) {
    let distance = 0;
    for (let i = 0; i < proto.length; i++) distance += WEIGHTS[i] * (features[i] - proto[i]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = id;
    }
  }
  return moodById(best);
}

/** Decide whether to move, and when to look again. */
function consider(settings) {
  if (read.heard < read.nextCheckAt) return;
  read.nextCheckAt = read.heard + REREAD_MS;
  const firstRead = read.nextCheckAt <= FIRST_READ_MS + REREAD_MS;
  const next = classify();
  if (next.id === current.id) {
    read.pending = null;
    return;
  }
  // The first read of a song moves straight away. After that the music has
  // to agree twice, so a quiet bridge doesn't flip the whole room.
  if (firstRead || read.pending === next.id) {
    read.pending = null;
    goTo(next, settings);
  } else if (settings.envAdapt) {
    read.pending = next.id;
  }
}

/* ------------------------------------------------------------------ world */

function themeFor(mood, live) {
  const settings = live.settings();
  if (settings.envColors === 'art' && live.artTheme()) return live.artTheme();
  if (settings.envColors === 'widget') return live.themeFor('widget');
  return gradientTheme(mood.stops);
}

function goTo(mood, settings, quiet) {
  if (mood.id === current.id && !quiet) return;
  if (mood.scene !== current.scene) {
    fading = { mood: current, theme, started: performance.now() };
    outgoing.style.opacity = '1';
  }
  current = mood;
  theme = themeFor(mood, liveApi);
  report(settings);
}

function report(settings) {
  // One window speaks for all of them.
  if (liveApi.params.index) return;
  window.pulse.reportMood({
    id: current.id,
    label: current.label,
    hint: current.hint,
    scene: current.scene,
    auto: settings.envScene === 'auto',
  });
}

/** A new song: forget most of the old one and read again. */
let lastSong = '';
function songChanged(nowPlaying) {
  const song = nowPlaying.playing ? `${nowPlaying.title}\n${nowPlaying.artist}` : '';
  if (song === lastSong) return;
  lastSong = song;
  if (!song) return;
  read.beats = [];
  read.heard = 0;
  read.nextCheckAt = FIRST_READ_MS;
  read.pending = null;
}

/** Intensity: how hard the scene is driven. */
function scaleFrame(frame, amount) {
  if (amount === 1) return;
  for (let i = 0; i < frame.bands.length; i++) frame.bands[i] = Math.min(1, frame.bands[i] * amount);
  frame.bass = Math.min(1, frame.bass * amount);
  frame.mid = Math.min(1, frame.mid * amount);
  frame.treble = Math.min(1, frame.treble * amount);
  frame.level = Math.min(1, frame.level * amount);
  frame.beat = Math.min(1, frame.beat * amount);
}

function draw(frame, live) {
  const settings = live.settings();
  listen(frame);
  if (settings.envScene === 'auto' && !live.params.index) consider(settings);
  scaleFrame(frame, Number(settings.envIntensity) || 1);

  const ctx = frame.ctx;
  frame.theme = theme;
  (scenes[current.scene] || scenes.drift)(frame);

  if (!fading) return;
  const t = (performance.now() - fading.started) / FADE_MS;
  if (t >= 1) {
    fading = null;
    outgoing.style.opacity = '0';
    return;
  }
  // The old world keeps moving while it fades, so nothing freezes mid-air.
  frame.ctx = outCtx;
  frame.theme = fading.theme;
  (scenes[fading.mood.scene] || scenes.drift)(frame);
  frame.ctx = ctx;
  frame.theme = theme;
  outgoing.style.opacity = String(1 - t * t * (3 - 2 * t));
}

const liveApi = window.WeyvLive.start({
  canvas,
  opaque: true,
  draw,
  idleRate: 24,
  onResize(size) {
    outgoing.width = Math.round(size.width * size.dpr);
    outgoing.height = Math.round(size.height * size.dpr);
    outCtx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  },
  onSettings(next, previous) {
    if (next.envScene !== 'auto') {
      goTo(moodById(next.envScene), next, true);
    } else if (!previous || previous.envScene !== 'auto') {
      read.nextCheckAt = read.heard + 1500;
      report(next);
    }
    if (previous && previous.envColors !== next.envColors) theme = themeFor(current, liveApi);
    if (previous && (previous.theme !== next.theme || previous.accent !== next.accent)) theme = themeFor(current, liveApi);
  },
  onNowPlaying(nowPlaying, live) {
    songChanged(nowPlaying);
    if (live.settings()?.envColors === 'art') theme = themeFor(current, live);
  },
});

// Every monitor but the first takes its mood from the first.
window.pulse.onMood((mood) => {
  const settings = liveApi.settings();
  if (!liveApi.params.index || !settings || !mood) return;
  goTo(moodById(mood.id), settings);
});

// Before the first song is read, start somewhere gentle and say so.
setTimeout(() => {
  const settings = liveApi.settings();
  if (settings) report(settings);
}, 1500);
