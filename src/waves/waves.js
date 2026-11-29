'use strict';

/**
 * Waves on the desktop: a see-through strip per monitor, behind the icons,
 * only as tall as the band of ribbons (a whole screen of see-through window
 * is far too expensive to redraw). The drawing is in scene.js, shared with
 * the dashboard's previews.
 *
 * The main process says where this strip is and where every other widget is,
 * both in screen coordinates, since the ribbons fade out around any widget
 * that sits over them; ?x=&deskW= say where this display is in the whole desk.
 */

const canvas = document.getElementById('canvas');
const scene = window.WeyvWaves.create();
const { sx = 0, sy = 0, x = 0, deskW = 0 } = window.WeyvLive.params();

// The window is this much taller than the band, so a loud ribbon isn't cut off.
const HEADROOM = 1.15;
const ROUND_STYLES = ['ring', 'halo'];
// Frames a second for each Smoothness choice. The cost of a see-through
// strip this wide is almost all per frame, so this is the setting that
// decides how much processor the Waves use.
const RATES = { smooth: 30, balanced: 20, light: 12 };
const rateFor = (s) => Math.min(RATES[s.wavesRate] || RATES.balanced, s.frameRate > 0 ? s.frameRate : 60);

let origin = { x: sx, y: sy };
let boxes = [];
const place = (layout) => {
  if (!layout) return;
  origin = layout.origin || origin;
  boxes = layout.boxes || [];
};
window.pulse.onWavesLayout(place);
window.pulse.getWavesLayout().then(place);

window.WeyvLive.start({
  canvas,
  // Soft light: half the display's pixels each way is plenty (drawing the
  // ribbons costs by the pixel), and slow ribbons don't need every frame.
  maxDpr: 0.5,
  frameRate: rateFor,
  // With nothing playing the ribbons only drift.
  idleRate: 12,
  draw(frame, api) {
    const s = api.settings();
    const anchors = boxes.map((box) => ({
      x: box.x - origin.x,
      y: box.y - origin.y,
      width: box.width,
      height: box.height,
      source: box.kind === 'visualizer',
      round: box.kind === 'visualizer' && ROUND_STYLES.includes(s.style),
    }));
    const layout = { x, deskW: deskW || frame.width, centreY: frame.height / 2, band: frame.height / HEADROOM, anchors };
    scene.draw(frame.ctx, frame, s, api.themeFor(s.wavesColorMode, s.wavesColors), layout);
  },
});
