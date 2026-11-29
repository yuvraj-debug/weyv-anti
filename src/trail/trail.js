'use strict';

/**
 * Cursor trail: a see-through window over each display that never takes a
 * click. The main process polls the mouse (these windows can't see it) and
 * sends it here in screen coordinates; ?sx=&sy= say where this display is.
 */

const canvas = document.getElementById('canvas');
const trail = window.WeyvTrail.create();
const { sx = 0, sy = 0, w = 0, h = 0 } = window.WeyvLive.params();
let drawn = false;

window.pulse.onTrailCursor((point) => {
  const x = point.x - sx;
  const y = point.y - sy;
  // Pointers on other displays are theirs to draw.
  if (x < -40 || y < -40 || (w && x > w + 40) || (h && y > h + 40)) return;
  trail.move(x, y, performance.now());
});

window.WeyvLive.start({
  canvas,
  idleRate: 15,
  draw(frame, api) {
    if (!trail.busy(frame.time)) {
      // Clear once after the last effect fades, then leave the window alone.
      if (drawn) frame.ctx.clearRect(0, 0, frame.width, frame.height);
      drawn = false;
      return;
    }
    drawn = true;
    const s = api.settings();
    trail.draw(frame.ctx, frame, s, api.themeFor(s.trailColorMode, s.trailColors));
  },
});
