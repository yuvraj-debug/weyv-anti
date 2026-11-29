'use strict';

/**
 * Finds a sharper copy of the current track's cover.
 *
 * The media session hands over whatever thumbnail the player chose: Spotify's
 * is 300px, and a YouTube tab gives a video frame. Apple Music's catalogue
 * serves the same covers up to 3000px and Deezer's up to 1200px, both from
 * public search endpoints that need no account or key, so the track is looked
 * up there by name.
 *
 * A wrong cover is worse than a blurry one, so a match has to agree on both
 * title and artist — and when the session's own thumbnail is square (real
 * album art, not a video frame) the candidate also has to look like it.
 */

const { net, nativeImage } = require('electron');

// Plenty for a 4K display, without shipping a 3000px JPEG over IPC.
const SIZE = 2000;
const TIMEOUT_MS = 8000;
const MAX_CACHE = 30;

// key -> Promise<result | null>, so a track that comes back is instant.
const cache = new Map();

/* ------------------------------------------------------------------ text */

// Bracketed asides that say nothing about which recording it is.
const NOISE = /\b(official|video|audio|lyrics?|lyric video|visuali[sz]er|music video|mv|hd|hq|4k|remaster(ed)?|explicit|clean|color coded|live performance|performance video|full album|out now|premiere)\b/i;

function normalize(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** A title without the "(Official Video)", "[Lyrics]", "feat. X" and "- 2011 Remaster" around it. */
function cleanTitle(title) {
  let text = String(title || '');
  text = text.replace(/[([{【]([^)\]}】]*)[)\]}】]/g, (whole, inner) =>
    NOISE.test(inner) || /^\s*(feat|ft|with)\b/i.test(inner) ? ' ' : whole);
  text = text.replace(/\s+[-–—]\s+(\d{4}\s+)?(remaster(ed)?|mono|stereo|single version|radio edit|bonus track).*$/i, '');
  text = text.replace(/\s+(feat|ft)\.?\s.+$/i, '');
  text = text.replace(/\s*\|.*$/, '');
  return text.replace(/\s+/g, ' ').trim();
}

/** A channel or credit name reduced to the artist: "ArtistVEVO", "Artist - Topic". */
function cleanArtist(artist) {
  return String(artist || '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+official$/i, '')
    .split(/\s*(?:,|;|\bfeat\.?|\bft\.?|&|\bx\b)\s*/i)[0]
    .trim();
}

/**
 * What to search for. Video titles are usually "Artist - Title (Official
 * Video)" with the channel as the artist, so a dash that splits off the
 * artist (or appears in a browser, where the channel is often a label) wins.
 */
function parseTrack(track) {
  const rawTitle = String(track.title || '');
  let artist = cleanArtist(track.artist);
  let title = rawTitle;

  const dash = rawTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    const left = normalize(dash[1]);
    const fromPlayer = /spotify|music\.ui|itunes|applemusic|tidal|deezer|foobar|musicbee|aimp/i.test(track.app || '');
    if (!artist || left.includes(normalize(artist)) || normalize(artist).includes(left) || !fromPlayer) {
      artist = cleanArtist(dash[1]);
      title = dash[2];
    }
  }

  return { title: cleanTitle(title), artist, album: cleanTitle(track.album || '') };
}

function words(text) {
  return normalize(text).split(' ').filter(Boolean);
}

/** 0..1: how much of the shorter name the longer one contains, word for word. */
function similarity(a, b) {
  const left = words(a);
  const right = words(b);
  if (!left.length || !right.length) return 0;
  if (left.join(' ') === right.join(' ')) return 1;
  const bag = new Set(right);
  const shared = left.filter((word) => bag.has(word)).length;
  return shared / Math.max(left.length, right.length) * 0.6 + shared / Math.min(left.length, right.length) * 0.4;
}

function score(wanted, candidate) {
  const title = similarity(wanted.title, cleanTitle(candidate.title));
  const artist = Math.max(similarity(wanted.artist, candidate.artist), similarity(wanted.artist, cleanArtist(candidate.artist)));
  if (title < 0.6 || artist < 0.5) return 0;
  const album = wanted.album && candidate.album ? similarity(wanted.album, cleanTitle(candidate.album)) : 0;
  // With no album to go on, the original release beats a remix EP or live album.
  const variant = /\b(remix(es)?|live|karaoke|instrumental|tribute|acoustic|sped up|slowed)\b/i;
  const offCut = variant.test(candidate.album || '') && !variant.test(wanted.title) && !variant.test(wanted.album) ? 0.2 : 0;
  return title * 0.55 + artist * 0.45 + album * 0.15 - offCut;
}

/* --------------------------------------------------------------- network */

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await net.fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url) {
  return (await fetchWithTimeout(url)).json();
}

async function fetchImage(url) {
  const buffer = Buffer.from(await (await fetchWithTimeout(url)).arrayBuffer());
  const image = nativeImage.createFromBuffer(buffer);
  if (image.isEmpty()) throw new Error('not an image');
  return { buffer, image };
}

async function searchApple(wanted) {
  const term = encodeURIComponent(`${wanted.artist} ${wanted.title}`);
  const data = await fetchJson(`https://itunes.apple.com/search?term=${term}&entity=song&limit=15`);
  return (data.results || [])
    .filter((item) => item.artworkUrl100)
    .map((item) => ({
      source: 'Apple Music',
      title: item.trackName,
      artist: item.artistName,
      album: item.collectionName,
      thumb: item.artworkUrl100,
      full: item.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${SIZE}x${SIZE}bb.jpg`),
    }));
}

async function searchDeezer(wanted) {
  const q = encodeURIComponent(`${wanted.artist} ${wanted.title}`);
  const data = await fetchJson(`https://api.deezer.com/search?q=${q}&limit=15`);
  return (data.data || [])
    .filter((item) => item.album && item.album.md5_image)
    .map((item) => {
      const base = `https://e-cdns-images.dzcdn.net/images/cover/${item.album.md5_image}`;
      return {
        source: 'Deezer',
        title: item.title,
        artist: item.artist && item.artist.name,
        album: item.album.title,
        thumb: `${base}/100x100-000000-80-0-0.jpg`,
        // Deezer's CDN tops out at 1200px whatever is asked for.
        full: `${base}/1200x1200-000000-80-0-0.jpg`,
      };
    });
}

/* ----------------------------------------------------------------- images */

const PROBE = 12;

/** A tiny RGB fingerprint, for "is this the same picture" rather than "is it identical". */
function fingerprint(image) {
  const bitmap = image.resize({ width: PROBE, height: PROBE, quality: 'good' }).toBitmap();
  const out = new Float32Array(PROBE * PROBE * 3);
  // toBitmap is BGRA.
  for (let i = 0, j = 0; i < bitmap.length; i += 4, j += 3) {
    out[j] = bitmap[i + 2];
    out[j + 1] = bitmap[i + 1];
    out[j + 2] = bitmap[i];
  }
  return out;
}

function difference(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length / 255;
}

/** The session's own art, when it is album art rather than a video frame. */
function referenceFrom(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith('data:image')) return null;
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  if (Math.abs(width / height - 1) > 0.04) return null;
  return { width, print: fingerprint(image) };
}

/* ------------------------------------------------------------------ lookup */

async function find(track) {
  const wanted = parseTrack(track);
  if (!wanted.title || !wanted.artist) return null;

  const results = await Promise.allSettled([searchApple(wanted), searchDeezer(wanted)]);
  const candidates = results
    .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
    .map((candidate) => ({ ...candidate, score: score(wanted, candidate) }))
    .filter((candidate) => candidate.score > 0)
    // Apple first on a tie: its covers are the larger ones.
    .sort((a, b) => b.score - a.score || (a.source === 'Apple Music' ? -1 : 1));
  if (!candidates.length) return null;

  const reference = referenceFrom(track.art);

  // Deduplicate by cover so one album's many listings are not probed twice.
  const seen = new Set();
  const shortlist = candidates.filter((candidate) => {
    if (seen.has(candidate.thumb)) return false;
    seen.add(candidate.thumb);
    return true;
  }).slice(0, reference ? 6 : 1);

  for (const candidate of shortlist) {
    try {
      if (reference) {
        const { image } = await fetchImage(candidate.thumb);
        // Different editions of an album often share a name but not a cover.
        if (difference(reference.print, fingerprint(image)) > 0.12) continue;
      }
      const { buffer, image } = await fetchImage(candidate.full);
      const { width, height } = image.getSize();
      if (reference && width <= reference.width) return null;
      return {
        art: `data:image/jpeg;base64,${buffer.toString('base64')}`,
        width,
        height,
        source: candidate.source,
      };
    } catch (error) {
      // One bad candidate should not end the search.
      if (process.argv.includes('--dev')) console.warn('[artwork]', candidate.source, error.message);
    }
  }
  return null;
}

function keyOf(track) {
  return [track.title, track.artist, track.album].map(normalize).join('|');
}

/** A sharper cover for this track, or null. Cached per track, failures included. */
function lookup(track) {
  if (!track || !track.title) return Promise.resolve(null);
  const key = keyOf(track);
  if (cache.has(key)) {
    const hit = cache.get(key);
    // Most recently used goes to the back of the eviction queue.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  const pending = find(track).catch((error) => {
    if (process.argv.includes('--dev')) console.warn('[artwork] lookup failed:', error.message);
    cache.delete(key); // a network hiccup is worth retrying next time
    return null;
  });
  cache.set(key, pending);
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return pending;
}

module.exports = { lookup, parseTrack, cleanTitle, score };
