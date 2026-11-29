'use strict';

(function () {
  /**
   * Cursor trail: light that follows the mouse and answers the music.
   * 'ribbon' a tapering ribbon that thickens with the bass, 'sparks' embers
   * thrown off as it moves and on every kick, 'rings' a ring from the pointer
   * on every kick. Shared by the overlay page and the dashboard's preview.
   *
   *   const trail = WeyvTrail.create();
   *   trail.move(x, y, time);           // in this canvas's pixels
   *   trail.draw(ctx, frame, settings, theme);
   *
   * Nothing is left on screen once the mouse rests and the effects fade.
   */

  const { rgba, sampleStops } = window.PulseVisualizers.helpers;
  const TAU = Math.PI * 2;
  const LIFE = 420; // ms a ribbon point lasts
  const MAX_SPARKS = 500;

  function create() {
    const points = [];
    const sparks = [];
    const rings = [];
    let seen = 0;
    let last = null;

    function move(x, y, time) {
      if (last && Math.hypot(x - last.x, y - last.y) < 1.5) return;
      const speed = last ? Math.min(60, Math.hypot(x - last.x, y - last.y)) : 0;
      last = { x, y, time, speed };
      points.push({ x, y, time });
      if (points.length > 80) points.shift();
    }

    function emit(x, y, count, force, time) {
      for (let i = 0; i < count && sparks.length < MAX_SPARKS; i++) {
        const a = Math.random() * TAU;
        const v = force * (0.3 + Math.random());
        sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - force * 0.3, born: time, life: 500 + Math.random() * 700, t: Math.random() });
      }
    }

    /** Is there anything to draw? Lets the page skip idle frames. */
    function busy(time) {
      return (points.length && time - points[points.length - 1].time < LIFE) || sparks.length > 0 || rings.length > 0;
    }

    function draw(ctx, f, s, theme) {
      const { width: w, height: h, time } = f;
      ctx.clearRect(0, 0, w, h);
      const step = f.step || 1;
      const size = s.trailSize ?? 1;
      const style = s.trailStyle || 'ribbon';
      while (points.length && time - points[0].time > LIFE) points.shift();

      const kick = f.live > 0.5 && f.beatAt && f.beatAt !== seen;
      if (kick) seen = f.beatAt;
      const resting = !last || time - last.time > 1500;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (style === 'ribbon' && points.length > 1) {
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1];
          const b = points[i];
          const age = 1 - (time - b.time) / LIFE;
          if (age <= 0) continue;
          const along = i / points.length;
          ctx.strokeStyle = sampleStops(theme.stops, along);
          ctx.globalAlpha = Math.min(1, age * (0.55 + f.level * 0.6));
          ctx.lineWidth = (2 + along * 10 * (0.6 + f.bass * 1.6)) * size * age;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      if (style === 'sparks' && last) {
        if (!resting && last.speed > 2 && time - last.time < 60) emit(last.x, last.y, Math.ceil(last.speed / 8 * (0.5 + f.level)), 1.2 * size, time);
        if (kick && !resting) emit(last.x, last.y, 24, (3 + f.bass * 4) * size, time);
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        const age = (time - p.born) / p.life;
        if (age >= 1) {
          sparks.splice(i, 1);
          continue;
        }
        p.vy += 0.06 * step;
        p.vx *= Math.pow(0.97, step);
        p.x += p.vx * step;
        p.y += p.vy * step;
        ctx.globalAlpha = (1 - age) * 0.9;
        ctx.fillStyle = sampleStops(theme.stops, p.t);
        ctx.beginPath();
        ctx.arc(p.x, p.y, (1 + (1 - age) * 2.2) * size, 0, TAU);
        ctx.fill();
      }

      if (style === 'rings' && last && !resting) {
        if (kick) rings.push({ x: last.x, y: last.y, born: time, strength: Math.min(1, 0.4 + f.bass) });
        // A small light that stays with the pointer while music plays.
        const glow = ctx.createRadialGradient(last.x, last.y, 0, last.x, last.y, 26 * size);
        glow.addColorStop(0, rgba(theme.glow, 0.25 + f.beat * 0.4));
        glow.addColorStop(1, rgba(theme.glow, 0));
        ctx.globalAlpha = Math.max(0, 1 - (time - last.time) / 1500);
        ctx.fillStyle = glow;
        ctx.fillRect(last.x - 30 * size, last.y - 30 * size, 60 * size, 60 * size);
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        const age = (time - r.born) / 700;
        if (age >= 1) {
          rings.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = (1 - age) * r.strength;
        ctx.strokeStyle = sampleStops(theme.stops, age);
        ctx.lineWidth = (1 + 3 * (1 - age)) * size;
        ctx.beginPath();
        ctx.arc(r.x, r.y, (8 + age * 70) * size, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    return { move, draw, busy };
  }

  window.WeyvTrail = { create };
})();
