'use strict';

(function () {
  /**
   * The full-screen "album art" mode: the cover large and sharp, with its own
   * light sources glowing to the music.
   *
   * Each cover is analysed once, when it arrives. Its lights are the pixels
   * that are both bright and brighter than what surrounds them — a neon sign,
   * a street lamp, the sun in a sky — rather than everything that is merely
   * pale, so a white sleeve does not flood the screen. That mask is blurred
   * into two blooms up front, which leaves each frame a handful of drawImage
   * calls whose opacity follows the audio:
   *
   *   backlight  the whole cover, heavily blurred, spilling past its edges
   *   lights     the mask itself, crisp, lifting the light sources
   *   bloom      the mask blurred, soft glow around each light
   *   halo       the mask blurred wide, light that escapes the cover
   *   sparkles   the brightest points, twinkling on the high end
   *
   * state = { width, height, cx, cy, size, maxWidth, bass, level, treble, pulse, time }
   *   size      the cover's height; maxWidth caps a wide (video) frame
   *   pulse     0..1, a beat landing, decayed by the caller
   */

  // Analysis happens at this size on the long side: plenty to find the lights,
  // cheap enough to run on every track change.
  const ANALYSE = 512;
  const FADE_MS = 900;
  const MAX_SPARKLES = 9;

  // The glow canvases are larger than the cover so blur can spread past it.
  const BLOOM_PAD = 1.5;
  const BACKLIGHT_PAD = 2.2;

  let current = null;
  let previous = null;

  function canvasOf(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  /**
   * Rows and columns of near-black at the edges: YouTube's 4:3 thumbnails
   * letterbox a 16:9 frame. Returns the source rect without them.
   */
  function trimBars(image) {
    // Square art is album art, and some covers really do have black bands.
    if (Math.abs(image.naturalWidth / image.naturalHeight - 1) < 0.04) {
      return { sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
    }
    const w = 96;
    const h = Math.max(1, Math.round((w * image.naturalHeight) / image.naturalWidth));
    const probe = canvasOf(w, h);
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.drawImage(image, 0, 0, w, h);
    const { data } = pctx.getImageData(0, 0, w, h);

    const dark = (x0, y0, x1, y1) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          if (data[i] + data[i + 1] + data[i + 2] > 42) return false;
        }
      }
      return true;
    };

    let top = 0;
    while (top < h / 3 && dark(0, top, w, top + 1)) top++;
    let bottom = h;
    while (bottom > (h * 2) / 3 && dark(0, bottom - 1, w, bottom)) bottom--;
    let left = 0;
    while (left < w / 3 && dark(left, 0, left + 1, h)) left++;
    let right = w;
    while (right > (w * 2) / 3 && dark(right - 1, 0, right, h)) right--;

    // A cover that is simply dark to the edge is not letterboxed.
    if (bottom - top < h * 0.4 || right - left < w * 0.4) {
      return { sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
    }
    const kx = image.naturalWidth / w;
    const ky = image.naturalHeight / h;
    return { sx: left * kx, sy: top * ky, sw: (right - left) * kx, sh: (bottom - top) * ky };
  }

  function blurred(source, pad, radius) {
    const out = canvasOf(source.width * pad, source.height * pad);
    const octx = out.getContext('2d');
    octx.filter = `blur(${radius}px)`;
    octx.drawImage(source, (out.width - source.width) / 2, (out.height - source.height) / 2);
    return out;
  }

  /** Everything a frame needs, worked out once per cover. */
  function prepare(image) {
    const crop = trimBars(image);
    const aspect = crop.sw / crop.sh;
    const aw = aspect >= 1 ? ANALYSE : Math.round(ANALYSE * aspect);
    const ah = aspect >= 1 ? Math.round(ANALYSE / aspect) : ANALYSE;

    const base = canvasOf(aw, ah);
    const bctx = base.getContext('2d', { willReadFrequently: true });
    bctx.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, aw, ah);
    const pixels = bctx.getImageData(0, 0, aw, ah).data;

    // The neighbourhood each pixel is compared with, to find what stands out.
    const local = canvasOf(aw, ah);
    const lctx = local.getContext('2d', { willReadFrequently: true });
    lctx.filter = `blur(${Math.round(ANALYSE / 40)}px)`;
    lctx.drawImage(base, 0, 0);
    const around = lctx.getImageData(0, 0, aw, ah).data;

    // Brightness that counts a saturated neon as bright, not only white.
    const count = aw * ah;
    const bright = new Float32Array(count);
    const histogram = new Uint32Array(64);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      const value = Math.max(r, g, b);
      const m = value * 0.6 + (0.2126 * r + 0.7152 * g + 0.0722 * b) * 0.4;
      bright[p] = m;
      histogram[Math.min(63, Math.floor(m * 64))]++;
    }

    // Only the brightest few percent of this cover can be a light at all.
    let seen = 0;
    let threshold = 1;
    for (let bin = 63; bin >= 0; bin--) {
      seen += histogram[bin];
      if (seen >= count * 0.08) {
        threshold = bin / 64;
        break;
      }
    }
    threshold = Math.min(0.9, Math.max(0.55, threshold));

    const lights = canvasOf(aw, ah);
    const lightsCtx = lights.getContext('2d');
    const out = lightsCtx.createImageData(aw, ah);
    const weights = new Float32Array(count);
    let total = 0;

    for (let p = 0, i = 0; p < count; p++, i += 4) {
      const x = p % aw;
      const y = (p - x) / aw;
      // A Parental Advisory label is white-on-black in a bottom corner and
      // would otherwise be the brightest "light" on many covers.
      const labelCorner = y > ah * 0.78 && (x < aw * 0.3 || x > aw * 0.7);
      if (labelCorner) {
        const lo = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
        const hi = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
        if (hi - lo < 40) continue;
      }

      const ar = around[i] / 255;
      const ag = around[i + 1] / 255;
      const ab = around[i + 2] / 255;
      const surround = Math.max(ar, ag, ab) * 0.6 + (0.2126 * ar + 0.7152 * ag + 0.0722 * ab) * 0.4;
      const w = smoothstep(threshold, Math.min(1, threshold + 0.22), bright[p]) *
        smoothstep(0.0, 0.16, bright[p] - surround + 0.04);
      weights[p] = w;
      total += w;
      if (w <= 0.004) continue;

      // The light's own colour at full strength, washed toward white in its core.
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const peak = Math.max(1, r, g, b);
      const core = w * 0.45;
      out.data[i] = Math.round((r / peak) * 255 * (1 - core) + 255 * core);
      out.data[i + 1] = Math.round((g / peak) * 255 * (1 - core) + 255 * core);
      out.data[i + 2] = Math.round((b / peak) * 255 * (1 - core) + 255 * core);
      out.data[i + 3] = Math.round(w * 255);
    }
    lightsCtx.putImageData(out, 0, 0);

    // How much there is to light: a cover with a few small lamps gets a
    // strong glow on them; one with a lot of light gets less, so it never
    // turns into a white-out.
    const coverage = total / count;
    const gain = Math.min(1.25, Math.max(0.35, 0.05 / Math.max(0.005, coverage)));

    return {
      image,
      crop,
      aspect,
      aw,
      ah,
      gain,
      coverage,
      lights,
      bloom: blurred(lights, BLOOM_PAD, Math.round(ANALYSE / 110)),
      halo: blurred(lights, BLOOM_PAD, Math.round(ANALYSE / 26)),
      backlight: blurred(base, BACKLIGHT_PAD, Math.round(ANALYSE / 12)),
      sparkles: findSparkles(weights, pixels, aw, ah),
      since: performance.now(),
    };
  }

  /** The strongest, well-separated points of light, for the twinkle. */
  function findSparkles(weights, pixels, aw, ah) {
    const CELL = 12;
    const peaks = [];
    for (let cy = 0; cy < ah; cy += CELL) {
      for (let cx = 0; cx < aw; cx += CELL) {
        let best = 0;
        let bx = 0;
        let by = 0;
        for (let y = cy; y < Math.min(ah, cy + CELL); y++) {
          for (let x = cx; x < Math.min(aw, cx + CELL); x++) {
            const w = weights[y * aw + x];
            if (w > best) {
              best = w;
              bx = x;
              by = y;
            }
          }
        }
        if (best > 0.6) peaks.push({ x: bx, y: by, w: best });
      }
    }
    peaks.sort((a, b) => b.w - a.w);

    const chosen = [];
    const spacing = Math.max(aw, ah) * 0.14;
    for (const peak of peaks) {
      if (chosen.length >= MAX_SPARKLES) break;
      if (chosen.some((c) => Math.hypot(c.x - peak.x, c.y - peak.y) < spacing)) continue;
      const i = (peak.y * aw + peak.x) * 4;
      const top = Math.max(1, pixels[i], pixels[i + 1], pixels[i + 2]);
      chosen.push({
        x: peak.x / aw,
        y: peak.y / ah,
        w: peak.w,
        rgb: [pixels[i], pixels[i + 1], pixels[i + 2]].map((c) => Math.round((c / top) * 200 + 55)),
        phase: Math.random() * Math.PI * 2,
        speed: 0.0012 + Math.random() * 0.0022,
      });
    }
    return chosen;
  }

  /* ---------------------------------------------------------------- frame */

  /** Where the cover sits this frame, drifting and breathing. */
  function placement(set, state) {
    let h = state.size;
    let w = h * set.aspect;
    if (w > state.maxWidth) {
      w = state.maxWidth;
      h = w / set.aspect;
    }
    const breathe = 1 + state.bass * 0.018 + state.pulse * 0.014;
    w *= breathe;
    h *= breathe;
    // A slow wander, so a still image never looks frozen.
    const t = state.time;
    const x = state.cx + Math.sin(t / 9100) * h * 0.008 - w / 2;
    const y = state.cy + Math.cos(t / 11300) * h * 0.007 - h / 2;
    return { x, y, w, h };
  }

  function drawPadded(ctx, canvas, pad, box) {
    const w = box.w * pad;
    const h = box.h * pad;
    ctx.drawImage(canvas, box.x + box.w / 2 - w / 2, box.y + box.h / 2 - h / 2, w, h);
  }

  // A shadow drawn once and scaled, rather than shadowBlur on a full-screen
  // canvas every frame.
  const SHADOW_PAD = 1.3;
  let shadowCanvas = null;

  function shadow() {
    if (shadowCanvas) return shadowCanvas;
    const inner = 100;
    shadowCanvas = canvasOf(inner * SHADOW_PAD, inner * SHADOW_PAD);
    const sctx = shadowCanvas.getContext('2d');
    sctx.filter = 'blur(7px)';
    sctx.fillStyle = '#000';
    const edge = (shadowCanvas.width - inner) / 2;
    sctx.fillRect(edge, edge, inner, inner);
    return shadowCanvas;
  }

  function roundedRect(ctx, box, radius) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(box.x, box.y, box.w, box.h, radius);
    else ctx.rect(box.x, box.y, box.w, box.h);
  }

  function drawSet(ctx, set, state, alpha) {
    if (alpha <= 0) return;
    const box = placement(set, state);
    const radius = Math.min(box.w, box.h) * 0.014;
    const energy = Math.min(1, state.level * 0.9 + state.bass * 0.5);

    // Backlight: the cover's own colours spilling onto the room around it.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * (0.22 + energy * 0.22 + state.pulse * 0.16);
    drawPadded(ctx, set.backlight, BACKLIGHT_PAD * 1.08, box);

    // The cover, lifted off the background by a soft shadow.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha * 0.6;
    drawPadded(ctx, shadow(), SHADOW_PAD, { ...box, y: box.y + box.h * 0.03 });
    ctx.globalAlpha = alpha;

    ctx.save();
    roundedRect(ctx, box, radius);
    ctx.clip();
    const { sx, sy, sw, sh } = set.crop;
    ctx.drawImage(set.image, sx, sy, sw, sh, box.x, box.y, box.w, box.h);

    // The lights themselves, brightened in place.
    const gain = set.gain;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * Math.min(1, gain * (0.1 + state.level * 0.25 + state.pulse * 0.3));
    ctx.drawImage(set.lights, box.x, box.y, box.w, box.h);

    drawSheen(ctx, box, state, alpha);
    ctx.restore();

    // Glow around each light, then the wide halo that escapes the cover.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * Math.min(1, gain * (0.3 + state.bass * 0.45 + state.pulse * 0.45));
    drawPadded(ctx, set.bloom, BLOOM_PAD, box);
    ctx.globalAlpha = alpha * Math.min(1, gain * (0.22 + energy * 0.5 + state.pulse * 0.5));
    drawPadded(ctx, set.halo, BLOOM_PAD, box);

    drawSparkles(ctx, set, box, state, alpha);

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** A band of light that crosses the cover every so often, like glass catching it. */
  const SHEEN_EVERY_MS = 13000;
  const SHEEN_MS = 2400;

  function drawSheen(ctx, box, state, alpha) {
    const t = (state.time % SHEEN_EVERY_MS) / SHEEN_MS;
    if (t >= 1) return;
    const eased = t * t * (3 - 2 * t);
    const span = box.w + box.h;
    const along = box.x - box.h + eased * (span + box.h * 0.6);
    const gradient = ctx.createLinearGradient(along, box.y, along + box.h * 0.6, box.y + box.h);
    const strength = Math.sin(t * Math.PI) * 0.09;
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
    gradient.addColorStop(0.5, `rgba(255, 255, 255, ${strength})`);
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = gradient;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }

  function drawSparkles(ctx, set, box, state, alpha) {
    if (!set.sparkles.length) return;
    const unit = Math.min(box.w, box.h);
    const drive = 0.12 + state.treble * 1.1 + state.pulse * 0.35;

    ctx.globalCompositeOperation = 'lighter';
    for (const s of set.sparkles) {
      // Cubed, so each one flashes briefly and they take turns rather than all shining at once.
      const twinkle = Math.pow(0.5 + 0.5 * Math.sin(state.time * s.speed + s.phase), 3);
      const strength = Math.min(1, s.w * drive * (0.15 + twinkle * 0.85));
      if (strength < 0.03) continue;

      const x = box.x + s.x * box.w;
      const y = box.y + s.y * box.h;
      const [r, g, b] = s.rgb;
      ctx.globalAlpha = alpha * strength;

      // Soft core.
      const core = unit * (0.012 + strength * 0.022);
      const dot = ctx.createRadialGradient(x, y, 0, x, y, core);
      dot.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      dot.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.55)`);
      dot.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = dot;
      ctx.fillRect(x - core, y - core, core * 2, core * 2);

      // A four-point star, the way a lens catches a point of light.
      const reach = unit * (0.03 + strength * 0.07);
      const thick = Math.max(1, unit * 0.0022);
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const ray = ctx.createLinearGradient(x - dx * reach, y - dy * reach, x + dx * reach, y + dy * reach);
        ray.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
        ray.addColorStop(0.5, 'rgba(255, 255, 255, 0.8)');
        ray.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = ray;
        if (dx) ctx.fillRect(x - reach, y - thick / 2, reach * 2, thick);
        else ctx.fillRect(x - thick / 2, y - reach, thick, reach * 2);
      }
    }
  }

  /* ------------------------------------------------------------------ api */

  /** A new cover: analysed now, cross-faded in over the old one. */
  function setImage(image) {
    if (!image) {
      previous = current;
      if (previous) previous.since = performance.now();
      current = null;
      return;
    }
    let next;
    try {
      next = prepare(image);
    } catch (error) {
      console.warn('[artwork] could not analyse cover:', error.message);
      return;
    }
    previous = current;
    current = next;
  }

  function hasImage() {
    return !!current;
  }

  /** Draws the mode's frame on its own canvas. Returns false when there is nothing to draw. */
  function draw(ctx, state) {
    const now = performance.now();
    if (previous) {
      const fadeFrom = current ? current.since : previous.since;
      const t = Math.min(1, (now - fadeFrom) / FADE_MS);
      if (t >= 1) previous = null;
      else drawSet(ctx, previous, state, 1 - t);
    }
    if (current) {
      const t = Math.min(1, (now - current.since) / FADE_MS);
      drawSet(ctx, current, state, t * t * (3 - 2 * t));
    }
    return !!(current || previous);
  }

  window.WeyvStageArtwork = { setImage, hasImage, draw };
})();
