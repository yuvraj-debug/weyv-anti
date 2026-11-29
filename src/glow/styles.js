'use strict';

(function () {
  /**
   * How Screen glow paints an edge. Shared by the glow window and the dashboard
   * preview, so the preview shows exactly what the screen will.
   *
   * Every style gets an edge laid out by draw(): (x0, y0) to (x1, y1) along it,
   * (nx, ny) into the screen, plus where it sits on the way round the screen
   * (start, reversed, total) for styles that travel from edge to edge. All of
   * them are worked out from the time alone, so they keep no state.
   */

  const rgbCache = new Map();
  function rgb(hex) {
    if (!rgbCache.has(hex)) {
      const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
      rgbCache.set(hex, [(v >> 16) & 255, (v >> 8) & 255, v & 255]);
    }
    return rgbCache.get(hex);
  }

  function mix(stops, t) {
    const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
    const i = Math.floor(x);
    const a = rgb(stops[i]);
    const b = rgb(stops[Math.min(stops.length - 1, i + 1)]);
    const k = x - i;
    return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * k));
  }

  const rgba = (c, a) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

  /** A fully saturated colour from a hue in degrees. */
  function hue(h) {
    const f = (n) => {
      const k = (n + h / 60) % 6;
      return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))));
    };
    return [f(5), f(3), f(1)];
  }

  /** The spectrum folded so both ends of an edge are bass and its middle is treble. */
  function bandAt(bands, t) {
    const folded = 1 - Math.abs(t * 2 - 1);
    return bands[Math.min(bands.length - 1, Math.floor(folded * bands.length * 0.8))];
  }

  const fract = (x) => x - Math.floor(x);
  /** There and back over 0..1, so colours that travel never jump. */
  const tri = (x) => 1 - Math.abs(fract(x) * 2 - 1);
  const seedOf = (i) => fract(Math.sin(i * 12.9898) * 43758.5453);

  /** A point on the edge, `t` along it and `inward` into the screen. */
  function pointOn(e, t, inward) {
    return {
      x: e.x0 + (e.x1 - e.x0) * t + e.nx * inward,
      y: e.y0 + (e.y1 - e.y0) * t + e.ny * inward,
    };
  }

  /** How far round the whole screen this point of the edge is, 0..1. */
  const around = (e, t) => (e.start + (e.reversed ? 1 - t : t) * e.length) / e.total;

  /** A stretch of the edge from `from` to `to` pixels along it, reaching inward. */
  function fillStrip(ctx, e, from, to, reach) {
    if (e.nx === 0) ctx.fillRect(e.x0 + from, e.ny > 0 ? e.y0 : e.y0 - reach, to - from, reach);
    else ctx.fillRect(e.nx > 0 ? e.x0 : e.x0 - reach, e.y0 + from, reach, to - from);
  }

  /** Light falling off inward over one stretch of the edge. */
  function strip(ctx, e, from, to, reach, colour, alpha, middle = 0.35) {
    if (alpha < 0.02 || reach <= 0) return;
    const a = pointOn(e, from / e.length, 0);
    const gradient = ctx.createLinearGradient(a.x, a.y, a.x + e.nx * reach, a.y + e.ny * reach);
    gradient.addColorStop(0, rgba(colour, alpha));
    gradient.addColorStop(0.35, rgba(colour, alpha * middle));
    gradient.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = gradient;
    fillStrip(ctx, e, from, to, reach);
  }

  /**
   * The edge cut into whole-pixel segments that meet exactly: drawn additively,
   * any overlap would show as a bright seam and any gap as a dark one.
   */
  function eachSegment(e, count, paint) {
    for (let i = 0; i < count; i++) {
      paint((i + 0.5) / count, Math.round((e.length * i) / count), Math.round((e.length * (i + 1)) / count));
    }
  }

  function softLight(ctx, frame, e, depth, intensity, colourAt, scale = 1) {
    const segCount = scale < 0.6 ? 20 : 32;
    eachSegment(e, segCount, (t, from, to) => {
      const level = bandAt(frame.bands, t);
      const reach = depth * (0.35 + level * 0.9 + frame.beat * 0.3);
      const alpha = Math.min(1, (0.08 + level * 0.75 + frame.beat * 0.2) * intensity);
      strip(ctx, e, from, to, reach, colourAt(t), alpha);
    });
  }

  const STYLES = {
    soft({ ctx, frame, e, stops, depth, intensity, scale }) {
      softLight(ctx, frame, e, depth, intensity, (t) => mix(stops, t), scale);
    },

    /** A lit glass tube: a hot core on the edge inside a tight halo. */
    neon({ ctx, frame, e, stops, depth, intensity, scale }) {
      const segCount = (scale && scale < 0.6) ? 24 : 40;
      eachSegment(e, segCount, (t, from, to) => {
        const level = bandAt(frame.bands, t);
        const colour = mix(stops, t);
        const power = Math.min(1, (0.3 + level * 0.8 + frame.beat * 0.25) * intensity);
        strip(ctx, e, from, to, depth * (0.3 + level * 0.45), colour, power * 0.7);
        ctx.fillStyle = rgba(colour.map((c) => Math.round(c + (255 - c) * 0.55)), power);
        fillStrip(ctx, e, from, to, (2 + level * 3 + frame.beat * 2) * scale);
      });
    },

    /** The spectrum as bars standing on every edge. */
    bars({ ctx, frame, e, stops, depth, intensity, scale }) {
      const count = Math.max(8, Math.round(e.length / (24 * scale)));
      const gap = Math.max(1, Math.round(5 * scale));
      eachSegment(e, count, (t, from, to) => {
        const level = bandAt(frame.bands, t);
        const reach = depth * (0.08 + level * 1.7 + frame.beat * 0.15);
        strip(ctx, e, from, to - gap, reach, mix(stops, t), Math.min(1, (0.3 + level * 0.8) * intensity), 0.75);
      });
    },

    /** An LED strip: dots that swell and brighten with their slice of the music. */
    leds({ ctx, frame, e, stops, intensity, scale }) {
      const count = Math.max(8, Math.round(e.length / (20 * scale)));
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const level = bandAt(frame.bands, t);
        const colour = mix(stops, t);
        const at = pointOn(e, t, 9 * scale);
        const radius = (1.8 + level * 3.2 + frame.beat) * scale;
        const alpha = Math.min(1, (0.12 + level * 1.1) * intensity);
        ctx.fillStyle = rgba(colour, alpha * 0.22);
        ctx.beginPath();
        ctx.arc(at.x, at.y, radius * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(colour, alpha);
        ctx.beginPath();
        ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    },

    /** The whole frame swelling together on the bass. */
    breathe({ ctx, frame, e, stops, depth, intensity }) {
      const reach = depth * (0.5 + frame.bass * 1.7 + frame.beat * 0.6);
      const alpha = Math.min(1, (0.1 + frame.bass * 0.8 + frame.beat * 0.25) * intensity);
      eachSegment(e, 40, (t, from, to) => strip(ctx, e, from, to, reach, mix(stops, t), alpha));
    },

    /** Three lights chasing each other round the screen, tails trailing. */
    comet({ ctx, frame, e, stops, depth, intensity }) {
      const head = frame.time * 0.00009;
      eachSegment(e, 100, (t, from, to) => {
        const u = around(e, t);
        let tail = 0;
        for (let k = 0; k < 3; k++) {
          const behind = fract(head + k / 3 - u);
          // A quick fade in at the head, so it has no hard front edge.
          tail = Math.max(tail, Math.min(1, behind / 0.012) * (1 - behind / 0.17));
        }
        tail = Math.max(0, tail) ** 2;
        const level = bandAt(frame.bands, t);
        const reach = depth * (0.2 + tail * (0.8 + level + frame.beat * 0.5));
        const alpha = Math.min(1, (0.04 + tail * (0.55 + level * 0.6)) * intensity);
        strip(ctx, e, from, to, reach, mix(stops, tri(u + head)), alpha);
      });
    },

    /** Slow curtains of colour drifting along the edges. */
    aurora({ ctx, frame, e, stops, depth, intensity }) {
      const time = frame.time;
      eachSegment(e, 120, (t, from, to) => {
        const u = around(e, t);
        const curtain = 0.5 + 0.3 * Math.sin(u * 37 + time * 0.0007) + 0.2 * Math.sin(u * 83 - time * 0.0011);
        const level = bandAt(frame.bands, t);
        const reach = depth * (0.5 + curtain * (1.2 + level * 1.5) + frame.beat * 0.3);
        const alpha = Math.min(1, (0.06 + curtain * 0.34 + level * 0.32) * intensity);
        strip(ctx, e, from, to, reach, mix(stops, tri(u * 2 + time * 0.00004 + curtain * 0.15)), alpha, 0.55);
      });
    },

    /** The sound's waveform traced along each edge like an oscilloscope. */
    scope({ ctx, frame, e, stops, depth, intensity, scale }) {
      const samples = Math.max(32, Math.round(e.length / (10 * scale)));
      const wave = frame.wave;
      ctx.beginPath();
      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const v = wave[Math.min(wave.length - 1, Math.floor(t * wave.length))] || 0;
        const at = pointOn(e, t, Math.max(1, depth * 0.4 + v * depth * 1.4));
        if (i === 0) ctx.moveTo(at.x, at.y);
        else ctx.lineTo(at.x, at.y);
      }
      const gradient = ctx.createLinearGradient(e.x0, e.y0, e.x1, e.y1);
      for (let i = 0; i <= 4; i++) gradient.addColorStop(i / 4, rgba(mix(stops, i / 4), 1));
      ctx.lineJoin = 'round';
      ctx.strokeStyle = gradient;
      ctx.globalAlpha = Math.min(1, (0.14 + frame.level * 0.4) * intensity);
      ctx.lineWidth = (7 + frame.beat * 6) * scale;
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, (0.55 + frame.level * 0.6) * intensity);
      ctx.lineWidth = Math.max(1, (1.6 + frame.beat * 1.2) * scale);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },

    /** Sparks rising off the edges, higher and brighter as the music pushes them. */
    embers({ ctx, frame, e, stops, depth, intensity, scale }) {
      eachSegment(e, 30, (t, from, to) => {
        strip(ctx, e, from, to, depth * 0.35, mix(stops, t), Math.min(1, (0.05 + bandAt(frame.bands, t) * 0.3) * intensity));
      });
      const count = Math.max(10, Math.round(e.length / (22 * scale)));
      for (let i = 0; i < count; i++) {
        const seed = seedOf(i + e.length);
        const phase = fract(frame.time * (0.00016 + seed * 0.00024) + seed * 7);
        const t = (i + 0.5) / count;
        const level = bandAt(frame.bands, t);
        const fade = (1 - phase) ** 1.5;
        const alpha = Math.min(1, fade * (0.12 + level * 1.2 + frame.beat * 0.3) * intensity);
        if (alpha < 0.02) continue;
        const drift = (Math.sin(frame.time * 0.002 + seed * 40) * 8 * scale * phase) / e.length;
        const at = pointOn(e, t + drift, phase * depth * (1.1 + level * 2.6));
        ctx.fillStyle = rgba(mix(stops, seed), alpha);
        ctx.beginPath();
        ctx.arc(at.x, at.y, (1 + seed * 2.2) * scale * (1 + level), 0, Math.PI * 2);
        ctx.fill();
      }
    },

    /** Every colour there is, turning slowly round the screen. Ignores the palette. */
    prism({ ctx, frame, e, depth, intensity }) {
      const turn = frame.time * 0.025;
      softLight(ctx, frame, e, depth, intensity, (t) => hue((around(e, t) * 360 + turn) % 360));
    },
  };

  /** Put the edges in clockwise order, so "round the screen" is one unbroken path. */
  function layout(edges) {
    const clockwise = (e) => (e.ny > 0 ? 0 : e.nx < 0 ? 1 : e.ny < 0 ? 2 : 3);
    const ordered = [...edges].sort((a, b) => clockwise(a) - clockwise(b));
    const total = ordered.reduce((sum, e) => sum + Math.hypot(e.x1 - e.x0, e.y1 - e.y0), 0);
    let start = 0;
    return ordered.map((e) => {
      const length = Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
      const placed = { ...e, length, start, total, reversed: clockwise(e) >= 2 };
      start += length;
      return placed;
    });
  }

  /**
   * Paint these edges in a style. `scale` shrinks the fixed-size details
   * (bar spacing, LED size) for a small preview; depth is already in its pixels.
   */
  function draw(ctx, frame, stops, edges, { style, depth, intensity, scale = 1 }) {
    const paint = STYLES[style] || STYLES.soft;
    for (const e of layout(edges)) {
      if (e.length) paint({ ctx, frame, e, stops, depth, intensity, scale });
    }
  }

  window.WeyvGlowStyles = { draw, mix, rgba, bandAt };
})();
