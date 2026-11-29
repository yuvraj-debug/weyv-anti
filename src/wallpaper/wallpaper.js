'use strict';

/**
 * Living wallpaper: the user's picture (or their current Windows wallpaper)
 * behind the desktop icons, cut into layers that move with the music.
 *
 * The background drifts slowly; the foreground sits a little closer, drifts
 * the other way and swells on the bass, so mountains, skylines and figures
 * breathe with the kick. Bright points in the background flicker on the
 * highs, and a soft light blooms from the brightest part of the sky on every
 * beat. Layers come from layers.js.
 */

const canvas = document.getElementById('canvas');

let picture = null;      // the loaded Image
let layers = null;       // from WeyvLayers.split
let foreground = null;   // the picture with the background cut away, full size
let loadToken = 0;
let fit = { x: 0, y: 0, width: 0, height: 0 };
let light = 0;
let lastBeatAt = 0;
const sparkleSprite = makeSprite();

/* ---------------------------------------------------------------- loading */

async function load(settings) {
  const token = ++loadToken;
  const url = await window.pulse.getWallpaperImage(false);
  if (token !== loadToken) return;
  if (!url) {
    picture = null;
    layers = null;
    return;
  }
  const image = new Image();
  image.onload = () => {
    if (token !== loadToken) return;
    picture = image;
    rebuild(settings);
  };
  image.src = url;
}

/** Re-cut the picture: on load and whenever the split setting changes. */
function rebuild(settings) {
  if (!picture) return;
  layers = window.WeyvLayers.split(picture, settings.wallpaperSplit);
  // Bake the foreground once at a sensible size, so each frame is one draw.
  const scale = Math.min(1, 2560 / picture.naturalWidth);
  const fg = document.createElement('canvas');
  fg.width = Math.round(picture.naturalWidth * scale);
  fg.height = Math.round(picture.naturalHeight * scale);
  const ctx = fg.getContext('2d');
  ctx.drawImage(picture, 0, 0, fg.width, fg.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(layers.mask, 0, 0, fg.width, fg.height);
  foreground = layers.layered ? fg : null;
}

function makeSprite() {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.18, 'rgba(255, 255, 255, 0.55)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return sprite;
}

/* ---------------------------------------------------------------- drawing */

function layout(width, height, mode) {
  const iw = picture.naturalWidth;
  const ih = picture.naturalHeight;
  const scale = mode === 'contain' ? Math.min(width / iw, height / ih) : Math.max(width / iw, height / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

/** Draw `source` filling the fitted box, zoomed by `zoom` about (ax, ay) and shifted. */
function place(ctx, source, zoom, ax, ay, dx, dy) {
  const w = fit.width * zoom;
  const h = fit.height * zoom;
  const x = fit.x + (fit.width - w) * ax + dx;
  const y = fit.y + (fit.height - h) * ay + dy;
  ctx.drawImage(source, x, y, w, h);
}

function draw(frame, live) {
  const { ctx, width, height, time } = frame;
  const s = live.settings();

  if (!picture) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    return;
  }
  fit = layout(width, height, s.wallpaperFit);

  const bassAmount = Number(s.wallpaperBass) || 0;
  const depth = Number(s.wallpaperDepth) || 0;
  const t = time / 1000;
  // A slow figure-of-eight, so the scene never sits dead still.
  const driftX = Math.sin(t * 0.07) * 14 * depth;
  const driftY = Math.sin(t * 0.11) * 6 * depth;
  const kick = frame.bass * frame.live;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  // The background sits a little zoomed in so drifting never shows an edge.
  const room = 1.03 + 0.02 * depth;
  place(ctx, picture, room + kick * 0.006 * bassAmount, 0.5, 0.5, -driftX, -driftY);

  if (foreground) {
    // Closer layer: drifts the other way and swells from its base on the bass.
    const swell = room + 0.012 * depth + kick * 0.035 * bassAmount + frame.beat * 0.012 * bassAmount;
    place(ctx, foreground, swell, 0.5, 0.92, driftX * 1.6, driftY * 1.2);
  }

  drawSparkles(ctx, frame, s, driftX, driftY);
  drawLight(ctx, frame, s, width, height);

  // A breath of vignette, deeper on the bass, so the edges stay calm.
  const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.hypot(width, height) * 0.6);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, `rgba(0, 0, 0, ${0.22 + kick * 0.12})`);
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

function drawSparkles(ctx, frame, s, driftX, driftY) {
  const amount = Number(s.wallpaperSparkle) || 0;
  if (!amount || !layers || !layers.sparkles.length) return;
  const t = frame.time / 1000;
  const highs = frame.treble * frame.live;
  const base = Math.min(fit.width, fit.height) * 0.012;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const point of layers.sparkles) {
    // Each point twinkles on its own clock, and the highs make all of them flare.
    const twinkle = 0.5 + 0.5 * Math.sin(t * 3 * point.rate + point.phase);
    const flare = Math.pow(twinkle, 3) * (0.25 + highs * 1.6) + frame.beat * 0.25 * twinkle;
    const alpha = Math.min(1, flare * amount * (point.sky ? 1 : 0.6));
    if (alpha < 0.03) continue;
    const size = base * point.size * (0.8 + flare * 0.9);
    const shift = point.sky ? -1 : 1.6;
    const x = fit.x + point.x * fit.width + driftX * shift;
    const y = fit.y + point.y * fit.height + driftY * shift;
    ctx.globalAlpha = alpha;
    ctx.drawImage(sparkleSprite, x - size, y - size, size * 2, size * 2);
  }
  ctx.restore();
}

function drawLight(ctx, frame, s, width, height) {
  if (!s.wallpaperLight || !layers) return;
  if (frame.beatAt !== lastBeatAt) {
    lastBeatAt = frame.beatAt;
    light = Math.max(light, 0.55 + frame.bass * 0.45);
  }
  light = Math.max(frame.beat * 0.4, light * Math.pow(0.93, frame.step));
  if (light < 0.02) return;
  const x = fit.x + layers.light.x * fit.width;
  const y = fit.y + layers.light.y * fit.height;
  const radius = Math.hypot(width, height) * (0.25 + light * 0.25);
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  const colour = frame.theme.glow || '#ffffff';
  glow.addColorStop(0, `rgba(255, 255, 255, ${0.16 * light})`);
  glow.addColorStop(0.3, hexToRgba(colour, 0.1 * light));
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function hexToRgba(hex, alpha) {
  const value = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

window.WeyvLive.start({
  canvas,
  opaque: true,
  draw(frame, live) {
    // The light picks up the visualizer's colours.
    frame.theme = live.themeFor('widget');
    draw(frame, live);
  },
  idleRate: 20,
  onSettings(next, previous) {
    if (!previous || previous.wallpaperImage !== next.wallpaperImage) load(next);
    else if (previous.wallpaperSplit !== next.wallpaperSplit) rebuild(next);
  },
});
