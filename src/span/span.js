'use strict';

/**
 * Span: every monitor as one canvas.
 *
 * Each display has its own window, but every window draws in desk
 * coordinates (where its display sits in the whole arrangement, from the URL)
 * and keeps time by the system clock, which all of them share. A beat is
 * heard by the first window only; the main process stamps it with the time
 * and hands the same pulse to every window. So a wave that leaves the right
 * edge of one screen arrives on the left edge of the next at the moment it
 * should, and a ring from the middle of the desk crosses the bezels intact.
 */

const canvas = document.getElementById('canvas');
const { mix } = colourHelpers();

let pulses = [];          // { at, strength, seq } from the main process
let seenBeatAt = 0;

/* ------------------------------------------------------------------ helpers */

function colourHelpers() {
  const cache = new Map();
  function rgb(hex) {
    if (!cache.has(hex)) {
      const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
      cache.set(hex, [(v >> 16) & 255, (v >> 8) & 255, v & 255]);
    }
    return cache.get(hex);
  }
  return {
    mix(stops, t) {
      const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
      const i = Math.floor(x);
      const a = rgb(stops[i]);
      const b = rgb(stops[Math.min(stops.length - 1, i + 1)]);
      const k = x - i;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k].map(Math.round);
    },
  };
}

const rgba = (c, a) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

function colourAt(s, theme, t, now) {
  if (s.spanColorMode === 'rainbow') {
    const hue = (t * 360 + now * 0.01) % 360;
    return hsl(hue, 0.85, 0.62);
  }
  return mix(theme.stops, t);
}

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/* --------------------------------------------------------------- patterns */

/**
 * The desk, the time and where this display sits. `gx` is a desk x for a
 * local one: everything is computed in desk space and drawn shifted back.
 */
function view(live) {
  const p = live.params;
  return {
    left: p.x || 0,
    top: p.y || 0,
    deskW: p.deskW || live.size.width,
    deskH: p.deskH || live.size.height,
  };
}

/** Ribbons of light across the whole desk, shaped by the spectrum. */
function drawRibbons(ctx, frame, v, s, theme, now, strength) {
  const { width, height, bands } = frame;
  const count = 4;
  const speed = Number(s.spanSpeed) || 1;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let r = 0; r < count; r++) {
    const colour = colourAt(s, theme, r / (count - 1), now);
    const band = bands[Math.min(bands.length - 1, 4 + r * 14)];
    const amplitude = v.deskH * (0.05 + band * 0.16 * strength + frame.beat * 0.03);
    const centre = v.deskH * (0.32 + r * 0.12);
    const k = (Math.PI * 2) / (v.deskW * (0.55 + r * 0.17));
    const phase = now * 0.00035 * speed * (r % 2 ? -1 : 1) + r * 1.7;
    ctx.beginPath();
    for (let x = -10; x <= width + 10; x += 12) {
      const gx = v.left + x;
      const y = centre + Math.sin(gx * k + phase) * amplitude + Math.sin(gx * k * 2.3 - phase * 1.4) * amplitude * 0.3 - v.top;
      if (x === -10) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    const alpha = (0.18 + band * 0.5) * strength;
    ctx.strokeStyle = rgba(colour, alpha * 0.35);
    ctx.lineWidth = 18 + band * 26;
    ctx.stroke();
    ctx.strokeStyle = rgba(colour, Math.min(1, alpha * 1.4));
    ctx.lineWidth = 1.6 + band * 2.4;
    ctx.stroke();
  }
  ctx.restore();
  return height;
}

/** Where a pulse's wave front is on the desk, or null once it has left. */
function frontOf(pulse, s, v, now) {
  const speed = Number(s.spanSpeed) || 1;
  const crossing = 1500 / speed;            // ms to cross the whole desk once
  const t = (now - pulse.at) / crossing;
  const margin = v.deskW * 0.1;
  const run = v.deskW + margin * 2;
  if (s.spanPattern === 'bounce') {
    if (t > 2) return null;
    const leg = t <= 1 ? t : 2 - t;          // out and back
    const fromLeft = pulse.seq % 2 === 0;
    const x = (fromLeft ? leg : 1 - leg) * run - margin;
    return { x, life: 1 - t / 2 };
  }
  if (t > 1) return null;
  const toRight = s.spanDirection !== 'left';
  return { x: (toRight ? t : 1 - t) * run - margin, life: 1 - t };
}

function drawFronts(ctx, frame, v, s, theme, now) {
  const { width, height, bands } = frame;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const pulse of pulses) {
    const front = frontOf(pulse, s, v, now);
    if (!front) continue;
    const x0 = front.x - v.left;
    if (x0 < -v.deskW * 0.3 || x0 > width + v.deskW * 0.3) continue;
    const colour = colourAt(s, theme, (pulse.seq % 7) / 6, now);
    const strength = pulse.strength * front.life;
    // A wavering wall of light, its shape taken from the spectrum.
    const thickness = 40 + strength * 160;
    ctx.beginPath();
    for (let y = -10; y <= height + 10; y += 10) {
      const gy = v.top + y;
      const band = bands[Math.floor((gy / v.deskH) * (bands.length - 1)) % bands.length] || 0;
      const x = x0 + Math.sin(gy * 0.012 + now * 0.004) * 18 * strength + band * 60 * strength;
      if (y === -10) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rgba(colour, 0.2 * strength);
    ctx.lineWidth = thickness;
    ctx.stroke();
    ctx.strokeStyle = rgba(colour, 0.45 * strength);
    ctx.lineWidth = thickness * 0.25;
    ctx.stroke();
    ctx.strokeStyle = rgba([255, 255, 255], 0.75 * strength);
    ctx.lineWidth = 2 + strength * 3;
    ctx.stroke();
  }
  ctx.restore();
}

function drawRings(ctx, frame, v, s, theme, now) {
  const speed = Number(s.spanSpeed) || 1;
  const reach = Math.hypot(v.deskW, v.deskH) * 0.6;
  const cx = v.deskW / 2 - v.left;
  const cy = v.deskH / 2 - v.top;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const pulse of pulses) {
    const t = (now - pulse.at) / (1800 / speed);
    if (t < 0 || t > 1) continue;
    const radius = reach * (1 - Math.pow(1 - t, 2.2));
    const strength = pulse.strength * (1 - t);
    const colour = colourAt(s, theme, (pulse.seq % 7) / 6, now);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(colour, 0.22 * strength);
    ctx.lineWidth = 30 + 120 * strength;
    ctx.stroke();
    ctx.strokeStyle = rgba(colour, 0.9 * strength);
    ctx.lineWidth = 2 + 4 * strength;
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------- loop */

function draw(frame, live) {
  const { ctx, width, height } = frame;
  const s = live.settings();
  const theme = s.spanColorMode === 'art' ? live.themeFor('art') : live.themeFor('widget');
  const now = Date.now();
  const v = view(live);

  // The first window listens for the whole desk.
  if (!live.params.index && frame.beatAt !== seenBeatAt) {
    seenBeatAt = frame.beatAt;
    if (frame.live > 0.5) window.pulse.spanBeat(Math.min(1, 0.45 + frame.bass));
  }
  pulses = pulses.filter((pulse) => now - pulse.at < 4000);

  if (s.spanTrails) {
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, 0.2 * frame.step)})`;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
  }

  const pattern = s.spanPattern;
  drawRibbons(ctx, frame, v, s, theme, now, pattern === 'ribbons' ? 1 : 0.35);
  if (pattern === 'center') drawRings(ctx, frame, v, s, theme, now);
  else if (pattern !== 'ribbons') drawFronts(ctx, frame, v, s, theme, now);
  else drawBeads(ctx, frame, v, s, theme, now);
}

/** In ribbon mode a pulse is a bright bead racing along the ribbons. */
function drawBeads(ctx, frame, v, s, theme, now) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const pulse of pulses) {
    const front = frontOf(pulse, s, v, now);
    if (!front) continue;
    const x = front.x - v.left;
    if (x < -200 || x > frame.width + 200) continue;
    const colour = colourAt(s, theme, (pulse.seq % 7) / 6, now);
    const r = 30 + pulse.strength * 70;
    for (let i = 0; i < 4; i++) {
      const y = v.deskH * (0.32 + i * 0.12) - v.top;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, rgba([255, 255, 255], 0.9 * front.life));
      glow.addColorStop(0.25, rgba(colour, 0.6 * front.life));
      glow.addColorStop(1, rgba(colour, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  ctx.restore();
}

window.pulse.onSpanPulse((pulse) => {
  pulses.push(pulse);
});

window.WeyvLive.start({ canvas, opaque: true, draw, idleRate: 30 });
