'use strict';

/**
 * Finds the lyrics for whatever is playing.
 *
 * They come from LRCLIB (lrclib.net), a free, open lyrics database that needs
 * no account or key and serves time-synced lyrics in the LRC format. The
 * track is searched for by name, the same way the artwork lookup does it, and
 * the candidate whose length is closest to what the player reports wins: a
 * song often has several entries (album, deluxe, live), and only one of them
 * lines up with the recording that is actually playing.
 *
 * The result is plain data the lyrics widget renders:
 *   { lines: [{ time, text }], synced, instrumental }
 * or null when nothing was found. `time` is in milliseconds. A song with only
 * untimed lyrics comes back as { lines: [], untimed: true }: spreading them
 * across the song would only look out of sync, so the widget says so instead.
 */

const { net, app } = require('electron');
const { parseTrack, score } = require('./artwork');

const API = 'https://lrclib.net/api';
const TIMEOUT_MS = 10000;
const MAX_CACHE = 60;

// key -> Promise<result | null>, so a track that comes back is instant and a
// burst of requests for the same track makes one lookup.
const cache = new Map();

/* ---------------------------------------------------------------- parsing */

/**
 * LRC: "[mm:ss.xx]text", possibly several stamps on one line, an optional
 * "[offset:+/-ms]" header, and word stamps "<mm:ss.xx>" in the enhanced
 * variant, which are dropped here.
 */
function parseLrc(source) {
  const lines = [];
  let offset = 0;
  for (const raw of String(source || '').split(/\r?\n/)) {
    const header = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (header) {
      offset = Number(header[1]) || 0;
      continue;
    }
    const stamps = [];
    let rest = raw;
    let match;
    while ((match = rest.match(/^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/))) {
      const seconds = Number(match[2].replace(':', '.'));
      stamps.push(Number(match[1]) * 60000 + Math.round(seconds * 1000));
      rest = rest.slice(match[0].length);
    }
    if (!stamps.length) continue;
    const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    for (const time of stamps) lines.push({ time: Math.max(0, time - offset), text });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

/* ---------------------------------------------------------------- network */

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // LRCLIB asks clients to say who they are.
    const response = await net.fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': `Weyv/${app.getVersion()} (https://weyv-website.vercel.app)` },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function search(params) {
  const results = await fetchJson(`${API}/search?${new URLSearchParams(params)}`);
  return Array.isArray(results) ? results : [];
}

/* ---------------------------------------------------------------- ranking */

/**
 * Name match first; then the length has to agree with the player's (when it
 * reports one), then synced beats plain.
 */
function rank(wanted, durationMs, candidate) {
  const names = score(wanted, {
    title: candidate.trackName,
    artist: candidate.artistName,
    album: candidate.albumName,
  });
  if (names <= 0) return 0;
  let value = names;
  if (durationMs > 0 && candidate.duration > 0) {
    // Versions that run a few seconds apart can be timed differently, so a
    // near-exact length outweighs a matching album name.
    const off = Math.abs(candidate.duration - durationMs / 1000);
    if (off > 12) return 0;
    value += off <= 2 ? 0.6 - off * 0.05 : 0.4 * (1 - off / 12);
  }
  if (candidate.syncedLyrics) value += 0.3;
  else if (candidate.plainLyrics) value += 0.05;
  else if (!candidate.instrumental) return 0;
  return value;
}

function toResult(candidate) {
  if (candidate.instrumental && !candidate.syncedLyrics && !candidate.plainLyrics) {
    return { lines: [], synced: false, instrumental: true };
  }
  if (candidate.syncedLyrics) {
    const lines = parseLrc(candidate.syncedLyrics);
    if (lines.length) return { lines, synced: true, instrumental: false };
  }
  return candidate.plainLyrics && candidate.plainLyrics.trim() ? { lines: [], synced: false, instrumental: false, untimed: true } : null;
}

async function find(track) {
  const wanted = parseTrack(track);
  if (!wanted.title) return null;

  let candidates = await search({ track_name: wanted.title, ...(wanted.artist ? { artist_name: wanted.artist } : {}) });
  // Some entries file the artist differently ("A & B", a band's full name).
  if (!candidates.length) candidates = await search({ q: `${wanted.artist} ${wanted.title}`.trim() });

  const scored = candidates
    .map((candidate) => ({ candidate, value: rank(wanted, track.duration || 0, candidate) }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!scored.length) return null;
  // Any upload with timing beats any without, however well the other's name matches.
  const timed = scored.filter((entry) => entry.candidate.syncedLyrics);
  return toResult(mostAgreed(timed.length ? timed : scored));
}

/**
 * Popular songs are uploaded many times, and the top few often score the
 * same. Most uploads are timed alike, but an odd one out can run a second
 * late on every line, so among the near-best synced ones take the one whose
 * timing the most others agree with. Ties go to the higher score.
 */
function mostAgreed(scored) {
  const close = scored.filter((entry) => entry.candidate.syncedLyrics && entry.value >= scored[0].value - 0.25);
  if (close.length < 3) return scored[0].candidate;
  const timings = close.map((entry) => lineTimes(entry.candidate.syncedLyrics));
  let best = 0;
  let bestVotes = -1;
  timings.forEach((mine, i) => {
    const votes = timings.filter((theirs, j) => j !== i && agree(mine, theirs)).length;
    if (votes > bestVotes) {
      best = i;
      bestVotes = votes;
    }
  });
  return close[best].candidate;
}

/** Each distinct line's text -> when it is first sung. */
function lineTimes(source) {
  const times = new Map();
  for (const line of parseLrc(source)) {
    const text = line.text.toLowerCase();
    if (text && !times.has(text)) times.set(text, line.time);
  }
  return times;
}

/** Whether two uploads sing most of the lines they share within a third of a second. */
function agree(a, b) {
  let shared = 0;
  let close = 0;
  for (const [text, time] of a) {
    if (!b.has(text)) continue;
    shared++;
    if (Math.abs(time - b.get(text)) <= 350) close++;
  }
  return shared >= 4 && close / shared >= 0.6;
}

/**
 * `track` is { title, artist, album, app, duration } with duration in ms (0 when
 * the player doesn't say). Resolves to the lyrics, null when there are none,
 * or { failed: true } when the lookup couldn't be made (offline, site down),
 * which is worth trying again.
 */
function lookup(track) {
  if (!track || !track.title) return Promise.resolve(null);
  // The length is part of the key: it decides which version is picked, and a
  // lookup made before the player reported it must not answer for one made after.
  const key = [track.title, track.artist, track.album, Math.round((track.duration || 0) / 1000)].join('\n').toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const pending = find(track).catch((error) => {
    // Offline or the site is down: don't remember the miss, try again next time.
    cache.delete(key);
    if (process.argv.includes('--dev')) console.warn('[lyrics]', error.message);
    return { failed: true };
  });
  cache.set(key, pending);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return pending;
}

module.exports = { lookup, parseLrc };
