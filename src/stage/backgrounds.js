'use strict';

(function () {
  /**
   * Backdrops for the full-screen visualizer, drawn on their own canvas behind
   * the cover. Each one gets the same state object every frame and is free to
   * keep whatever it needs between frames.
   *
   * state = { width, height, cx, cy, core, bass, level, pulse, step, time, theme, scale }
   *   core   the cover's radius — gas is swallowed when it reaches this
   *   pulse  0..1, a beat landing, decayed by the caller
   *   step   frame time / 16.667, so motion is frame-rate independent
   *   scale  optional; below 1 for a small preview of the full screen
   */

  /* -------------------------------------------------------------- helpers */

  function hexToRgb(hex) {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const int = parseInt(full, 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
  }

  function mix(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t),
    ];
  }

  /* ----------------------------------------------------------- black hole */

  // Enough gas to read as cloud rather than confetti, few enough to stay cheap.
  // Each particle draws the line it travelled this frame, so fast gas near the
  // hole stretches into a streak by itself.
  const COUNT = 700;

  // The stream falls in from one side, as in a tidal disruption: most gas
  // arrives along one arm, with a little drifting in from everywhere else.
  const STREAM_ANGLE = Math.PI * 0.78;
  const STREAM_SPREAD = 0.3;
  const AMBIENT_SHARE = 0.12;

  function makeParticle(state, spawnRadius) {
    const ambient = Math.random() < AMBIENT_SHARE;
    const angle = ambient
      ? Math.random() * Math.PI * 2
      : STREAM_ANGLE + (Math.random() - 0.5) * 2 * STREAM_SPREAD;
    return {
      // `spread` seeds the first fill so the screen does not start empty.
      r: state.core + (spawnRadius - state.core) * (0.55 + Math.random() * 0.45),
      a: angle,
      // A little variation so the arm has depth instead of moving as one sheet.
      fall: 0.55 + Math.random() * 0.9,
      spin: 0.8 + Math.random() * 0.8,
      // A few fat, dim ones read as smoke around the thin bright filaments.
      size: Math.random() < 0.22 ? 3 + Math.random() * 4 : 0.8 + Math.random() * 1.4,
      // Gas in the arm is lit; the ambient drift is faint.
      glow: ambient ? 0.5 : 1.25,
      seed: Math.random(),
      px: 0,
      py: 0,
    };
  }

  /**
   * One black hole with its own gas, so the stage and the settings previews
   * can each run one without stealing the other's particles. `count` thins the
   * gas for a small canvas.
   */
  function createBlackhole(count = COUNT) {
    let particles = null;
    let swirl = 0;

    function draw(ctx, state) {
      const { width, height, cx, cy, core, bass, pulse, step, theme } = state;
      const scale = state.scale || 1;
      const spawnRadius = Math.hypot(width, height) * 0.62;

      if (!particles || particles.length !== count) {
        particles = Array.from({ length: count }, () => makeParticle(state, spawnRadius));
      }

      // Trails instead of a clear: each frame fades what came before, so the gas
      // leaves streaks and reads as cloud rather than as points.
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(0, 0, 0, ${0.11 + pulse * 0.05})`;
      ctx.fillRect(0, 0, width, height);

      const hot = hexToRgb('#fff2d8');
      const mid = hexToRgb(theme.glow);
      const cool = hexToRgb(theme.stops[theme.stops.length - 1]);

      // Gravity: everything falls faster the closer it gets, and a beat yanks
      // the whole stream inwards.
      const drag = 1 + bass * 1.6 + pulse * 2.6;
      swirl += (0.004 + bass * 0.01) * step;

      // A preview keeps the lines from turning into blobs at its size.
      const thickness = Math.max(0.35, scale);
      const margin = 60 * scale;

      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const p = particles[i];
        const near = core / Math.max(core, p.r);

        // Slow drift far out, a plunge once it is close: the arm keeps its long
        // tail while the last stretch whips round the hole.
        p.r -= (0.9 + 30 * near * near * near) * p.fall * drag * step * scale;
        p.a += (0.002 + 0.09 * near * near) * p.spin * (0.7 + bass * 0.8) * step;

        if (p.r <= core) {
          particles[i] = makeParticle(state, spawnRadius);
          continue;
        }

        const x = cx + Math.cos(p.a + swirl) * p.r;
        const y = cy + Math.sin(p.a + swirl) * p.r * 0.92;
        const px = p.px || x;
        const py = p.py || y;
        p.px = x;
        p.py = y;
        if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;

        // Cool and dim far out, white-hot as it is swallowed.
        const heat = Math.pow(near, 1.6);
        const [r, g, b] = mix(mix(cool, mid, Math.min(1, heat * 2.4)), hot, Math.max(0, heat * 1.7 - 0.7));
        const alpha = (0.12 + heat * 0.85) * (0.55 + p.seed * 0.45) * p.glow;

        // The distance covered this frame becomes the streak.
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.lineWidth = p.size * (1 + heat * 1.2) * thickness;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
      }

      // The glow around the hole: everything falling in, lighting the dust. Kept
      // tight — a wide one washes the whole screen pink and the black is the point.
      const halo = core * (1.55 + bass * 0.35 + pulse * 0.3);
      const glow = ctx.createRadialGradient(cx, cy, core * 0.95, cx, cy, halo);
      const [gr, gg, gb] = mid;
      glow.addColorStop(0, `rgba(${gr}, ${gg}, ${gb}, ${0.3 + pulse * 0.2})`);
      glow.addColorStop(0.45, `rgba(${gr}, ${gg}, ${gb}, 0.08)`);
      glow.addColorStop(1, `rgba(${gr}, ${gg}, ${gb}, 0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, halo, 0, Math.PI * 2);
      ctx.fill();

      // A thin bright rim right at the edge, where the last light escapes.
      ctx.strokeStyle = `rgba(${hot[0]}, ${hot[1]}, ${hot[2]}, ${0.35 + bass * 0.3 + pulse * 0.3})`;
      ctx.lineWidth = (1.5 + pulse * 2) * Math.max(0.5, scale);
      ctx.beginPath();
      ctx.arc(cx, cy, core + 2 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    /** Start again from an empty field, so a switch does not inherit old trails. */
    function reset() {
      particles = null;
      swirl = 0;
    }

    return { draw, reset };
  }

  // The full-screen stage's own.
  const stageHole = createBlackhole();

  window.WeyvStageBackgrounds = { blackhole: stageHole.draw, reset: stageHole.reset, createBlackhole };
})();
