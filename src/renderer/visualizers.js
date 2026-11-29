'use strict';

(function () {

  /**
   * Drawing routines. Each one receives the same immutable frame description and
   * is responsible only for painting it, so styles can be swapped at any time.
   *
   * frame = { ctx, width, height, bands, peaks, wave, level, bass, mid, treble,
   *           beat, time, theme, glow, density }
   */

  /* ------------------------------------------------------------------ helpers */

  const hexRgbCache = new Map();
  function hexToRgb(hex) {
    let rgb = hexRgbCache.get(hex);
    if (!rgb) {
      const clean = hex.replace('#', '');
      const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
      const int = parseInt(full, 16);
      rgb = [(int >> 16) & 255, (int >> 8) & 255, int & 255];
      hexRgbCache.set(hex, rgb);
    }
    return rgb;
  }

  const rgbaCache = new Map();

  function rgba(hex, alpha) {
    // Quantize alpha to 2 decimal places: bounds cache entries to <= 101 per color, eliminating GC pauses
    const qAlpha = Math.min(1, Math.max(0, ((alpha * 100 + 0.5) | 0) / 100));
    const key = hex + '|' + qAlpha;
    let value = rgbaCache.get(key);
    if (value === undefined) {
      const [r, g, b] = hexToRgb(hex);
      value = `rgba(${r}, ${g}, ${b}, ${qAlpha})`;
      if (rgbaCache.size > 1024) rgbaCache.clear();
      rgbaCache.set(key, value);
    }
    return value;
  }

  // Precomputed 256-color ramp lookup tables per palette: eliminates thousands of string allocations per second
  const rampCache = new Map();

  function getRamp(stops) {
    const key = stops.join('|');
    let ramp = rampCache.get(key);
    if (!ramp) {
      ramp = new Array(256);
      const count = stops.length;
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        const scaled = t * (count - 1);
        const index = Math.min(count - 2, Math.floor(scaled));
        const local = scaled - index;
        const a = hexToRgb(stops[index]);
        const b = hexToRgb(stops[index + 1]);
        ramp[i] = `rgb(${Math.round(a[0] + (b[0] - a[0]) * local)}, ${Math.round(
          a[1] + (b[1] - a[1]) * local,
        )}, ${Math.round(a[2] + (b[2] - a[2]) * local)})`;
      }
      if (rampCache.size > 48) rampCache.clear();
      rampCache.set(key, ramp);
    }
    return ramp;
  }

  /** Sample a theme's stop list as an instantaneous O(1) table lookup with zero string allocations. */
  function sampleStops(stops, t) {
    const ramp = getRamp(stops);
    const idx = Math.min(255, Math.max(0, (t * 255) | 0));
    return ramp[idx];
  }

  // Gradients cached per context
  const linearGradientContextCache = new WeakMap();

  function linearGradient(ctx, stops, x0, y0, x1, y1, alpha = 1) {
    let ctxMap = linearGradientContextCache.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map();
      linearGradientContextCache.set(ctx, ctxMap);
    }
    const qAlpha = Math.min(1, Math.max(0, ((alpha * 100 + 0.5) | 0) / 100));
    const key = stops.join('') + (x0 | 0) + ',' + (y0 | 0) + ',' + (x1 | 0) + ',' + (y1 | 0) + ',' + qAlpha;
    const cached = ctxMap.get(key);
    if (cached) return cached;

    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((stop, index) => {
      gradient.addColorStop(index / (stops.length - 1), rgba(stop, alpha));
    });
    if (ctxMap.size > 64) ctxMap.clear();
    ctxMap.set(key, gradient);
    return gradient;
  }

  // Resampling runs several times a frame; handing back a shared buffer per
  // size keeps the render loop free of allocations.
  const scratch = new Map();

  function buffer(key, count) {
    const id = key + count;
    let value = scratch.get(id);
    if (!value || value.length !== count) {
      value = new Float32Array(count);
      scratch.set(id, value);
    }
    return value;
  }

  /** Resample a band array down (or up) to `count` values. */
  function resample(source, count, key) {
    const out = buffer(key || 'a', count);
    const ratio = source.length / count;
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i * ratio);
      const to = Math.max(from + 1, Math.floor((i + 1) * ratio));
      let peak = 0;
      for (let j = from; j < to && j < source.length; j++) {
        if (source[j] > peak) peak = source[j];
      }
      out[i] = peak;
    }
    return out;
  }

  let isLowPowerMode = false;

  function setLowPowerMode(active) {
    isLowPowerMode = !!active;
  }

  function applyGlow(ctx, colour, amount) {
    ctx.shadowColor = colour;
    // Clamping blur avoids expensive 15ms CPU convolution passes on battery/CPU-only rasterization
    ctx.shadowBlur = isLowPowerMode ? Math.min(amount, 5) : Math.min(amount, 8);
  }

  function clearGlow(ctx) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }

  /**
   * Dissolve whatever was drawn as it approaches the canvas edge.
   *
   * The widget floats directly on the wallpaper, so anything that runs off the
   * side — a glow, an aurora blob, the end of a bar row — would otherwise stop
   * against an invisible rectangle and give the box away. Four linear wipes in
   * destination-out fade each edge; the overlaps round the corners off for free.
   */
  const featherContextCache = new WeakMap();

  function featherEdges(ctx, width, height) {
    const inset = Math.max(6, Math.min(width, height) * 0.085);
    const opaque = 'rgba(0, 0, 0, 1)';
    const clear = 'rgba(0, 0, 0, 0)';

    let c = featherContextCache.get(ctx);
    if (!c || c.w !== width || c.h !== height || c.inset !== inset) {
      const gLeft = ctx.createLinearGradient(0, 0, inset, 0);
      gLeft.addColorStop(0, opaque);
      gLeft.addColorStop(1, clear);

      const gRight = ctx.createLinearGradient(width, 0, width - inset, 0);
      gRight.addColorStop(0, opaque);
      gRight.addColorStop(1, clear);

      const gTop = ctx.createLinearGradient(0, 0, 0, inset);
      gTop.addColorStop(0, opaque);
      gTop.addColorStop(1, clear);

      const gBottom = ctx.createLinearGradient(0, height, 0, height - inset);
      gBottom.addColorStop(0, opaque);
      gBottom.addColorStop(1, clear);

      c = { w: width, h: height, inset, gLeft, gRight, gTop, gBottom };
      featherContextCache.set(ctx, c);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';

    ctx.fillStyle = c.gLeft;
    ctx.fillRect(0, 0, inset, height);

    ctx.fillStyle = c.gRight;
    ctx.fillRect(width - inset, 0, inset, height);

    ctx.fillStyle = c.gTop;
    ctx.fillRect(0, 0, width, inset);

    ctx.fillStyle = c.gBottom;
    ctx.fillRect(0, height - inset, width, inset);

    ctx.restore();
  }

  /**
   * Circular falloff from the centre. Edge feathering alone leaves a big soft
   * field looking like a rounded rectangle, because that is the shape it is
   * being cut to; this dissolves it outward instead, which reads as light.
   */
  const radialFalloffCache = new WeakMap();

  function radialFalloff(ctx, width, height, innerRatio) {
    const cx = width / 2;
    const cy = height / 2;
    const outer = Math.hypot(width, height) / 2;
    let entry = radialFalloffCache.get(ctx);
    if (!entry || entry.w !== width || entry.h !== height || entry.r !== innerRatio) {
      const gradient = ctx.createRadialGradient(cx, cy, outer * innerRatio, cx, cy, outer);
      gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
      gradient.addColorStop(1, 'rgba(0, 0, 0, 1)');
      entry = { w: width, h: height, r: innerRatio, gradient };
      radialFalloffCache.set(ctx, entry);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = entry.gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  /** A rule that fades out at both ends instead of stopping dead. */
  function fadedRule(ctx, x0, x1, y, alpha) {
    const gradient = ctx.createLinearGradient(x0, y, x1, y);
    gradient.addColorStop(0, rgba('#ffffff', 0));
    gradient.addColorStop(0.5, rgba('#ffffff', alpha));
    gradient.addColorStop(1, rgba('#ffffff', 0));
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y + 0.5);
    ctx.lineTo(x1, y + 0.5);
    ctx.stroke();
  }

  /**
   * Rotation for the ring, integrated rather than derived from absolute time,
   * so it can speed up with the music without jumping. Advanced once per
   * distinct timestamp, since a page may draw several canvases per frame.
   */
  let spin = 0;
  let spinAt = 0;

  function advanceSpin(frame) {
    if (frame.time !== spinAt) {
      const dt = spinAt ? Math.min(50, Math.max(4, frame.time - spinAt)) : 16.667;
      spinAt = frame.time;
      spin += (0.00022 + frame.level * 0.0012) * dt;
    }
    return spin;
  }

  // Enough colour steps that the ring still reads as a gradient.
  const RING_COLOUR_GROUPS = 14;

  /* --------------------------------------------------------------------- bars */

  const barFadeContextCache = new WeakMap();

  function drawBars(frame) {
    const { ctx, width, height, theme, glow, beat } = frame;
    const padX = width * 0.09;
    const padTop = height * 0.16;
    const baseline = height * 0.80;

    const density = frame.density || 1;
    const count = Math.max(14, Math.min(84, Math.round(((width - padX * 2) * density) / 9)));
    const values = resample(frame.bands, count, 'v');
    const peaks = resample(frame.peaks, count, 'p');

    const slot = (width - padX * 2) / count;
    const barWidth = Math.max(2, slot * 0.62);
    const radius = barWidth / 2;
    const maxHeight = baseline - padTop;

    const gradient = linearGradient(ctx, theme.stops, 0, baseline, 0, padTop);

    // Reflection first so the bars sit on top of their own glow.
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = linearGradient(ctx, theme.stops, 0, baseline, 0, baseline + maxHeight * 0.4, 1);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const h = values[i] * maxHeight * 0.34;
      if (h < 1) continue;
      const x = padX + i * slot + (slot - barWidth) / 2;
      ctx.roundRect(x, baseline + 4, barWidth, h, radius);
    }
    ctx.fill();
    ctx.restore();

    // Reflection fade.
    let bfc = barFadeContextCache.get(ctx);
    if (!bfc || bfc.b !== baseline || bfc.h !== height) {
      const fade = ctx.createLinearGradient(0, baseline, 0, height);
      fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      fade.addColorStop(1, 'rgba(0, 0, 0, 1)');
      bfc = { b: baseline, h: height, fade };
      barFadeContextCache.set(ctx, bfc);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = bfc.fade;
    ctx.fillRect(0, baseline, width, height - baseline);
    ctx.restore();

    ctx.save();
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.55), 10 + beat * 14);
    ctx.fillStyle = gradient;
    // One path for every bar: a shadowed fill is rasterised per call, so this
    // is the difference between one blur pass and several dozen.
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const h = Math.max(barWidth * 0.5, values[i] * maxHeight);
      const x = padX + i * slot + (slot - barWidth) / 2;
      ctx.roundRect(x, baseline - h, barWidth, h, radius);
    }
    ctx.fill();
    ctx.restore();

    // Peak markers hang above each bar and drift back down.
    ctx.save();
    ctx.fillStyle = rgba('#ffffff', 0.32);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const h = peaks[i] * maxHeight;
      if (h < barWidth) continue;
      const x = padX + i * slot + (slot - barWidth) / 2;
      ctx.roundRect(x, baseline - h - 3, barWidth, 2, 1);
    }
    ctx.fill();
    ctx.restore();

    // Baseline rule, fading out at both ends.
    ctx.save();
    fadedRule(ctx, padX, width - padX, baseline, 0.10);
    ctx.restore();

    featherEdges(ctx, width, height);
  }


  /* ------------------------------------------------------------------- mirror */

  /**
   * The spectrum mirrored about a centre line. Symmetric shapes hold together
   * when the widget is stretched right across a screen, where a row of bars
   * growing off one edge starts to look lopsided.
   */
  function drawMirror(frame) {
    const { ctx, width, height, theme, glow, beat } = frame;
    const padX = width * 0.05;
    const cy = height * 0.5;
    const usable = width - padX * 2;

    const density = frame.density || 1;
    const count = Math.max(16, Math.min(120, Math.round((usable * density) / 8)));
    const values = resample(frame.bands, count, 'v');
    const peaks = resample(frame.peaks, count, 'p');

    const slot = usable / count;
    const barWidth = Math.max(2, slot * 0.58);
    const radius = barWidth / 2;
    const maxReach = height * 0.42;

    ctx.save();
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.5), 9 + beat * 14);
    ctx.fillStyle = linearGradient(ctx, theme.stops, padX, 0, width - padX, 0);

    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const reach = Math.max(barWidth * 0.5, values[i] * maxReach);
      const x = padX + i * slot + (slot - barWidth) / 2;
      ctx.roundRect(x, cy - reach, barWidth, reach * 2, radius);
    }
    ctx.fill();
    ctx.restore();

    // Peak ghosts above and below, so the shape keeps its outline on a decay.
    ctx.save();
    ctx.fillStyle = rgba('#ffffff', 0.26);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const reach = peaks[i] * maxReach;
      if (reach < barWidth) continue;
      const x = padX + i * slot + (slot - barWidth) / 2;
      ctx.roundRect(x, cy - reach - 3, barWidth, 2, 1);
      ctx.roundRect(x, cy + reach + 1, barWidth, 2, 1);
    }
    ctx.fill();
    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /* ------------------------------------------------------------------- blocks */

  /**
   * An LED matrix: every band is a column of cells that light from the bottom
   * up. The unlit cells stay faintly visible so the grid reads as a physical
   * panel rather than floating dashes.
   */
  const blocksGridContextCache = new WeakMap();

  function drawBlocks(frame) {
    const { ctx, width, height, theme, glow, beat } = frame;
    const padX = width * 0.05;
    const padY = height * 0.12;
    const usable = width - padX * 2;
    const tall = height - padY * 2;

    const density = frame.density || 1;
    const columns = Math.max(10, Math.min(80, Math.round((usable * density) / 16)));
    const rows = Math.max(6, Math.min(22, Math.round(tall / 18)));

    const values = resample(frame.bands, columns, 'v');
    const peaks = resample(frame.peaks, columns, 'p');

    const slotX = usable / columns;
    const slotY = tall / rows;
    const cellW = Math.max(2, slotX * 0.76);
    const cellH = Math.max(2, slotY * 0.66);
    const radius = Math.min(cellW, cellH) * 0.28;

    // Unlit grid first, as a single path so it costs one fill. It fades out
    // toward the top, where cells are rarely reached, so a wide panel
    // dissolves instead of sitting there as a dark rectangle.
    ctx.save();
    let bgc = blocksGridContextCache.get(ctx);
    if (!bgc || bgc.y !== padY || bgc.h !== tall) {
      const grid = ctx.createLinearGradient(0, padY, 0, padY + tall);
      grid.addColorStop(0, rgba('#ffffff', 0.012));
      grid.addColorStop(0.55, rgba('#ffffff', 0.042));
      grid.addColorStop(1, rgba('#ffffff', 0.075));
      bgc = { y: padY, h: tall, grid };
      blocksGridContextCache.set(ctx, bgc);
    }
    ctx.fillStyle = bgc.grid;
    ctx.beginPath();
    for (let c = 0; c < columns; c++) {
      const x = padX + c * slotX + (slotX - cellW) / 2;
      for (let r = 0; r < rows; r++) {
        const y = padY + tall - (r + 1) * slotY + (slotY - cellH) / 2;
        ctx.roundRect(x, y, cellW, cellH, radius);
      }
    }
    ctx.fill();
    ctx.restore();

    // Lit cells, coloured by how high up the column they sit.
    ctx.save();
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.45), 7 + beat * 12);
    for (let r = 0; r < rows; r++) {
      const level = r / Math.max(1, rows - 1);
      ctx.fillStyle = sampleStops(theme.stops, level);
      ctx.beginPath();
      let any = false;
      for (let c = 0; c < columns; c++) {
        const lit = Math.round(values[c] * rows);
        if (r >= lit) continue;
        const x = padX + c * slotX + (slotX - cellW) / 2;
        const y = padY + tall - (r + 1) * slotY + (slotY - cellH) / 2;
        ctx.roundRect(x, y, cellW, cellH, radius);
        any = true;
      }
      if (any) ctx.fill();
    }
    ctx.restore();

    // The cell a column reached most recently, held brighter as it falls back.
    ctx.save();
    ctx.fillStyle = rgba('#ffffff', 0.55);
    ctx.beginPath();
    for (let c = 0; c < columns; c++) {
      const top = Math.round(peaks[c] * rows) - 1;
      if (top < 0) continue;
      const x = padX + c * slotX + (slotX - cellW) / 2;
      const y = padY + tall - (top + 1) * slotY + (slotY - cellH) / 2;
      ctx.roundRect(x, y, cellW, cellH, radius);
    }
    ctx.fill();
    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /* --------------------------------------------------------------------- ring */

  function drawRing(frame) {
    const { ctx, width, height, theme, glow, bass, beat, time } = frame;
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width, height) * 0.26;
    const maxSpoke = Math.min(width, height) * 0.19;

    const half = Math.max(18, Math.min(84, Math.round(48 * (frame.density || 1))));
    const values = resample(frame.bands, half, 'v');

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(advanceSpin(frame));

    // Mirrored spokes make the ring symmetric regardless of the spectrum shape.
    //
    // They are grouped into a handful of colour bands rather than stroked one
    // by one: a shadowed stroke is rasterised per call, so ~100 of them means
    // ~100 blur passes a frame. The banding is invisible against a gradient
    // that only shifts a few degrees of hue across the whole ring.
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, ((Math.PI * radius) / half) * 0.5);
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.5), 8 + beat * 16);

    const groups = Math.min(RING_COLOUR_GROUPS, half);
    for (let group = 0; group < groups; group++) {
      ctx.strokeStyle = sampleStops(theme.stops, group / Math.max(1, groups - 1));
      ctx.beginPath();

      for (let i = 0; i < half; i++) {
        const t = i / (half - 1);
        if (Math.min(groups - 1, Math.floor(t * groups)) !== group) continue;

        const length = maxSpoke * values[i];
        const outer = radius + Math.max(1.5, length);
        for (let side = 0; side < 2; side++) {
          const angle = (side === 0 ? t : -t) * Math.PI - Math.PI / 2;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          ctx.moveTo(cos * radius, sin * radius);
          ctx.lineTo(cos * outer, sin * outer);
        }
      }
      ctx.stroke();
    }
    clearGlow(ctx);

    // Inner disc breathes with the low end.
    const core = radius * (0.74 + bass * 0.16 + beat * 0.05);
    const disc = ctx.createRadialGradient(0, 0, core * 0.1, 0, 0, core);
    disc.addColorStop(0, rgba(theme.stops[0], 0.45));
    disc.addColorStop(1, rgba(theme.stops[theme.stops.length - 1], 0.04));
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(0, 0, core, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = rgba('#ffffff', 0.16 + beat * 0.2);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(0, 0, radius - 5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /* --------------------------------------------------------------------- halo */

  /**
   * The spectrum in a ring round the album cover, bass at the top and
   * mirrored down both sides. The cover breathes with the kick. Pages that
   * have no cover to hand (frame.cover unset) get a soft disc of colour.
   */
  function drawHalo(frame) {
    const { ctx, width, height, theme, glow, bass, beat } = frame;
    if (width < 2 || height < 2) return;
    const cx = width / 2;
    const cy = height / 2;
    const inner = Math.min(width, height) * 0.24 * (1 + beat * 0.04);
    const reach = Math.min(width, height) * 0.22;
    const half = Math.max(24, Math.min(80, Math.round(56 * (frame.density || 1))));
    const values = resample(frame.bands, half, 'halo');
    const total = half * 2;
    const arc = (Math.PI * 2) / total;
    const turn = advanceSpin(frame);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Ends inside the canvas, or the edges slice the wash off flat top and bottom.
    const washR = Math.max(inner * 0.9, Math.min(inner + reach * 1.2, Math.min(width, height) * 0.5));
    const wash = ctx.createRadialGradient(cx, cy, inner * 0.8, cx, cy, washR);
    wash.addColorStop(0, rgba(theme.glow, Math.min(1, 0.18 + bass * 0.25 + beat * 0.15)));
    wash.addColorStop(1, rgba(theme.glow, 0));
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);

    // Grouped by colour, as in the ring, so the glow costs a few passes, not one per bar.
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, inner * arc * 0.55);
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.5), 6 + beat * 12);
    const groups = Math.min(RING_COLOUR_GROUPS, half);
    for (let group = 0; group < groups; group++) {
      ctx.strokeStyle = sampleStops(theme.stops, group / Math.max(1, groups - 1));
      ctx.beginPath();
      for (let i = 0; i < half; i++) {
        const t = i / (half - 1);
        if (Math.min(groups - 1, Math.floor(t * groups)) !== group) continue;
        const outer = inner + 6 + Math.max(1.5, values[i] * reach);
        for (let side = 0; side < 2; side++) {
          const a = (side === 0 ? i : total - 1 - i) * arc - Math.PI / 2 + turn;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          ctx.moveTo(cx + cos * (inner + 4), cy + sin * (inner + 4));
          ctx.lineTo(cx + cos * outer, cy + sin * outer);
        }
      }
      ctx.stroke();
    }
    clearGlow(ctx);
    ctx.restore();

    const cover = frame.cover;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, inner, 0, Math.PI * 2);
    ctx.clip();
    if (cover && cover.complete && cover.naturalWidth) {
      const scale = (inner * 2) / Math.min(cover.naturalWidth, cover.naturalHeight);
      const dw = cover.naturalWidth * scale;
      const dh = cover.naturalHeight * scale;
      ctx.drawImage(cover, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      const disc = ctx.createRadialGradient(cx, cy - inner * 0.3, 0, cx, cy, inner);
      disc.addColorStop(0, rgba(theme.stops[theme.stops.length - 1], 0.5));
      disc.addColorStop(1, rgba(theme.stops[0], 0.15));
      ctx.fillStyle = disc;
      ctx.fillRect(cx - inner, cy - inner, inner * 2, inner * 2);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, inner, 0, Math.PI * 2);
    ctx.strokeStyle = rgba('#ffffff', Math.min(1, 0.18 + beat * 0.3));
    ctx.lineWidth = 1.5;
    ctx.stroke();

    featherEdges(ctx, width, height);
  }

  /* ----------------------------------------------------------------- waveform */

  function drawWave(frame) {
    const { ctx, width, height, theme, glow, wave, level, beat } = frame;
    const cy = height / 2;
    const padX = width * 0.08;
    const usable = width - padX * 2;

    // Three passes at decreasing amplitude give the line depth without needing
    // any real blur.
    const layers = [
      { scale: 1.0, alpha: 0.95, lineWidth: 2.4 },
      { scale: 0.62, alpha: 0.45, lineWidth: 1.6 },
      { scale: 0.32, alpha: 0.22, lineWidth: 1.2 },
    ];

    const amplitude = height * 0.30 * (0.35 + level * 0.9);

    for (const layer of layers) {
      ctx.save();
      ctx.globalAlpha = layer.alpha;
      ctx.lineWidth = layer.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = linearGradient(ctx, theme.stops, padX, 0, width - padX, 0);
      if (glow && layer.scale === 1) applyGlow(ctx, rgba(theme.glow, 0.6), 10 + beat * 14);

      ctx.beginPath();
      for (let i = 0; i < wave.length; i++) {
        const t = i / (wave.length - 1);
        const x = padX + t * usable;
        // Taper the ends so the trace does not clip against the card edge.
        const envelope = Math.sin(t * Math.PI);
        const y = cy + wave[i] * amplitude * layer.scale * envelope;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    fadedRule(ctx, padX, width - padX, cy, 0.08);
    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /* ------------------------------------------------------------------- aurora */

  function drawAurora(frame) {
    const { ctx, width, height, theme, bass, mid, treble, beat, time } = frame;
    const t = time * 0.0004;

    const blobs = [
      { energy: bass, phase: 0, speed: 1.0, size: 0.44, stop: 0 },
      { energy: mid, phase: 2.1, speed: 1.35, size: 0.36, stop: 0.5 },
      { energy: treble, phase: 4.2, speed: 1.7, size: 0.29, stop: 1 },
    ];

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const blob of blobs) {
      const wobble = 0.16 + blob.energy * 0.3;
      const x = width * (0.5 + Math.cos(t * blob.speed + blob.phase) * wobble);
      const y = height * (0.5 + Math.sin(t * blob.speed * 1.3 + blob.phase) * wobble);
      const radius = Math.min(width, height) * blob.size * (0.5 + blob.energy * 0.55 + beat * 0.08);

      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      const colour = sampleStops(theme.stops, blob.stop);
      gradient.addColorStop(0, colour.replace('rgb(', 'rgba(').replace(')', `, ${0.52 + blob.energy * 0.35})`));
      gradient.addColorStop(0.55, colour.replace('rgb(', 'rgba(').replace(')', ', 0.18)'));
      gradient.addColorStop(1, colour.replace('rgb(', 'rgba(').replace(')', ', 0)'));

      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    radialFalloff(ctx, width, height, 0.42);

    // A mirrored spectrum silhouette along the bottom keeps the style readable
    // as a *music* visualizer rather than drifting into screensaver territory.
    const half = Math.max(12, Math.min(52, Math.round(30 * (frame.density || 1))));
    const values = resample(frame.bands, half, 'v');
    const points = [];
    // Past the bottom edge on purpose: a visible flat base would read as a slab.
    const baseline = height * 1.04;
    const maxRise = height * 0.52;
    const total = half * 2;

    for (let i = 0; i < total; i++) {
      // Bass meets in the middle and the highs run out to both edges.
      const index = i < half ? half - 1 - i : i - half;
      points.push({
        x: (i / (total - 1)) * width,
        y: baseline - Math.pow(values[index], 1.1) * maxRise,
      });
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, baseline);
    traceSmooth(ctx, points);
    ctx.lineTo(width, baseline);
    ctx.closePath();

    // Additive so the silhouette glows through the colour fields behind it.
    const fill = ctx.createLinearGradient(0, baseline - maxRise, 0, baseline);
    fill.addColorStop(0, rgba(theme.stops[theme.stops.length - 1], 0.78));
    fill.addColorStop(0.45, rgba(theme.stops[1] || theme.stops[0], 0.46));
    fill.addColorStop(1, rgba(theme.stops[0], 0));
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // Bright crest so the silhouette keeps a crisp edge over the blobs.
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    traceSmooth(ctx, points);
    ctx.strokeStyle = rgba('#ffffff', 0.55 + beat * 0.3);
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    applyGlow(ctx, rgba(theme.glow, 0.7), 8 + beat * 12);
    ctx.stroke();
    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /** Quadratic smoothing through point midpoints — no cusps, no overshoot. */
  function traceSmooth(ctx, points) {
    ctx.lineTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  /* --------------------------------------------------------------- synthwave */
  function drawSynthwave(frame) {
    const { ctx, width, height, theme, glow, beat, bass, time } = frame;
    const cx = width / 2;
    const horizon = height * 0.52;
    const padX = width * 0.05;

    // 1. Sun
    const sunR = Math.min(width, height) * 0.22 * (1 + beat * 0.09);
    const sunY = horizon - sunR * 0.45;
    ctx.save();
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.7), 16 + beat * 20);
    const sunGrad = ctx.createLinearGradient(cx, sunY - sunR, cx, sunY + sunR);
    sunGrad.addColorStop(0, '#ffe600');
    sunGrad.addColorStop(0.5, '#ff007f');
    sunGrad.addColorStop(1, '#7928ca');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(cx, sunY, sunR, Math.PI, 0, false);
    ctx.fill();

    // Horizontal sun venetian slits
    ctx.fillStyle = '#0a0a0f';
    const slitCount = 6;
    for (let s = 1; s <= slitCount; s++) {
      const sy = sunY - (s / (slitCount + 1)) * sunR * 0.85;
      const sh = 1.5 + (s / slitCount) * 3;
      ctx.fillRect(cx - sunR, sy, sunR * 2, sh);
    }
    clearGlow(ctx);
    ctx.restore();

    // 2. Audio mountain ridges on horizon
    const ridgeCount = 36;
    const values = resample(frame.bands, ridgeCount, 'sw');
    ctx.save();
    ctx.strokeStyle = sampleStops(theme.stops, 0.5);
    ctx.lineWidth = 1.5;
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.6), 8);
    ctx.beginPath();
    ctx.moveTo(padX, horizon);
    for (let i = 0; i < ridgeCount; i++) {
      const rx = padX + (i / (ridgeCount - 1)) * (width - padX * 2);
      const distFromCenter = Math.abs(i - ridgeCount / 2) / (ridgeCount / 2);
      const mHeight = Math.pow(values[i], 1.2) * height * 0.35 * (0.3 + distFromCenter * 0.7);
      ctx.lineTo(rx, horizon - mHeight);
    }
    ctx.lineTo(width - padX, horizon);
    ctx.stroke();
    clearGlow(ctx);
    ctx.restore();

    // 3. Perspective 3D Grid
    ctx.save();
    ctx.strokeStyle = rgba(theme.stops[0], 0.45 + beat * 0.25);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    // Perspective radiating lines from vanishing point
    const vLines = 14;
    for (let i = 0; i <= vLines; i++) {
      const groundX = padX + (i / vLines) * (width - padX * 2);
      ctx.moveTo(cx, horizon);
      ctx.lineTo(groundX, height * 0.96);
    }
    // Horizontal moving grid lines
    const hLines = 8;
    const t = (time * 0.0008 * (1 + bass * 0.5)) % 1;
    for (let i = 0; i < hLines; i++) {
      const p = Math.pow((i + t) / hLines, 2.2);
      const ly = horizon + p * (height * 0.96 - horizon);
      ctx.moveTo(padX, ly);
      ctx.lineTo(width - padX, ly);
    }
    ctx.stroke();
    ctx.restore();

    featherEdges(ctx, width, height);
  }

  /* ------------------------------------------------------------------ prism */
  function drawPrism(frame) {
    const { ctx, width, height, theme, glow, beat, bass, time } = frame;
    const cx = width / 2;
    const cy = height / 2;
    const size = Math.min(width, height) * 0.26 * (1 + beat * 0.08);
    const rot = time * 0.001;

    ctx.save();
    ctx.translate(cx, cy);

    // Refracted laser beams shooting out according to bands
    const beamCount = 24;
    const values = resample(frame.bands, beamCount, 'pr');
    ctx.lineWidth = 2.0;
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.5), 10 + beat * 12);
    for (let i = 0; i < beamCount; i++) {
      const angle = (i / beamCount) * Math.PI * 2 + rot * 0.5;
      const reach = size * (1.1 + values[i] * 1.8);
      ctx.strokeStyle = sampleStops(theme.stops, i / beamCount);
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * size * 0.4, Math.sin(angle) * size * 0.4);
      ctx.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
      ctx.stroke();
    }
    clearGlow(ctx);

    // Rotating 3D Geometric Crystal Diamond
    const vertices = [
      { x: Math.cos(rot) * size, y: Math.sin(rot) * size * 0.5 },
      { x: Math.cos(rot + Math.PI / 2) * size * 0.7, y: Math.sin(rot + Math.PI / 2) * size * 0.9 },
      { x: Math.cos(rot + Math.PI) * size, y: Math.sin(rot + Math.PI) * size * 0.5 },
      { x: Math.cos(rot + Math.PI * 1.5) * size * 0.7, y: Math.sin(rot + Math.PI * 1.5) * size * 0.9 },
      { x: 0, y: -size * 0.8 * (1 + bass * 0.2) },
      { x: 0, y: size * 0.8 * (1 + bass * 0.2) },
    ];

    ctx.strokeStyle = rgba('#ffffff', 0.85);
    ctx.lineWidth = 1.6;
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.7), 12 + beat * 16);

    // Draw crystal facets
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 0], [4, 1], [4, 2], [4, 3],
      [5, 0], [5, 1], [5, 2], [5, 3]
    ];
    ctx.beginPath();
    for (const [a, b] of edges) {
      ctx.moveTo(vertices[a].x, vertices[a].y);
      ctx.lineTo(vertices[b].x, vertices[b].y);
    }
    ctx.stroke();

    // Core pulsing orb
    const coreR = size * (0.2 + bass * 0.15 + beat * 0.1);
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.5, theme.stops[0]);
    coreGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    featherEdges(ctx, width, height);
  }

  /* ----------------------------------------------------------------- matrix */
  function drawMatrix(frame) {
    const { ctx, width, height, theme, glow, beat, time } = frame;
    const colCount = Math.max(16, Math.min(48, Math.round(width / 16)));
    const colW = width / colCount;
    const values = resample(frame.bands, colCount, 'mat');
    const chars = '0123456789ABCDEFｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ';

    ctx.save();
    ctx.font = '12px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';

    for (let c = 0; c < colCount; c++) {
      const cx = c * colW + colW / 2;
      const energy = values[c];
      const maxLen = Math.floor(energy * 22) + 4;
      const speed = (0.001 + energy * 0.002) * time + c * 3.7;
      const headY = (speed * 40) % (height * 1.2);

      for (let j = 0; j < maxLen; j++) {
        const charY = headY - j * 15;
        if (charY < 0 || charY > height) continue;
        const charIndex = Math.floor(Math.sin(c * 17 + j + time * 0.005) * 500 + 500) % chars.length;
        const char = chars[charIndex];

        if (j === 0) {
          ctx.fillStyle = '#ffffff';
          if (glow) applyGlow(ctx, rgba(theme.glow, 0.9), 12 + beat * 10);
        } else {
          const fade = 1 - j / maxLen;
          ctx.fillStyle = sampleStops(theme.stops, Math.max(0, fade - 0.2));
          clearGlow(ctx);
        }
        ctx.fillText(char, cx, charY);
      }
    }
    ctx.restore();
    featherEdges(ctx, width, height);
  }

  /* ----------------------------------------------------------- nebula_cloud */
  function drawNebulaCloud(frame) {
    const { ctx, width, height, theme, glow, beat, bass, treble, time } = frame;
    const cx = width / 2;
    const cy = height / 2;
    const t = time * 0.0006;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // 4 swirling nebula gas vortices
    const layers = [
      { speed: 0.8, rad: 0.38, stop: 0, amp: bass },
      { speed: -1.1, rad: 0.32, stop: 0.33, amp: beat },
      { speed: 1.4, rad: 0.26, stop: 0.66, amp: treble },
      { speed: -0.6, rad: 0.44, stop: 1, amp: bass * 0.8 },
    ];

    for (const l of layers) {
      const angle = t * l.speed;
      const dist = Math.min(width, height) * 0.14 * (0.8 + l.amp * 0.4);
      const nx = cx + Math.cos(angle) * dist;
      const ny = cy + Math.sin(angle) * dist;
      const r = Math.min(width, height) * l.rad * (1 + l.amp * 0.3);

      const grad = ctx.createRadialGradient(nx, ny, 0, nx, ny, r);
      grad.addColorStop(0, rgba(theme.stops[Math.floor(l.stop * (theme.stops.length - 1))], 0.65 + l.amp * 0.25));
      grad.addColorStop(0.5, rgba(theme.glow, 0.25));
      grad.addColorStop(1, 'transparent');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(nx, ny, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Swirling audio reactive star particles
    const starCount = 36;
    const starValues = resample(frame.bands, starCount, 'neb');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ffffff';
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.6), 8);
    ctx.beginPath();
    for (let i = 0; i < starCount; i++) {
      const p = i / starCount;
      const starAngle = p * Math.PI * 6 + t * 0.7;
      const starDist = (p * Math.min(width, height) * 0.42) * (1 + starValues[i] * 0.6);
      const sx = cx + Math.cos(starAngle) * starDist;
      const sy = cy + Math.sin(starAngle) * starDist;
      const starSize = 1.2 + starValues[i] * 3.5;

      ctx.moveTo(sx + starSize, sy);
      ctx.arc(sx, sy, starSize, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.restore();
    featherEdges(ctx, width, height);
  }

  /* -------------------------------------------------------- quantum_mandala */
  function drawQuantumMandala(frame) {
    const { ctx, width, height, theme, glow, beat, level, time } = frame;
    const cx = width / 2;
    const cy = height / 2;
    const baseRadius = Math.min(width, height) * 0.38;
    const t = time * 0.001;

    ctx.save();
    ctx.translate(cx, cy);

    const petals = 12;
    const values = resample(frame.bands, petals, 'mandala');
    const rotSpeed = 0.4 + level * 0.8;

    // Glowing core
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, baseRadius * 0.3 * (1 + beat * 0.3));
    coreGrad.addColorStop(0, rgba('#ffffff', 0.85));
    coreGrad.addColorStop(0.4, rgba(theme.glow, 0.45));
    coreGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, baseRadius * 0.3 * (1 + beat * 0.3), 0, Math.PI * 2);
    ctx.fill();

    // Sacred symmetry rings
    for (let r = 0; r < 3; r++) {
      const ringRadius = baseRadius * (0.35 + r * 0.28) * (1 + (r === 0 ? beat : level) * 0.18);
      const ringDir = r % 2 === 0 ? 1 : -1;
      const angleOffset = t * rotSpeed * ringDir + (r * Math.PI) / petals;

      ctx.save();
      ctx.rotate(angleOffset);

      // Connect nodes
      const points = [];
      for (let i = 0; i < petals; i++) {
        const theta = (i * Math.PI * 2) / petals;
        const amp = 1 + values[i] * 0.45;
        const px = Math.cos(theta) * ringRadius * amp;
        const py = Math.sin(theta) * ringRadius * amp;
        points.push({ x: px, y: py, val: values[i] });
      }

      ctx.strokeStyle = rgba(theme.stops[r % theme.stops.length], 0.75);
      ctx.lineWidth = 1.5 + (r === 1 ? beat : 0) * 1.5;
      if (glow) applyGlow(ctx, rgba(theme.glow, 0.7), 10);

      ctx.beginPath();
      for (let i = 0; i < petals; i++) {
        const next = points[(i + (r + 2)) % petals];
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(next.x, next.y);
      }
      ctx.stroke();

      // Sparkling vertex crystals
      ctx.fillStyle = rgba('#ffffff', 0.9);
      ctx.beginPath();
      for (let i = 0; i < petals; i++) {
        const pt = points[i];
        const rad = 2 + pt.val * 3;
        ctx.moveTo(pt.x + rad, pt.y);
        ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
      }
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
    featherEdges(ctx, width, height);
  }

  /* ------------------------------------------------------------ cyber_grid */
  function drawCyberGrid(frame) {
    const { ctx, width, height, theme, glow, beat, level, time } = frame;
    const horizon = height * 0.42;
    const t = time * 0.0012;

    ctx.save();

    // Deep horizon glow
    const hGrad = ctx.createLinearGradient(0, horizon - height * 0.2, 0, horizon + height * 0.1);
    hGrad.addColorStop(0, 'transparent');
    hGrad.addColorStop(0.5, rgba(theme.glow, 0.4 * (1 + beat * 0.5)));
    hGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, horizon - height * 0.2, width, height * 0.3);

    // Audio reactive wireframe peaks along horizon
    const cols = 28;
    const bandVals = resample(frame.bands, cols, 'grid');
    const xStep = width / (cols - 1);

    ctx.strokeStyle = rgba(theme.stops[0], 0.85);
    ctx.lineWidth = 2;
    if (glow) applyGlow(ctx, rgba(theme.glow, 0.8), 8);

    ctx.beginPath();
    for (let c = 0; c < cols; c++) {
      const gx = c * xStep;
      const gy = horizon - bandVals[c] * height * 0.32;
      if (c === 0) ctx.moveTo(gx, gy);
      else ctx.lineTo(gx, gy);
    }
    ctx.stroke();

    // 3D Perspective Ground Grid
    const rows = 14;
    const scroll = (t * (20 + level * 40)) % 1;

    for (let r = 0; r < rows; r++) {
      const p = (r + scroll) / rows;
      // Exponential perspective curve
      const y = horizon + Math.pow(p, 2.2) * (height - horizon);
      const alpha = Math.min(1, p * 1.5) * 0.55;

      ctx.strokeStyle = rgba(theme.stops[Math.floor(p * (theme.stops.length - 1))], alpha);
      ctx.lineWidth = 1 + p * 1.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Perspective vanishing grid rays
    const rays = 20;
    const vpX = width / 2;
    ctx.lineWidth = 1;
    let lastStroke = null;
    ctx.beginPath();
    for (let i = 0; i <= rays; i++) {
      const p = i / rays;
      const bottomX = (p - 0.5) * width * 2.2 + vpX;
      const stroke = rgba(theme.stops[Math.floor(p * (theme.stops.length - 1))], 0.4);
      if (lastStroke && stroke !== lastStroke) {
        ctx.stroke();
        ctx.beginPath();
      }
      lastStroke = stroke;
      ctx.strokeStyle = stroke;
      ctx.moveTo(vpX, horizon);
      ctx.lineTo(bottomX, height);
    }
    ctx.stroke();

    // Neon scanline laser burst on heavy beat
    if (beat > 0.3) {
      const laserY = horizon + ((t * 2) % 1) * (height - horizon);
      ctx.strokeStyle = rgba('#ffffff', beat * 0.9);
      ctx.lineWidth = 2.5;
      if (glow) applyGlow(ctx, rgba(theme.glow, 0.9), 14);
      ctx.beginPath();
      ctx.moveTo(0, laserY);
      ctx.lineTo(width, laserY);
      ctx.stroke();
    }

    ctx.restore();
    featherEdges(ctx, width, height);
  }

  /**
   * With nothing playing everything would sit perfectly still and look
   * broken, so the display breathes on a slow synthetic curve instead.
   */
  function fillAmbient(bands, peaks, wave, time) {
    for (let i = 0; i < bands.length; i++) {
      const p = i / (bands.length - 1);
      const value =
        0.055 +
        0.042 * Math.sin(time * 0.0019 + p * 6.8) +
        0.026 * Math.sin(time * 0.0011 - p * 3.1);
      bands[i] = Math.max(0.015, value * (1 - p * 0.45));
      peaks[i] = bands[i];
    }
    for (let i = 0; i < wave.length; i++) {
      const p = i / (wave.length - 1);
      wave[i] =
        0.1 * Math.sin(time * 0.0026 + p * Math.PI * 4) +
        0.05 * Math.sin(time * 0.0015 - p * Math.PI * 7);
    }
  }

  window.PulseVisualizers = {
    bars: drawBars,
    mirror: drawMirror,
    blocks: drawBlocks,
    ring: drawRing,
    halo: drawHalo,
    wave: drawWave,
    aurora: drawAurora,
    synthwave: drawSynthwave,
    prism: drawPrism,
    matrix: drawMatrix,
    nebula_cloud: drawNebulaCloud,
    quantum_mandala: drawQuantumMandala,
    cyber_grid: drawCyberGrid,
    fillAmbient,
    setLowPowerMode,
    // For the box widgets in src/boxviz, which draw in the same language.
    helpers: { rgba, sampleStops, resample, featherEdges, radialFalloff },
  };
})();
