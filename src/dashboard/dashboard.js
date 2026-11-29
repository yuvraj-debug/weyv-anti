'use strict';

/**
 * The settings dashboard.
 *
 * It shares the widget's audio engine and drawing code, so every preview here
 * is the real visualizer running on the real signal rather than a mock-up.
 * Closing this window leaves the widget running; the main process keeps the
 * app alive from the tray.
 */

const {
  STYLES,
  SCENES,
  CLOCK_STYLES,
  CLOCK_FONTS,
  LYRICS_STYLES,
  THEMES,
  TRACK_STYLES,
  STAGE_BACKGROUNDS,
  themeById,
  trackStyleById,
  saverThemeFor,
  randomPalette,
} = window.PulsePresets;
const { AudioEngine, listInputs, cleanLabel, BAND_COUNT } = window.PulseAudio;
const visualizers = window.PulseVisualizers;
const scenes = window.PulseScenes;

const engine = new AudioEngine();

let settings = null;
let theme = themeById('nebula');
let saverTheme = theme;
let info = { version: '', hotkey: 'Ctrl+Alt+M', sizes: {} };
// Weyv Pro, from the main process. Locked until it says otherwise.
let license = { pro: false, email: null };
let devices = [];

const displayBands = new Float32Array(BAND_COUNT);
const displayPeaks = new Float32Array(BAND_COUNT);
const displayWave = new Float32Array(256);
let idleMix = 1;
let audioReady = false;
let visible = true;
// Room reserved in the preview for the now-playing strip.
let previewInset = 0;
// The size the widget actually resolves to, which presets alone cannot tell us.
let resolved = { width: 380, height: 380 };

const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- canvases */

/** Wrap a canvas so drawing code always works in CSS pixels. */
function surface(canvas) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const item = { canvas, ctx, width: 0, height: 0 };
  const resize = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    item.width = rect.width;
    item.height = rect.height;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  return item;
}

const preview = surface($('previewCanvas'));
const tiles = new Map();
const sceneTiles = new Map();

/* ------------------------------------------------------------------ sources */

const LAYERS = [
  { id: 'desktop', label: 'On the desktop', hint: 'Behind every window, hidden from Alt-Tab, survives Win+D.' },
  { id: 'top', label: 'Always on top', hint: 'Floats above other apps wherever you put it.' },
  { id: 'normal', label: 'Normal window', hint: 'Sits in the regular window stack like any other app.' },
];

const SOURCES = [
  { id: 'auto', label: 'Automatic', hint: 'What your speakers or headset are playing. Never uses a microphone or any input.' },
  { id: 'loopback', label: 'System audio only', hint: 'What your speakers or headset are playing. Never uses a microphone.' },
  { id: 'microphone', label: 'Default microphone', hint: 'Reacts to the room instead of the machine.' },
];

/* -------------------------------------------------------------------- build */

function buildStyleTiles() {
  const host = $('styles');
  host.textContent = '';
  for (const style of STYLES) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.dataset.style = style.id;

    const canvas = document.createElement('canvas');
    const name = document.createElement('span');
    name.className = 'tile__name';
    name.textContent = style.label;

    tile.append(canvas, name);
    tile.addEventListener('click', () => patch({ style: style.id }));
    host.append(tile);
    tiles.set(style.id, surface(canvas));
  }
}

function buildSceneTiles() {
  const host = $('saverScenes');
  host.textContent = '';
  for (const scene of SCENES) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.dataset.scene = scene.id;

    const canvas = document.createElement('canvas');
    const name = document.createElement('span');
    name.className = 'tile__name';
    name.textContent = scene.label;

    tile.append(canvas, name);
    tile.addEventListener('click', () => patch({ saverStyle: scene.id }));
    host.append(tile);
    sceneTiles.set(scene.id, surface(canvas));
  }
}

let customChip = null;
let artChip = null;

/** The visualizer's colours: "Album colours" uses the playing cover, else a theme. */
function widgetTheme(next) {
  if (next.theme === 'art') return stageArtTheme || THEMES[0];
  return themeById(next.theme, next.accent);
}

/** The Album colours chip shows the playing cover's colours, or a rainbow with nothing playing. */
function paintArtChip() {
  if (!artChip) return;
  const stops = stageArtTheme ? stageArtTheme.stops : ['#ff5f6d', '#ffc371', '#47e5bc', '#5b8cff', '#c86bff'];
  artChip.style.background = `linear-gradient(135deg, ${stops.join(', ')})`;
}

function buildSwatches() {
  const host = $('swatches');
  host.textContent = '';
  const all = [{ id: 'art', label: 'Album colours' }, ...THEMES, { id: 'custom', label: 'Custom' }];

  for (const entry of all) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch';
    swatch.dataset.theme = entry.id;

    const chip = document.createElement('span');
    chip.className = 'swatch__chip';

    const name = document.createElement('span');
    name.className = 'swatch__name';
    name.textContent = entry.label;

    swatch.append(chip, name);
    swatch.addEventListener('click', () => patch({ theme: entry.id }));
    host.append(swatch);

    if (entry.id === 'custom') customChip = chip;
    else if (entry.id === 'art') {
      artChip = chip;
      swatch.title = 'The colours of whatever song is playing';
      paintArtChip();
    }
    else chip.style.background = `linear-gradient(135deg, ${entry.stops.join(', ')})`;
  }
}

const saverChips = new Map();

function buildSaverSwatches() {
  const host = $('saverSwatches');
  host.textContent = '';
  const all = [{ id: 'follow', label: 'Widget' }, ...THEMES, { id: 'custom', label: 'Custom' }];

  for (const entry of all) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch';
    swatch.dataset.theme = entry.id;
    if (entry.id === 'follow') swatch.title = 'Whatever colour the widget is using';

    const chip = document.createElement('span');
    chip.className = 'swatch__chip';
    if (entry.stops) chip.style.background = `linear-gradient(135deg, ${entry.stops.join(', ')})`;

    const name = document.createElement('span');
    name.className = 'swatch__name';
    name.textContent = entry.label;

    swatch.append(chip, name);
    swatch.addEventListener('click', () => patch({ saverTheme: entry.id }));
    host.append(swatch);
    saverChips.set(entry.id, chip);
  }
}

/** The widget and custom chips depend on other settings, so repaint them. */
function paintSaverChips(next) {
  if (!saverChips.size) return;
  const widget = widgetTheme(next).stops;
  const custom = saverThemeFor({ ...next, saverTheme: 'custom' }).stops;
  saverChips.get('follow').style.background = `linear-gradient(135deg, ${widget.join(', ')})`;
  saverChips.get('custom').style.background = `linear-gradient(135deg, ${custom.join(', ')})`;
  $('saverPaletteBar').style.background = `linear-gradient(90deg, ${custom.join(', ')})`;
  custom.forEach((colour, i) => {
    $('saverColor' + i).value = colour;
  });
}

/** The custom chip tracks the accent picker, so it repaints on its own. */
function paintCustomChip(accent) {
  if (!customChip) return;
  const stops = themeById('custom', accent).stops;
  customChip.style.background = `linear-gradient(135deg, ${stops.join(', ')})`;
}

function buildCards(host, entries, key) {
  host.textContent = '';
  for (const entry of entries) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.dataset.value = entry.id;

    const title = document.createElement('strong');
    title.textContent = entry.label;
    const hint = document.createElement('span');
    hint.textContent = entry.hint;

    card.append(title, hint);
    card.addEventListener('click', () => patch({ [key]: entry.id }));
    host.append(card);
  }
}

const SAVER_TIMEOUTS = [1, 5, 10, 15, 30];

/** Build a segmented control from a list of {id,label} entries. */
function buildSegments(host, entries, key) {
  host.textContent = '';
  for (const entry of entries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = String(entry.id);
    button.textContent = entry.label;
    button.addEventListener('click', () => patch({ [key]: entry.id }));
    host.append(button);
  }
}

function buildSizes() {
  const host = $('sizes');
  host.textContent = '';
  for (const [id, box] of Object.entries(info.sizes)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = id;
    button.textContent = id[0].toUpperCase() + id.slice(1);
    button.title = `${box.width} × ${box.height}`;
    button.addEventListener('click', () => patch({ size: id }));
    host.append(button);
  }

  for (const extra of [{ id: 'banner', label: 'Banner' }, { id: 'custom', label: 'Custom' }]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = extra.id;
    button.textContent = extra.label;
    button.title = extra.id === 'banner' ? 'Span the width of the display' : 'Whatever you drag it to';
    button.addEventListener('click', () => patch({ size: extra.id }));
    host.append(button);
  }
}

/** Rebuild the source list whenever the device names change. */
function buildSources() {
  const entries = [
    ...SOURCES,
    ...devices.map((device) => ({
      id: `device:${device.deviceId}`,
      label: device.label,
      hint: 'Capture this input device directly.',
    })),
  ];
  buildCards($('sources'), entries, 'source');
  markActive($('sources'), settings?.source);
}

/* ------------------------------------------------------------------ binding */

function markActive(host, value) {
  for (const child of host.children) {
    child.classList.toggle('is-active', child.dataset.value === value);
  }
}

function patch(changes) {
  window.pulse.setSettings(changes);
}

/** Wire a range input to a setting, with a live read-out. */
function bindRange(id, key, format) {
  const input = $(id);
  const output = $(`${id}Value`);
  input.addEventListener('input', () => {
    const value = Number(input.value);
    output.textContent = format(value);
    patch({ [key]: value });
  });
  return { input, output, format };
}

function bindToggle(id, key) {
  const input = $(id);
  input.addEventListener('change', () => patch({ [key]: input.checked }));
  return input;
}

const percent = (value) => `${Math.round(value * 100)}%`;
const shiftText = (v) => (v === 0 ? 'In sync' : `${(Math.abs(v) / 1000).toFixed(1)} s ${v > 0 ? 'earlier' : 'later'}`);

/** Dragging a dimension means the size is no longer a preset. */
function bindDimension(id, key, otherKey) {
  const input = $(id);
  const output = $(id + 'Value');
  input.addEventListener('input', () => {
    const value = Number(input.value);
    output.textContent = value + ' px';
    const patched = { size: 'custom', [key]: value };
    // Switching away from a preset has to carry the other dimension over,
    // otherwise the widget jumps to a stale custom value.
    if (settings && settings.size !== 'custom') patched[otherKey] = Number($(otherKey).value);
    patch(patched);
  });
  return { input, output, format: (v) => v + ' px' };
}

const ranges = {
  density: bindRange('density', 'density', percent),
  cardOpacity: bindRange('cardOpacity', 'cardOpacity', percent),
  opacity: bindRange('opacity', 'opacity', percent),
  customWidth: bindDimension('customWidth', 'customWidth', 'customHeight'),
  customHeight: bindDimension('customHeight', 'customHeight', 'customWidth'),
  sensitivity: bindRange('sensitivity', 'sensitivity', (v) => `${v.toFixed(2)}×`),
  smoothing: bindRange('smoothing', 'smoothing', (v) => v.toFixed(2)),
  bassBoost: bindRange('bassBoost', 'bassBoost', (v) => `${Number(v).toFixed(1)}×`),
  trebleBoost: bindRange('trebleBoost', 'trebleBoost', (v) => `${Number(v).toFixed(1)}×`),
  clockWidth: bindRange('clockWidth', 'clockWidth', (v) => v + ' px'),
  clockHeight: bindRange('clockHeight', 'clockHeight', (v) => v + ' px'),
  clockWeight: bindRange('clockWeight', 'clockWeight', (v) => String(v)),
  clockTracking: bindRange('clockTracking', 'clockTracking', (v) => `${v.toFixed(2)} em`),
  clockOpacity: bindRange('clockOpacity', 'clockOpacity', percent),
  lyricsWidth: bindRange('lyricsWidth', 'lyricsWidth', (v) => v + ' px'),
  lyricsHeight: bindRange('lyricsHeight', 'lyricsHeight', (v) => v + ' px'),
  lyricsWeight: bindRange('lyricsWeight', 'lyricsWeight', (v) => String(v)),
  lyricsOffset: bindRange('lyricsOffset', 'lyricsOffset', shiftText),
};

const toggles = {
  glow: bindToggle('visualizerGlow', 'glow'),
  showTrack: bindToggle('showTrack', 'showTrack'),
  artBackdrop: bindToggle('artBackdrop', 'artBackdrop'),
  stageRipple: bindToggle('stageRipple', 'stageRipple'),
  stageHiRes: bindToggle('stageHiRes', 'stageHiRes'),
  saverEnabled: bindToggle('saverEnabled', 'saverEnabled'),
  saverClock: bindToggle('saverClock', 'saverClock'),
  pauseWhenCovered: bindToggle('pauseWhenCovered', 'pauseWhenCovered'),
  pauseWhenGaming: bindToggle('pauseWhenGaming', 'pauseWhenGaming'),
  performanceMode: bindToggle('performanceMode', 'performanceMode'),
  locked: bindToggle('locked', 'locked'),
  launchAtLogin: bindToggle('launchAtLogin', 'launchAtLogin'),
  clockEnabled: bindToggle('clockEnabled', 'clockEnabled'),
  clock24h: bindToggle('clock24h', 'clock24h'),
  clockSeconds: bindToggle('clockSeconds', 'clockSeconds'),
  clockDate: bindToggle('clockDate', 'clockDate'),
  clockShadow: bindToggle('clockShadow', 'clockShadow'),
  clockGlow: bindToggle('clockGlow', 'clockGlow'),
  clockLocked: bindToggle('clockLocked', 'clockLocked'),
  clockBeat: bindToggle('clockBeat', 'clockBeat'),
  lyricsEnabled: bindToggle('lyricsEnabled', 'lyricsEnabled'),
  lyricsShadow: bindToggle('lyricsShadow', 'lyricsShadow'),
  lyricsGlow: bindToggle('lyricsGlow', 'lyricsGlow'),
  lyricsBeat: bindToggle('lyricsBeat', 'lyricsBeat'),
  lyricsLocked: bindToggle('lyricsLocked', 'lyricsLocked'),
};

$('accent').addEventListener('input', (event) => {
  patch({ accent: event.target.value, theme: 'custom' });
});

for (let i = 0; i < 3; i++) {
  $('saverColor' + i).addEventListener('input', (event) => {
    const colours = [0, 1, 2].map((j) => $('saverColor' + j).value);
    colours[i] = event.target.value;
    patch({ saverColors: colours, saverTheme: 'custom' });
  });
}
$('saverSurprise').addEventListener('click', () => {
  patch({ saverColors: randomPalette(), saverTheme: 'custom' });
});
$('saverBackground').addEventListener('input', (event) => {
  patch({ saverBackground: event.target.value });
});
$('saverBackgroundReset').addEventListener('click', () => patch({ saverBackground: '#000000' }));

$('clockColor').addEventListener('input', (event) => {
  patch({ clockColor: event.target.value, clockColorMode: 'solid' });
});
for (let i = 0; i < 2; i++) {
  $('clockGradient' + i).addEventListener('input', () => {
    patch({ clockGradient: [$('clockGradient0').value, $('clockGradient1').value], clockColorMode: 'gradient' });
  });
}
$('clockSurprise').addEventListener('click', () => {
  const colours = randomPalette();
  patch({ clockGradient: [colours[0], colours[2]], clockColorMode: 'gradient' });
});
$('clockResetPosition').addEventListener('click', () => window.pulse.resetClockPosition());

$('lyricsColor').addEventListener('input', (event) => {
  patch({ lyricsColor: event.target.value, lyricsColorMode: 'solid' });
});
for (let i = 0; i < 2; i++) {
  $('lyricsGradient' + i).addEventListener('input', () => {
    patch({ lyricsGradient: [$('lyricsGradient0').value, $('lyricsGradient1').value], lyricsColorMode: 'gradient' });
  });
}
$('lyricsSurprise').addEventListener('click', () => {
  const colours = randomPalette();
  patch({ lyricsGradient: [colours[0], colours[2]], lyricsColorMode: 'gradient' });
});
$('lyricsResetPosition').addEventListener('click', () => window.pulse.resetLyricsPosition());

/* --------------------------------------------------------------- navigation */

/*
 * Only .content is meant to scroll. The document itself is overflow:hidden,
 * which stops the wheel but not the browser scrolling something into view —
 * and once that happens there is no way for the user to scroll back.
 */
window.addEventListener('scroll', () => {
  if (document.scrollingElement && document.scrollingElement.scrollTop !== 0) {
    document.scrollingElement.scrollTop = 0;
  }
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
});

// Old section names still arrive from the tray and the widgets themselves.
const PANEL_ALIASES = { appearance: 'visualizer', layout: 'visualizer' };

/** Show one panel; widget pages keep "Widgets" lit in the rail. */
function showPanel(id) {
  const target = $(PANEL_ALIASES[id] || id);
  if (!target || !target.classList.contains('panel')) return;
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel !== target;
  for (const item of $('rail').children) {
    item.classList.toggle('is-active', item.dataset.target === target.dataset.rail);
  }
  // The live visualizer preview only belongs beside pages that change it.
  const withPreview = target.hasAttribute('data-preview');
  $('preview').hidden = !withPreview;
  document.querySelector('.shell').classList.toggle('shell--wide', !withPreview);
  $('content').scrollTop = 0;
  paintClock();
  paintWidgetCards(false);
  window.WeyvFeatures?.shown(target.id);
}

$('rail').addEventListener('click', (event) => {
  const button = event.target.closest('.rail__item');
  if (button) showPanel(button.dataset.target);
});

$('content').addEventListener('click', (event) => {
  const back = event.target.closest('[data-back]');
  if (back) showPanel(back.dataset.back);
});

$('minimize').addEventListener('click', () => window.pulse.minimizeDashboard());
$('close').addEventListener('click', () => window.pulse.closeDashboard());
$('quit').addEventListener('click', () => window.pulse.quit());
$('reveal').addEventListener('click', () => window.pulse.reveal());
$('resetPosition').addEventListener('click', () => window.pulse.resetPosition());
$('saverPreview').addEventListener('click', () => window.pulse.previewScreenSaver());
$('stageOpen').addEventListener('click', () => window.pulse.openStage());

/** Report what Windows actually has configured, not just what we asked for. */
async function refreshSaverStatus() {
  const line = $('saverStatus');
  try {
    const state = await window.pulse.saverStatus();
    if (!state.available) {
      line.textContent = 'The screen saver stub could not be built on this machine.';
    } else if (state.registered) {
      const minutes = Math.round(state.timeoutSeconds / 60);
      line.textContent = 'Windows is set to use Weyv after ' + minutes + ' minutes idle.';
    } else if (state.current) {
      line.textContent = `Windows is currently using ${state.current.replace(/^.*[\\/]/, '')}.`;
    } else {
      line.textContent = 'No screen saver is set in Windows right now.';
    }
  } catch {
    line.textContent = '';
  }
}

/* ------------------------------------------------------------------- render */


const frame = {
  ctx: null,
  width: 0,
  height: 0,
  bands: displayBands,
  peaks: displayPeaks,
  wave: displayWave,
  level: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  beat: 0,
  time: 0,
  theme,
  glow: true,
  density: 1,
};
window.frame = frame;

function paint(target, style, density, bottomInset) {
  if (!target.width) return;
  frame.ctx = target.ctx;
  frame.width = target.width;
  frame.height = target.height - (bottomInset || 0);
  frame.density = density;
  target.ctx.clearRect(0, 0, target.width, target.height);
  (visualizers[style] || visualizers.bars)(frame);
}

// Animation constants are written per 60fps frame; this rescales them to how
// long the frame actually took, so motion looks identical on a small widget
// at 70fps and a full-screen saver at 45.
let lastFrameAt = 0;

function frameStep(time) {
  const dt = lastFrameAt ? Math.min(50, Math.max(4, time - lastFrameAt)) : 16.667;
  lastFrameAt = time;
  return dt / 16.667;
}
// Six canvases at once, only one of which the eye is really on. The preview
// runs at the configured rate and the tiles at half that.
let lastDrawAt = 0;
let tileTurn = 0;

function shouldDraw(time) {
  if (!settings || !visible) return false;
  const target = Math.min(settings.frameRate > 0 ? settings.frameRate : 60, 60);
  if (time - lastDrawAt < 1000 / target - 1) return false;
  lastDrawAt = time;
  return true;
}

function render(time) {
  requestAnimationFrame(render);
  if (!shouldDraw(time)) return;


  if (audioReady) engine.update();
  const idle = !audioReady || engine.silent;
  const step = frameStep(time);
  idleMix += ((idle ? 1 : 0) - idleMix) * (1 - Math.pow(1 - 0.045, step));

  const live = 1 - idleMix;
  visualizers.fillAmbient(displayBands, displayPeaks, displayWave, time);
  if (audioReady && live > 0) {
    for (let i = 0; i < BAND_COUNT; i++) {
      displayBands[i] = displayBands[i] * idleMix + engine.bands[i] * live;
      displayPeaks[i] = displayPeaks[i] * idleMix + engine.peaks[i] * live;
    }
    for (let i = 0; i < displayWave.length; i++) {
      displayWave[i] = displayWave[i] * idleMix + engine.wave[i] * live;
    }
  }

  frame.level = engine.level * live + 0.12 * idleMix;
  frame.bass = engine.bass * live + 0.1 * idleMix;
  frame.mid = engine.mid * live + 0.08 * idleMix;
  frame.treble = engine.treble * live + 0.06 * idleMix;
  frame.beat = engine.beat * live;
  frame.time = time;
  frame.theme = theme;
  frame.glow = settings.glow;
  pulseClockPreview(live);
  paintLyrics();

  if (!$('preview').hidden) paint(preview, settings.style, settings.density, previewInset);
  paintWidgetCards(true);
  // Previews for the newer widgets live in features.js.
  window.WeyvFeatures?.frame(frame, step, time, live);
  // Tiles are small, so they read better with a slightly coarser spectrum,
  // and they only need half the preview's frame rate.
  tileTurn = (tileTurn + 1) % 2;
  if (tileTurn === 0) {
    if (!$('visualizer').hidden) {
      for (const [id, target] of tiles) paint(target, id, Math.min(1, settings.density) * 0.55);
    }
  } else if (!$('saver').hidden) {
    // Scenes are only drawn while their panel is open. They clear their own
    // canvas, and several leave trails, so no clearRect here.
    // They preview the saver's own palette, not the widget's.
    frame.theme = saverTheme;
    for (const [id, target] of sceneTiles) {
      if (!target.width) continue;
      frame.ctx = target.ctx;
      frame.width = target.width;
      frame.height = target.height;
      frame.density = Math.min(1, settings.density);
      scenes[id](frame);
    }
    frame.theme = theme;
  } else if (!$('stage').hidden) {
    // Drawn every other frame, so they move twice as far each time.
    paintStageTiles(step * 2, time);
  }

  $('meterFill').style.width = `${Math.min(100, Math.round(frame.level * 140))}%`;
}

requestAnimationFrame(render);

let seenBeatAt = 0;

/** The clock and lyrics previews pulse on the same kicks the desktop widgets will. */
function pulseClockPreview(live) {
  if (engine.lastBeatAt === seenBeatAt) return;
  seenBeatAt = engine.lastBeatAt;
  if (live < 0.5) return;
  const strength = Math.min(1, 0.45 + engine.bass);
  if (settings.clockBeat && !$('clock').hidden) window.WeyvClock.pulse($('clockPreviewFace'), strength);
  if (settings.lyricsBeat && !$('lyrics').hidden) lyricsViews[0]?.view.pulse(strength);
}

/* -------------------------------------------------------------- full screen */

/*
 * Live miniatures of the full-screen stage, one per mode and one per
 * background, drawn with the stage's own code. Each shows the current settings
 * with only its own choice swapped in, laid out the way the stage lays out
 * this display once the track text has faded, then scaled into the tile.
 */
const STAGE_MODES = [
  { id: 'visualizer', label: 'Visualizer', hint: 'The bars or ring around a small cover.' },
  { id: 'artwork', label: 'Album art', hint: 'The cover takes the screen, its lights glowing with the music.' },
];

/**
 * The display full screen will open on, in the CSS pixels the stage lays out
 * in. The dashboard's own display is the best guess: "Go full screen" opens on
 * the one under the cursor.
 */
let stageScreen = { width: 1920, height: 1080 };

function measureStageScreen() {
  const width = window.screen.width || 1920;
  const height = window.screen.height || 1080;
  if (width === stageScreen.width && height === stageScreen.height) return;
  stageScreen = { width, height };
  // Tiles take the display's shape, so an ultrawide or a portrait monitor
  // previews as one.
  for (const tile of stageTiles) tile.target.canvas.style.aspectRatio = width + ' / ' + height;
}
// Thinner gas than the stage's 700: the tile is a fraction of the area.
const TILE_GAS = 240;

const stageArtwork = window.WeyvStageArtwork;
const stageHoles = window.WeyvStageBackgrounds;
const stageTiles = [];
let stageCover = null;
let stageCoverSrc = null;
let stageArtTheme = null;
let stagePulse = 0;

function buildStageTiles() {
  const groups = [
    { host: $('stageMode'), key: 'stageMode', entries: STAGE_MODES },
    { host: $('stageBackgrounds'), key: 'stageBackground', entries: STAGE_BACKGROUNDS },
  ];
  for (const { host, key, entries } of groups) {
    host.textContent = '';
    for (const entry of entries) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.value = entry.id;

      const canvas = document.createElement('canvas');
      const name = document.createElement('span');
      name.className = 'tile__name';
      name.textContent = entry.label;
      const hint = document.createElement('span');
      hint.className = 'tile__hint';
      hint.textContent = entry.hint;

      tile.append(canvas, name, hint);
      tile.addEventListener('click', () => patch({ [key]: entry.id }));
      host.append(tile);
      stageTiles.push({
        key,
        value: entry.id,
        target: surface(canvas),
        // Backdrop and foreground are separate layers, as on the stage: the
        // black hole keeps trails, and the visualizers erase what is beneath them.
        back: document.createElement('canvas'),
        layer: document.createElement('canvas'),
        backKind: '',
        hole: null,
      });
    }
  }
}

/**
 * Something to show when nothing is playing: a night skyline, so the album
 * art mode has lights to make glow.
 */
function standInCover() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d');

  const sky = c.createLinearGradient(0, 0, 0, size);
  sky.addColorStop(0, '#0a0f2c');
  sky.addColorStop(0.7, '#3b1650');
  sky.addColorStop(1, '#7a2a4f');
  c.fillStyle = sky;
  c.fillRect(0, 0, size, size);

  const moon = c.createRadialGradient(360, 150, 0, 360, 150, 120);
  moon.addColorStop(0, 'rgba(255, 244, 220, 1)');
  moon.addColorStop(0.28, 'rgba(255, 214, 170, 0.9)');
  moon.addColorStop(0.32, 'rgba(255, 150, 140, 0.25)');
  moon.addColorStop(1, 'rgba(255, 120, 140, 0)');
  c.fillStyle = moon;
  c.fillRect(0, 0, size, size);

  // Fixed, not random, so the preview looks the same every time it opens.
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let x = 0;
  while (x < size) {
    const w = 34 + next() * 50;
    const top = 300 + next() * 120;
    c.fillStyle = '#07071a';
    c.fillRect(x, top, w, size - top);
    for (let wy = top + 10; wy < size - 12; wy += 16) {
      for (let wx = x + 6; wx < x + w - 8; wx += 12) {
        if (next() < 0.3) {
          c.fillStyle = next() < 0.75 ? '#ffd27a' : '#8ee8ff';
          c.fillRect(wx, wy, 5, 7);
        }
      }
    }
    x += w + 3;
  }
  return canvas.toDataURL('image/png');
}

let standInUrl = '';

/** The cover the previews use: what is playing, or the stand-in. */
function setStageCover(src) {
  const real = !!src;
  if (!real) src = standInUrl || (standInUrl = standInCover());
  if (src === stageCoverSrc) return;
  stageCoverSrc = src;

  const image = new Image();
  image.onload = () => {
    if (stageCoverSrc !== src) return;
    stageCover = image;
    stageArtwork.setImage(image);
    try {
      // With nothing playing the stage falls back to the widget's colours.
      stageArtTheme = real ? window.WeyvCoverPalette.fromImage(image) : null;
    } catch {
      stageArtTheme = null;
    }
    for (const tile of stageTiles) tile.backKind = '';
    paintArtChip();
    if (settings && settings.theme === 'art') applySettings(settings);
  };
  image.src = src;
}

function stageThemeFor(next) {
  const choice = next.stageTheme || 'art';
  if (choice === 'art') return stageArtTheme || widgetTheme(next);
  return themeById(choice);
}

/** Where the stage puts things, in display pixels; mirrors stage.js updateLayout. */
function stageLayout(style, mode) {
  const { width: STAGE_W, height: STAGE_H } = stageScreen;
  // The room above the track text, which sizes everything. The stage measures
  // it; its text block sits 4vh up and, with vw-based type, is about 190px
  // tall on a 1080-wide display and 218px from 1920 up.
  const textBlock = Math.min(218, 160 + STAGE_W * 0.03);
  const sizeRoom = Math.max(STAGE_H * 0.3, STAGE_H * 0.94 - textBlock);
  const room = STAGE_H; // the text has faded, so it is centred on screen
  const gap = STAGE_H * 0.02;
  const out = {};

  let size = Math.min(360, Math.max(150, STAGE_H * 0.26));
  if (style === 'ring') {
    const radius = 0.26 * Math.min(STAGE_W, sizeRoom);
    size = Math.min(size, Math.max(120, (radius - 14) * 2));
    out.ringHeight = sizeRoom;
    out.artCentre = room / 2;
  } else {
    const band = Math.max(STAGE_H * 0.12, (sizeRoom - size - gap) * 0.55);
    const group = size + gap + band;
    out.artCentre = Math.max(size / 2 + gap, (room - group) / 2 + size / 2);
    out.top = out.artCentre + size / 2 + gap;
    out.height = band;
  }
  out.artSize = size;
  out.coverSize = Math.max(160, Math.min(sizeRoom * 0.8, STAGE_W * 0.7));
  if (mode === 'artwork') out.artCentre = room / 2;
  return out;
}

/** Draw `image` to fill a box, cropping rather than stretching. */
function drawCovered(ctx, image, x, y, w, h) {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

/** The blurred cover behind everything, and the scrim that darkens its edges. */
function paintCoverBackdrop(ctx, w, h, k) {
  ctx.clearRect(0, 0, w, h);
  if (stageCover) {
    ctx.save();
    ctx.filter = `blur(${Math.max(4, 80 * k)}px) saturate(1.45) brightness(0.72)`;
    drawCovered(ctx, stageCover, -w * 0.12, -h * 0.12, w * 1.24, h * 1.24);
    ctx.restore();
  }
  const top = ctx.createLinearGradient(0, 0, 0, h);
  top.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  top.addColorStop(0.28, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h);
  const bottom = ctx.createLinearGradient(0, h, 0, 0);
  bottom.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  bottom.addColorStop(0.38, 'rgba(0, 0, 0, 0.28)');
  bottom.addColorStop(0.62, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, 0, w, h);
  const edge = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.6);
  edge.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
  edge.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);
}

/** The sharp cover disc in the middle of visualizer mode. */
function drawStageDisc(ctx, cx, cy, diameter, k, hole) {
  if (!stageCover) return;
  const r = diameter / 2;
  ctx.save();
  if (!hole) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 90 * k;
    ctx.shadowOffsetY = 40 * k;
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  drawCovered(ctx, stageCover, cx - r, cy - r, diameter, diameter);
  // Over the black hole the face goes dark, lit only at its edge.
  const inset = (hole ? 70 : 40) * k;
  const shade = ctx.createRadialGradient(cx, cy, Math.max(0, r - inset), cx, cy, r);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, `rgba(0, 0, 0, ${hole ? 0.75 : 0.25})`);
  ctx.fillStyle = shade;
  ctx.fillRect(cx - r, cy - r, diameter, diameter);
  ctx.restore();

  ctx.strokeStyle = `rgba(255, 255, 255, ${hole ? 0.14 : 0.1})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
}

function sizeLayer(canvas, target) {
  if (canvas.width === target.canvas.width && canvas.height === target.canvas.height) return false;
  canvas.width = target.canvas.width;
  canvas.height = target.canvas.height;
  return true;
}

function paintStageTile(tile, step, time) {
  const { target } = tile;
  if (!target.width) return;
  const next = { ...settings, [tile.key]: tile.value };
  const mode = next.stageMode === 'artwork' ? 'artwork' : 'visualizer';
  const background = next.stageBackground || 'cover';
  const style = !next.stageStyle || next.stageStyle === 'follow' ? next.style : next.stageStyle;
  const stageTheme = stageThemeFor(next);

  const w = target.width;
  const h = target.height;
  const k = w / stageScreen.width;
  const dpr = target.canvas.width / w;
  const layout = stageLayout(style, mode);
  const cx = w / 2;
  const cy = layout.artCentre * k;

  // Backdrop: the blurred cover is painted once, the black hole every frame.
  const backResized = sizeLayer(tile.back, target);
  const resized = sizeLayer(tile.layer, target) || backResized;
  const bctx = tile.back.getContext('2d');
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const kind = background === 'blackhole' ? 'blackhole' : 'cover';
  if (resized || tile.backKind !== kind) {
    if (kind === 'blackhole') {
      bctx.clearRect(0, 0, w, h);
      tile.hole = tile.hole || stageHoles.createBlackhole(TILE_GAS);
      tile.hole.reset();
    }
    tile.backKind = kind;
  }
  if (kind === 'blackhole') {
    tile.hole.draw(bctx, {
      width: w,
      height: h,
      cx,
      cy,
      core: Math.max(40, (mode === 'artwork' ? layout.coverSize : layout.artSize) / 2) * k,
      bass: frame.bass,
      level: frame.level,
      pulse: stagePulse,
      step,
      time,
      theme: stageTheme,
      scale: k,
    });
  } else if (tile.backDrawn !== stageCoverSrc || resized) {
    paintCoverBackdrop(bctx, w, h, k);
    tile.backDrawn = stageCoverSrc;
  }
  if (kind !== 'cover') tile.backDrawn = null;

  // Foreground: the album art mode's cover, or the disc and the visualizer.
  const lctx = tile.layer.getContext('2d');
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  lctx.clearRect(0, 0, w, h);
  if (mode === 'artwork') {
    stageArtwork.draw(lctx, {
      width: w,
      height: h,
      cx,
      cy,
      size: layout.coverSize * k,
      maxWidth: w * 0.86,
      bass: frame.bass,
      level: frame.level,
      treble: frame.treble,
      pulse: stagePulse,
      time,
    });
  } else {
    lctx.save();
    frame.ctx = lctx;
    frame.width = w;
    frame.theme = stageTheme;
    frame.density = Math.min(1, settings.density) * 0.55;
    if (style === 'ring') {
      frame.height = layout.ringHeight * k;
      lctx.translate(0, cy - frame.height / 2);
    } else {
      frame.height = layout.height * k;
      lctx.translate(0, layout.top * k);
    }
    (visualizers[style] || visualizers.bars)(frame);
    lctx.restore();
    frame.theme = theme;
  }

  const ctx = target.ctx;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(tile.back, 0, 0, w, h);
  if (mode === 'visualizer') {
    drawStageDisc(ctx, cx, cy, layout.artSize * k * (1 + frame.bass * 0.022), k, kind === 'blackhole');
  }
  ctx.drawImage(tile.layer, 0, 0, w, h);
}

function paintStageTiles(step, time) {
  measureStageScreen();
  // The same beat decay the stage uses for the black hole's pull.
  stagePulse = Math.max(frame.beat, stagePulse - 0.055 * step);
  for (const tile of stageTiles) paintStageTile(tile, step, time);
}

/* -------------------------------------------------------------------- clock */

// Each style shrunk to fit its tile; they differ a lot in natural size.
const CLOCK_TILE_SCALE = { digital: 0.42, stacked: 0.3, minimal: 0.72, analog: 0.25, words: 0.34 };

function buildClockTiles() {
  const host = $('clockStyles');
  host.textContent = '';
  for (const style of CLOCK_STYLES) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'clocktile';
    tile.dataset.value = style.id;

    const face = document.createElement('div');
    face.className = 'clocktile__face';
    face.append(document.createElement('div'));

    const name = document.createElement('span');
    name.className = 'clocktile__name';
    name.textContent = style.label;

    tile.append(face, name);
    tile.addEventListener('click', () => patch({ clockStyle: style.id }));
    host.append(tile);
  }
}

/** Font buttons are set in their own typeface, so the choice is visible. */
function buildClockFonts() {
  buildSegments($('clockFont'), CLOCK_FONTS, 'clockFont');
  for (const button of $('clockFont').children) {
    const font = CLOCK_FONTS.find((f) => f.id === button.dataset.value);
    button.style.fontFamily = font.family;
    if (font.stretch) button.style.fontStretch = font.stretch;
  }
}

/** Repaint the preview and the tiles; runs every second while the panel is open. */
function paintClock() {
  if (!settings || $('clock').hidden) return;
  const now = new Date();
  // The preview is real size up to a point; beyond that it would not fit.
  window.WeyvClock.render($('clockPreviewFace'), { ...settings, clockScale: 1 }, now);
  for (const tile of $('clockStyles').children) {
    const id = tile.dataset.value;
    window.WeyvClock.render(tile.firstChild.firstChild, {
      ...settings,
      clockStyle: id,
      clockScale: CLOCK_TILE_SCALE[id],
      clockDate: false,
      clockShadow: false,
      clockGlow: false,
    }, now);
  }
}

setInterval(paintClock, 1000);

/* ------------------------------------------------------------------- lyrics */

/*
 * The previews sing a few lines written for them (real lyrics can't ship in
 * the app), on a loop, through the same view the desktop widget uses.
 */
const LYRICS_DEMO = {
  synced: true,
  instrumental: false,
  lines: [
    { time: 300, text: 'City lights are fading into blue' },
    { time: 3500, text: 'Every road I take leads back to you' },
    { time: 6900, text: 'Turn it up and let the night decide' },
    { time: 10300, text: "We're alive, we're alive tonight" },
  ],
};
const LYRICS_DEMO_LENGTH = 14200;

// [{ view, style }]: the big preview first (style null = the chosen one), then a tile per style.
const lyricsViews = [];

/* The "Shift this song" slider follows whatever is playing. */
const MAX_SONG_OFFSETS = 500;

function syncSongShift() {
  if (!settings) return;
  const input = $('lyricsSongOffset');
  const playing = !!(nowPlaying.playing && nowPlaying.title);
  const value = playing ? Number(settings.lyricsSongOffsets?.[window.PulsePresets.lyricsSongKey(nowPlaying)]) || 0 : 0;
  input.disabled = !playing;
  input.value = String(value);
  $('lyricsSongOffsetValue').textContent = shiftText(value);
  $('lyricsSongName').textContent = playing
    ? [nowPlaying.title, nowPlaying.artist].filter(Boolean).join(' — ')
    : 'Play a song to adjust it.';
}

$('lyricsSongOffset').addEventListener('input', (event) => {
  const value = Number(event.target.value);
  $('lyricsSongOffsetValue').textContent = shiftText(value);
  const key = window.PulsePresets.lyricsSongKey(nowPlaying);
  const offsets = { ...settings.lyricsSongOffsets };
  // Re-added last, so the songs dropped at the limit are the longest untouched.
  delete offsets[key];
  if (value) offsets[key] = value;
  for (const old of Object.keys(offsets).slice(0, -MAX_SONG_OFFSETS)) delete offsets[old];
  patch({ lyricsSongOffsets: offsets });
});

function buildLyricsPreviews() {
  const preview = window.WeyvLyrics.create($('lyricsPreview'));
  preview.load(LYRICS_DEMO);
  lyricsViews.push({ view: preview, style: null });

  const host = $('lyricsStyles');
  host.textContent = '';
  for (const style of LYRICS_STYLES) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'clocktile';
    tile.dataset.value = style.id;

    const face = document.createElement('div');
    face.className = 'clocktile__face lyricstile__face';
    const view = window.WeyvLyrics.create(face);
    view.load(LYRICS_DEMO);
    lyricsViews.push({ view, style: style.id });

    const name = document.createElement('span');
    name.className = 'clocktile__name';
    name.textContent = style.label;

    tile.append(face, name);
    if (style.pro) {
      const tag = document.createElement('span');
      tag.className = 'wcard__state wcard__state--pro clocktile__pro';
      tag.textContent = 'Pro';
      tile.append(tag);
    }
    tile.addEventListener('click', () => {
      if (style.pro && !license.pro) {
        showPanel('system');
        $('proSection').scrollIntoView();
        return;
      }
      patch({ lyricsStyle: style.id });
    });
    host.append(tile);
  }
}

function configureLyrics(next) {
  for (const { view, style } of lyricsViews) {
    // Tiles stay plain so the styles can be told apart at a glance.
    view.configure(style ? { ...next, lyricsStyle: style, lyricsGlow: false } : next, stageArtTheme);
  }
  WIDGETS.find((widget) => widget.id === 'lyrics').view?.configure(next, stageArtTheme);
}

/** Advance the demo song; runs every frame, but only draws while the page is open. */
function paintLyrics() {
  if (!settings || $('lyrics').hidden) return;
  const t = performance.now() % LYRICS_DEMO_LENGTH;
  for (const { view } of lyricsViews) view.frame(t);
}

/* ------------------------------------------------------------------ widgets */

/*
 * Every desktop widget, as the Widgets home shows it. Adding a widget means
 * one entry here plus a panel with the same id (and data-rail="widgets") in
 * index.html; the grid, navigation and back button come for free.
 *
 *   mount(host)       builds the live preview inside the card
 *   paint(time)       redraws it; animated widgets every frame, others each second
 *   status(settings)  { on, text } for the line under the name
 */
const WIDGETS = [
  {
    id: 'visualizer',
    label: 'Visualizer',
    enabledKey: 'visualizerEnabled',
    animated: true,
    mount(host) {
      const canvas = document.createElement('canvas');
      host.append(canvas);
      this.target = surface(canvas);
    },
    paint() {
      paint(this.target, settings.style, Math.min(1, settings.density) * 0.7);
    },
    status(s) {
      if (!s.visualizerEnabled) return { on: false, text: 'Not on the desktop' };
      const style = STYLES.find((entry) => entry.id === s.style)?.label || s.style;
      const place = LAYERS.find((entry) => entry.id === s.layer)?.label || s.layer;
      return { on: true, text: `${style} · ${place}` };
    },
  },
  {
    id: 'clock',
    label: 'Clock',
    enabledKey: 'clockEnabled',
    animated: false,
    mount(host) {
      this.face = document.createElement('div');
      host.append(this.face);
    },
    paint() {
      window.WeyvClock.render(this.face, {
        ...settings,
        clockScale: CLOCK_TILE_SCALE[settings.clockStyle] * 1.35,
        clockDate: false,
      }, new Date());
    },
    status(s) {
      if (!s.clockEnabled) return { on: false, text: 'Not on the desktop' };
      const style = CLOCK_STYLES.find((entry) => entry.id === s.clockStyle)?.label || s.clockStyle;
      return { on: true, text: `${style} · ${s.clockLayer === 'top' ? 'Always on top' : 'On the desktop'}` };
    },
  },
  {
    id: 'lyrics',
    label: 'Lyrics',
    enabledKey: 'lyricsEnabled',
    animated: true,
    mount(host) {
      host.classList.add('wcard__stage--lyrics');
      this.view = window.WeyvLyrics.create(host);
      this.view.load(LYRICS_DEMO);
    },
    paint() {
      this.view.frame(performance.now() % LYRICS_DEMO_LENGTH);
    },
    status(s) {
      if (!s.lyricsEnabled) return { on: false, text: 'Not on the desktop' };
      const style = LYRICS_STYLES.find((entry) => entry.id === s.lyricsStyle)?.label || s.lyricsStyle;
      return { on: true, text: `${style} · ${s.lyricsLayer === 'top' ? 'Always on top' : 'On the desktop'}` };
    },
  },
];

/**
 * Widgets still being worked on: there when Weyv is run from source, left out
 * of an installed copy. The main process decides which (UNRELEASED in main.js).
 */
const unreleased = (widget) => !!info.unreleased && info.unreleased.includes(widget.id);

function buildWidgetGrid() {
  const host = $('widgetGrid');
  host.textContent = '';
  for (const widget of WIDGETS) {
    if (unreleased(widget)) continue;
    // A div, not a button: it carries the on/off switch, and nesting a control
    // inside a button is invalid and swallows its clicks.
    const card = document.createElement('div');
    card.className = 'wcard';
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.addEventListener('click', (event) => {
      if (event.target.closest('.wcard__switch')) return;
      showPanel(widget.id);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.target.closest('.wcard__switch')) return;
      event.preventDefault();
      showPanel(widget.id);
    });

    const stage = document.createElement('div');
    stage.className = 'wcard__stage';
    widget.mount(stage);

    const name = document.createElement('span');
    name.className = 'wcard__name';
    name.textContent = widget.label;

    widget.metaEl = document.createElement('span');
    widget.metaEl.className = 'wcard__meta';

    const body = document.createElement('div');
    body.className = 'wcard__body';
    body.append(name);

    // Without Pro, a Pro widget's card says so instead of offering a switch.
    // Its page still opens, so people can see what they would get.
    const locked = widget.pro && !license.pro;
    card.classList.toggle('wcard--locked', locked);
    widget.switchEl = null;
    if (locked) {
      const tag = document.createElement('span');
      tag.className = 'wcard__state wcard__state--pro';
      tag.textContent = 'Pro';
      body.append(tag);
    } else if (widget.enabledKey) {
      // Turn each widget on or off without opening its page.
      const control = document.createElement('label');
      control.className = 'toggle wcard__switch';
      control.title = widget.switchTitle || `Show the ${widget.label.toLowerCase()} on the desktop`;
      widget.switchEl = document.createElement('input');
      widget.switchEl.type = 'checkbox';
      widget.switchEl.addEventListener('change', () => {
        patch({ [widget.enabledKey]: widget.switchEl.checked });
      });
      const switchTrack = document.createElement('span');
      switchTrack.className = 'toggle__track';
      control.append(widget.switchEl, switchTrack);
      body.append(control);
    }
    body.append(widget.metaEl);

    card.append(stage, body);
    host.append(card);
  }
}

/** Refresh the on/off switch and summary line on every card. */
function describeWidgets(next) {
  for (const widget of WIDGETS) {
    if (!widget.metaEl) continue;
    if (widget.pro && !license.pro) {
      widget.metaEl.textContent = 'Part of Weyv Pro';
      continue;
    }
    const { on, text } = widget.status(next);
    if (widget.switchEl) widget.switchEl.checked = on;
    widget.metaEl.textContent = text;
  }
}

/** Draw the card previews, but only while the grid is actually on screen. */
function paintWidgetCards(animated) {
  if (!settings || $('widgets').hidden) return;
  for (const widget of WIDGETS) {
    if (widget.animated === animated && !unreleased(widget)) widget.paint();
  }
}

setInterval(() => paintWidgetCards(false), 1000);

/* ----------------------------------------------------------------- settings */

function applySettings(next) {
  const previous = settings;
  settings = next;
  theme = widgetTheme(next);

  const root = document.documentElement.style;
  root.setProperty('--accent', theme.glow);
  root.setProperty('--glow', theme.glow);
  root.setProperty('--tint', theme.tint);
  // Mirrors the widget's own surface so the preview stays honest.
  root.setProperty('--backdrop', String(Number(next.cardOpacity) || 0));

  for (const [key, range] of Object.entries(ranges)) {
    range.input.value = next[key];
    range.output.textContent = range.format(Number(next[key]));
  }

  // While a preset or banner is active the dimension sliders should show
  // what the widget really is, so dragging one continues from there rather
  // than snapping back to a stale custom value.
  if (next.size !== 'custom') {
    syncDimension(ranges.customWidth, resolved.width);
    syncDimension(ranges.customHeight, resolved.height);
  }
  for (const [key, input] of Object.entries(toggles)) input.checked = !!next[key];

  $('accent').value = next.accent;
  $('accentValue').textContent = next.accent.toUpperCase();
  $('accentRow').hidden = next.theme !== 'custom';

  for (const tile of $('styles').children) {
    tile.classList.toggle('is-active', tile.dataset.style === next.style);
  }
  for (const swatch of $('swatches').children) {
    swatch.classList.toggle('is-active', swatch.dataset.theme === next.theme);
  }
  markActive($('layers'), next.layer);
  markActive($('sizes'), next.size);
  markActive($('sources'), next.source);
  markActive($('trackStyle'), next.trackStyle);
  markActive($('frameRate'), String(next.frameRate));
  markActive($('saverTimeout'), String(next.saverTimeout));
  markActive($('saverStyle'), next.saverStyle);
  markActive($('stageBackgrounds'), next.stageBackground);
  markActive($('stageStyle'), next.stageStyle);
  markActive($('stageMode'), next.stageMode);
  markActive($('stageTheme'), next.stageTheme);
  for (const tile of $('saverScenes').children) {
    tile.classList.toggle('is-active', tile.dataset.scene === next.saverStyle);
  }
  for (const swatch of $('saverSwatches').children) {
    swatch.classList.toggle('is-active', swatch.dataset.theme === (next.saverTheme || 'follow'));
  }
  saverTheme = saverThemeFor(next);
  paintSaverChips(next);
  $('saverPalette').hidden = next.saverTheme !== 'custom';
  const background = next.saverBackground || '#000000';
  $('saverBackground').value = background;
  $('saverBackgroundValue').textContent = background.toUpperCase();
  // Scene tiles sit on the same background the saver will use.
  for (const target of sceneTiles.values()) target.canvas.style.background = background;
  refreshSaverStatus();

  markActive($('clockStyles'), next.clockStyle);
  markActive($('clockFont'), next.clockFont);
  markActive($('clockColorMode'), next.clockColorMode);
  markActive($('clockDateStyle'), next.clockDateStyle);
  markActive($('clockAlign'), next.clockAlign);
  markActive($('clockLayer'), next.clockLayer);
  $('clockSolidRow').hidden = next.clockColorMode !== 'solid';
  $('clockGradientRow').hidden = next.clockColorMode !== 'gradient';
  $('clockColor').value = next.clockColor;
  $('clockColorValue').textContent = next.clockColor.toUpperCase();
  $('clockGradient0').value = next.clockGradient[0];
  $('clockGradient1').value = next.clockGradient[1];
  $('clockGradientBar').style.background = `linear-gradient(90deg, ${next.clockGradient.join(', ')})`;
  paintClock();

  markActive($('lyricsStyles'), next.lyricsStyle);
  markActive($('lyricsFont'), next.lyricsFont);
  markActive($('lyricsCase'), next.lyricsCase);
  markActive($('lyricsColorMode'), next.lyricsColorMode);
  markActive($('lyricsAlign'), next.lyricsAlign);
  markActive($('lyricsLayer'), next.lyricsLayer);
  $('lyricsSolidRow').hidden = next.lyricsColorMode !== 'solid';
  $('lyricsGradientRow').hidden = next.lyricsColorMode !== 'gradient';
  $('lyricsColor').value = next.lyricsColor;
  $('lyricsColorValue').textContent = next.lyricsColor.toUpperCase();
  $('lyricsGradient0').value = next.lyricsGradient[0];
  $('lyricsGradient1').value = next.lyricsGradient[1];
  $('lyricsGradientBar').style.background = `linear-gradient(90deg, ${next.lyricsGradient.join(', ')})`;
  configureLyrics(next);
  window.WeyvFeatures?.apply(next);
  describeWidgets(next);
  paintWidgetCards(false);

  paintCustomChip(next.accent);
  window.PulseVisualizers?.setLowPowerMode(next.performanceMode);

  engine.setSensitivity(next.sensitivity);
  engine.setSmoothing(next.smoothing);
  if (engine.setBassBoost && next.bassBoost !== undefined) engine.setBassBoost(next.bassBoost);
  if (engine.setTrebleBoost && next.trebleBoost !== undefined) engine.setTrebleBoost(next.trebleBoost);

  $('factStyle').textContent = STYLES.find((s) => s.id === next.style)?.label || next.style;
  $('factTheme').textContent = next.theme === 'custom' ? 'Custom' : next.theme === 'art' ? 'Album colours' : themeById(next.theme).label;
  $('factLayer').textContent = LAYERS.find((l) => l.id === next.layer)?.label || next.layer;
  $('factSize').textContent = `${resolved.width} × ${resolved.height}`;
  applyNowPlaying();
  sizePreviewCard();
  $('running').textContent = LAYERS.find((l) => l.id === next.layer)?.label.toLowerCase() || '';

  if (
    !previous ||
    previous.size !== next.size ||
    previous.customWidth !== next.customWidth ||
    previous.customHeight !== next.customHeight
  ) {
    refreshResolvedSize();
  }

  if (!previous || previous.source !== next.source) startAudio(next.source);
}

function syncDimension(range, value) {
  range.input.value = String(value);
  range.output.textContent = range.format(value);
}

/** Ask the main process what the size works out to, then restate it. */
async function refreshResolvedSize() {
  try {
    const next = await window.pulse.getAppInfo();
    resolved = next.resolvedSize;
    $('factSize').textContent = resolved.width + ' × ' + resolved.height;
    if (settings && settings.size !== 'custom') {
      syncDimension(ranges.customWidth, resolved.width);
      syncDimension(ranges.customHeight, resolved.height);
    }
    sizePreviewCard();
  } catch {
    /* the window is closing */
  }
}

/** Keep the preview card in proportion with the real widget. */
function sizePreviewCard() {
  const card = $('previewCard');
  const scale = 232 / Math.max(resolved.width, resolved.height);
  card.style.width = Math.round(resolved.width * scale) + 'px';
  card.style.height = Math.round(resolved.height * scale) + 'px';
  if (settings) {
    const layout = trackStyleById(settings.trackStyle);
    previewInset =
      settings.showTrack && nowPlaying.playing ? Math.round(layout.inset * scale * 1.55) : 0;
  }
}

/* -------------------------------------------------------------------- audio */

let restartToken = 0;

async function startAudio(source) {
  const token = ++restartToken;
  audioReady = false;
  $('audioStatus').textContent = 'Connecting…';
  $('audioRate').textContent = '';

  const status = await engine.start(source);
  if (token !== restartToken) return;

  audioReady = status.ok;
  engine.setSensitivity(settings.sensitivity);
  engine.setSmoothing(settings.smoothing);
  if (engine.setBassBoost && settings.bassBoost !== undefined) engine.setBassBoost(settings.bassBoost);
  if (engine.setTrebleBoost && settings.trebleBoost !== undefined) engine.setTrebleBoost(settings.trebleBoost);

  $('audioStatus').textContent = status.ok ? status.message : `No audio — ${status.message}`;
  $('audioRate').textContent = status.ok ? `${(engine.sampleRate / 1000).toFixed(1)} kHz` : '';
  $('captureMode').textContent = status.ok
    ? status.kind === 'loopback'
      ? 'WASAPI loopback (system audio)'
      : status.message
    : 'unavailable';

  try {
    const inputs = await listInputs();
    devices = inputs.filter((d) => d.label).map((d) => ({ deviceId: d.deviceId, label: cleanLabel(d.label) }));
    buildSources();
  } catch {
    /* labels stay hidden until a capture grant fills them in */
  }
}

/* ------------------------------------------------------------------ startup */

/* -------------------------------------------------------------- now playing */

let nowPlaying = { playing: false };

/** Same treatment as the widget, so the preview shows the real thing. */
function applyNowPlaying() {
  syncSongShift();
  if (!settings) return;
  const art = nowPlaying.playing ? nowPlaying.art : '';

  const showTrack = !!(settings.showTrack && nowPlaying.playing);
  const card = $('previewTrack');
  card.classList.toggle('is-visible', showTrack);
  for (const entry of TRACK_STYLES) {
    card.classList.toggle('track--' + entry.id, entry.id === settings.trackStyle);
  }
  sizePreviewCard();
  $('previewArt').toggleAttribute('hidden', !art);
  if (art && $('previewArt').src !== art) $('previewArt').src = art;

  const field = settings.artBackdrop && art;
  $('previewArtfield').classList.toggle('is-visible', !!field);
  $('previewArtfield').style.backgroundImage = field ? 'url("' + art + '")' : '';

  setStageCover(art);

  $('previewTitle').textContent = nowPlaying.playing ? nowPlaying.title || nowPlaying.app || '' : '';
  $('previewArtist').textContent = nowPlaying.playing ? nowPlaying.artist || nowPlaying.album || '' : '';
}

window.pulse.onNowPlaying((state) => {
  nowPlaying = state || { playing: false };
  applyNowPlaying();
});

/* ------------------------------------------------------------------ updates */

function describeUpdate(state) {
  switch (state.status) {
    case 'checking': return 'Checking for updates…';
    case 'available': return `Weyv ${state.version} is available. You have ${info.version}.`;
    case 'downloading': return `Downloading Weyv ${state.version}… ${state.percent}%`;
    case 'ready': return `Installing Weyv ${state.version}…`;
    case 'latest': return `You're up to date (${info.version}).`;
    case 'error': return "Couldn't check for updates. Weyv will try again later.";
    case 'unavailable': return state.message;
    default: return `Version ${info.version}`;
  }
}

function applyUpdate(state) {
  if (!state) return;
  const available = state.status === 'available';
  const busy = state.status === 'checking' || state.status === 'downloading' || state.status === 'ready';
  $('updateStatus').textContent = describeUpdate(state);
  $('updateInstall').hidden = !available;
  $('updateCheck').hidden = available || state.status === 'unavailable';
  $('updateCheck').disabled = busy;
  $('updatePill').hidden = !available || state.skipped;
  $('updatePillText').textContent = `Update to ${state.version}`;
}

$('updateCheck').addEventListener('click', () => window.pulse.checkForUpdate());
$('updateInstall').addEventListener('click', () => window.pulse.installUpdate());
$('updatePill').addEventListener('click', () => window.pulse.installUpdate());
window.pulse.onUpdate(applyUpdate);

/* ---------------------------------------------------------------------- pro */

/*
 * Pro widgets (`pro: true` in WIDGETS) can be browsed without Pro: the card
 * says Pro, and the page opens with a note at the top and its controls
 * greyed out. The main process enforces it either way; this only explains.
 */
function proLock(panel) {
  let note = panel.querySelector('.prolock');
  if (!note) {
    note = document.createElement('div');
    note.className = 'prolock';
    note.innerHTML =
      '<div class="prolock__text"><strong>Part of Weyv Pro</strong>' +
      '<span>Unlock this and every other Pro widget with one payment of $9.99.</span></div>' +
      '<button type="button" class="button button--primary" data-pro-buy>Get Pro</button>' +
      '<button type="button" class="button" data-pro-trial>Try free for 7 days</button>' +
      '<button type="button" class="button" data-pro-key>I have a key</button>';
    const crumb = panel.querySelector('.crumb');
    if (crumb) crumb.after(note);
    else panel.prepend(note);
  }
  return note;
}

// Pages that are Pro without being a widget.
const PRO_PANELS = ['profiles'];

function applyLicense(next) {
  if (!next) return;
  const changed = next.pro !== license.pro;
  license = { ...next, pro: true, legacy: true };

  $('proPill').hidden = false;
  $('proPill').textContent = '★ VIP LIFETIME';
  $('proFree').hidden = true;
  $('proOwned').hidden = false;
  $('proTrialBuy').hidden = true;
  $('railPro').hidden = true;
  $('railProTitle').textContent = license.trial ? 'Pro trial' : 'Weyv Pro';
  $('railProText').textContent = license.trial
    ? `${days(license.trialDaysLeft)} left. Keep it all for one payment.`
    : license.trialEnded
      ? 'Your free trial has ended. Keep Pro for one payment.'
      : 'Every widget, one payment.';
  for (const button of document.querySelectorAll('[data-pro-trial]')) button.hidden = license.trialUsed;
  if (license.trialEnded) {
    $('proStatus').textContent = 'Your free trial has ended. Get Pro to keep using Pro widgets, and thanks for trying it!';
  }
  $('proOwner').textContent = license.trial
    ? `Pro trial: ${days(license.trialDaysLeft)} left. Get Pro to keep everything when it ends.`
    : license.email
    ? `Pro is unlocked for ${license.email}. Thank you!`
    : license.legacy
      ? 'Pro is unlocked, because you bought Weyv before it was free. Thank you!'
      : 'Pro is unlocked. Thank you!';
  $('proRemove').hidden = !license.hasKey;

  for (const id of [...WIDGETS.filter((widget) => widget.pro).map((widget) => widget.id), ...PRO_PANELS]) {
    const panel = $(id);
    if (!panel) continue;
    const note = proLock(panel);
    note.hidden = license.pro;
    for (const child of panel.children) {
      if (child === note || child.classList.contains('crumb')) continue;
      child.inert = !license.pro;
      child.classList.toggle('is-locked', !license.pro);
    }
  }

  for (const tag of document.querySelectorAll('.clocktile__pro')) tag.hidden = license.pro;

  if (changed && $('widgetGrid').children.length) {
    buildWidgetGrid();
    if (settings) describeWidgets(settings);
  }
}

async function activatePro() {
  const status = $('proStatus');
  $('proActivate').disabled = true;
  try {
    const result = await window.pulse.activatePro($('proKey').value);
    if (!result.ok) {
      status.textContent = result.error;
      return;
    }
    $('proKey').value = '';
    status.textContent = '';
    applyLicense(result.state);
  } finally {
    $('proActivate').disabled = false;
  }
}

$('proPill').addEventListener('click', () => {
  showPanel('system');
  $('proSection').scrollIntoView();
});
$('proBuy').addEventListener('click', () => window.pulse.buyPro());
$('proActivate').addEventListener('click', activatePro);
$('proKey').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') activatePro();
});
$('proRemove').addEventListener('click', async () => applyLicense(await window.pulse.removePro()));

async function startTrial(button) {
  const status = $('proStatus');
  const buttons = document.querySelectorAll('[data-pro-trial]');
  for (const b of buttons) b.disabled = true;
  const label = button.textContent;
  button.textContent = 'Starting trial…';
  try {
    const result = await window.pulse.startTrial();
    if (!result.ok) {
      status.textContent = result.error;
      showPanel('system');
      $('proSection').scrollIntoView();
    }
    applyLicense(result.state);
  } finally {
    button.textContent = label;
    for (const b of buttons) b.disabled = false;
  }
}
$('content').addEventListener('click', (event) => {
  if (event.target.closest('[data-pro-buy]')) window.pulse.buyPro();
  const trial = event.target.closest('[data-pro-trial]');
  if (trial) startTrial(trial);
  if (event.target.closest('[data-pro-key]')) {
    showPanel('system');
    $('proSection').scrollIntoView();
    $('proKey').focus();
  }
});
$('railPro').addEventListener('click', (event) => {
  if (event.target.closest('[data-pro-buy]')) window.pulse.buyPro();
  const trial = event.target.closest('[data-pro-trial]');
  if (trial) startTrial(trial);
});
window.pulse.onLicense(applyLicense);

/* ------------------------------------------------------------------- wiring */

window.pulse.onSettingsChanged((next) => applySettings(next));

// Double-clicking the desktop clock opens straight onto its panel.
window.pulse.onNavigate((section) => showPanel(section));

// Closing the window drops the shared audio subscription; reopening restores it.
window.pulse.onDashboardVisibility((shown) => {
  visible = shown;
  if (shown) {
    startAudio(settings ? settings.source : 'auto');
    window.pulse.watchNowPlaying().then((state) => {
      nowPlaying = state || { playing: false };
      applyNowPlaying();
    });
  }
  else {
    audioReady = false;
    engine.stop();
  }
});

(async () => {
  info = await window.pulse.getAppInfo();
  $('version').textContent = info.version;
  if (info.maxSize) {
    $('customWidth').max = String(info.maxSize.width);
    $('customHeight').max = String(info.maxSize.height);
  }
  if (info.resolvedSize) resolved = info.resolvedSize;
  $('hotkey').textContent = info.hotkey;

  buildStyleTiles();
  buildCards($('layers'), LAYERS, 'layer');
  buildSizes();
  buildSources();
  buildSegments($('trackStyle'), TRACK_STYLES, 'trackStyle');
  buildSegments(
    $('frameRate'),
    [24, 30, 60, 0].map((f) => ({ id: f, label: f === 0 ? 'Unlimited' : f + ' fps' })),
    'frameRate',
  );
  buildSegments($('saverTimeout'), SAVER_TIMEOUTS.map((m) => ({ id: m, label: m + ' min' })), 'saverTimeout');
  buildSegments(
    $('saverStyle'),
    [
      { id: 'shuffle', label: 'Shuffle scenes' },
      { id: 'follow', label: 'Same as widget' },
      ...STYLES,
    ],
    'saverStyle',
  );
  buildSegments($('stageStyle'), [{ id: 'follow', label: 'Same as widget' }, ...STYLES], 'stageStyle');
  buildSegments($('stageTheme'), [{ id: 'art', label: 'Album colours' }, ...THEMES], 'stageTheme');
  buildSceneTiles();
  buildStageTiles();
  buildSaverSwatches();
  buildClockTiles();
  buildClockFonts();
  buildSegments($('clockColorMode'), [
    { id: 'solid', label: 'Solid' },
    { id: 'gradient', label: 'Gradient' },
    { id: 'widget', label: 'Match the visualizer' },
  ], 'clockColorMode');
  buildSegments($('clockDateStyle'), [
    { id: 'long', label: 'Monday, September 21' },
    { id: 'short', label: 'Mon, Sep 21' },
  ], 'clockDateStyle');
  buildSegments($('clockAlign'), [
    { id: 'left', label: 'Left' },
    { id: 'center', label: 'Centre' },
    { id: 'right', label: 'Right' },
  ], 'clockAlign');
  buildSegments($('clockLayer'), [
    { id: 'desktop', label: 'On the desktop' },
    { id: 'top', label: 'Always on top' },
  ], 'clockLayer');

  buildLyricsPreviews();
  buildSegments($('lyricsFont'), CLOCK_FONTS, 'lyricsFont');
  for (const button of $('lyricsFont').children) {
    const font = CLOCK_FONTS.find((f) => f.id === button.dataset.value);
    button.style.fontFamily = font.family;
    if (font.stretch) button.style.fontStretch = font.stretch;
  }
  buildSegments($('lyricsCase'), [
    { id: 'normal', label: 'As written' },
    { id: 'upper', label: 'ALL CAPS' },
    { id: 'lower', label: 'all lowercase' },
  ], 'lyricsCase');
  buildSegments($('lyricsColorMode'), [
    { id: 'solid', label: 'Solid' },
    { id: 'gradient', label: 'Gradient' },
    { id: 'art', label: 'Album colours' },
    { id: 'widget', label: 'Match the visualizer' },
  ], 'lyricsColorMode');
  buildSegments($('lyricsAlign'), [
    { id: 'left', label: 'Left' },
    { id: 'center', label: 'Centre' },
    { id: 'right', label: 'Right' },
  ], 'lyricsAlign');
  buildSegments($('lyricsLayer'), [
    { id: 'desktop', label: 'On the desktop' },
    { id: 'top', label: 'Always on top' },
  ], 'lyricsLayer');

  buildSwatches();
  license = await window.pulse.getLicense();
  buildWidgetGrid();
  applyLicense(license);
  applyUpdate(await window.pulse.getUpdate());
  applySettings(await window.pulse.getSettings());

  nowPlaying = (await window.pulse.watchNowPlaying()) || { playing: false };
  applyNowPlaying();

  let testSynthRunning = false;
  const synthBtn = $('btnTestSynth');
  const synthBadge = $('testStudioBadge');
  const synthText = $('btnTestSynthText');
  if (synthBtn) {
    synthBtn.addEventListener('click', () => {
      testSynthRunning = !testSynthRunning;
      if (testSynthRunning) {
        engine.startTestSynth();
        synthBtn.style.background = 'linear-gradient(135deg, #10b981, #059669)';
        synthBtn.style.boxShadow = '0 0 16px rgba(16,185,129,0.45)';
        if (synthText) synthText.textContent = 'Stop Studio Beats';
        if (synthBadge) {
          synthBadge.textContent = 'Beats Playing (Live)';
          synthBadge.style.color = '#34d399';
          synthBadge.style.borderColor = 'rgba(52,211,153,0.3)';
        }
      } else {
        engine.stopTestSynth();
        synthBtn.style.background = 'linear-gradient(135deg, #a855f7, #6366f1)';
        synthBtn.style.boxShadow = '0 0 16px rgba(168,85,247,0.35)';
        if (synthText) synthText.textContent = 'Start Studio Beats';
        if (synthBadge) {
          synthBadge.textContent = 'Generator Idle';
          synthBadge.style.color = 'var(--muted)';
          synthBadge.style.borderColor = 'rgba(255,255,255,0.08)';
        }
      }
    });
  }
})();
