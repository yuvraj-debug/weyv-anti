'use strict';

/**
 * Screen glow: the music follows you while you work.
 *
 * A see-through window over each display that never takes a click, painting
 * light along the screen edges in the chosen style (see styles.js), a thin
 * skyline along the taskbar, and a pulse around the window in use. It draws
 * nothing else, and blanks itself over full-screen apps and games unless asked
 * not to.
 */

const canvas = document.getElementById('canvas');

const { mix, rgba, bandAt } = window.WeyvGlowStyles;

let focus = { frame: null, fullscreen: false };
let ring = 0;
let seenBeatAt = 0;

function edgesFor(mode, w, h) {
  const top = { x0: 0, y0: 0, x1: w, y1: 0, nx: 0, ny: 1 };
  const bottom = { x0: 0, y0: h, x1: w, y1: h, nx: 0, ny: -1 };
  const left = { x0: 0, y0: 0, x1: 0, y1: h, nx: 1, ny: 0 };
  const right = { x0: w, y0: 0, x1: w, y1: h, nx: -1, ny: 0 };
  if (mode === 'bottom') return [bottom];
  if (mode === 'sides') return [left, right];
  if (mode === 'none') return [];
  return [top, bottom, left, right];
}

/** The taskbar: whatever part of the display the work area leaves out. */
function taskbarRect(p, w, h) {
  const work = { x: p.workX || 0, y: p.workY || 0, w: p.workW || w, h: p.workH || h };
  if (work.h < h - 4) {
    return work.y > 0 ? { x: 0, y: 0, w, h: work.y, edge: 'top' } : { x: 0, y: work.h, w, h: h - work.h, edge: 'bottom' };
  }
  if (work.w < w - 4) {
    return work.x > 0 ? { x: 0, y: 0, w: work.x, h, edge: 'left' } : { x: work.w, y: 0, w: w - work.w, h, edge: 'right' };
  }
  return null;
}

function drawTaskbar(ctx, frame, stops, bar, intensity) {
  if (!bar || bar.edge !== 'bottom') {
    if (bar) window.WeyvGlowStyles.draw(ctx, frame, stops, [barEdge(bar)], { style: 'soft', depth: 26, intensity });
    return;
  }
  // A skyline of the spectrum standing on the taskbar's top edge.
  const count = 96;
  const width = bar.w / count;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const level = bandAt(frame.bands, t);
    const height = 2 + level * 18 * intensity;
    const colour = mix(stops, t);
    ctx.fillStyle = rgba(colour, Math.min(1, 0.25 + level * 0.8) * intensity);
    ctx.fillRect(bar.x + i * width + 1, bar.y - height, Math.max(1, width - 2), height);
  }
  // And a wash of colour across the bar itself.
  const wash = ctx.createLinearGradient(0, bar.y, 0, bar.y + bar.h);
  const colour = mix(stops, 0.5);
  wash.addColorStop(0, rgba(colour, (0.1 + frame.bass * 0.25) * intensity));
  wash.addColorStop(1, rgba(colour, 0));
  ctx.fillStyle = wash;
  ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
}

function barEdge(bar) {
  if (bar.edge === 'top') return { x0: bar.x, y0: bar.y + bar.h, x1: bar.x + bar.w, y1: bar.y + bar.h, nx: 0, ny: 1 };
  if (bar.edge === 'left') return { x0: bar.x + bar.w, y0: bar.y, x1: bar.x + bar.w, y1: bar.y + bar.h, nx: 1, ny: 0 };
  return { x0: bar.x, y0: bar.y, x1: bar.x, y1: bar.y + bar.h, nx: -1, ny: 0 };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWindowRing(ctx, frame, stops, p, intensity) {
  const target = focus.frame;
  if (!target) return;
  const x = target.x - (p.sx || 0);
  const y = target.y - (p.sy || 0);
  if (x > frame.width || y > frame.height || x + target.width < 0 || y + target.height < 0) return;
  if (frame.beatAt !== seenBeatAt) {
    seenBeatAt = frame.beatAt;
    ring = 1;
  }
  ring *= Math.pow(0.9, frame.step);
  const glow = (0.25 + frame.bass * 0.6 + ring * 0.5) * intensity;
  const gradient = ctx.createLinearGradient(x, y, x + target.width, y + target.height);
  gradient.addColorStop(0, rgba(mix(stops, 0), 1));
  gradient.addColorStop(1, rgba(mix(stops, 1), 1));
  ctx.save();
  ctx.strokeStyle = gradient;
  ctx.globalAlpha = Math.min(1, glow * 0.35);
  ctx.lineWidth = 10 + ring * 14;
  roundRect(ctx, x - 1, y - 1, target.width + 2, target.height + 2, target.maximized ? 0 : 9);
  ctx.stroke();
  ctx.globalAlpha = Math.min(1, glow);
  ctx.lineWidth = 1.5 + ring * 1.5;
  ctx.stroke();
  ctx.restore();
}

/** Is a full-screen app up on this display? */
function fullscreenHere(p, w, h) {
  if (!focus.fullscreen || !focus.frame) return false;
  const cx = focus.frame.x + focus.frame.width / 2 - (p.sx || 0);
  const cy = focus.frame.y + focus.frame.height / 2 - (p.sy || 0);
  return cx >= 0 && cy >= 0 && cx < w && cy < h;
}

function draw(frame, live) {
  const { ctx, width, height } = frame;
  const s = live.settings();
  const p = live.params;
  ctx.clearRect(0, 0, width, height);
  if (!s.glowFullscreen && fullscreenHere(p, width, height)) return;

  const theme = live.themeFor(s.glowColorMode, s.glowColors);
  const stops = theme.stops;
  const intensity = Number(s.glowIntensity) || 0.8;
  const depth = Math.min(width, height) * 0.06 * (Number(s.glowThickness) || 1);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  window.WeyvGlowStyles.draw(ctx, frame, stops, edgesFor(s.glowEdges, width, height), { style: s.glowStyle, depth, intensity });
  if (s.glowTaskbar) drawTaskbar(ctx, frame, stops, taskbarRect(p, width, height), intensity);
  ctx.restore();
  if (s.glowWindow) drawWindowRing(ctx, frame, stops, p, intensity);
}

window.pulse.onGlowFocus((value) => {
  focus = value || { frame: null, fullscreen: false };
});

window.WeyvLive.start({
  canvas,
  draw,
  idleRate: 15,
  // A layer over everything: easy on the GPU.
  frameRate: (s) => Math.min(s.frameRate > 0 ? s.frameRate : 60, 45),
});
