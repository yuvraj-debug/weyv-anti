'use strict';

(function () {
  /**
   * What the fluid widget draws: the solver in sim.js, stirred by the music
   * and the mouse, painted with feathered edges so it pools on the wallpaper
   * instead of sitting in a box. Shared by the widget and the dashboard.
   *
   * The music drives three slow emitters circling the middle: the bass sets
   * how hard they push, the level how much colour they pour, and every kick
   * throws a ring of colour outward. The mouse stirs wherever it moves and
   * throws harder while a button is held.
   */

  const CELLS = 112;           // grid cells along the longer side
  const PARTICLES = 1100;

  function hexToUnit(hex) {
    const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }

  function create() {
    let sim = null;
    let cell = 1;
    let small = null;
    let smallCtx = null;
    let image = null;
    let width = 0;
    let height = 0;
    let particles = [];
    let seenBeatAt = 0;
    let colours = [[0.4, 0.8, 1], [0.7, 0.4, 1], [1, 0.3, 0.5]];
    let coloursKey = '';

    function resize(w, h) {
      if (w < 2 || h < 2) return;
      if (sim && Math.abs(w - width) < 2 && Math.abs(h - height) < 2) return;
      width = w;
      height = h;
      cell = Math.max(w, h) / CELLS;
      const cols = Math.max(8, Math.round(w / cell));
      const rows = Math.max(8, Math.round(h / cell));
      sim = window.WeyvFluid.create(cols, rows);
      small = document.createElement('canvas');
      small.width = cols;
      small.height = rows;
      smallCtx = small.getContext('2d', { willReadFrequently: true });
      image = smallCtx.createImageData(cols, rows);
      particles = [];
    }

    function useTheme(theme) {
      const key = theme.stops.join();
      if (key === coloursKey) return;
      coloursKey = key;
      colours = theme.stops.map(hexToUnit);
    }

    /** Stir at a point in pixels, moving by (dx, dy) pixels since the last call. */
    function stir(x, y, dx, dy, strong) {
      if (!sim) return;
      const cx = x / cell + 1;
      const cy = y / cell + 1;
      const force = strong ? 70 : 34;
      sim.push(cx, cy, (dx / cell) * force, (dy / cell) * force, strong ? 4 : 3);
      const speed = Math.min(1, Math.hypot(dx, dy) / 40);
      const colour = colours[Math.floor((performance.now() / 900) % colours.length)];
      const amount = (strong ? 1.6 : 0.6) * (0.3 + speed);
      sim.dye(cx, cy, colour.map((c) => c * amount), strong ? 3.2 : 2.4);
    }

    function audio(frame, s, dt) {
      const react = Number(s.fluidReact ?? 1);
      if (!react) return;
      const cols = sim.cols;
      const rows = sim.rows;
      const t = frame.time / 1000;
      const ring = Math.min(cols, rows) * 0.26;
      for (let i = 0; i < 3; i++) {
        const angle = t * 0.32 + (i * Math.PI * 2) / 3;
        const x = cols / 2 + 1 + Math.cos(angle) * ring;
        const y = rows / 2 + 1 + Math.sin(angle) * ring * 0.8;
        const band = i === 0 ? frame.bass : i === 1 ? frame.mid : frame.treble;
        const push = (10 + band * 120) * react;
        sim.push(x, y, -Math.sin(angle) * push * dt * 4, Math.cos(angle) * push * dt * 4, 3);
        const pour = (0.04 + frame.level * 0.5 + band * 0.4) * react * frame.step;
        sim.dye(x, y, colours[i % colours.length].map((c) => c * pour), 2.6);
      }
      if (frame.beatAt !== seenBeatAt) {
        seenBeatAt = frame.beatAt;
        if (frame.live > 0.5) kick(0.6 + frame.bass * 0.8, react);
      }
    }

    /** A ring of colour thrown out from the middle. */
    function kick(strength, react = 1) {
      if (!sim) return;
      const cx = sim.cols / 2 + 1;
      const cy = sim.rows / 2 + 1;
      const spokes = 10;
      const offset = Math.random() * Math.PI;
      for (let i = 0; i < spokes; i++) {
        const angle = offset + (i * Math.PI * 2) / spokes;
        const x = cx + Math.cos(angle) * 4;
        const y = cy + Math.sin(angle) * 4;
        sim.push(x, y, Math.cos(angle) * 160 * strength * react, Math.sin(angle) * 160 * strength * react, 2.5);
        sim.dye(x, y, colours[i % colours.length].map((c) => c * strength * 0.9 * react), 2);
      }
    }

    function moveParticles(ctx, dt) {
      if (particles.length < PARTICLES) {
        for (let i = 0; i < 40; i++) {
          particles.push({ x: Math.random() * width, y: Math.random() * height, age: Math.random() * 200, colour: i % 3 });
        }
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const particle of particles) {
        const [vx, vy] = sim.velocityAt(particle.x / cell + 1, particle.y / cell + 1);
        particle.x += vx * cell * dt;
        particle.y += vy * cell * dt;
        particle.age += 1;
        const speed = Math.min(1, Math.hypot(vx, vy) / 40);
        if (particle.x < 0 || particle.y < 0 || particle.x > width || particle.y > height || particle.age > 420) {
          particle.x = Math.random() * width;
          particle.y = Math.random() * height;
          particle.age = 0;
        }
        const c = colours[particle.colour % colours.length];
        ctx.fillStyle = `rgba(${c[0] * 255 | 0}, ${c[1] * 255 | 0}, ${c[2] * 255 | 0}, ${0.25 + speed * 0.75})`;
        const size = 1.2 + speed * 2.4;
        ctx.fillRect(particle.x - size / 2, particle.y - size / 2, size, size);
      }
      ctx.restore();
    }

    /** Fade every edge out, as an ellipse, so the fluid never shows its box. */
    function feather(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.translate(width / 2, height / 2);
      ctx.scale(width / 2, height / 2);
      const edge = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      edge.addColorStop(0, 'rgba(0, 0, 0, 1)');
      edge.addColorStop(0.62, 'rgba(0, 0, 0, 1)');
      edge.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = edge;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }

    function draw(ctx, frame, s, theme) {
      resize(frame.width, frame.height);
      if (!sim) return;
      useTheme(theme);
      const dt = Math.min(1 / 25, frame.step / 60);
      audio(frame, s, dt);
      const mode = s.fluidMode || 'liquid';
      const linger = Number(s.fluidFade ?? 0.5);
      // Per 60fps frame: 0 clears in about a second, 1 lingers for ten.
      const fade = Math.pow(0.955 + linger * 0.04, frame.step);
      sim.step(dt, {
        fade,
        buoyancy: mode === 'smoke' ? 3 : 0,
        swirl: mode === 'smoke' ? 14 : mode === 'liquid' ? 6 : 3,
        damping: Math.pow(0.992, frame.step),
      });

      sim.paint(image, mode);
      smallCtx.putImageData(image, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(small, 0, 0, width, height);
      if (mode === 'particles') moveParticles(ctx, dt);
      feather(ctx);
    }

    return { draw, stir, kick, resize };
  }

  window.WeyvFluidScene = { create };
})();
