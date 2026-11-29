'use strict';

(function () {
  /**
   * Waves: a widget of its own. Ribbons of light that run the whole width of
   * the desk, behind the icons, in a band you place up or down the screen.
   * They roll on their own, swell with the bass, and every kick sends a bump
   * out towards both edges. Wherever another widget sits over the band, the
   * ribbons fade away around it, over a soft shade, so that widget sits on top
   * of them rather than in among them. Shared by the desktop page and the
   * dashboard's previews.
   *
   *   const scene = WeyvWaves.create();
   *   scene.draw(ctx, frame, settings, theme, layout);
   *
   * `layout` places this canvas in the whole picture, all in canvas pixels:
   *   x, deskW  where the canvas starts in the desk, and how wide the desk is,
   *             so the ribbons carry on unbroken from one screen to the next
   *   centreY   the middle of the band
   *   band      how tall the band is
   *   anchors   the widgets over it: [{ x, y, width, height, round, source }].
   *             `round` is one that only fills a circle in the middle of its
   *             box; `source` is the one the kicks start from
   *
   * The canvas is see-through: the wallpaper stays where it is.
   */

  const TAU = Math.PI * 2;
  const RIBBONS = 6;
  const PULSE_MS = 2600;   // how long a kick takes to run out of sight
  const REACH = 1500;      // and how far it gets, in pixels
  const SPAN = 1500;       // the ribbons' wavelengths are set against this width

  /** How tall the band is on a display of this height. Mirrored in main.js (wavesFrame). */
  function bandFor(size, displayHeight) {
    return Math.min(displayHeight * 0.7, 380 * (size ?? 1));
  }

  function create() {
    const lines = [];
    const pulses = [];
    let seen = 0;

    function draw(ctx, f, s, theme, layout) {
      const { width: w, height: h } = f;
      ctx.clearRect(0, 0, w, h);
      if (w < 2 || h < 2) return;

      const deskX = layout.x || 0;
      const deskW = layout.deskW || w;
      const centreY = layout.centreY ?? h / 2;
      const band = layout.band ?? bandFor(s.wavesSize, h);
      // Only the widgets that reach into the band matter.
      const reach = band * 0.6;
      const anchors = (layout.anchors || []).filter((a) =>
        a.x < w && a.x + a.width > 0 && a.y < centreY + reach && a.y + a.height > centreY - reach);
      const opacity = Math.min(1, Math.max(0, s.wavesOpacity ?? 0.9));
      const t = f.time / 1000;

      if (f.live > 0.5 && f.beatAt && f.beatAt !== seen) {
        seen = f.beatAt;
        pulses.push(f.time);
        if (pulses.length > 4) pulses.shift();
      }

      // Kicks start from the visualizer when it is on the band, or from the
      // middle of the desk.
      const source = anchors.find((a) => a.source);
      const origin = source ? source.x + source.width / 2 : deskW / 2 - deskX;

      const count = Math.max(24, Math.min(220, Math.round(w / 14)));
      const dx = w / (count - 1);
      const swell = 0.5 + f.bass * 0.9 + f.level * 0.4;
      const bump = 110;

      for (let r = 0; r < RIBBONS; r++) {
        if (!lines[r] || lines[r].length !== count) lines[r] = new Float32Array(count);
        const ys = lines[r];
        const p = r / (RIBBONS - 1);
        const dir = r % 2 ? -1 : 1;
        const amp = band * (0.085 + 0.07 * Math.sin(p * Math.PI)) * swell;
        const k = (TAU / SPAN) * (1.15 + p * 0.9);
        const speed = (0.42 + p * 0.3) * dir;
        const lift = (p - 0.5) * band * 0.27;

        for (let i = 0; i < count; i++) {
          const x = i * dx;
          const X = x + deskX;   // the same wave on every screen
          let push = 0;
          if (pulses.length) {
            const out = Math.abs(x - origin);
            for (let n = 0; n < pulses.length; n++) {
              const age = (f.time - pulses[n]) / PULSE_MS;
              if (age < 0 || age > 1) continue;
              const d = (out - age * REACH) / bump;
              push += Math.exp(-d * d) * (1 - age);
            }
          }
          ys[i] =
            centreY + lift +
            amp * (
              Math.sin(X * k + t * speed + r * 1.7) * 0.62 +
              Math.sin(X * k * 2.3 - t * speed * 1.5 + r * 0.9) * 0.26 +
              Math.sin(X * k * 0.5 + t * 0.21 + r * 2.6) * 0.3
            ) -
            push * band * 0.085 * dir;
        }
      }

      // The palette out and back across the desk, so both ends finish on the same colour.
      const paint = ctx.createLinearGradient(-deskX, 0, deskW - deskX, 0);
      const ramp = theme.stops.concat(theme.stops.slice(0, -1).reverse());
      ramp.forEach((stop, i) => paint.addColorStop(i / (ramp.length - 1), stop));

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';

      // Sheets of colour between neighbouring ribbons, like light through silk.
      ctx.fillStyle = paint;
      ctx.globalAlpha = (0.055 + f.level * 0.05) * opacity;
      for (let r = 0; r < RIBBONS - 1; r++) {
        const a = lines[r];
        const b = lines[r + 1];
        ctx.beginPath();
        ctx.moveTo(0, a[0]);
        for (let i = 1; i < count; i++) ctx.lineTo(i * dx, a[i]);
        for (let i = count - 1; i >= 0; i--) ctx.lineTo(i * dx, b[i]);
        ctx.closePath();
        ctx.fill();
      }

      // Then each ribbon: a wide soft pass for the glow, a thin bright one on top.
      ctx.strokeStyle = paint;
      for (let r = 0; r < RIBBONS; r++) {
        const ys = lines[r];
        ctx.beginPath();
        ctx.moveTo(0, ys[0]);
        for (let i = 1; i < count - 1; i++) {
          ctx.quadraticCurveTo(i * dx, ys[i], (i + 0.5) * dx, (ys[i] + ys[i + 1]) / 2);
        }
        ctx.lineTo(w, ys[count - 1]);
        if (f.glow !== false) {
          ctx.globalAlpha = (0.1 + f.beat * 0.07) * opacity;
          ctx.lineWidth = 9;
          ctx.stroke();
        }
        ctx.globalAlpha = Math.min(1, 0.45 + 0.35 * Math.sin((r / (RIBBONS - 1)) * Math.PI) + f.beat * 0.12) * opacity;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();

      // Both ends of the desk fade out instead of stopping at the screen edge.
      const edge = Math.min(w * 0.14, 320);
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      if (deskX <= 0) {
        const g = ctx.createLinearGradient(0, 0, edge, 0);
        g.addColorStop(0, 'rgba(0, 0, 0, 1)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, edge, h);
      }
      if (deskX + w >= deskW) {
        const g = ctx.createLinearGradient(w - edge, 0, w, 0);
        g.addColorStop(0, 'rgba(0, 0, 0, 0)');
        g.addColorStop(1, 'rgba(0, 0, 0, 1)');
        ctx.fillStyle = g;
        ctx.fillRect(w - edge, 0, edge, h);
      }
      ctx.restore();

      for (const anchor of anchors) fadeAround(ctx, anchor, s);
    }

    /**
     * A widget over the band sits on top: the ribbons thin out to nothing as
     * they reach it, and a soft shade under it darkens the wallpaper there, so
     * the ribbons read as passing behind.
     */
    function fadeAround(ctx, anchor, s) {
      const fade = Math.min(1, Math.max(0, s.wavesFade ?? 0.5));
      const shade = Math.min(0.9, Math.max(0, s.wavesShade ?? 0.4));
      if (fade <= 0 && shade <= 0) return;
      // An ellipse round what the widget draws: its whole box, or for a round
      // one the circle in the middle of it.
      const rx = anchor.round ? Math.min(anchor.width, anchor.height) * 0.33 : anchor.width / 2;
      const ry = anchor.round ? rx : anchor.height / 2;
      const spread = 0.9 + fade * 1.4;
      ctx.save();
      ctx.translate(anchor.x + anchor.width / 2, anchor.y + anchor.height / 2);
      ctx.scale(rx * spread, ry * spread);
      if (fade > 0) {
        const hole = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        hole.addColorStop(0, 'rgba(0, 0, 0, 1)');
        hole.addColorStop(0.58, 'rgba(0, 0, 0, 1)');
        hole.addColorStop(0.72, 'rgba(0, 0, 0, 0.8)');
        hole.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = hole;
        ctx.fillRect(-1, -1, 2, 2);
      }
      if (shade > 0) {
        const dark = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        dark.addColorStop(0, `rgba(0, 0, 0, ${shade})`);
        dark.addColorStop(0.5, `rgba(0, 0, 0, ${shade * 0.85})`);
        dark.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = dark;
        ctx.fillRect(-1, -1, 2, 2);
      }
      ctx.restore();
    }

    return { draw };
  }

  window.WeyvWaves = { create, bandFor };
})();
