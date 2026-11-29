'use strict';

(function () {

  /**
   * Full-screen scenes for the screen saver.
   *
   * The widget visualizers are laid out for a small patch of wallpaper; these
   * are built for a whole display instead, and use every edge of it. They take
   * the same frame as the visualizers, so the saver can switch between the two
   * freely, with two differences:
   *
   * - A scene owns its canvas outright, including clearing it. Several of them
   *   leave trails by fading the previous frame rather than wiping it.
   * - A scene may keep state between frames (stars, particles). It is stored in
   *   proportions, not pixels, so the dashboard tile and a 4K monitor can share
   *   the same code without either one looking sparse or crowded.
   *
   * Glows are pre-rendered sprites drawn additively. shadowBlur or ctx.filter
   * over a full display costs far more than a few hundred drawImage calls.
   */

  /* ------------------------------------------------------------------ helpers */

  function hexToRgb(hex) {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const int = parseInt(full, 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
  }

  const stopCache = new Map();

  /** A theme's stops as a continuous ramp, returned as an [r, g, b] triple. */
  function mix(stops, t) {
    // Keyed by value: a custom palette is a fresh array on every change, and
    // dragging a colour picker produces hundreds of them.
    const key = stops.join();
    let rgbStops = stopCache.get(key);
    if (!rgbStops) {
      rgbStops = stops.map(hexToRgb);
      if (stopCache.size > 64) stopCache.clear();
      stopCache.set(key, rgbStops);
    }
    const clamped = Math.min(1, Math.max(0, t));
    const scaled = clamped * (rgbStops.length - 1);
    const index = Math.min(rgbStops.length - 2, Math.floor(scaled));
    const local = scaled - index;
    const a = rgbStops[index];
    const b = rgbStops[index + 1];
    return [
      Math.round(a[0] + (b[0] - a[0]) * local),
      Math.round(a[1] + (b[1] - a[1]) * local),
      Math.round(a[2] + (b[2] - a[2]) * local),
    ];
  }

  function css(rgb, alpha) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  }

  /** Fold a looping value into 0..1..0, so hue cycles never jump at the seam. */
  function pingPong(t) {
    const x = ((t % 2) + 2) % 2;
    return x > 1 ? 2 - x : x;
  }

  const sprites = new Map();

  /** A soft round glow in one colour, drawn once and stamped from then on. */
  function sprite(rgb) {
    const key = rgb.join(',');
    let canvas = sprites.get(key);
    if (canvas) return canvas;

    canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, css(rgb, 1));
    gradient.addColorStop(0.22, css(rgb, 0.55));
    gradient.addColorStop(0.55, css(rgb, 0.12));
    gradient.addColorStop(1, css(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);

    if (sprites.size > 256) sprites.clear();
    sprites.set(key, canvas);
    return canvas;
  }

  function stamp(ctx, rgb, x, y, radius) {
    ctx.drawImage(sprite(rgb), x - radius, y - radius, radius * 2, radius * 2);
  }

  /**
   * Frame-rate independent step, per scene. Constants below are written per
   * 60fps frame; this scales them to how long the frame actually took.
   */
  function step(state, time) {
    const dt = state.at ? Math.min(50, Math.max(4, time - state.at)) : 16.667;
    state.at = time;
    return dt / 16.667;
  }

  /**
   * Fade the previous frame towards transparent rather than black, so the
   * blurred cover art behind the canvas still shows through the trails.
   *
   * Returns how much was faded. Anything that stays put, like a glowing core,
   * piles up frame on frame under a fade, so it must be drawn at that alpha to
   * settle at its intended brightness instead of burning out to white.
   */
  function fade(ctx, width, height, perFrame, k) {
    const amount = 1 - Math.pow(1 - perFrame, k);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0, 0, 0, ${amount.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return amount;
  }

  /** Stamp something stationary into a faded scene; see fade(). */
  function stampSteady(ctx, settle, rgb, x, y, radius) {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = Math.min(1, settle);
    stamp(ctx, rgb, x, y, radius);
    ctx.globalAlpha = alpha;
  }

  /** Particle counts follow the area, so a tile and a monitor look alike. */
  function population(width, height, perPixel, min, max, density) {
    const count = (width * height) / perPixel;
    return Math.round(Math.max(min, Math.min(max, count)) * Math.max(0.4, density || 1));
  }

  /** Band energy averaged over a slice of the spectrum, 0..1 in proportion. */
  function energy(bands, from, to) {
    const a = Math.floor(from * bands.length);
    const b = Math.max(a + 1, Math.floor(to * bands.length));
    let sum = 0;
    for (let i = a; i < b; i++) sum += bands[i];
    return sum / (b - a);
  }

  /** Spectrum mirrored around the centre: bass in the middle, highs at both ends. */
  function mirrored(bands, t) {
    const p = Math.abs(t * 2 - 1);
    return bands[Math.min(bands.length - 1, Math.floor(p * (bands.length - 1)))];
  }

  /* --------------------------------------------------------------------- warp */

  const warp = { at: 0, stars: null, glide: 0 };

  function resetStar(star, far) {
    star.x = Math.random() * 2 - 1;
    star.y = Math.random() * 2 - 1;
    star.z = far ? 1 : 0.1 + Math.random() * 0.9;
    star.pz = star.z;
    star.hue = Math.random();
  }

  function drawWarp(frame) {
    const { ctx, width, height, theme, level, bass, beat, time } = frame;
    const k = step(warp, time);
    const settle = fade(ctx, width, height, 0.42, k);

    const count = population(width, height, 2400, 70, 820, frame.density);
    if (!warp.stars || warp.stars.length !== count) {
      warp.stars = Array.from({ length: count }, () => {
        const star = {};
        resetStar(star, false);
        return star;
      });
    }

    // Speed glides towards its target, so a drop hits like a jump to light
    // speed and a quiet passage coasts back down instead of stopping dead.
    const target = 0.0028 + level * 0.014 + bass * 0.006 + beat * 0.01;
    warp.glide += (target - warp.glide) * (1 - Math.pow(0.9, k));
    const speed = warp.glide * k;

    const cx = width / 2;
    const cy = height / 2;
    const scale = Math.max(width, height) * 0.5;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    stampSteady(ctx, settle, mix(theme.stops, 0.5), cx, cy, Math.min(width, height) * (0.22 + bass * 0.2));

    // Strokes are batched by colour and depth: one path per bucket instead of
    // one stroke per star.
    const COLOURS = 4;
    const DEPTHS = 4;
    const buckets = [];
    for (let i = 0; i < COLOURS * DEPTHS; i++) buckets.push([]);

    for (const star of warp.stars) {
      star.pz = star.z;
      star.z -= speed;
      if (star.z <= 0.02) {
        resetStar(star, true);
        continue;
      }
      const x0 = cx + (star.x / star.pz) * scale * 0.5;
      const y0 = cy + (star.y / star.pz) * scale * 0.5;
      const x1 = cx + (star.x / star.z) * scale * 0.5;
      const y1 = cy + (star.y / star.z) * scale * 0.5;
      if (x1 < -20 || x1 > width + 20 || y1 < -20 || y1 > height + 20) {
        resetStar(star, true);
        continue;
      }
      const depth = Math.min(DEPTHS - 1, Math.floor((1 - star.z) * DEPTHS));
      const colour = Math.min(COLOURS - 1, Math.floor(star.hue * COLOURS));
      buckets[colour * DEPTHS + depth].push(x0, y0, x1, y1);
    }

    ctx.lineCap = 'round';
    for (let c = 0; c < COLOURS; c++) {
      const rgb = mix(theme.stops, c / (COLOURS - 1));
      for (let d = 0; d < DEPTHS; d++) {
        const lines = buckets[c * DEPTHS + d];
        if (!lines.length) continue;
        ctx.strokeStyle = css(rgb, 0.25 + d * 0.22);
        ctx.lineWidth = 0.6 + d * 0.75;
        ctx.beginPath();
        for (let i = 0; i < lines.length; i += 4) {
          ctx.moveTo(lines[i], lines[i + 1]);
          ctx.lineTo(lines[i + 2] + 0.01, lines[i + 3]);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------- tunnel */

  const tunnel = { at: 0, travel: 0, twist: 0 };
  const TUNNEL_RINGS = 22;
  const TUNNEL_POINTS = 96;

  function drawTunnel(frame) {
    const { ctx, width, height, theme, bands, level, beat, time } = frame;
    const k = step(tunnel, time);
    fade(ctx, width, height, 0.55, k);

    tunnel.travel += (0.0016 + level * 0.006 + beat * 0.004) * k;
    tunnel.twist += (0.0014 + level * 0.004) * k;

    const reach = Math.hypot(width, height) * 0.62;
    const swayX = Math.sin(time * 0.00031) * width * 0.08;
    const swayY = Math.cos(time * 0.00023) * height * 0.06;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';

    // Far rings first, so the near ones land on top.
    for (let ring = 0; ring < TUNNEL_RINGS; ring++) {
      const d = (ring / TUNNEL_RINGS + tunnel.travel) % 1;
      const radius = reach * Math.pow(d, 2.4) + 2;
      if (radius < 3) continue;

      // Far rings bend with the sway; near ones sit centred, which reads as a
      // tunnel that curves away into the distance.
      const bend = 1 - d;
      const cx = width / 2 + swayX * bend;
      const cy = height / 2 + swayY * bend;
      const alpha = Math.sin(d * Math.PI) * 0.75;
      const push = 0.22 + level * 0.3;
      const rotate = tunnel.twist + d * 2.2;

      ctx.strokeStyle = css(mix(theme.stops, pingPong(d * 1.6 + time * 0.00006)), alpha);
      ctx.lineWidth = 0.8 + d * d * 4;
      ctx.beginPath();
      for (let i = 0; i <= TUNNEL_POINTS; i++) {
        const t = i / TUNNEL_POINTS;
        const angle = t * Math.PI * 2 + rotate;
        const r = radius * (1 + mirrored(bands, t) * push);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    stamp(ctx, mix(theme.stops, 0), width / 2 + swayX, height / 2 + swayY,
      Math.min(width, height) * (0.1 + beat * 0.08));
    ctx.restore();
  }

  /* ------------------------------------------------------------------ horizon */

  const horizon = { at: 0, scroll: 0, stars: null };

  function drawHorizon(frame) {
    const { ctx, width, height, theme, bands, level, bass, beat, time } = frame;
    const k = step(horizon, time);
    ctx.clearRect(0, 0, width, height);

    const line = height * 0.6;
    const cx = width / 2;
    const top = mix(theme.stops, 0);
    const low = mix(theme.stops, 1);
    const mid = mix(theme.stops, 0.5);

    // Stars above the horizon, twinkling on their own clocks.
    if (!horizon.stars) {
      horizon.stars = Array.from({ length: 140 }, () => ({
        x: Math.random(),
        y: Math.pow(Math.random(), 1.6),
        phase: Math.random() * Math.PI * 2,
        size: 0.4 + Math.random() * 1.1,
      }));
    }
    ctx.fillStyle = '#ffffff';
    for (const star of horizon.stars) {
      ctx.globalAlpha = (0.25 + 0.35 * Math.sin(time * 0.0012 + star.phase)) * (0.4 + star.y * 0.6);
      if (ctx.globalAlpha <= 0) continue;
      ctx.fillRect(star.x * width, star.y * line * 0.85, star.size, star.size);
    }
    ctx.globalAlpha = 1;

    // The sun: a slatted disc sinking into the horizon, pulsing with the bass.
    const sunR = Math.min(width, height) * 0.22 * (1 + bass * 0.06 + beat * 0.03);
    const sunY = line - sunR * 0.42;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    stamp(ctx, mid, cx, sunY, sunR * 2.6);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, sunY, sunR, 0, Math.PI * 2);
    ctx.clip();
    const sunFill = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
    sunFill.addColorStop(0, css(top, 1));
    sunFill.addColorStop(1, css(low, 1));
    ctx.fillStyle = sunFill;
    // Only the part above the horizon; the floor hides the rest.
    ctx.fillRect(cx - sunR, sunY - sunR, sunR * 2, line - (sunY - sunR));
    // Slats widen towards the bottom and drift down, like a heat shimmer.
    ctx.globalCompositeOperation = 'destination-out';
    const slats = 7;
    const drift = (time * 0.00004) % (1 / slats);
    for (let i = 0; i < slats; i++) {
      const p = i / slats + drift;
      // Spread between just above the centre and the horizon, where they show.
      const y = sunY - sunR * 0.3 + (line - sunY + sunR * 0.3) * p;
      ctx.fillRect(cx - sunR, y, sunR * 2, 1 + p * sunR * 0.12);
    }
    ctx.restore();

    // Mountains shaped by the spectrum, dark enough to eclipse the sun.
    const peaks = 64;
    const rise = height * 0.2;
    // The land runs a little past the horizon and dissolves into the grid, so
    // there is no hard line underneath it.
    const base = line + (height - line) * 0.22;
    const ridge = new Path2D();
    // Traced as a single subpath: ridge left to right, then down and back
    // along a level base. (Path2D.addPath would start a new subpath, and the
    // fill would close it with a diagonal, tilting the whole range.)
    const land = new Path2D();
    land.moveTo(0, base);
    for (let i = 0; i <= peaks; i++) {
      const t = i / peaks;
      // Lower in the middle so the sun stays visible above them.
      const valley = 0.35 + 0.65 * Math.pow(Math.abs(t * 2 - 1), 0.8);
      const y = line - Math.pow(mirrored(bands, t), 1.2) * rise * valley - valley * rise * 0.12;
      if (i === 0) ridge.moveTo(t * width, y);
      else ridge.lineTo(t * width, y);
      land.lineTo(t * width, y);
    }
    land.lineTo(width, base);
    land.closePath();

    const shade = ctx.createLinearGradient(0, line - rise * 1.2, 0, base);
    const horizonAt = (rise * 1.2) / (rise * 1.2 + (base - line));
    // Solid down to the horizon, where the sun is cut off; fading any higher
    // would show that cut through the land.
    shade.addColorStop(0, 'rgba(6, 5, 14, 0.96)');
    shade.addColorStop(horizonAt, 'rgba(6, 5, 14, 0.96)');
    shade.addColorStop(horizonAt + (1 - horizonAt) * 0.35, 'rgba(6, 5, 14, 0.55)');
    shade.addColorStop(1, 'rgba(6, 5, 14, 0)');
    ctx.fillStyle = shade;
    ctx.fill(land);
    // Only the crest is outlined; stroking the whole shape would draw a box.
    ctx.strokeStyle = css(low, 0.85);
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.stroke(ridge);

    // The floor: a perspective grid scrolling towards the viewer.
    horizon.scroll = (horizon.scroll + (0.004 + level * 0.018) * k) % 1;
    const floor = height - line;
    const grid = ctx.createLinearGradient(0, line, 0, height);
    grid.addColorStop(0, css(low, 0));
    grid.addColorStop(0.25, css(low, 0.35 + beat * 0.3));
    grid.addColorStop(1, css(mid, 0.9));
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    const rows = 14;
    for (let i = 0; i < rows; i++) {
      const p = (i + horizon.scroll) / rows;
      const y = line + floor * Math.pow(p, 2.2);
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    const columns = 24;
    for (let i = -columns; i <= columns; i++) {
      const spread = i / columns;
      ctx.moveTo(cx + spread * width * 0.05, line);
      ctx.lineTo(cx + spread * width * 1.6, height);
    }
    ctx.stroke();
  }

  /* -------------------------------------------------------------------- drift */

  const drift = { at: 0, motes: null };

  function drawDrift(frame) {
    const { ctx, width, height, theme, level, bass, treble, beat, time } = frame;
    const k = step(drift, time);
    fade(ctx, width, height, 0.3, k);

    const count = population(width, height, 6500, 40, 320, frame.density);
    if (!drift.motes || drift.motes.length !== count) {
      drift.motes = Array.from({ length: count }, () => ({
        x: Math.random(),
        y: Math.random(),
        vx: 0,
        vy: 0,
        size: 0.5 + Math.random(),
        hue: Math.random(),
        phase: Math.random() * Math.PI * 2,
      }));
    }

    const minSide = Math.min(width, height);
    const pace = (0.35 + level * 1.6 + beat * 0.8) * k;
    const aspect = height / width;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const mote of drift.motes) {
      // A slowly turning flow field: neighbours move together, like dust in a
      // sunbeam, instead of each mote wandering on its own.
      const angle =
        Math.sin(mote.x * 3.1 + time * 0.00017) * Math.cos(mote.y * 2.7 - time * 0.00013) * Math.PI * 2;
      mote.vx += Math.cos(angle) * 0.00003 * pace;
      mote.vy += (Math.sin(angle) * 0.00003 - 0.000012) * pace;
      mote.vx *= Math.pow(0.97, k);
      mote.vy *= Math.pow(0.97, k);
      mote.x += mote.vx * aspect * k;
      mote.y += mote.vy * k;
      if (mote.x < -0.05) mote.x += 1.1;
      if (mote.x > 1.05) mote.x -= 1.1;
      if (mote.y < -0.05) mote.y += 1.1;
      if (mote.y > 1.05) mote.y -= 1.1;

      const twinkle = 0.55 + 0.45 * Math.sin(time * (0.0015 + treble * 0.004) + mote.phase);
      const radius = minSide * 0.024 * mote.size * (0.6 + bass * 0.9) * twinkle;
      ctx.globalAlpha = 0.35 + twinkle * 0.5;
      stamp(ctx, mix(theme.stops, mote.hue), mote.x * width, mote.y * height, radius);
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------ ripples */

  const ripples = { at: 0, rings: [], lastBeat: 0, lastSpawn: 0 };

  function spawnRipple(width, height, time, strength) {
    ripples.rings.push({
      x: 0.2 + Math.random() * 0.6,
      y: 0.2 + Math.random() * 0.6,
      r: 0,
      life: 1,
      strength,
      hue: Math.random(),
    });
    ripples.lastSpawn = time;
    if (ripples.rings.length > 40) ripples.rings.shift();
  }

  function drawRipples(frame) {
    const { ctx, width, height, theme, level, bass, beat, time } = frame;
    const k = step(ripples, time);
    ctx.clearRect(0, 0, width, height);

    // A new ring on every beat's rising edge, and a slow ambient one so a quiet
    // room still has something moving.
    if (beat > 0.5 && ripples.lastBeat <= 0.5 && time - ripples.lastSpawn > 160) {
      spawnRipple(width, height, time, 0.6 + beat * 0.4);
    } else if (time - ripples.lastSpawn > 2200) {
      spawnRipple(width, height, time, 0.45);
    }
    ripples.lastBeat = beat;

    const minSide = Math.min(width, height);
    const reach = Math.hypot(width, height) * 0.5;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    stamp(ctx, mix(theme.stops, 0.5), width / 2, height / 2, minSide * (0.35 + level * 0.25));

    ripples.rings = ripples.rings.filter((ring) => ring.life > 0);
    for (const ring of ripples.rings) {
      ring.r += reach * (0.0035 + level * 0.004) * k;
      ring.life -= 0.0065 * k;
      if (ring.life <= 0) continue;

      const rgb = mix(theme.stops, ring.hue);
      const x = ring.x * width;
      const y = ring.y * height;
      const alpha = ring.life * ring.strength;
      for (let echo = 0; echo < 3; echo++) {
        const r = ring.r * (1 - echo * 0.14);
        if (r <= 0) continue;
        ctx.strokeStyle = css(rgb, alpha * (0.8 - echo * 0.25));
        ctx.lineWidth = (2.2 - echo * 0.6) * (1 + bass * 0.8);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* --------------------------------------------------------------------- rain */

  const rain = { at: 0, columns: null };

  function drawRain(frame) {
    const { ctx, width, height, theme, bands, level, time } = frame;
    const k = step(rain, time);
    fade(ctx, width, height, 0.1, k);

    const count = Math.round(Math.max(14, Math.min(140, width / 18)) * Math.max(0.4, frame.density || 1));
    if (!rain.columns || rain.columns.length !== count) {
      rain.columns = Array.from({ length: count }, () => ({
        drops: [Math.random(), Math.random() * 0.5 - 0.5],
        jitter: 0.7 + Math.random() * 0.6,
      }));
    }

    const slot = width / count;
    const BUCKETS = 5;
    const paths = Array.from({ length: BUCKETS }, () => []);
    const heads = [];

    for (let c = 0; c < count; c++) {
      const column = rain.columns[c];
      const t = (c + 0.5) / count;
      const v = mirrored(bands, t);
      const fall = (0.0025 + v * 0.02 + level * 0.004) * column.jitter * k;
      const x = (c + 0.5) * slot;
      const bucket = Math.min(BUCKETS - 1, Math.floor(v * 1.6 * BUCKETS));

      for (let i = 0; i < column.drops.length; i++) {
        const y0 = column.drops[i];
        const y1 = y0 + fall;
        column.drops[i] = y1 > 1.05 ? -Math.random() * 0.3 : y1;
        if (y1 < 0) continue;
        paths[bucket].push(x, y0 * height, y1 * height);
        if (v > 0.45) heads.push(x, y1 * height);
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let b = 0; b < BUCKETS; b++) {
      const segments = paths[b];
      if (!segments.length) continue;
      ctx.strokeStyle = css(mix(theme.stops, b / (BUCKETS - 1)), 0.5 + b * 0.1);
      ctx.lineWidth = Math.max(1.2, slot * (0.12 + b * 0.04));
      ctx.beginPath();
      for (let i = 0; i < segments.length; i += 3) {
        ctx.moveTo(segments[i], segments[i + 1]);
        ctx.lineTo(segments[i], segments[i + 2] + 0.5);
      }
      ctx.stroke();
    }
    // Bright heads on the loudest columns.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    const head = Math.max(1.5, slot * 0.14);
    for (let i = 0; i < heads.length; i += 2) {
      ctx.fillRect(heads[i] - head / 2, heads[i + 1] - head, head, head * 1.6);
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------- orbits */

  const orbits = { at: 0, bodies: null, tilt: 0 };
  const ORBIT_RINGS = 7;

  function drawOrbits(frame) {
    const { ctx, width, height, theme, bands, bass, beat, time } = frame;
    const k = step(orbits, time);
    const settle = fade(ctx, width, height, 0.09, k);

    if (!orbits.bodies) {
      orbits.bodies = [];
      for (let ring = 0; ring < ORBIT_RINGS; ring++) {
        const moons = 1 + (ring % 3);
        for (let m = 0; m < moons; m++) {
          orbits.bodies.push({ ring, angle: Math.random() * Math.PI * 2, size: 0.6 + Math.random() * 0.8 });
        }
      }
    }

    const cx = width / 2;
    const cy = height / 2;
    const minSide = Math.min(width, height);
    const maxR = Math.max(width, height) * 0.46;
    orbits.tilt = 0.38 + Math.sin(time * 0.00007) * 0.08;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Faint guide ellipses. The fade accumulates them, so they stay subtle.
    for (let ring = 0; ring < ORBIT_RINGS; ring++) {
      const r = maxR * (0.34 + (ring / (ORBIT_RINGS - 1)) * 0.66);
      ctx.strokeStyle = css(mix(theme.stops, ring / (ORBIT_RINGS - 1)), 0.012);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * orbits.tilt, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    stampSteady(ctx, settle * 1.4, mix(theme.stops, 0), cx, cy, minSide * (0.12 + bass * 0.1 + beat * 0.05));
    stampSteady(ctx, settle * 1.4, [255, 255, 255], cx, cy, minSide * (0.03 + bass * 0.02));

    for (const body of orbits.bodies) {
      const p = body.ring / (ORBIT_RINGS - 1);
      const r = maxR * (0.34 + p * 0.66);
      // Each ring listens to its own slice of the spectrum, inner rings to the
      // bass, outer ones to the highs, and inner rings orbit faster.
      const e = energy(bands, p * 0.8, p * 0.8 + 0.2);
      body.angle += (0.003 + e * 0.03) * k / Math.sqrt(1 + body.ring);
      const x = cx + Math.cos(body.angle) * r;
      const y = cy + Math.sin(body.angle) * r * orbits.tilt;
      // Bodies behind the centre are smaller and dimmer.
      const near = 0.65 + 0.35 * Math.sin(body.angle);
      ctx.globalAlpha = 0.5 + near * 0.5;
      stamp(ctx, mix(theme.stops, p), x, y, minSide * 0.03 * body.size * near * (0.6 + e * 1.4));
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------- galaxy */

  const galaxy = { at: 0, stars: null, spin: 0 };
  const GALAXY_ARMS = 3;

  function drawGalaxy(frame) {
    const { ctx, width, height, theme, bands, level, bass, beat, time } = frame;
    const k = step(galaxy, time);
    const settle = fade(ctx, width, height, 0.38, k);

    const count = population(width, height, 420, 300, 4000, frame.density);
    if (!galaxy.stars || galaxy.stars.length !== count) {
      galaxy.stars = Array.from({ length: count }, () => {
        const r = Math.pow(Math.random(), 0.7);
        return {
          r,
          arm: Math.floor(Math.random() * GALAXY_ARMS),
          // Scatter widens towards the rim, as in a real spiral arm.
          offset: (Math.random() - 0.5) * (0.25 + r * 0.9),
          lift: (Math.random() - 0.5) * 0.06,
        };
      });
    }

    galaxy.spin += (0.0012 + level * 0.006 + beat * 0.003) * k;
    const cx = width / 2;
    const cy = height / 2;
    const reach = Math.max(width, height) * 0.48;
    const tilt = 0.52;
    const lean = -0.35;
    const cosL = Math.cos(lean);
    const sinL = Math.sin(lean);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    stampSteady(ctx, settle, mix(theme.stops, 0), cx, cy, Math.min(width, height) * (0.16 + bass * 0.1));
    stampSteady(ctx, settle, [255, 255, 255], cx, cy, Math.min(width, height) * (0.035 + beat * 0.02));

    const BUCKETS = 6;
    const paths = Array.from({ length: BUCKETS }, () => []);
    for (const star of galaxy.stars) {
      const band = bands[Math.min(bands.length - 1, Math.floor(star.r * bands.length * 0.9))];
      const radius = star.r * reach * (1 + band * 0.12);
      // Differential rotation: the core turns faster than the rim.
      const angle =
        (star.arm / GALAXY_ARMS) * Math.PI * 2 + star.r * 4.2 + star.offset + galaxy.spin * (1.6 - star.r);
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius * tilt + star.lift * reach;
      const x = cx + px * cosL - py * sinL;
      const y = cy + px * sinL + py * cosL;
      paths[Math.min(BUCKETS - 1, Math.floor(star.r * BUCKETS))].push(x, y);
    }
    for (let b = 0; b < BUCKETS; b++) {
      const points = paths[b];
      const size = Math.max(1, Math.min(width, height) * (0.0034 - b * 0.0003));
      ctx.fillStyle = css(mix(theme.stops, b / (BUCKETS - 1)), 0.8 - b * 0.07);
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 2) ctx.rect(points[i], points[i + 1], size, size);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------ centre ring */

  /**
   * The widget's Ring visualizer, drawn at the centre of a scene.
   *
   * It is rendered on a canvas of its own first: the ring feathers its own
   * edges with destination-out, which on the shared canvas would punch a
   * square hole through the scene behind it.
   */
  const ringLayer = { canvas: null, ctx: null, frame: {} };

  function drawCentreRing(frame) {
    const ring = window.PulseVisualizers && window.PulseVisualizers.ring;
    if (!ring) return;

    const target = frame.ctx;
    const scale = target.getTransform().a || 1;
    const size = Math.min(frame.width, frame.height) * 0.62;
    const px = Math.max(1, Math.round(size * scale));

    if (!ringLayer.canvas) {
      ringLayer.canvas = document.createElement('canvas');
      ringLayer.ctx = ringLayer.canvas.getContext('2d');
    }
    const { canvas, ctx } = ringLayer;
    if (canvas.width !== px) canvas.width = canvas.height = px;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // Reused rather than spread into a new object, to keep the loop allocation-free.
    ring(Object.assign(ringLayer.frame, frame, { ctx, width: size, height: size }));
    target.drawImage(canvas, (frame.width - size) / 2, (frame.height - size) / 2, size, size);
  }

  /**
   * Wrap a trail-leaving scene so it can carry the centre ring.
   *
   * Those scenes fade the previous frame instead of clearing it, so a ring
   * drawn among them would smear and pile up. Instead the scene draws into a
   * private layer that keeps its trails, and each frame the visible canvas is
   * that layer plus a crisp ring on top.
   */
  function withCentreRing(draw) {
    const layer = { canvas: null, ctx: null, at: 0 };

    return function (frame) {
      const target = frame.ctx;
      const visible = target.canvas;

      if (!layer.canvas) {
        layer.canvas = document.createElement('canvas');
        layer.ctx = layer.canvas.getContext('2d');
      }
      if (layer.canvas.width !== visible.width || layer.canvas.height !== visible.height) {
        layer.canvas.width = visible.width; // resizing also clears it
        layer.canvas.height = visible.height;
      } else if (layer.at && frame.time - layer.at > 500) {
        // Coming back to this scene (shuffle, or the panel reopened): drop the
        // stale trails rather than flash what was there a minute ago.
        layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
        layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      }
      layer.at = frame.time;
      layer.ctx.setTransform(target.getTransform());

      frame.ctx = layer.ctx;
      try {
        draw(frame);
      } finally {
        frame.ctx = target;
      }

      target.save();
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.clearRect(0, 0, visible.width, visible.height);
      target.drawImage(layer.canvas, 0, 0);
      target.restore();

      drawCentreRing(frame);
    };
  }

  window.PulseScenes = {
    warp: withCentreRing(drawWarp),
    tunnel: drawTunnel,
    horizon: drawHorizon,
    drift: drawDrift,
    ripples: drawRipples,
    rain: drawRain,
    orbits: withCentreRing(drawOrbits),
    galaxy: withCentreRing(drawGalaxy),
  };
})();
