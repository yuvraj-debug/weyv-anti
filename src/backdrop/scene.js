'use strict';

(function () {
  /**
   * Album backdrop: the cover of whatever is playing, blurred past
   * recognition into slow moving light behind the desktop icons. Shared by
   * the desktop page and the dashboard's previews.
   *
   *   const scene = WeyvBackdrop.create();
   *   scene.draw(ctx, frame, settings, theme, cover);
   *
   * The blur is worked out once per cover into a small canvas; each frame
   * only scales and drifts copies of it, which is cheap at any screen size.
   * Between songs, and with nothing playing, it falls back to the theme's
   * colours. A change of cover cross-fades.
   */

  const { rgba } = window.PulseVisualizers.helpers;
  const SIZE = 160;

  function blurred(source) {
    const small = document.createElement('canvas');
    small.width = small.height = SIZE;
    const g = small.getContext('2d');
    if (source) {
      const side = Math.min(source.naturalWidth, source.naturalHeight);
      g.filter = 'blur(10px) saturate(1.5)';
      // Drawn past the edges so the blur doesn't darken them.
      g.drawImage(source, (source.naturalWidth - side) / 2, (source.naturalHeight - side) / 2, side, side, -24, -24, SIZE + 48, SIZE + 48);
    }
    return small;
  }

  function fromTheme(theme) {
    const small = document.createElement('canvas');
    small.width = small.height = SIZE;
    const g = small.getContext('2d');
    g.fillStyle = '#05050a';
    g.fillRect(0, 0, SIZE, SIZE);
    theme.stops.forEach((stop, i) => {
      const x = SIZE * (0.2 + 0.3 * i);
      const y = SIZE * (i % 2 ? 0.7 : 0.3);
      const r = g.createRadialGradient(x, y, 0, x, y, SIZE * 0.6);
      r.addColorStop(0, rgba(stop, 0.9));
      r.addColorStop(1, rgba(stop, 0));
      g.fillStyle = r;
      g.fillRect(0, 0, SIZE, SIZE);
    });
    return small;
  }

  function create() {
    let current = null;
    let previous = null;
    let fade = 1;
    let source = undefined;
    let themeKey = '';
    let flash = 0;
    let seen = 0;

    function draw(ctx, f, s, theme, cover) {
      const { width: w, height: h } = f;
      if (w < 2 || h < 2) return;
      const step = f.step || 1;
      const art = cover && cover.naturalWidth ? cover : null;
      const key = art ? '' : theme.stops.join();
      if (art !== source || (!art && key !== themeKey)) {
        previous = current;
        current = art ? blurred(art) : fromTheme(theme);
        source = art;
        themeKey = key;
        fade = previous ? 0 : 1;
      }
      fade = Math.min(1, fade + 0.012 * step);

      if (f.live > 0.5 && f.beatAt && f.beatAt !== seen) {
        seen = f.beatAt;
        if (s.backdropPulse !== false) flash = 1;
      }
      flash *= Math.pow(0.9, step);

      const t = f.time * 0.00005 * (s.backdropMotion ?? 1);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      const paint = (image, alpha) => {
        if (!image || alpha <= 0) return;
        const cover = Math.max(w, h) * 1.5;
        // Two copies turning against each other, so the colour keeps moving.
        for (let i = 0; i < 2; i++) {
          const angle = (i ? -1 : 1) * t * 3 + i * 1.7;
          const zoom = 1 + 0.12 * Math.sin(t * 5 + i * 2) + f.bass * 0.04;
          ctx.save();
          ctx.globalAlpha = alpha * (i ? 0.55 : 1);
          ctx.translate(w / 2 + Math.sin(t * 4 + i) * w * 0.08, h / 2 + Math.cos(t * 3 + i) * h * 0.08);
          ctx.rotate(angle);
          ctx.scale(zoom, zoom);
          ctx.drawImage(image, -cover / 2, -cover / 2, cover, cover);
          ctx.restore();
        }
      };
      paint(previous, 1 - fade);
      paint(current, fade);

      // Darken so the icons and their labels stay readable, and lift on the kick.
      const dim = Math.min(0.85, Math.max(0, s.backdropDim ?? 0.25));
      ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
      ctx.fillRect(0, 0, w, h);
      if (flash > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) * 0.6);
        g.addColorStop(0, rgba(theme.glow, 0.16 * flash));
        g.addColorStop(1, rgba(theme.glow, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }

    return { draw };
  }

  window.WeyvBackdrop = { create };
})();
