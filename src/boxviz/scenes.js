'use strict';

(function () {
  /**
   * What the box visualizers draw: Orb, Vinyl, Waterfall, Scope, Particles,
   * Terrain, Meters and Snow. Shared by their
   * desktop widget (boxviz.js) and the dashboard's previews, so both show
   * exactly the same thing.
   *
   *   const scene = WeyvBoxViz.create('orb');
   *   scene.draw(ctx, frame, settings, theme, cover);
   *
   * `frame` is the live.js frame (bands, wave, level, bass, beat, time, step,
   * live, beatAt, width, height); `cover` is the album art Image, or null.
   * Each instance keeps its own motion, so a card and a page can both run one,
   * and each clears its canvas itself.
   * Like every Weyv visual, nothing here draws a box: edges are feathered and
   * the backgrounds stay transparent.
   */

  const { rgba, sampleStops, resample, featherEdges } = window.PulseVisualizers.helpers;

  const TAU = Math.PI * 2;

  /** Has a new kick landed since `seen`? Returns the new marker and the hit. */
  function kickFrom(frame, seen) {
    if (frame.live > 0.5 && frame.beatAt && frame.beatAt !== seen) return { seen: frame.beatAt, hit: true };
    return { seen, hit: false };
  }

  /* -------------------------------------------------------------------- orb */

  /**
   * A sphere of light. Latitude picks the band, so the bass swells the waist
   * and the highs flicker at the poles; the waveform ripples it around the
   * equator; every kick throws it outward. It turns faster when it's loud.
   */
  function orb() {
    const COUNT = 900;
    const RINGS = 18;
    const RING_POINTS = 72;
    const GROUPS = 8;
    // Points spread evenly over the sphere (a Fibonacci lattice).
    const dots = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < COUNT; i++) {
      const y = 1 - (i / (COUNT - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const a = golden * i;
      dots.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r });
    }
    const rings = [];
    for (let k = 0; k < RINGS; k++) {
      const y = -0.92 + (k / (RINGS - 1)) * 1.84;
      const r = Math.sqrt(1 - y * y);
      const ring = [];
      for (let i = 0; i < RING_POINTS; i++) {
        const a = (i / RING_POINTS) * TAU;
        ring.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r });
      }
      rings.push(ring);
    }

    let turn = 0;
    let kick = 0;
    let seen = 0;
    const out = { x: 0, y: 0, z: 0, r: 0 };

    /** Where a unit point lands on screen, pushed out by the music. */
    function place(p, f, s, view, base) {
      const lat = Math.abs(p.y);
      const band = f.bands[Math.min(f.bands.length - 1, Math.floor(lat * 0.85 * f.bands.length))];
      const lon = (Math.atan2(p.z, p.x) / TAU + 0.5) * (f.wave.length - 1);
      const ripple = f.wave[Math.floor(lon)] || 0;
      const react = s.orbReact ?? 1;
      const radius = base ? view.radius : view.radius * (1 + react * (band * 0.42 + ripple * 0.16 + kick * 0.09));
      // Turn around the vertical axis, then tilt towards the viewer.
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const x = p.x * cos - p.z * sin;
      const z0 = p.x * sin + p.z * cos;
      const y = p.y * view.tiltCos - z0 * view.tiltSin;
      const z = p.y * view.tiltSin + z0 * view.tiltCos;
      const depth = 1 + z * 0.22;
      out.x = view.cx + x * radius * depth;
      out.y = view.cy + y * radius * depth;
      out.z = z;
      out.r = band;
      return out;
    }

    function draw(ctx, f, s, theme, cover) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      const step = f.step || 1;
      const spin = s.orbSpin ?? 1;
      turn += (0.0035 + f.level * 0.018) * spin * step;
      const k = kickFrom(f, seen);
      seen = k.seen;
      if (k.hit) kick = 1;
      kick *= Math.pow(0.9, step);

      const view = {
        cx: w / 2,
        cy: h / 2,
        radius: Math.min(w, h) * 0.28,
        tiltCos: Math.cos(0.38),
        tiltSin: Math.sin(0.38),
      };

      // Light from inside, breathing with the low end.
      const core = ctx.createRadialGradient(view.cx, view.cy, 0, view.cx, view.cy, view.radius * 1.6);
      core.addColorStop(0, rgba(theme.glow, 0.22 + f.bass * 0.3 + kick * 0.15));
      core.addColorStop(1, rgba(theme.glow, 0));
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const mode = s.orbMode || 'dots';

      if (mode === 'rings') {
        ctx.lineWidth = Math.max(1, view.radius * 0.012);
        for (let r = 0; r < rings.length; r++) {
          const colour = sampleStops(theme.stops, r / (rings.length - 1));
          // The far half dim, the near half bright, so it reads as solid.
          for (const front of [false, true]) {
            ctx.strokeStyle = colour;
            ctx.globalAlpha = front ? 0.85 : 0.2;
            ctx.beginPath();
            let drawing = false;
            for (let i = 0; i <= RING_POINTS; i++) {
              const p = place(rings[r][i % RING_POINTS], f, s, view, false);
              if ((p.z >= 0) !== front) {
                drawing = false;
                continue;
              }
              if (drawing) ctx.lineTo(p.x, p.y);
              else ctx.moveTo(p.x, p.y);
              drawing = true;
            }
            ctx.stroke();
          }
        }
      } else if (mode === 'album') {
        // The cover sits inside the sphere: the far dots behind it, the near
        // ones over it like glass, dimmed so the art still reads.
        drawDots(ctx, f, s, theme, view, [0], [0.18]);
        ctx.restore();
        drawCover(ctx, f, theme, view, cover);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawDots(ctx, f, s, theme, view, [1, 2], [0.3, 0.6]);
      } else {
        drawDots(ctx, f, s, theme, view, [0, 1, 2], [0.18, 0.45, 0.95], mode === 'spikes');
      }
      ctx.restore();
      featherEdges(ctx, w, h);
    }

    /** The sphere's dots (or spikes), in the given depth bands at the given strengths. */
    function drawDots(ctx, f, s, theme, view, depths, alphas, spikes = false) {
      // One path per colour and depth band: a few hundred arcs, a dozen fills.
      const dot = Math.max(0.8, view.radius * 0.014);
      for (let g = 0; g < GROUPS; g++) {
        for (let n = 0; n < depths.length; n++) {
          const d = depths[n];
          const near = d === 2;
          ctx.globalAlpha = alphas[n];
          ctx.fillStyle = ctx.strokeStyle = sampleStops(theme.stops, g / (GROUPS - 1));
          ctx.lineWidth = Math.max(1, dot * 0.8);
          ctx.beginPath();
          for (let i = 0; i < dots.length; i++) {
            const p0 = dots[i];
            if (Math.min(GROUPS - 1, Math.floor(Math.abs(p0.y) * GROUPS)) !== g) continue;
            const p = place(p0, f, s, view, spikes);
            const bucket = p.z < -0.35 ? 0 : p.z < 0.3 ? 1 : 2;
            if (bucket !== d) continue;
            if (spikes) {
              if (p.z < -0.2) continue;
              const bx = p.x;
              const by = p.y;
              const tip = place(p0, f, s, view, false);
              const stretch = 1 + p.r * 0.9 * (s.orbReact ?? 1);
              ctx.moveTo(bx, by);
              ctx.lineTo(view.cx + (tip.x - view.cx) * stretch, view.cy + (tip.y - view.cy) * stretch);
            } else {
              const size = dot * (0.55 + (p.z + 1) * 0.45) * (near ? 1 + p.r * 0.8 : 1);
              ctx.moveTo(p.x + size, p.y);
              ctx.arc(p.x, p.y, size, 0, TAU);
            }
          }
          if (spikes) ctx.stroke();
          else ctx.fill();
        }
      }
    }

    /**
     * The album cover as a disc at the heart of the orb, breathing with the
     * bass and the kick. Shaded towards its rim so it sinks into the sphere.
     * Without a cover, a soft disc of the theme's colours.
     */
    function drawCover(ctx, f, theme, view, cover) {
      const { cx, cy } = view;
      const r = view.radius * 0.6 * (1 + f.bass * 0.05 + kick * 0.06);
      ctx.save();
      // Light behind the art, so it glows out through the dots.
      const back = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.5);
      back.addColorStop(0, rgba(theme.glow, 0.3 + f.bass * 0.25 + kick * 0.2));
      back.addColorStop(1, rgba(theme.glow, 0));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = back;
      ctx.fillRect(cx - r * 1.5, cy - r * 1.5, r * 3, r * 3);
      ctx.globalCompositeOperation = 'source-over';

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.clip();
      if (cover && cover.complete && cover.naturalWidth) {
        const scale = (r * 2) / Math.min(cover.naturalWidth, cover.naturalHeight);
        const dw = cover.naturalWidth * scale;
        const dh = cover.naturalHeight * scale;
        ctx.drawImage(cover, cx - dw / 2, cy - dh / 2, dw, dh);
      } else {
        const disc = ctx.createRadialGradient(cx, cy - r * 0.3, 0, cx, cy, r);
        disc.addColorStop(0, rgba(theme.stops[theme.stops.length - 1], 0.55));
        disc.addColorStop(1, rgba(theme.stops[0], 0.18));
        ctx.fillStyle = disc;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      // Darker at the rim, a highlight up top: a lens inside the sphere.
      const shade = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
      shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      shade.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
      ctx.fillStyle = shade;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      const shine = ctx.createLinearGradient(cx, cy - r, cx, cy);
      shine.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
      shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = shine;
      ctx.fillRect(cx - r, cy - r, r * 2, r);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.strokeStyle = rgba('#ffffff', Math.min(1, 0.15 + kick * 0.3));
      ctx.lineWidth = Math.max(1, view.radius * 0.008);
      ctx.stroke();
    }

    return { draw };
  }

  /* ------------------------------------------------------------------ vinyl */

  const RPM = { 33: 33.333, 45: 45, 78: 78 };

  /**
   * A record on the desktop. The cover is the label, the spectrum lights up
   * the grooves (bass on the outside, where a record starts), and the light
   * catches the vinyl in a fixed sheen while it turns underneath. The arm
   * swings on when the music starts and off when it stops.
   *
   * Looks: the record itself (vinylRecord: black, see-through colour, splatter
   * or a picture disc), what it sits in (vinylSetup: on its own, half out of
   * the album's sleeve, or on a turntable of vinylDeck wood, matte or acrylic)
   * and the view (vinylView: from above, or the song wheel, where the songs
   * fan around the record's edge; see drawWheel).
   */
  function vinyl() {
    const GROOVES = 44;
    let angle = 0;
    let spinMix = 0;
    // The tonearm: how far it has swung from its rest (0) to over the record
    // (1), how far it is raised (0 down .. 1 up), and the flash where the
    // needle has just landed. See moveArm.
    let armSwing = 0;
    let armLift = 0;
    let armTouch = 0;
    let inGroove = false;
    let slide = 0;
    let kick = 0;
    let seen = 0;
    const bodyCache = { key: '', cover: null, canvas: null };

    // Repeatable randomness, so the splatter and the wood grain keep their pattern.
    function seeded(seed) {
      return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const hasCover = (cover) => !!(cover && cover.naturalWidth);

    /** The cover, cropped square, filling size x size at x, y. */
    function drawCover(ctx, cover, x, y, size) {
      const scale = size / Math.min(cover.naturalWidth, cover.naturalHeight);
      const dw = cover.naturalWidth * scale;
      const dh = cover.naturalHeight * scale;
      ctx.drawImage(cover, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
    }

    function themeGradient(ctx, theme, x0, y0, x1, y1) {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      theme.stops.forEach((stop, i) => g.addColorStop(i / (theme.stops.length - 1), stop));
      return g;
    }

    /**
     * The face of a splatter record or a picture disc, which turns with the
     * record: drawn once into its own canvas and reused while nothing changes.
     */
    function recordFace(type, radius, theme, cover) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = Math.max(4, Math.ceil(radius * 2 * dpr));
      const key = `${type}|${size}|${theme.stops.join()}`;
      if (bodyCache.key === key && bodyCache.cover === cover && bodyCache.canvas) return bodyCache.canvas;
      const canvas = bodyCache.canvas || document.createElement('canvas');
      canvas.width = canvas.height = size;
      const g = canvas.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, size, size);
      const r = size / 2;
      g.translate(r, r);
      g.beginPath();
      g.arc(0, 0, r, 0, TAU);
      g.clip();

      if (type === 'splatter') {
        g.fillStyle = theme.stops[0];
        g.fillRect(-r, -r, size, size);
        const rand = seeded(11);
        const paints = [...theme.stops.slice(1), '#ffffff'];
        for (let i = 0; i < 80; i++) {
          const a = rand() * TAU;
          const d = Math.sqrt(rand()) * r;
          const x = Math.cos(a) * d;
          const y = Math.sin(a) * d;
          const blob = r * (0.02 + Math.pow(rand(), 2.5) * 0.17);
          g.fillStyle = paints[i % paints.length];
          g.globalAlpha = 0.7 + rand() * 0.3;
          g.beginPath();
          g.arc(x, y, blob, 0, TAU);
          g.fill();
          // Droplets thrown off the blob.
          for (let j = 0; j < 5; j++) {
            const da = rand() * TAU;
            const dd = blob * (1.1 + rand() * 2);
            g.beginPath();
            g.arc(x + Math.cos(da) * dd, y + Math.sin(da) * dd, blob * (0.1 + rand() * 0.28), 0, TAU);
            g.fill();
          }
        }
        g.globalAlpha = 1;
        const depth = g.createRadialGradient(0, 0, r * 0.3, 0, 0, r);
        depth.addColorStop(0, 'rgba(0, 0, 0, 0.12)');
        depth.addColorStop(1, 'rgba(0, 0, 0, 0.4)');
        g.fillStyle = depth;
        g.fillRect(-r, -r, size, size);
      } else {
        // Picture disc: the cover printed edge to edge, under a clear rim.
        if (hasCover(cover)) drawCover(g, cover, -r, -r, size);
        else {
          g.fillStyle = themeGradient(g, theme, -r, -r, r, r);
          g.fillRect(-r, -r, size, size);
        }
        const vignette = g.createRadialGradient(0, 0, r * 0.55, 0, 0, r);
        vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
        vignette.addColorStop(0.92, 'rgba(0, 0, 0, 0.3)');
        vignette.addColorStop(0.93, 'rgba(255, 255, 255, 0.16)');
        vignette.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
        g.fillStyle = vignette;
        g.fillRect(-r, -r, size, size);
      }

      bodyCache.key = key;
      bodyCache.cover = cover;
      bodyCache.canvas = canvas;
      return canvas;
    }

    function drawLabel(ctx, cover, theme, radius) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.clip();
      if (hasCover(cover)) {
        drawCover(ctx, cover, -radius, -radius, radius * 2);
      } else {
        ctx.fillStyle = themeGradient(ctx, theme, -radius, -radius, radius, radius);
        ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = Math.max(1, radius * 0.02);
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.62, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** The record, centred on 0, 0. */
    function drawRecord(ctx, f, s, theme, cover, radius) {
      const type = s.vinylRecord || 'black';

      if (type === 'black') {
        const body = ctx.createRadialGradient(0, 0, radius * 0.3, 0, 0, radius);
        body.addColorStop(0, '#16161b');
        body.addColorStop(0.97, '#0b0b0e');
        body.addColorStop(1, '#202027');
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TAU);
        ctx.fill();
      } else if (type === 'color') {
        // See-through coloured vinyl: whatever is behind the widget shows through.
        const base = theme.stops[0];
        const body = ctx.createRadialGradient(0, 0, radius * 0.3, 0, 0, radius);
        body.addColorStop(0, rgba(base, 0.5));
        body.addColorStop(0.92, rgba(base, 0.7));
        body.addColorStop(1, rgba(base, 0.9));
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TAU);
        ctx.fill();
      } else {
        const face = recordFace(type, radius, theme, cover);
        ctx.save();
        ctx.rotate(angle);
        ctx.drawImage(face, -radius, -radius, radius * 2, radius * 2);
        ctx.restore();
      }

      // Grooves: a faint full ring each, and a lit arc that turns with the record.
      const inner = radius * 0.4;
      const outer = radius * 0.95;
      const gap = (outer - inner) / GROOVES;
      const values = resample(f.bands, GROOVES, 'vinyl');
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(0.6, gap * 0.35);
      ctx.strokeStyle = type === 'black' || type === 'picture' ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.14)';
      ctx.beginPath();
      for (let i = 0; i < GROOVES; i++) {
        const r = inner + gap * (i + 0.5);
        ctx.moveTo(r, 0);
        ctx.arc(0, 0, r, 0, TAU);
      }
      ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = Math.max(0.8, gap * 0.6);
      const lit = type === 'picture' ? 0.7 : 1;
      for (let i = 0; i < GROOVES; i++) {
        // Outermost groove = lowest band.
        const v = values[GROOVES - 1 - i];
        if (v < 0.03) continue;
        const r = inner + gap * (i + 0.5);
        const start = angle + i * 0.61;
        ctx.strokeStyle = sampleStops(theme.stops, i / (GROOVES - 1));
        ctx.globalAlpha = Math.min(1, 0.15 + v * 0.95) * lit;
        ctx.beginPath();
        ctx.arc(0, 0, r, start, start + 0.25 + v * TAU * 0.8);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // The sheen stays put while the record turns under it.
      const labelR = radius * 0.34;
      if (ctx.createConicGradient) {
        const sheen = ctx.createConicGradient(-Math.PI / 4, 0, 0);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(0.06, 'rgba(255, 255, 255, 0.09)');
        sheen.addColorStop(0.14, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(0.56, 'rgba(255, 255, 255, 0.06)');
        sheen.addColorStop(0.64, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = sheen;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TAU);
        if (type !== 'picture') ctx.arc(0, 0, labelR * 1.06, 0, TAU, true);
        ctx.fill();
      }

      if (type !== 'picture') {
        ctx.save();
        ctx.rotate(angle);
        drawLabel(ctx, cover, theme, labelR);
        ctx.restore();
      }
      // Spindle hole.
      ctx.fillStyle = '#050507';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(2, radius * 0.027), 0, TAU);
      ctx.fill();
    }

    /**
     * One frame of the needle. Putting it on is three moves, like a hand
     * doing it: raise the arm off its rest, swing it over the record, lower
     * it into the groove. Taking it off is the same in reverse. The record
     * itself starts turning straight away (see draw), not when it lands.
     */
    function moveArm(wanted, step) {
      const target = wanted ? 1 : 0;
      if (Math.abs(armSwing - target) > 0.0005) {
        // Up first; it doesn't swing until it is clear of the record.
        armLift = Math.min(1, armLift + 0.05 * step);
        if (armLift > 0.9) {
          const move = 0.019 * step;
          armSwing = target > armSwing ? Math.min(target, armSwing + move) : Math.max(target, armSwing - move);
        }
      } else {
        armSwing = target;
        armLift = Math.max(0, armLift - 0.034 * step);
      }
      const down = armSwing === 1 && armLift < 0.04;
      if (down && !inGroove) armTouch = 1;
      inGroove = down;
      armTouch *= Math.pow(0.93, step);
    }

    /*
     * Where the arm is, in record radii from the record's centre. It turns
     * about its pivot between two angles: on its rest, clear of the record,
     * and with the needle in the outer grooves. `size` scales its thickness.
     */
    // Down the right-hand side, the way a turntable has it.
    const ARM_SIDE = {
      pivot: { x: 1.08, y: -0.78 }, length: 1.405, size: 1,
      rest: Math.atan2(1.4, 0.12), play: Math.atan2(1.28, -0.58),
    };
    // For the Song wheel, whose right-hand side is taken by the songs: a
    // shorter arm along the top that comes down onto the top of the record.
    const ARM_TOP = {
      pivot: { x: 0.8, y: -1 }, length: 0.709, size: 0.8,
      rest: Math.atan2(-0.11, -0.7), play: Math.atan2(0.2, -0.68) - TAU,
    };

    function drawArm(ctx, cx, cy, fullRadius, theme, bass, place = ARM_SIDE) {
      const pivot = { x: cx + fullRadius * place.pivot.x, y: cy + fullRadius * place.pivot.y };
      const length = fullRadius * place.length;
      // Thicknesses below are in this, so a smaller arm is finer too.
      const radius = fullRadius * place.size;
      const eased = armSwing * armSwing * (3 - 2 * armSwing);
      const wobble = inGroove ? bass * 0.004 : 0;
      const turn = place.rest + (place.play - place.rest) * eased + wobble;
      // Raised, it comes towards the viewer: a touch longer, its shadow further away.
      const reach = length * (1 + armLift * 0.035);
      const tip = { x: pivot.x + Math.cos(turn) * reach, y: pivot.y + Math.sin(turn) * reach };
      const drop = 1 + armLift * 2.4;

      // Where the needle has just landed: a ring of light off the groove.
      if (armTouch > 0.02) {
        const ring = radius * (0.05 + (1 - armTouch) * 0.2);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = rgba(theme.glow, armTouch * 0.8);
        ctx.lineWidth = Math.max(1, radius * 0.014 * armTouch);
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, ring, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.lineCap = 'round';
      // Shadow first, offset, so the arm floats over the record; further off
      // and fainter the higher it is held.
      ctx.strokeStyle = `rgba(0, 0, 0, ${0.35 - armLift * 0.13})`;
      ctx.lineWidth = radius * (0.05 + armLift * 0.016);
      ctx.beginPath();
      ctx.moveTo(pivot.x + radius * 0.03, pivot.y + radius * 0.04);
      ctx.lineTo(tip.x + radius * 0.03 * drop, tip.y + radius * 0.04 * drop);
      ctx.stroke();

      const metal = ctx.createLinearGradient(pivot.x, pivot.y, tip.x, tip.y);
      metal.addColorStop(0, '#d9dbe0');
      metal.addColorStop(0.5, '#8d9099');
      metal.addColorStop(1, '#c7c9cf');
      ctx.strokeStyle = metal;
      ctx.lineWidth = radius * 0.032;
      ctx.beginPath();
      ctx.moveTo(pivot.x, pivot.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();

      // Headshell, along the arm.
      const along = Math.atan2(tip.y - pivot.y, tip.x - pivot.x);
      ctx.translate(tip.x, tip.y);
      ctx.rotate(along);
      ctx.fillStyle = '#1b1c20';
      ctx.fillRect(-radius * 0.02, -radius * 0.045, radius * 0.13, radius * 0.09);
      ctx.fillStyle = '#c7c9cf';
      ctx.fillRect(-radius * 0.02, -radius * 0.045, radius * 0.13, radius * 0.018);
      ctx.restore();

      // Pivot.
      const base = ctx.createRadialGradient(pivot.x - radius * 0.03, pivot.y - radius * 0.03, 0, pivot.x, pivot.y, radius * 0.12);
      base.addColorStop(0, '#e4e5e9');
      base.addColorStop(1, '#4a4c53');
      ctx.fillStyle = base;
      ctx.beginPath();
      ctx.arc(pivot.x, pivot.y, radius * 0.11, 0, TAU);
      ctx.fill();
    }

    /** Starts a path with a rounded rectangle. */
    function roundRectPath(ctx, x, y, w, h, r) {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    }

    const DECKS = {
      wood: { top: ['#6b3d1e', '#a8703f', '#7a4824'], side: '#3d220f', grain: 'rgba(40, 18, 4, 0.16)' },
      matte: { top: ['#24242a', '#1b1b20', '#141418'], side: '#0b0b0e', edge: 'rgba(255, 255, 255, 0.09)' },
      acrylic: {
        top: ['rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.12)'],
        side: 'rgba(255, 255, 255, 0.16)',
        edge: 'rgba(255, 255, 255, 0.32)',
      },
    };

    // Covers of the songs on the wheel, by their art string.
    const thumbs = new Map();
    function thumb(src) {
      if (!src) return null;
      let image = thumbs.get(src);
      if (!image) {
        image = new Image();
        image.src = src;
        thumbs.set(src, image);
        if (thumbs.size > 24) thumbs.delete(thumbs.keys().next().value);
      }
      return image.complete && image.naturalWidth ? image : null;
    }

    // Text cut to fit, kept until the text or the room for it changes.
    const fitted = new Map();
    function fit(ctx, text, room) {
      const key = `${ctx.font}|${Math.round(room)}|${text}`;
      let value = fitted.get(key);
      if (value === undefined) {
        value = text;
        if (ctx.measureText(value).width > room) {
          while (value.length > 1 && ctx.measureText(value + '…').width > room) value = value.slice(0, -1);
          value = value.trimEnd() + '…';
        }
        if (fitted.size > 200) fitted.clear();
        fitted.set(key, value);
      }
      return value;
    }

    const FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
    let wheelId = '';
    let roll = 0;

    /**
     * Song wheel: the record on the left, turned to face you, with the song
     * playing and the ones before it fanned around its edge like a dial. When
     * the song changes the dial rolls on a notch. Windows has no queue to
     * show, so what is on it is what came before.
     */
    function drawWheel(ctx, f, s, theme, cover, ease, arm) {
      const { width: w, height: h } = f;
      const track = f.track || {};
      const songs = [];
      if (track.playing && track.title) {
        songs.push({ title: track.title, artist: track.artist || track.album || '', art: '', now: true });
      }
      for (const song of track.recent || []) songs.push(song);

      // A new song rolls everything down a notch, and the dial eases back.
      const id = songs[0] && songs[0].now ? `${songs[0].title}\u0000${songs[0].artist}` : wheelId;
      if (id !== wheelId) {
        if (wheelId) roll -= 1;
        wheelId = id;
      }
      roll += (0 - roll) * ease(0.07);

      // A little smaller with the needle, which rests above the record.
      const radius = Math.max(4, Math.min(h * (arm ? 0.4 : 0.44), w * 0.42));
      const cx = Math.max(radius * 0.45, w * 0.06 + radius * 0.3);
      const cy = h / 2;

      const halo = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius * 1.3);
      halo.addColorStop(0, rgba(theme.glow, 0.2 + f.bass * 0.35 + kick * 0.25));
      halo.addColorStop(1, rgba(theme.glow, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.3, 0, TAU);
      ctx.fill();

      ctx.save();
      ctx.translate(cx, cy);
      drawRecord(ctx, f, s, theme, cover, radius);
      ctx.restore();
      // Under the songs, so a row that passes it stays readable.
      if (arm) drawArm(ctx, cx, cy, radius, theme, f.bass, ARM_TOP);

      const titleSize = Math.max(9, radius * 0.1);
      const artistSize = Math.max(8, radius * 0.075);
      if (!songs.length) {
        ctx.save();
        ctx.font = `600 ${titleSize}px ${FONT}`;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = 6;
        ctx.fillText('Play something', cx + radius * 1.12, cy);
        ctx.restore();
        return;
      }

      // Notches around the rim, from just above the middle on down.
      const GAP = 0.34;
      const START = -0.55;
      const ring = radius * 1.1;
      const accent = theme.stops[theme.stops.length - 1];
      ctx.save();
      ctx.textBaseline = 'middle';
      // Furthest first, so nearer rows sit on top.
      for (let i = songs.length - 1; i >= 0; i--) {
        const song = songs[i];
        const turn = START + (i - roll) * GAP;
        const away = Math.abs(turn);
        if (away > 1.45) continue;
        // Rows swing away from you as they go round: smaller, fainter, further out.
        const near = Math.cos(Math.min(1.45, away));
        const scale = 0.55 + 0.45 * near;
        const alpha = Math.max(0, Math.min(1, 1.35 - away * 0.85)) * (song.now ? 1 : 0.82);
        if (alpha <= 0.01) continue;
        const reach = ring + radius * 0.12 * away;
        const x = cx + Math.cos(turn) * reach;
        const y = cy + Math.sin(turn) * reach * 0.92;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(x, y);
        ctx.rotate(turn * 0.62);
        ctx.scale(scale, scale);

        const size = radius * (song.now ? 0.26 : 0.2);
        const art = song.now ? (hasCover(cover) ? cover : null) : thumb(song.art);
        ctx.save();
        ctx.shadowColor = song.now ? rgba(theme.glow, 0.7) : 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = song.now ? radius * 0.12 * (0.6 + kick * 0.6) : radius * 0.05;
        roundRectPath(ctx, 0, -size / 2, size, size, size * 0.14);
        ctx.fillStyle = '#16161b';
        ctx.fill();
        ctx.restore();
        ctx.save();
        roundRectPath(ctx, 0, -size / 2, size, size, size * 0.14);
        ctx.clip();
        if (art) drawCover(ctx, art, 0, -size / 2, size);
        else {
          ctx.fillStyle = themeGradient(ctx, theme, 0, -size / 2, size, size / 2);
          ctx.fillRect(0, -size / 2, size, size);
        }
        ctx.restore();

        // Room for the text: to the box's edge, undoing the row's scale.
        const tx = size * 1.22;
        const room = Math.max(20, (w - x - radius * 0.08) / scale - tx);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 6;
        const big = song.now ? 1.18 : 1;
        if (song.now) {
          ctx.font = `700 ${artistSize * 0.85}px ${FONT}`;
          ctx.fillStyle = accent;
          ctx.fillText(fit(ctx, 'NOW PLAYING', room), tx, -titleSize * 1.15);
        }
        ctx.font = `650 ${titleSize * big}px ${FONT}`;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(fit(ctx, song.title, room), tx, song.now ? 0 : -titleSize * 0.42);
        ctx.font = `${artistSize * big}px ${FONT}`;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.fillText(fit(ctx, song.artist || '', room), tx, song.now ? titleSize * 1.05 : titleSize * 0.55);
        ctx.restore();
      }
      ctx.restore();
    }

    function draw(ctx, f, s, theme, cover) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      const step = f.step || 1;
      const ease = (rate) => 1 - Math.pow(1 - rate, step);
      const wheel = s.vinylView === 'wheel';
      // The wheel is just the record and, if wanted, the needle: no sleeve or deck.
      const arm = s.vinylArm !== false;
      const setup = wheel ? 'record' : s.vinylSetup || 'record';
      const deck = setup === 'deck';
      const sleeve = setup === 'sleeve';

      const playing = f.live > 0.3 ? 1 : 0;
      // Out of the sleeve first, then the arm swings on.
      slide += ((sleeve ? playing : 1) - slide) * ease(0.03);
      const needleOn = arm && playing && slide > 0.85;
      moveArm(needleOn, step);
      // The platter starts the moment the music does, as the needle is on its
      // way over, and winds down the moment the music stops and it lifts.
      const turning = arm ? (needleOn ? 1 : 0) : playing;
      // Up to speed in about a third of a second; a turntable winds down
      // slowly rather than stopping dead.
      spinMix += (turning - spinMix) * ease(turning ? 0.12 : 0.03);
      // The wind-down alone would creep for ever; the last of it runs out at a
      // steady rate, so the record comes to a complete stop.
      if (!turning) spinMix = Math.max(0, spinMix - 0.0012 * step);
      angle += (RPM[s.vinylSpeed] || RPM[33]) * (TAU / 60000) * 16.667 * step * spinMix;

      const beat = kickFrom(f, seen);
      seen = beat.seen;
      if (beat.hit) kick = 1;
      kick *= Math.pow(0.88, step);

      if (wheel) {
        drawWheel(ctx, f, s, theme, cover, ease, arm);
        featherEdges(ctx, w, h);
        return;
      }

      // What has to fit, in record radii around where the record plays.
      let x0 = -1;
      let x1 = arm ? 1.34 : 1;
      let y0 = -1;
      let y1 = 1;
      if (deck) {
        x0 = -1.24;
        x1 = arm ? 1.5 : 1.24;
        y0 = -1.24;
        y1 = 1.24;
      }
      // The sleeve sits left, far enough that the label clears it.
      const SLEEVE_AT = 1.55;
      if (sleeve) x0 = -SLEEVE_AT - 1.08;
      const radius = Math.max(4, Math.min((w * 0.84) / (x1 - x0), (h * 0.84) / (y1 - y0)));
      const ox = w / 2 - ((x0 + x1) / 2) * radius;
      const oy = h / 2 - ((y0 + y1) / 2) * radius;
      const disc = (r) => {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
      };

      ctx.save();
      ctx.translate(ox, oy);

      if (deck) {
        const look = DECKS[s.vinylDeck] || DECKS.wood;
        const px = x0 * radius;
        const py = y0 * radius;
        const pw = (x1 - x0) * radius;
        const ph = (y1 - y0) * radius;
        const plinth = () => roundRectPath(ctx, px, py, pw, ph, radius * 0.08);
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = radius * 0.14;
        ctx.shadowOffsetY = radius * 0.05;
        plinth();
        ctx.fillStyle = look.side;
        ctx.fill();
        ctx.restore();
        const top = ctx.createLinearGradient(px, py, px + pw, py + ph);
        look.top.forEach((stop, i) => top.addColorStop(i / (look.top.length - 1), stop));
        plinth();
        ctx.fillStyle = top;
        ctx.fill();
        if (look.grain) {
          ctx.save();
          plinth();
          ctx.clip();
          ctx.strokeStyle = look.grain;
          ctx.lineWidth = Math.max(0.6, radius * 0.008);
          const rand = seeded(5);
          for (let i = 0; i < 26; i++) {
            const y = py + (ph * (i + rand())) / 26;
            const wave = radius * (0.01 + rand() * 0.03);
            ctx.beginPath();
            for (let j = 0; j <= 24; j++) {
              const x = px + (pw * j) / 24;
              const yy = y + Math.sin(x / (radius * 0.35) + i) * wave;
              if (j === 0) ctx.moveTo(x, yy);
              else ctx.lineTo(x, yy);
            }
            ctx.stroke();
          }
          ctx.restore();
        }
        if (look.edge) {
          plinth();
          ctx.strokeStyle = look.edge;
          ctx.lineWidth = Math.max(1, radius * 0.012);
          ctx.stroke();
        }
        // The power light, lit while it spins.
        const lx = px + radius * 0.14;
        const ly = py + ph - radius * 0.14;
        const on = Math.min(1, spinMix * 1.2);
        const bulb = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius * 0.12);
        bulb.addColorStop(0, rgba(theme.glow, 0.35 + on * 0.6));
        bulb.addColorStop(0.3, rgba(theme.glow, on * 0.4));
        bulb.addColorStop(1, rgba(theme.glow, 0));
        ctx.fillStyle = bulb;
        ctx.beginPath();
        ctx.arc(lx, ly, radius * 0.12, 0, TAU);
        ctx.fill();
        ctx.fillStyle = on > 0.1 ? '#ffffff' : 'rgba(255, 255, 255, 0.35)';
        ctx.beginPath();
        ctx.arc(lx, ly, radius * 0.022, 0, TAU);
        ctx.fill();

        // The platter the record sits on.
        const rim = ctx.createLinearGradient(-radius, -radius, radius, radius);
        rim.addColorStop(0, '#e2e3e7');
        rim.addColorStop(0.5, '#7d8088');
        rim.addColorStop(1, '#c9cbd1');
        disc(radius * 1.05);
        ctx.fillStyle = rim;
        ctx.fill();
        disc(radius * 1.01);
        ctx.fillStyle = '#111114';
        ctx.fill();
      }

      // Light spilling out from under the record, kept inside the box or its
      // edges cut the glow off flat.
      const haloR = Math.max(radius * 0.95, Math.min(radius * 1.3, ox, w - ox, oy, h - oy));
      const halo = ctx.createRadialGradient(0, 0, radius * 0.85, 0, 0, haloR);
      halo.addColorStop(0, rgba(theme.glow, (0.18 + f.bass * 0.35 + kick * 0.25) * (deck ? 0.6 : 1)));
      halo.addColorStop(1, rgba(theme.glow, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, TAU);
      ctx.fill();

      // The record, sliding out of its sleeve when there is one.
      const sleeveX = -SLEEVE_AT * radius;
      const recordX = sleeve ? sleeveX + slide * SLEEVE_AT * radius : 0;
      if (!sleeve || slide > 0.01) {
        ctx.save();
        ctx.translate(recordX, 0);
        drawRecord(ctx, f, s, theme, cover, radius);
        ctx.restore();
      }

      if (sleeve) {
        const half = 1.06 * radius;
        const face = () => roundRectPath(ctx, sleeveX - half, -half, half * 2, half * 2, radius * 0.025);
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = radius * 0.1;
        ctx.shadowOffsetX = radius * 0.02;
        ctx.shadowOffsetY = radius * 0.04;
        face();
        ctx.fillStyle = '#16161b';
        ctx.fill();
        ctx.restore();
        ctx.save();
        face();
        ctx.clip();
        if (hasCover(cover)) drawCover(ctx, cover, sleeveX - half, -half, half * 2);
        else {
          ctx.fillStyle = themeGradient(ctx, theme, sleeveX - half, -half, sleeveX + half, half);
          ctx.fillRect(sleeveX - half, -half, half * 2, half * 2);
        }
        // Printed card: a soft light across it, and the dark mouth the record comes out of.
        const gloss = ctx.createLinearGradient(sleeveX - half, -half, sleeveX + half, half);
        gloss.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
        gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
        gloss.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
        ctx.fillStyle = gloss;
        ctx.fillRect(sleeveX - half, -half, half * 2, half * 2);
        const mouth = ctx.createLinearGradient(sleeveX + half - radius * 0.06, 0, sleeveX + half, 0);
        mouth.addColorStop(0, 'rgba(0, 0, 0, 0)');
        mouth.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
        ctx.fillStyle = mouth;
        ctx.fillRect(sleeveX + half - radius * 0.06, -half, radius * 0.06, half * 2);
        ctx.restore();
        face();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = Math.max(1, radius * 0.008);
        ctx.stroke();
      }

      if (arm) drawArm(ctx, 0, 0, radius, theme, f.bass);
      ctx.restore();
      featherEdges(ctx, w, h);
    }

    return { draw };
  }

  /* -------------------------------------------------------------- waterfall */

  /**
   * The last few seconds of music, drawn as a landscape. Ridgeline stacks the
   * spectrum as lines receding into the distance, each one hiding what is
   * behind it (by erasing, so the wallpaper still shows through). Heatmap is a
   * scrolling spectrogram: lows on the left, newest at the bottom.
   */
  function waterfall() {
    const RIDGES = 42;
    const POINTS = 72;
    const HEAT_COLS = 128;
    const HEAT_ROWS = 160;

    const history = [];
    let carry = 0;
    let heat = null;
    let heatCtx = null;
    let filled = 0;
    let row = null;
    let lut = null;
    let lutKey = '';

    function pushRow(f, count) {
      const values = Float32Array.from(resample(f.bands, count, 'waterfall'));
      history.push(values);
      if (history.length > RIDGES) history.shift();
      return values;
    }

    /** 256 premultiplied colours from the theme, quiet = clear. */
    function buildLut(theme) {
      const key = theme.stops.join();
      if (key === lutKey) return;
      lutKey = key;
      lut = new Uint8ClampedArray(256 * 4);
      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = 256;
      probeCanvas.height = 1;
      const probe = probeCanvas.getContext('2d', { willReadFrequently: true });
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        probe.fillStyle = sampleStops(theme.stops, Math.min(1, t * 1.15));
        probe.fillRect(i, 0, 1, 1);
      }
      const imgData = probe.getImageData(0, 0, 256, 1).data;
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        const r = imgData[i * 4];
        const g = imgData[i * 4 + 1];
        const b = imgData[i * 4 + 2];
        const lift = Math.min(1, t * 1.4);
        lut[i * 4] = r + (255 - r) * Math.max(0, t - 0.75);
        lut[i * 4 + 1] = g + (255 - g) * Math.max(0, t - 0.75);
        lut[i * 4 + 2] = b + (255 - b) * Math.max(0, t - 0.75);
        lut[i * 4 + 3] = 255 * lift * lift;
      }
    }

    function drawRidges(ctx, f, theme, w, h) {
      const n = history.length;
      if (!n) return;
      const top = h * 0.16;
      const bottom = h * 0.9;
      ctx.save();
      ctx.lineJoin = 'round';
      for (let k = 0; k < n; k++) {
        const near = n === 1 ? 1 : k / (n - 1);    // 0 far .. 1 near
        const base = top + (bottom - top) * Math.pow(near, 1.15);
        const span = w * (0.5 + 0.34 * near);
        const left = (w - span) / 2;
        const amp = h * (0.16 + 0.22 * near);
        const values = history[k];

        ctx.beginPath();
        for (let i = 0; i < POINTS; i++) {
          const p = i / (POINTS - 1);
          // Tapered at both ends, so each ridge rises out of a flat line.
          const taper = Math.pow(Math.sin(Math.PI * p), 1.6);
          const x = left + span * p;
          const y = base - amp * values[i] * taper;
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        // Hide whatever is behind this ridge.
        ctx.save();
        ctx.lineTo(left + span, h);
        ctx.lineTo(left, h);
        ctx.closePath();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.restore();

        ctx.beginPath();
        for (let i = 0; i < POINTS; i++) {
          const p = i / (POINTS - 1);
          const taper = Math.pow(Math.sin(Math.PI * p), 1.6);
          const x = left + span * p;
          const y = base - amp * values[i] * taper;
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        // Fade each ridge out at its ends, or the flat ends stack into a hard outline.
        const colour = sampleStops(theme.stops, near);
        const fade = ctx.createLinearGradient(left, 0, left + span, 0);
        fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
        fade.addColorStop(0.22, colour);
        fade.addColorStop(0.78, colour);
        fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.strokeStyle = fade;
        ctx.globalAlpha = 0.15 + 0.85 * near;
        ctx.lineWidth = 0.8 + near * 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawHeat(ctx, theme, w, h, fresh) {
      if (!heat) {
        heat = document.createElement('canvas');
        heat.width = HEAT_COLS;
        heat.height = HEAT_ROWS;
        heatCtx = heat.getContext('2d', { willReadFrequently: true });
        row = heatCtx.createImageData(HEAT_COLS, 1);
      }
      buildLut(theme);
      for (const values of fresh) {
        // Scroll up a row, then write the newest at the bottom.
        heatCtx.globalCompositeOperation = 'copy';
        heatCtx.drawImage(heat, 0, -1);
        heatCtx.globalCompositeOperation = 'source-over';
        for (let i = 0; i < HEAT_COLS; i++) {
          const index = Math.min(255, Math.round(values[i] * 255)) * 4;
          row.data.set(lut.subarray(index, index + 4), i * 4);
        }
        heatCtx.putImageData(row, 0, HEAT_ROWS - 1);
      }
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(heat, 0, 0, w, h);
      // The oldest rows dissolve, so the filled area has no hard top edge,
      // including while it is still filling up from the bottom.
      filled = Math.min(HEAT_ROWS, filled + fresh.length);
      const top = h * (1 - filled / HEAT_ROWS);
      const reach = h * 0.4;
      const age = ctx.createLinearGradient(0, top, 0, top + reach);
      age.addColorStop(0, 'rgba(0, 0, 0, 1)');
      age.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = age;
      ctx.fillRect(0, 0, w, top + reach);
      ctx.restore();
    }

    function draw(ctx, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      const style = s.waterfallStyle || 'ridges';
      const count = style === 'heat' ? HEAT_COLS : POINTS;
      const perSecond = (style === 'heat' ? 30 : 14) * (s.waterfallSpeed ?? 1);
      carry += (f.step || 1) * 16.667;
      const every = 1000 / Math.max(1, perSecond);
      const fresh = [];
      if (history.length && history[0].length !== count) history.length = 0;
      while (carry >= every && fresh.length < 6) {
        fresh.push(pushRow(f, count));
        carry -= every;
      }
      if (carry > every) carry = 0;

      if (style === 'heat') {
        drawHeat(ctx, theme, w, h, fresh);
      } else {
        // The front ridge follows the music every frame, not only when a row lands.
        if (history.length) history[history.length - 1].set(resample(f.bands, POINTS, 'waterfall'));
        drawRidges(ctx, f, theme, w, h);
      }
      featherEdges(ctx, w, h);
    }

    return { draw };
  }

  /**
   * Somewhere for trails to build up, apart from the canvas on screen.
   *
   * Trails fade what is already drawn instead of clearing it. Done on the
   * visible canvas, the edge feather is applied on top of every frame's
   * leftovers, so near the edges trails die far sooner than the feather
   * shows, as a box inside the box. And a fade that multiplies alpha never
   * gets the last few levels to zero (rounding keeps them), so a faint
   * rectangle of residue builds up. Here the trails live in their own buffer,
   * the residue is swept out now and then, and the screen gets a fresh copy
   * feathered once.
   */
  function trailLayer() {
    let buf = null;
    let bctx = null;
    let frames = 0;

    return {
      /** The buffer's context, faded by `amount`, in the screen's coordinates. */
      begin(ctx, w, h, amount) {
        const c = ctx.canvas;
        if (!buf || buf.width !== c.width || buf.height !== c.height) {
          buf = document.createElement('canvas');
          buf.width = c.width;
          buf.height = c.height;
          bctx = buf.getContext('2d', { willReadFrequently: true });
          frames = 0;
        }
        bctx.setTransform(ctx.getTransform());
        bctx.save();
        bctx.globalCompositeOperation = 'destination-out';
        bctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, Math.max(0.02, amount))})`;
        bctx.fillRect(0, 0, w, h);
        bctx.restore();
        return bctx;
      },
      /** Copy the trails to the screen and feather that copy. */
      end(ctx, w, h) {
        if (++frames % 30 === 0) sweep();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, buf.width, buf.height);
        ctx.drawImage(buf, 0, 0);
        ctx.restore();
        featherEdges(ctx, w, h);
      },
    };

    /** Clear the near-invisible levels the fade can never take to zero. */
    function sweep() {
      const image = bctx.getImageData(0, 0, buf.width, buf.height);
      const data = image.data;
      let changed = false;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0 && data[i] <= 10) {
          data[i - 3] = data[i - 2] = data[i - 1] = data[i] = 0;
          changed = true;
        }
      }
      if (changed) bctx.putImageData(image, 0, 0);
    }
  }

  /* ------------------------------------------------------------------ scope */

  /**
   * An oscilloscope. 'figure' plots the waveform against itself a moment
   * later, which draws looping Lissajous shapes; 'circle' wraps it round a
   * ring; 'line' is the classic trace. The phosphor fades instead of clearing,
   * so every shape leaves an afterglow.
   */
  function scope() {
    const trails = trailLayer();

    function draw(screen, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      const persist = s.scopePersist ?? 0.6;
      const ctx = trails.begin(screen, w, h, (0.5 - persist * 0.44) * (f.step || 1));
      const mode = s.scopeMode || 'figure';
      const wave = f.wave;
      const n = wave.length;
      const cx = w / 2;
      const cy = h / 2;
      const size = Math.min(w, h) * 0.42;
      const gain = 1.6 + f.level * 0.6;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const colour = sampleStops(theme.stops, 0.5 + Math.sin(f.time * 0.0003) * 0.5);
      // Twice: a wide soft pass for the glow, then a thin bright one.
      for (const [width, alpha] of [[Math.max(3, size * 0.035), 0.18], [Math.max(1, size * 0.008), 0.9]]) {
        ctx.beginPath();
        if (mode === 'line') {
          for (let i = 0; i < n; i++) {
            const x = w * 0.06 + (w * 0.88 * i) / (n - 1);
            const y = cy + wave[i] * h * 0.24 * gain;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          }
        } else if (mode === 'circle') {
          for (let i = 0; i <= n; i++) {
            const a = (i / n) * TAU - Math.PI / 2;
            const r = size * (0.62 + wave[i % n] * 0.45 * gain + f.bass * 0.12);
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          }
        } else {
          // A quarter turn of delay makes a sine a circle and a chord a knot.
          const lag = Math.max(1, Math.round(n / 4 + (Math.sin(f.time * 0.0004) * n) / 10));
          for (let i = 0; i < n; i++) {
            const x = cx + wave[i] * size * gain;
            const y = cy + wave[(i + lag) % n] * size * gain;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          }
        }
        ctx.strokeStyle = colour;
        ctx.globalAlpha = Math.min(1, alpha * (0.5 + f.level * 0.8 + f.beat * 0.3));
        ctx.lineWidth = width;
        ctx.stroke();
      }
      ctx.restore();
      trails.end(screen, w, h);
    }
    return { draw };
  }

  /* -------------------------------------------------------------- particles */

  /**
   * A field of sparks. Every kick bursts them outward from the middle and the
   * bass keeps them moving; 'swarm' flocks them round a drifting point,
   * 'galaxy' turns them in a spiral.
   */
  function particles() {
    const MAX = 1400;
    const xs = new Float32Array(MAX);
    const ys = new Float32Array(MAX);
    const vx = new Float32Array(MAX);
    const vy = new Float32Array(MAX);
    const size = new Float32Array(MAX);
    let seen = 0;
    let lastW = 0;
    let lastH = 0;
    const trails = trailLayer();

    function seed(i, w, h) {
      xs[i] = Math.random() * w;
      ys[i] = Math.random() * h;
      vx[i] = (Math.random() - 0.5) * 0.4;
      vy[i] = (Math.random() - 0.5) * 0.4;
      size[i] = Math.random();
    }

    function draw(screen, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      const step = f.step || 1;
      const count = Math.round(Math.min(MAX, 300 + 550 * (s.particlesAmount ?? 1)));
      if (w !== lastW || h !== lastH) {
        for (let i = 0; i < MAX; i++) seed(i, w, h);
        lastW = w;
        lastH = h;
      }
      const ctx = trails.begin(screen, w, h, 0.28 * step);

      const mode = s.particlesMode || 'burst';
      const cx = w / 2;
      const cy = h / 2;
      const k = kickFrom(f, seen);
      seen = k.seen;
      const t = f.time * 0.001;
      // Where the swarm gathers: a slow figure of eight.
      const ax = mode === 'swarm' ? cx + Math.sin(t * 0.5) * w * 0.28 : cx;
      const ay = mode === 'swarm' ? cy + Math.sin(t * 1.0) * h * 0.22 : cy;
      const drag = Math.pow(0.965, step);
      const jitter = 0.04 + f.bass * 0.35;
      const scale = Math.min(w, h) / 400;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const buckets = 6;
      for (let b = 0; b < buckets; b++) {
        ctx.fillStyle = sampleStops(theme.stops, b / (buckets - 1));
        ctx.beginPath();
        for (let i = b; i < count; i += buckets) {
          let dx = xs[i] - ax;
          let dy = ys[i] - ay;
          const dist = Math.hypot(dx, dy) || 1;
          dx /= dist;
          dy /= dist;
          if (mode === 'galaxy') {
            // Round and slightly in, with the beat flinging them out.
            const swirl = 0.06 * (1 + f.level * 2);
            vx[i] += (-dy * swirl - dx * 0.012) * step;
            vy[i] += (dx * swirl - dy * 0.012) * step;
          } else if (mode === 'swarm') {
            vx[i] += (-dx * 0.05 + (Math.random() - 0.5) * jitter) * step;
            vy[i] += (-dy * 0.05 + (Math.random() - 0.5) * jitter) * step;
          } else {
            vx[i] += ((Math.random() - 0.5) * jitter - dx * 0.008) * step;
            vy[i] += ((Math.random() - 0.5) * jitter - dy * 0.008) * step;
          }
          if (k.hit) {
            const force = (2 + f.bass * 6) * (0.4 + Math.random()) * scale;
            vx[i] += dx * force;
            vy[i] += dy * force;
          }
          vx[i] *= drag;
          vy[i] *= drag;
          xs[i] += vx[i] * step;
          ys[i] += vy[i] * step;
          if (xs[i] < -20 || xs[i] > w + 20 || ys[i] < -20 || ys[i] > h + 20) {
            // Back in near the middle, so the field never empties.
            xs[i] = cx + (Math.random() - 0.5) * w * 0.3;
            ys[i] = cy + (Math.random() - 0.5) * h * 0.3;
            vx[i] = 0;
            vy[i] = 0;
          }
          const speed = Math.min(1, Math.hypot(vx[i], vy[i]) / 6);
          const r = (0.6 + speed * 1.8 + f.treble * 1.2 * size[i]) * Math.max(0.7, scale);
          ctx.moveTo(xs[i] + r, ys[i]);
          ctx.arc(xs[i], ys[i], r, 0, TAU);
        }
        ctx.globalAlpha = 0.55 + f.level * 0.45;
        ctx.fill();
      }
      ctx.restore();
      trails.end(screen, w, h);
    }
    return { draw };
  }

  /* ---------------------------------------------------------------- terrain */

  /**
   * A landscape flown over towards a low sun: each new row of hills is the
   * spectrum, mirrored so the valley runs down the middle, and the rows roll
   * towards you. 'wire' draws the grid, 'solid' fills the hills in.
   */
  function terrain() {
    const COLS = 48;
    const ROWS = 30;
    const rows = [];
    let travel = 0;

    function draw(ctx, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      const step = f.step || 1;
      // Start with flat ground all the way to the horizon.
      while (rows.length < ROWS) rows.push(new Float32Array(COLS));
      travel += (0.05 + f.level * 0.12) * (s.terrainSpeed ?? 1) * step;
      while (travel >= 1) {
        travel = Math.max(0, travel - 1);
        const row = new Float32Array(COLS);
        for (let c = 0; c < COLS; c++) {
          const fromMiddle = Math.abs(c / (COLS - 1) - 0.5) * 2;
          const band = f.bands[Math.min(f.bands.length - 1, Math.floor(fromMiddle * f.bands.length * 0.7))];
          // Flat down the middle, mountains at the sides.
          row[c] = band * Math.pow(fromMiddle, 0.8) * (0.6 + Math.random() * 0.4);
        }
        rows.unshift(row);
        if (rows.length > ROWS) rows.pop();
      }

      const horizon = h * 0.42;
      const sunR = Math.min(w, h) * 0.16 * (1 + f.bass * 0.15);
      ctx.save();
      const sun = ctx.createLinearGradient(0, horizon - sunR, 0, horizon);
      sun.addColorStop(0, rgba(theme.stops[theme.stops.length - 1], 0.9));
      sun.addColorStop(1, rgba(theme.stops[0], 0.9));
      ctx.beginPath();
      ctx.arc(w / 2, horizon, sunR, Math.PI, TAU);
      ctx.fillStyle = sun;
      ctx.fill();
      // The glow stops short of the top and sides, or they cut it off flat.
      const glowR = Math.max(sunR * 1.1, Math.min(sunR * 2.6, horizon, w / 2));
      const glow = ctx.createRadialGradient(w / 2, horizon, sunR * 0.6, w / 2, horizon, glowR);
      glow.addColorStop(0, rgba(theme.glow, 0.25 + f.beat * 0.2));
      glow.addColorStop(1, rgba(theme.glow, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      const solid = s.terrainStyle === 'solid';
      const project = (c, r, height) => {
        // Row 0 is nearest; perspective squeezes the far rows to the horizon.
        const depth = Math.max(0, (r + 1 - travel) / ROWS);
        // 1 at the bottom edge, 0 at the horizon, bunching up towards it.
        const near = Math.pow(1 - depth, 2.4);
        const x = w / 2 + (c / (COLS - 1) - 0.5) * w * (0.35 + near * 1.9);
        const y = horizon + (h - horizon) * near * 1.05 - height * h * 0.34 * (0.25 + near);
        return [x, y];
      };

      ctx.save();
      ctx.lineWidth = Math.max(1, w / 700);
      // Far to near, so near hills hide far ones.
      for (let r = rows.length - 1; r >= 0; r--) {
        const fade = 1 - r / ROWS;
        ctx.beginPath();
        for (let c = 0; c < COLS; c++) {
          const [x, y] = project(c, r, rows[r][c]);
          if (c) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        if (solid) {
          const [xr] = project(COLS - 1, r, 0);
          const [xl] = project(0, r, 0);
          ctx.lineTo(xr, h);
          ctx.lineTo(xl, h);
          ctx.closePath();
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(4, 4, 12, 0.92)';
          ctx.fill();
        }
        ctx.strokeStyle = sampleStops(theme.stops, 1 - fade);
        ctx.globalAlpha = fade * (0.55 + f.level * 0.45);
        ctx.stroke();
      }
      if (!solid) {
        // The grid's long lines, running to the horizon.
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = sampleStops(theme.stops, 0.3);
        for (let c = 0; c < COLS; c += 3) {
          ctx.beginPath();
          for (let r = 0; r < rows.length; r++) {
            const [x, y] = project(c, r, rows[r][c]);
            if (r) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
      featherEdges(ctx, w, h);
    }
    return { draw };
  }

  /* ----------------------------------------------------------------- meters */

  /**
   * Hi-fi meters. 'led' is a row of segmented towers with peak caps that
   * hang and fall; 'needle' is a pair of VU dials, the low end on the left
   * and the top end on the right.
   */
  function meters() {
    const COUNT = 16;
    const level = new Float32Array(COUNT);
    const peak = new Float32Array(COUNT);
    const hold = new Float32Array(COUNT);
    const needles = [0, 0];
    const needleSpeed = [0, 0];

    function drawLed(ctx, f, theme, w, h) {
      const step = f.step || 1;
      const bands = resample(f.bands, COUNT, 'meters');
      const segments = Math.max(8, Math.min(24, Math.round(h / 14)));
      const padX = w * 0.08;
      const padY = h * 0.1;
      const colW = (w - padX * 2) / COUNT;
      const segH = (h - padY * 2) / segments;
      for (let i = 0; i < COUNT; i++) {
        level[i] += (bands[i] - level[i]) * Math.min(1, (bands[i] > level[i] ? 0.6 : 0.18) * step);
        if (level[i] >= peak[i]) {
          peak[i] = level[i];
          hold[i] = 30;
        } else if (hold[i] > 0) hold[i] -= step;
        else peak[i] = Math.max(0, peak[i] - 0.012 * step);
        const lit = Math.round(level[i] * segments);
        const x = padX + i * colW + colW * 0.12;
        const cw = colW * 0.76;
        for (let g = 0; g < segments; g++) {
          const y = h - padY - (g + 1) * segH + segH * 0.15;
          const on = g < lit;
          ctx.fillStyle = on ? sampleStops(theme.stops, g / (segments - 1)) : rgba('#ffffff', 0.05);
          ctx.globalAlpha = on ? 0.95 : 1;
          ctx.fillRect(x, y, cw, segH * 0.7);
        }
        const top = Math.min(segments - 1, Math.round(peak[i] * segments));
        if (top > 0) {
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.85;
          ctx.fillRect(x, h - padY - (top + 1) * segH + segH * 0.15, cw, segH * 0.7);
        }
      }
      ctx.globalAlpha = 1;
    }

    function drawNeedles(ctx, f, theme, w, h) {
      const step = f.step || 1;
      const targets = [Math.min(1, f.bass * 1.15 + f.beat * 0.15), Math.min(1, (f.mid + f.treble) * 0.75)];
      const dialW = w / 2;
      for (let d = 0; d < 2; d++) {
        // A needle with a little weight: it overshoots and settles.
        needleSpeed[d] += (targets[d] - needles[d]) * 0.25 * step;
        needleSpeed[d] *= Math.pow(0.62, step);
        needles[d] = Math.max(0, Math.min(1.05, needles[d] + needleSpeed[d] * step));
        const cx = dialW * d + dialW / 2;
        const cy = h * 0.82;
        const r = Math.min(dialW * 0.42, h * 0.62);
        const from = Math.PI * 1.2;
        const to = Math.PI * 1.8;
        ctx.lineWidth = Math.max(2, r * 0.05);
        ctx.lineCap = 'round';
        // The scale, coloured past the 80% mark.
        ctx.beginPath();
        ctx.arc(cx, cy, r, from, from + (to - from) * 0.8);
        ctx.strokeStyle = rgba('#ffffff', 0.35);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, r, from + (to - from) * 0.8, to);
        ctx.strokeStyle = rgba(theme.stops[theme.stops.length - 1], 0.8);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba('#ffffff', 0.4);
        for (let t = 0; t <= 10; t++) {
          const a = from + ((to - from) * t) / 10;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
          ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.stroke();
        }
        const a = from + (to - from) * needles[d];
        ctx.save();
        ctx.strokeStyle = sampleStops(theme.stops, Math.min(1, needles[d]));
        ctx.lineWidth = Math.max(1.5, r * 0.025);
        ctx.shadowColor = theme.glow;
        ctx.shadowBlur = 8 + f.beat * 10;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r * 1.05);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = rgba('#ffffff', 0.7);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(2, r * 0.05), 0, TAU);
        ctx.fill();
        ctx.font = `600 ${Math.max(9, r * 0.12)}px "Segoe UI", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = rgba('#ffffff', 0.45);
        ctx.fillText(d ? 'HIGH' : 'LOW', cx, cy - r * 0.35);
      }
    }

    function draw(ctx, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      if (s.metersStyle === 'needle') drawNeedles(ctx, f, theme, w, h);
      else drawLed(ctx, f, theme, w, h);
    }
    return { draw };
  }

  /* ------------------------------------------------------------------- snow */

  /**
   * Snow on the desktop, and nothing else. It sways with the music, falls
   * faster as the song gets louder, and every kick is a gust through it.
   *   'snowfall' small flakes with a few six-armed crystals among them
   *   'blizzard' thick and fast, driven sideways by the wind
   *   'crystals' only the big crystals, drifting down slowly and turning
   * The theme's colours tint the flakes; they are white unless changed.
   */
  function snow() {
    const MAX = 520;
    const xs = new Float32Array(MAX);
    const ys = new Float32Array(MAX);
    const depth = new Float32Array(MAX);   // 0 far .. 1 near
    const phase = new Float32Array(MAX);
    const spin = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) {
      xs[i] = Math.random();
      ys[i] = Math.random();
      depth[i] = Math.random();
      phase[i] = Math.random() * TAU;
      spin[i] = (Math.random() - 0.5) * 0.02;
    }

    const LOOKS = {
      // density: flakes for the box's area; big: how many are crystals;
      // speed: how fast they fall; wind: steady sideways drift
      snowfall: { density: 1, big: 14, speed: 1, wind: 0 },
      blizzard: { density: 2.1, big: 6, speed: 2.3, wind: 0.0042 },
      crystals: { density: 0.22, big: MAX, speed: 0.55, wind: 0 },
    };

    let gust = 0;
    let gustDir = 1;
    let seen = 0;

    /** A six-armed flake, each arm with a pair of barbs. */
    function crystal(ctx, x, y, r, angle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.beginPath();
      for (let a = 0; a < 6; a++) {
        const c = Math.cos((a / 6) * TAU);
        const sn = Math.sin((a / 6) * TAU);
        ctx.moveTo(0, 0);
        ctx.lineTo(c * r, sn * r);
        for (const side of [-1, 1]) {
          const bx = c * r * 0.58;
          const by = sn * r * 0.58;
          const ba = (a / 6) * TAU + side * 0.9;
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ba) * r * 0.32, by + Math.sin(ba) * r * 0.32);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    function draw(ctx, f, s, theme) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      ctx.clearRect(0, 0, w, h);
      const step = f.step || 1;
      const beat = kickFrom(f, seen);
      seen = beat.seen;
      if (beat.hit) {
        gust = 1;
        gustDir = Math.random() < 0.5 ? -1 : 1;
      }
      gust *= Math.pow(0.965, step);

      // A look saved by an earlier build (the tree, the globe) is plain snowfall.
      const look = LOOKS[s.snowStyle] || LOOKS.snowfall;
      const count = Math.round(Math.min(MAX, Math.max(6, (60 + (w * h) / 2600) * look.density * (0.35 + (s.snowAmount ?? 1)))));
      const scale = Math.max(0.6, Math.min(w, h) / 380);
      const t = f.time / 1000;
      const stops = theme.stops;

      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const near = depth[i];
        // Near flakes are bigger and fall faster.
        const speed = (0.0011 + near * 0.0022) * (1 + f.level * 0.8) * look.speed;
        const sway = Math.sin(t * (0.5 + near) + phase[i]) * (0.0009 + f.mid * 0.002);
        xs[i] += (sway + (look.wind + gust * gustDir * 0.004) * (0.3 + near)) * step;
        ys[i] += speed * step;
        if (ys[i] > 1.04) {
          ys[i] = -0.04;
          xs[i] = Math.random();
        }
        if (xs[i] > 1.04) xs[i] -= 1.08;
        if (xs[i] < -0.04) xs[i] += 1.08;

        const px = xs[i] * w;
        const py = ys[i] * h;
        const twinkle = 0.75 + 0.25 * Math.sin(t * 3 + phase[i] * 5) * (0.4 + f.treble);
        const alpha = (0.28 + near * 0.62) * twinkle;
        const colour = stops[i % stops.length];
        phase[i] += spin[i] * step;
        if (i < look.big) {
          const r = (5 + near * 9) * scale;
          ctx.strokeStyle = rgba(colour, Math.min(1, alpha + 0.1));
          ctx.lineWidth = Math.max(0.8, r * 0.11);
          crystal(ctx, px, py, r, phase[i]);
        } else {
          const r = (0.7 + near * 1.9) * scale;
          ctx.fillStyle = rgba(colour, alpha);
          ctx.beginPath();
          ctx.arc(px, py, r, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
      featherEdges(ctx, w, h);
    }
    return { draw };
  }

  const KINDS = { orb, vinyl, waterfall, scope, particles, terrain, meters, snow };

  window.WeyvBoxViz = {
    create(kind) {
      return KINDS[kind]();
    },
  };
})();
