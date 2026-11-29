'use strict';

/**
 * The lyrics window.
 *
 * Follows the media session: when the track changes it asks the main process
 * for its lyrics (src/main/lyrics.js), and every frame it works out where the
 * song is from the player's last reported position and hands that to the view
 * (view.js). The drag and resize handling is the clock's (src/clock/clock.js),
 * itself the visualizer's, unchanged apart from the IPC names.
 */

const stage = document.getElementById('stage');
const controls = document.getElementById('controls');
const grip = document.getElementById('grip');

const view = window.WeyvLyrics.create(document.getElementById('words'));

let settings = null;
let nowPlaying = { playing: false };
let timeline = null;       // { position, duration, updated } from the player
let lastReported = null;   // the last timeline exactly as the player sent it
let trackKey = '';
let lookupTimer = 0;
let artTheme = null;
let startedAt = 0;         // when this track was first seen, for players that report no position
let hasContent = false;
let songKey = '';          // this song's entry in settings.lyricsSongOffsets
let attempts = 0;          // lookups tried for this track; a failed one is retried a few times

/* ------------------------------------------------------------------- track */

const keyOf = (track) => (track.playing ? [track.title, track.artist, track.album].join('\n') : '');

function configure() {
  if (settings) view.configure(settings, artTheme);
}

/** Colours off the cover, for the "Album colours" mode. */
function readArt(art) {
  artTheme = null;
  if (!art) return configure();
  const image = new Image();
  image.onload = () => {
    try {
      artTheme = window.WeyvCoverPalette.fromImage(image);
    } catch {
      artTheme = null;
    }
    configure();
  };
  image.src = art;
}

// A failed lookup is tried again after these waits, then given up on.
const RETRY_MS = [4000, 15000, 30000];

let lookupSeq = 0;        // only the latest lookup's answer is used
let lookupDuration = -1;  // the song length the latest lookup went out with; -1 before any
let shownLyrics = '';     // which lyrics are on screen, so the same ones aren't loaded twice

const signature = (lyrics) => lyrics.lines.map((line) => line.time).join(',') + '\n' + lyrics.lines[0].text;

async function lookup(key) {
  lookupTimer = 0;
  const seq = ++lookupSeq;
  const track = {
    title: nowPlaying.title,
    artist: nowPlaying.artist,
    album: nowPlaying.album,
    app: nowPlaying.app,
    duration: timeline ? timeline.duration : 0,
  };
  lookupDuration = track.duration;
  const lyrics = await window.pulse.lookupLyrics(track);
  // The track changed while we waited, or a newer lookup has gone out.
  if (key !== trackKey || seq !== lookupSeq) return;

  // The lyrics site couldn't be reached: say nothing, and try again shortly.
  if (lyrics && lyrics.failed) {
    if (attempts < RETRY_MS.length) lookupTimer = setTimeout(() => lookup(key), RETRY_MS[attempts]);
    attempts += 1;
    return;
  }

  if (lyrics && lyrics.lines.length) {
    // A second lookup (see applyTimeline) usually finds the same lyrics.
    const sig = signature(lyrics);
    if (sig !== shownLyrics) view.load(lyrics);
    shownLyrics = sig;
    hasContent = true;
  } else if (lyrics && lyrics.instrumental) {
    shownLyrics = '';
    view.message('Instrumental', nowPlaying.title);
    hasContent = true;
  } else {
    shownLyrics = '';
    view.message(lyrics && lyrics.untimed ? 'No timed lyrics for this one' : 'No lyrics for this one', [nowPlaying.title, nowPlaying.artist].filter(Boolean).join(' — '));
    hasContent = true;
    // A note, not a fixture: it fades after a while.
    setTimeout(() => {
      if (key === trackKey && seq === lookupSeq) {
        view.message(null);
        hasContent = false;
      }
    }, 7000);
  }
}

function applyNowPlaying(next) {
  const art = nowPlaying.art;
  const wasPlaying = nowPlaying.status === 'Playing';
  const at = position();
  nowPlaying = next || { playing: false };
  if (nowPlaying.art !== art) readArt(nowPlaying.art);

  const key = keyOf(nowPlaying);
  if (key === trackKey) {
    // Paused or resumed. The player's last position can be seconds old by
    // now: counting on from it after a pause would run ahead by however long
    // the pause was, and stopping at it would jump back. So the clock stops
    // where the song actually was, and starts again from there.
    const isPlaying = nowPlaying.status === 'Playing';
    if (timeline && at !== null && isPlaying !== wasPlaying) {
      timeline = { ...timeline, position: at - currentShift(), updated: Date.now() };
    }
    return;
  }
  trackKey = key;
  songKey = window.PulsePresets.lyricsSongKey(nowPlaying);
  startedAt = Date.now();
  attempts = 0;
  // The old track's position; the new one's follows the track.
  timeline = null;
  view.load(null);
  hasContent = false;
  shownLyrics = '';
  lookupDuration = -1;
  lookupSeq += 1; // an answer still on its way is for the old track
  if (lookupTimer) clearTimeout(lookupTimer);
  lookupTimer = 0;
  if (!key) return;
  // The player reports the length a moment after the track; it picks the
  // right version of the song, so give it a beat to arrive. If it takes
  // longer, applyTimeline looks again once the length is known.
  lookupTimer = setTimeout(() => lookup(key), 700);
}

function applyTimeline(next) {
  // The helper sends the last position again after every pause and resume.
  // It is no newer than what we have, and taking it would undo the clock
  // set in applyNowPlaying.
  const stamp = (report) => report.reported ?? report.updated;
  if (next && lastReported && next.position === lastReported.position && stamp(next) === stamp(lastReported)) return;
  lastReported = next;
  const first = !timeline;
  timeline = next;
  // Still waiting on the length for the lookup: go now.
  if (first && next && lookupTimer) {
    clearTimeout(lookupTimer);
    lookup(trackKey);
    return;
  }
  // The lookup already went out, without the length or with the previous
  // track's (players often report the new track before its new length). The
  // length is what tells one version of a song from another, and versions are
  // timed differently, so look again now that it is known.
  if (next && trackKey && !lookupTimer && lookupDuration >= 0 && Math.abs(next.duration - lookupDuration) > 1500) {
    lookup(trackKey);
  }
}

/** Where the song is now, in ms, or null when nothing is playing. */
function position() {
  if (!nowPlaying.playing) return null;
  const playing = nowPlaying.status === 'Playing';
  let at;
  if (timeline) {
    at = timeline.position + (playing ? Date.now() - timeline.updated : 0);
    at = Math.min(at, timeline.duration);
  } else {
    // No position from this player: count from when the track turned up.
    at = Date.now() - startedAt;
  }
  return Math.max(0, at + currentShift());
}

/** The two lyrics shifts from the dashboard, every song's and this song's. */
function currentShift() {
  return (Number(settings?.lyricsOffset) || 0) + (Number(settings?.lyricsSongOffsets?.[songKey]) || 0);
}

// While a game is being played: stop, or run at 15 a second (main/gaming.js).
let gaming = { pause: false, slow: false };
let lastLoopAt = 0;

function loop(time) {
  requestAnimationFrame(loop);
  if (gaming.pause) return;
  if (gaming.slow && time - lastLoopAt < 1000 / 15 - 1) return;
  lastLoopAt = time;
  view.frame(position());
  stage.classList.toggle('is-empty', !hasContent);
}

window.pulse.onGaming((value) => {
  gaming = value || { pause: false, slow: false };
});

// Kicks heard by the visualizer, relayed by the main process.
window.pulse.onBeat((strength) => view.pulse(strength));

/* ----------------------------------------------------------------- controls */

controls.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !settings) return;
  if (button.dataset.action === 'settings') window.pulse.openDashboard('lyrics');
  if (button.dataset.action === 'lock') window.pulse.setSettings({ lyricsLocked: true });
  if (button.dataset.action === 'hide') window.pulse.setSettings({ lyricsEnabled: false });
});

// Double-click opens the lyrics settings.
stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('button') || !settings || settings.lyricsLocked) return;
  window.pulse.openDashboard('lyrics');
});

/* --------------------------------------------------------------------- drag */

let dragging = false;
let pendingPoint = null;
let dragFrame = 0;

function flushDrag() {
  dragFrame = 0;
  if (dragging && pendingPoint) window.pulse.lyricsDragMove(pendingPoint);
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button')) return;
  if (settings?.lyricsLocked) return;
  dragging = true;
  pendingPoint = null;
  stage.classList.add('is-dragging');
  stage.setPointerCapture(event.pointerId);
  window.pulse.lyricsDragStart({ x: event.screenX, y: event.screenY });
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
  if (pendingPoint) window.pulse.lyricsDragMove(pendingPoint);
  window.pulse.lyricsDragEnd();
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
  if (resizing && resizing.pending) window.pulse.lyricsResize(resizing.pending);
}

grip.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
  if (event.button !== 0 || settings?.lyricsLocked) return;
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
  if (resizing.pending) window.pulse.lyricsResize(resizing.pending);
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
  stage.classList.toggle('is-locked', !!settings.lyricsLocked);
  configure();
});

window.pulse.onNowPlaying(applyNowPlaying);
window.pulse.onTimeline(applyTimeline);

(async () => {
  settings = await window.pulse.getSettings();
  stage.classList.toggle('is-locked', !!settings.lyricsLocked);
  configure();
  applyNowPlaying(await window.pulse.watchNowPlaying());
  applyTimeline(await window.pulse.getTimeline());
  await document.fonts.ready;
  requestAnimationFrame(loop);
})();
