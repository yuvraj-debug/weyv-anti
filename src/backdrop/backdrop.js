'use strict';

/**
 * Album backdrop on the desktop: one of these per monitor, behind the icons.
 * The drawing is in scene.js, shared with the dashboard's previews.
 */

const canvas = document.getElementById('canvas');
const scene = window.WeyvBackdrop.create();

window.WeyvLive.start({
  canvas,
  opaque: true,
  // Slow light doesn't need every frame.
  frameRate: (s) => Math.min(30, s.frameRate > 0 ? s.frameRate : 30),
  idleRate: 20,
  draw(frame, api) {
    // The cover's own colours for the flash, unless something else was chosen.
    const theme = api.artTheme() || api.themeFor('widget');
    scene.draw(frame.ctx, frame, api.settings(), theme, api.artImage());
  },
});
