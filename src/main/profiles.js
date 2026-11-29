'use strict';

/**
 * Profiles: saved layouts ("Work", "Gaming", "Night") that put every widget
 * back the way it was, switched from the tray or the dashboard, or on their
 * own at a time of day or while a chosen app is running.
 *
 * A profile is { id, name, values, time, app }:
 *   values  a copy of the settings that make up a layout (see LAYOUT_SKIP)
 *   time    'HH:MM' to switch to it at, or null
 *   app     an exe name ('game.exe') to switch to it for, or null
 *
 * They live in the settings (`profiles`, `profileActive`, `profileAuto`), so
 * every window hears about them the way it hears about anything else.
 *
 * Switching on its own, in order:
 *   1. While a profile's app is running, that profile is on. When the app
 *      closes, whatever was on before comes back.
 *   2. Otherwise a profile takes over when its time of day arrives, including
 *      one that arrived while the PC was asleep. Picking another by hand
 *      afterwards sticks until the next profile's time. At startup, if two or
 *      more profiles have times (a schedule), the one whose time came round
 *      most recently is put on.
 */

const settings = require('./settings');
const win32 = require('./win32');

// Settings that belong to the PC or the person rather than to a layout.
const LAYOUT_SKIP = new Set([
  'profiles', 'profileActive', 'profileAuto',
  'proKey', 'proChecked', 'proLegacy', 'proTrialUsed', 'proClock',
  'skippedVersion', 'launchAtLogin', 'source',
  'saverEnabled', 'saverTimeout', 'saverPrevious',
  'lyricsSongOffsets', 'weatherPlace', 'weatherUnits',
]);

const MAX_PROFILES = 24;
const CHECK_MS = 5000;

let options = { patch: () => {}, isPro: () => true };
let timer = null;
// Set while an app's profile is on: { id, back } where back is the profile to return to.
let hold = null;
// When the times were last looked at (ms), so each arrival is acted on once.
let lastCheck = 0;

const list = () => (Array.isArray(settings.load().profiles) ? settings.load().profiles : []);
const find = (id) => list().find((profile) => profile.id === id) || null;

/** The current layout, as a profile's values. */
function capture() {
  const config = settings.load();
  const values = {};
  for (const key of Object.keys(settings.DEFAULTS)) {
    if (!LAYOUT_SKIP.has(key)) values[key] = JSON.parse(JSON.stringify(config[key] ?? null));
  }
  return values;
}

function cleanName(name, fallback) {
  const text = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return text || fallback;
}

/** 'HH:MM', or null for anything else. */
function cleanTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
}

/** 'Game' -> 'game.exe'; null for nothing. */
function cleanApp(value) {
  let text = String(value || '').trim().replace(/^.*[\\/]/, '').slice(0, 80);
  if (!text) return null;
  if (!/\.[a-z0-9]+$/i.test(text)) text += '.exe';
  return text;
}

function nextName() {
  const taken = new Set(list().map((profile) => profile.name.toLowerCase()));
  for (let n = list().length + 1; ; n++) {
    const name = `Profile ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Save the current layout as a new profile, which becomes the active one. */
function save(name) {
  if (!options.isPro()) return { ok: false, error: 'Profiles are part of Weyv Pro.' };
  if (list().length >= MAX_PROFILES) return { ok: false, error: `That’s the most profiles Weyv keeps (${MAX_PROFILES}). Delete one first.` };
  const profile = {
    id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    name: cleanName(name, nextName()),
    values: capture(),
    time: null,
    app: null,
  };
  options.patch({ profiles: [...list(), profile], profileActive: profile.id });
  return { ok: true, id: profile.id };
}

/** Switch to a profile. `byRule` is set when Weyv, not the person, chose it. */
function apply(id, byRule = false) {
  if (!options.isPro()) return { ok: false, error: 'Profiles are part of Weyv Pro.' };
  const profile = find(id);
  if (!profile) return { ok: false, error: 'That profile no longer exists.' };
  // Settings added since it was saved keep whatever they are now.
  const values = {};
  for (const [key, value] of Object.entries(profile.values || {})) {
    if (key in settings.DEFAULTS && !LAYOUT_SKIP.has(key)) values[key] = JSON.parse(JSON.stringify(value));
  }
  // Chosen by hand while an app's profile is on: that choice is what stays.
  if (!byRule && hold) hold = { id: hold.id, back: id, overridden: true };
  options.patch({ ...values, profileActive: id });
  settings.saveNow();
  return { ok: true };
}

/** Rename it, set when it switches on its own, or overwrite it with the current layout. */
function update(id, changes = {}) {
  if (!options.isPro()) return { ok: false, error: 'Profiles are part of Weyv Pro.' };
  const profile = find(id);
  if (!profile) return { ok: false, error: 'That profile no longer exists.' };
  const next = { ...profile };
  if (changes.name !== undefined) next.name = cleanName(changes.name, profile.name);
  if (changes.time !== undefined) next.time = cleanTime(changes.time);
  if (changes.app !== undefined) next.app = cleanApp(changes.app);
  if (changes.capture) next.values = capture();
  const patch = { profiles: list().map((entry) => (entry.id === id ? next : entry)) };
  if (changes.capture) patch.profileActive = id;
  options.patch(patch);
  return { ok: true };
}

function remove(id) {
  const patch = { profiles: list().filter((profile) => profile.id !== id) };
  if (settings.load().profileActive === id) patch.profileActive = null;
  if (hold && (hold.id === id || hold.back === id)) hold = null;
  options.patch(patch);
  return { ok: true };
}

/** Apps open right now, for the "while this app is running" picker. */
function apps() {
  try {
    const own = new Set(['weyv.exe', 'electron.exe', 'applicationframehost.exe', 'textinputhost.exe', 'systemsettings.exe']);
    return win32.windowedApps().filter((name) => !own.has(name.toLowerCase()));
  } catch {
    return [];
  }
}

/** When each timed profile's time last came round: [{ profile, at }] newest first. */
function arrivals(profiles, now) {
  const found = [];
  for (const profile of profiles) {
    const time = cleanTime(profile.time);
    if (!time) continue;
    const at = new Date(now);
    at.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
    if (at.getTime() > now) at.setDate(at.getDate() - 1);
    found.push({ profile, at: at.getTime() });
  }
  return found.sort((a, b) => b.at - a.at);
}

/**
 * The profile to switch to for the time of day, or null: one whose time
 * arrived since `since`. With no `since` (startup, or a gap of over a day)
 * it is the most recent arrival, but only when there is a schedule of two or
 * more; a lone "Night at 22:00" should wait for 22:00.
 */
function timedProfile(profiles, since, now = Date.now()) {
  const found = arrivals(profiles, now);
  if (!found.length) return null;
  if (!since || now - since > 86400000) return found.length >= 2 ? found[0].profile : null;
  return found[0].at > since ? found[0].profile : null;
}

function check() {
  const config = settings.load();
  if (!config.profileAuto || !options.isPro()) {
    hold = null;
    return;
  }
  const profiles = list();
  const active = config.profileActive;

  // 1. An app's profile, for as long as the app is open.
  const withApp = profiles.filter((profile) => profile.app);
  let running = null;
  if (withApp.length) {
    let names;
    try {
      names = win32.processNames();
    } catch {
      names = new Set();
    }
    running = withApp.find((profile) => names.has(profile.app.toLowerCase())) || null;
  }
  if (running) {
    if (!hold || hold.id !== running.id) {
      // Coming from another app's profile, the one to return to stays the same.
      hold = { id: running.id, back: hold ? hold.back : active };
      if (active !== running.id) apply(running.id, true);
    }
    return;
  }

  // 2. The time of day, and going back once the app has closed.
  const now = Date.now();
  const timed = timedProfile(profiles, lastCheck, now);
  lastCheck = now;
  let target = timed ? timed.id : null;
  if (hold) {
    // A profile picked by hand during the hold is already on; leave it.
    if (!target && !hold.overridden && hold.back && find(hold.back)) target = hold.back;
    hold = null;
  }
  if (target && target !== settings.load().profileActive) apply(target, true);
}

/** Start or stop watching, depending on whether any profile switches on its own. */
function changed() {
  const config = settings.load();
  const needed = !!config.profileAuto && list().some((profile) => profile.app || cleanTime(profile.time));
  if (needed && !timer) {
    timer = setInterval(check, CHECK_MS);
    // Soon, not at once: the widgets are still opening at startup.
    setTimeout(() => timer && check(), 1500);
  } else if (!needed && timer) {
    clearInterval(timer);
    timer = null;
    hold = null;
    lastCheck = 0;
  }
}

function init(opts) {
  options = { ...options, ...opts };
  changed();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { init, stop, changed, save, apply, update, remove, apps, capture, timedProfile, LAYOUT_SKIP };
