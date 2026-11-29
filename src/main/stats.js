'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const nowplaying = require('./nowplaying');

/**
 * Listening stats, kept on this PC only: seconds listened per day, and per
 * artist per day. Counted while a track is reported as Playing, for as long
 * as the stats widget is on. Days older than KEEP_DAYS are dropped.
 *
 * File: <userData>/stats.json  { days: { '2026-11-03': { seconds, tracks, artists: { name: seconds } } } }
 */

const KEEP_DAYS = 120;
const TICK_MS = 5000;

let data = null;
let unlisten = null;
let ticker = null;
let current = { playing: false };
let lastTrack = '';
let lastTick = 0;
let saveTimer = null;
let onChange = () => {};

const file = () => path.join(app.getPath('userData'), 'stats.json');

/** The local date, as YYYY-MM-DD. */
function dayKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function load() {
  if (data) return data;
  try {
    data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!data || typeof data.days !== 'object') data = { days: {} };
  } catch {
    data = { days: {} };
  }
  return data;
}

function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(file(), JSON.stringify(data));
    } catch (error) {
      console.warn('[stats] could not save:', error.message);
    }
  }, 2000);
}

function prune() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
  const oldest = dayKey(cutoff);
  for (const key of Object.keys(data.days)) if (key < oldest) delete data.days[key];
}

function today() {
  const key = dayKey();
  if (!data.days[key]) {
    data.days[key] = { seconds: 0, tracks: 0, artists: {} };
    prune();
  }
  return data.days[key];
}

const isPlaying = () => current.playing && (current.status || 'Playing') === 'Playing';

/** Add the time since the last tick, if music was playing all along. */
function tick() {
  const now = Date.now();
  const elapsed = lastTick ? Math.min(TICK_MS * 2, now - lastTick) / 1000 : 0;
  lastTick = now;
  if (!elapsed || !isPlaying()) return;
  load();
  const day = today();
  day.seconds += elapsed;
  const artist = (current.artist || '').trim();
  if (artist) day.artists[artist] = (day.artists[artist] || 0) + elapsed;
  save();
  onChange();
}

function track(state) {
  tick();
  current = state || { playing: false };
  const id = current.playing ? `${current.artist}\u0000${current.title}` : '';
  if (id && id !== lastTrack && isPlaying()) {
    load();
    today().tracks += 1;
    save();
  }
  if (id) lastTrack = id;
  onChange();
}

/** Start or stop counting, following the widget's switch. */
function setActive(active) {
  if (active && !unlisten) {
    load();
    lastTick = Date.now();
    unlisten = nowplaying.listen(track);
    ticker = setInterval(tick, TICK_MS);
  } else if (!active && unlisten) {
    tick();
    unlisten();
    unlisten = null;
    clearInterval(ticker);
    ticker = null;
  }
}

/** A summary for the widget. */
function summary() {
  load();
  const days = data.days;
  const now = new Date();
  const todayEntry = days[dayKey(now)] || { seconds: 0, tracks: 0, artists: {} };

  // The last seven days, for the total and the little bar chart.
  const week = [];
  const weekArtists = {};
  let weekSeconds = 0;
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const entry = days[dayKey(d)];
    const seconds = entry ? entry.seconds : 0;
    week.push({ day: dayKey(d), label: d.toLocaleDateString(undefined, { weekday: 'narrow' }), seconds });
    weekSeconds += seconds;
    if (entry) for (const [name, s] of Object.entries(entry.artists || {})) weekArtists[name] = (weekArtists[name] || 0) + s;
  }

  // Days in a row with at least a minute of music, counting today only if it has one.
  let streak = 0;
  for (let i = 0; i < KEEP_DAYS; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const entry = days[dayKey(d)];
    if (entry && entry.seconds >= 60) streak++;
    else if (i > 0) break;
  }

  const top = Object.entries(weekArtists)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, seconds]) => ({ name, seconds }));

  return {
    today: todayEntry.seconds,
    todayTracks: todayEntry.tracks,
    week: weekSeconds,
    days: week,
    streak,
    top,
    playing: isPlaying() ? { title: current.title, artist: current.artist } : null,
  };
}

function init(changed) {
  onChange = changed;
}

function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      fs.writeFileSync(file(), JSON.stringify(data));
    } catch {}
  }
}

/** Forget everything. */
function reset() {
  data = { days: {} };
  try {
    fs.writeFileSync(file(), JSON.stringify(data));
  } catch {}
  onChange();
}

module.exports = { init, setActive, summary, flush, reset };
