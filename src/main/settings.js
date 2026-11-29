'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  // Window
  x: null,            // null => centre-right of the primary display on first run
  y: null,
  size: 'large',      // a preset name, 'banner' (full screen width) or 'custom'
  customWidth: 380,   // used when size is 'custom'
  customHeight: 380,
  layer: 'desktop',   // desktop | top | normal
  opacity: 1,
  locked: false,      // when true the widget ignores input and shows no hover controls

  // Visualizer
  visualizerEnabled: true, // off hides the widget, from the Widgets page or Ctrl+Alt+M
  style: 'bars',      // bars | ring | wave | aurora
  theme: 'nebula',    // a preset id, 'art' for the playing cover's colours, or 'custom' to use `accent`
  accent: '#a855f7',  // seeds the generated gradient when theme is 'custom'
  density: 1,         // 0.5 .. 1.6, how many bars/spokes are drawn
  cardOpacity: 0,     // optional surface behind the visualizer; 0 = none
  sensitivity: 1.0,   // 0.4 .. 2.5
  smoothing: 0.78,    // AnalyserNode smoothingTimeConstant
  showTrack: true,   // now-playing strip under the visualizer
  trackStyle: 'compact', // compact | centered | cover | text
  artBackdrop: true, // album art as a soft field behind it
  glow: true,

  // Screen saver
  saverEnabled: false,   // registers our .scr with Windows when true
  saverTimeout: 5,       // minutes of idle before Windows starts it
  saverStyle: 'follow',  // 'follow' the widget, or a specific style id
  saverClock: true,
  saverTheme: 'follow',  // 'follow' the widget, a preset id, or 'custom'
  saverColors: ['#22d3ee', '#a855f7', '#f43f5e'], // the gradient when 'custom'
  saverBackground: '#000000', // behind everything, and behind the cover art
  saverPrevious: null,   // the screen saver we replaced, to restore later

  // Desktop clock: a second widget, independent of the visualizer.
  clockEnabled: false,
  clockX: null,          // top-left of the clock's box; null => near the top-left on first run
  clockY: null,
  clockWidth: 340,       // the box the user resizes from the corner grip; the clock fills it
  clockHeight: 170,
  clockLayer: 'desktop', // desktop | top
  clockLocked: false,    // when true it ignores input and shows no hover controls
  clockStyle: 'digital', // see CLOCK_STYLES
  clockFont: 'modern',   // see CLOCK_FONTS
  clockWeight: 300,
  clockTracking: 0,      // letter spacing, in em
  clockColorMode: 'solid', // solid | gradient | widget (the visualizer's theme)
  clockColor: '#ffffff',
  clockGradient: ['#a855f7', '#22d3ee'],
  clockOpacity: 1,
  clock24h: false,
  clockSeconds: false,
  clockDate: true,
  clockDateStyle: 'long', // long | short
  clockAlign: 'left',    // left | center | right, within the box
  clockShadow: true,     // soft shadow so it reads on any wallpaper
  clockGlow: false,
  clockBeat: false,      // the face pulses on kicks, driven by the visualizer's audio

  // Lyrics: the words of whatever is playing, in time with it (a third widget).
  lyricsEnabled: false,
  lyricsX: null,         // top-left of the box; null => centred along the bottom on first run
  lyricsY: null,
  lyricsWidth: 560,
  lyricsHeight: 220,
  lyricsLayer: 'desktop', // desktop | top
  lyricsLocked: false,
  lyricsStyle: 'flow',   // see LYRICS_STYLES
  lyricsFont: 'modern',  // one of CLOCK_FONTS
  lyricsWeight: 700,
  lyricsCase: 'normal',  // normal | upper | lower
  lyricsColorMode: 'solid', // solid | gradient | widget (the visualizer's theme) | art (the cover's colours)
  lyricsColor: '#ffffff',
  lyricsGradient: ['#f0abfc', '#67e8f9'],
  lyricsAlign: 'center', // left | center | right
  lyricsShadow: true,
  lyricsGlow: false,
  lyricsBeat: true,      // the current line swells a little on kicks
  lyricsOffset: 0,       // ms added to the player's position; + shows lines earlier
  lyricsSongOffsets: {}, // the same for one song, on top: lyricsSongKey -> ms
  lyricsMotion: 'none',  // see LYRICS_MOTIONS: how the words move with the music
  lyricsMotionAmount: 1, // 0.3 .. 2

  // Environments: a full-screen scene behind the desktop icons that reads the
  // music and picks its own world. Only one desktop scene (environment, living
  // wallpaper or span) runs at a time.
  envEnabled: false,
  envScene: 'auto',      // 'auto', or one scene id to stay on
  envColors: 'mood',     // mood | art (the cover's colours) | widget (the visualizer's theme)
  envAdapt: true,        // re-read the music mid-song, not only when the track changes
  envIntensity: 1,       // 0.4 .. 1.8, how hard the scene reacts
  envDisplays: 'all',    // all | primary

  // Living wallpaper: the user's own picture, split into layers that move to the music.
  wallpaperEnabled: false,
  wallpaperImage: null,  // path to a copy kept in the app's data folder; null = the Windows wallpaper
  wallpaperSplit: 'auto', // auto (find the sky / background) | horizon | none: how the picture is cut into layers
  wallpaperFit: 'cover', // cover | contain
  wallpaperBass: 1,      // 0 .. 2, how far the foreground pulses on bass
  wallpaperDepth: 1,     // 0 .. 2, parallax drift between the layers
  wallpaperSparkle: 1,   // 0 .. 2, bright points that flicker on the highs
  wallpaperLight: true,  // a soft light that blooms on the beat
  wallpaperDisplays: 'all',

  // Screen glow: light along the screen edges, the taskbar and the active window.
  glowEnabled: false,
  glowStyle: 'soft',     // see GLOW_STYLES
  glowEdges: 'all',      // all | bottom | sides | none
  glowTaskbar: true,
  glowWindow: false,     // a pulse around the window you are working in
  glowThickness: 1,      // 0.4 .. 2.5
  glowIntensity: 0.8,    // 0.2 .. 1.5
  glowColorMode: 'widget', // widget | art | custom
  glowColors: ['#22d3ee', '#a855f7'],
  glowFullscreen: false, // keep glowing over full-screen apps and games
  glowDisplays: 'all',

  // Span: every monitor as one canvas, with waves that travel between them.
  spanEnabled: false,
  spanPattern: 'sweep',  // sweep | bounce | center | ribbons
  spanDirection: 'right', // right | left (for sweep)
  spanSpeed: 1,          // 0.4 .. 2.5
  spanTrails: true,
  spanColorMode: 'widget', // widget | art | rainbow

  // Fluid: a box of liquid, smoke or particles you can stir with the mouse.
  fluidEnabled: false,
  fluidX: null,
  fluidY: null,
  fluidWidth: 520,
  fluidHeight: 360,
  fluidLayer: 'desktop',
  fluidLocked: false,
  fluidMode: 'liquid',   // liquid | smoke | particles
  fluidColorMode: 'widget', // widget | art | custom
  fluidColors: ['#22d3ee', '#a855f7', '#f43f5e'],
  fluidReact: 1,         // 0 .. 2, how hard the music stirs it
  fluidFade: 0.5,        // 0 .. 1, how long colour lingers
  fluidMouse: true,

  // Orb: a sphere of light that swells and ripples with the spectrum.
  orbEnabled: false,
  orbX: null,
  orbY: null,
  orbWidth: 420,
  orbHeight: 420,
  orbLayer: 'desktop',
  orbLocked: false,
  orbMode: 'dots',       // see ORB_MODES
  orbColorMode: 'widget', // widget | art | custom
  orbColors: ['#22d3ee', '#a855f7', '#f43f5e'],
  orbReact: 1,           // 0 .. 2, how far the music pushes it out
  orbSpin: 1,            // 0 .. 2

  // Vinyl: a record that spins with the cover as its label, the spectrum in its grooves.
  vinylEnabled: false,
  vinylX: null,
  vinylY: null,
  vinylWidth: 460,
  vinylHeight: 400,
  vinylLayer: 'desktop',
  vinylLocked: false,
  vinylSpeed: '33',      // see VINYL_SPEEDS
  vinylArm: true,        // the needle: a tonearm that is put on when the music starts and taken off when it stops
  vinylClick: true,      // clicking the record plays or pauses the song
  vinylRecord: 'black',  // see VINYL_RECORDS
  vinylSetup: 'record',  // see VINYL_SETUPS
  vinylDeck: 'wood',     // see VINYL_DECKS, for the 'deck' setup
  vinylView: 'top',      // see VINYL_VIEWS; 'wheel' fans the songs around the record
  vinylColorMode: 'art',
  vinylColors: ['#f59e0b', '#f43f5e', '#a855f7'],

  // Waterfall: the last few seconds of music as ridgelines or a heatmap.
  waterfallEnabled: false,
  waterfallX: null,
  waterfallY: null,
  waterfallWidth: 560,
  waterfallHeight: 320,
  waterfallLayer: 'desktop',
  waterfallLocked: false,
  waterfallStyle: 'ridges', // see WATERFALL_STYLES
  waterfallColorMode: 'widget',
  waterfallColors: ['#22d3ee', '#6366f1', '#f0abfc'],
  waterfallSpeed: 1,     // 0.4 .. 2.5

  // Scope: an oscilloscope with phosphor afterglow.
  scopeEnabled: false,
  scopeX: null,
  scopeY: null,
  scopeWidth: 420,
  scopeHeight: 420,
  scopeLayer: 'desktop',
  scopeLocked: false,
  scopeMode: 'figure',   // see SCOPE_MODES
  scopeColorMode: 'widget',
  scopeColors: ['#4ade80', '#22d3ee', '#a3e635'],
  scopePersist: 0.6,     // 0 .. 1, how long the trace glows after it moves

  // Particles: sparks that burst on the kick and drift with the bass.
  particlesEnabled: false,
  particlesX: null,
  particlesY: null,
  particlesWidth: 560,
  particlesHeight: 380,
  particlesLayer: 'desktop',
  particlesLocked: false,
  particlesMode: 'burst', // see PARTICLE_MODES
  particlesColorMode: 'widget',
  particlesColors: ['#22d3ee', '#a855f7', '#f43f5e'],
  particlesAmount: 1,    // 0 .. 2

  // Terrain: a wireframe landscape the spectrum raises, flown towards a low sun.
  terrainEnabled: false,
  terrainX: null,
  terrainY: null,
  terrainWidth: 620,
  terrainHeight: 340,
  terrainLayer: 'desktop',
  terrainLocked: false,
  terrainStyle: 'wire',  // see TERRAIN_STYLES
  terrainColorMode: 'custom',
  terrainColors: ['#f472b6', '#a855f7', '#fbbf24'],
  terrainSpeed: 1,       // 0.4 .. 2.5

  // Meters: LED towers or VU needles, hi-fi style.
  metersEnabled: false,
  metersX: null,
  metersY: null,
  metersWidth: 480,
  metersHeight: 220,
  metersLayer: 'desktop',
  metersLocked: false,
  metersStyle: 'led',    // see METER_STYLES
  metersColorMode: 'custom',
  metersColors: ['#22c55e', '#facc15', '#ef4444'],

  // Snow: snow falling on the desktop, swaying and gusting with the music.
  snowEnabled: false,
  snowX: null,
  snowY: null,
  snowWidth: 380,
  snowHeight: 460,
  snowLayer: 'desktop',
  snowLocked: false,
  snowStyle: 'snowfall', // see SNOW_STYLES
  snowColorMode: 'custom',
  snowColors: ['#ffffff', '#e0f2fe', '#bae6fd'],
  snowAmount: 1,         // 0 .. 2, how much snow

  // Now playing: the cover, the song, a progress bar and media buttons.
  playerEnabled: false,
  playerX: null,
  playerY: null,
  playerWidth: 420,
  playerHeight: 150,
  playerLayer: 'desktop',
  playerLocked: false,
  playerStyle: 'bare',   // see PLAYER_STYLES
  playerButtons: true,
  playerTilt: false,     // turned on its side in 3D, with any style
  playerTiltSide: 'left', // which way the tilted card faces: 'left' | 'right'
  playerPulse: true,     // the edge glows with the beat

  // Listening stats: time listened today and this week, streak, top artists.
  statsEnabled: false,
  statsX: null,
  statsY: null,
  statsWidth: 340,
  statsHeight: 260,
  statsLayer: 'desktop',
  statsLocked: false,
  statsStyle: 'bare',
  statsPulse: true,

  // Calendar: this month, with today lit up by the music.
  calendarEnabled: false,
  calendarX: null,
  calendarY: null,
  calendarWidth: 320,
  calendarHeight: 300,
  calendarLayer: 'desktop',
  calendarLocked: false,
  calendarStyle: 'bare',
  calendarPulse: true,
  calendarWeekStart: 'mon', // mon | sun

  // Weather: now and the next few days, from Open-Meteo (no account needed).
  weatherEnabled: false,
  weatherX: null,
  weatherY: null,
  weatherWidth: 340,
  weatherHeight: 200,
  weatherLayer: 'desktop',
  weatherLocked: false,
  weatherStyle: 'bare',
  weatherPulse: true,
  weatherUnits: 'c',     // c | f
  weatherPlace: null,    // { name, latitude, longitude }, picked on the dashboard

  // System monitor: CPU, GPU, memory and network, as meters, graphs or rings.
  monitorEnabled: false,
  monitorX: null,
  monitorY: null,
  monitorWidth: 340,
  monitorHeight: 230,
  monitorLayer: 'desktop',
  monitorLocked: false,
  monitorStyle: 'bare',   // see INFO_STYLES
  monitorLook: 'bars',    // see MONITOR_LOOKS
  monitorPulse: true,
  monitorCpu: true,
  monitorGpu: true,
  monitorRam: true,
  monitorNet: true,

  // Waves: ribbons of light across the wallpaper, fading out around any widget over them. See src/waves/scene.js.
  wavesEnabled: false,
  wavesDisplays: 'all',
  wavesColorMode: 'widget', // widget | art | custom
  wavesColors: ['#6366f1', '#a855f7', '#ec4899'],
  wavesY: 0.5,           // 0.1 .. 0.9, where the band is up the main screen (0 top, 1 bottom)
  wavesSize: 1,          // 0.5 .. 2, how tall the band of ribbons is
  wavesRate: 'balanced', // smooth | balanced | light: frames a second, see src/waves/waves.js
  wavesOpacity: 0.9,     // 0.2 .. 1
  wavesFade: 0.5,        // 0 .. 1, how far from a widget the ribbons fade out; 0 leaves them be
  wavesShade: 0.4,       // 0 .. 0.9, how much the wallpaper is darkened under a widget on the band

  // Album backdrop: the cover blurred into slow moving colour behind the icons.
  backdropEnabled: false,
  backdropDisplays: 'all',
  backdropMotion: 1,     // 0 .. 2
  backdropPulse: true,   // brightens on the kick
  backdropDim: 0.25,     // 0 .. 0.8, darken it so icons stay readable

  // Cursor trail: a glow behind the mouse that reacts to the music.
  trailEnabled: false,
  trailStyle: 'ribbon',  // see TRAIL_STYLES
  trailColorMode: 'widget',
  trailColors: ['#22d3ee', '#a855f7', '#f43f5e'],
  trailSize: 1,          // 0.4 .. 2
  trailDisplays: 'all',

  // Mood sync: every widget takes its colours from the album art.
  moodSync: false,

  // Fullscreen visualizer (Ctrl+Alt+F): the cover art full screen, visualizer on top.
  stageStyle: 'follow',  // 'follow' the widget, or a specific style id
  stageTheme: 'art',     // 'art' = colours from the cover, or a preset id
  stageRipple: true,     // a soft ring leaves the cover on every bass hit
  stageBackground: 'cover', // see STAGE_BACKGROUNDS: 'cover' | 'blackhole'
  stageMode: 'visualizer', // visualizer | artwork (the cover large, its lights glowing to the music)
  stageHiRes: true,      // look the cover up on Apple Music / Deezer for a sharper copy

  // Profiles: saved layouts. See src/main/profiles.js.
  profiles: [],          // [{ id, name, values, time, app }]
  profileActive: null,   // the profile applied last, until another is
  profileAuto: true,     // switch by time of day and by running app

  // Performance
  frameRate: 60,     // draws per second when there is something to show
  pauseWhenCovered: true,
  pauseWhenGaming: false,  // stop drawing while a full-screen game is in front; see gaming.js
  performanceMode: false,  // draw at a low frame rate while one is

  // System
  launchAtLogin: false,
  skippedVersion: null, // an update the user chose to skip; never offered on its own again
  proKey: null,         // the Weyv Pro key from the website; see license.js
  proChecked: false,    // whether license.migrate has decided proLegacy yet
  proLegacy: false,     // installed while Weyv was paid-only, so Pro without a key
  proTrialUsed: false,  // this PC has had its free Pro trial
  proClock: 0,          // latest time seen (ms), so a trial can't be stretched by winding the clock back

  // Audio
  source: 'auto',     // auto | loopback | microphone | device:<id>
  bassBoost: 1.0,     // 0.5 .. 3.0, low-end punch
  trebleBoost: 1.0,   // 0.5 .. 2.5, high-end sparkle
};

// Hard limits for a freely resized widget.
const MIN_SIZE = 150;
const MAX_SIZE = 6000;

const SIZES = {
  small: { width: 240, height: 240 },
  medium: { width: 300, height: 300 },
  large: { width: 380, height: 380 },
  wide: { width: 460, height: 220 },
};

let cache = null;
let existedOnDisk = false; // there were settings before this run started
let saveTimer = null;

function filePath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// Where settings lived before the app was renamed from Pulse Widget to Weyv.
function legacyFilePath() {
  return path.join(app.getPath('appData'), 'pulse-widget', 'settings.json');
}

function load() {
  if (cache) return cache;
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
    existedOnDisk = true;
  } catch {
    try {
      stored = JSON.parse(fs.readFileSync(legacyFilePath(), 'utf8'));
      existedOnDisk = true;
    } catch {
      stored = {};
    }
  }
  cache = { ...DEFAULTS, ...stored };
  // 'banner' and 'custom' are resolved by the main process, not by the preset
  // table, so they must survive this check.
  if (!SIZES[cache.size] && cache.size !== 'banner' && cache.size !== 'custom') {
    cache.size = DEFAULTS.size;
  }
  return cache;
}

function flush() {
  saveTimer = null;
  try {
    fs.mkdirSync(path.dirname(filePath()), { recursive: true });
    fs.writeFileSync(filePath(), JSON.stringify(cache, null, 2));
  } catch (err) {
    console.error('[settings] could not persist:', err.message);
  }
}

/** Merge a patch into the stored settings; writes are debounced. */
function update(patch) {
  const current = load();
  Object.assign(current, patch);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
  return current;
}

function saveNow() {
  if (saveTimer) clearTimeout(saveTimer);
  if (cache) flush();
}

function dimensions(sizeName) {
  return SIZES[sizeName] || SIZES[DEFAULTS.size];
}

/** Keep a freely resized widget within something sane. */
function clampSize(width, height) {
  return {
    width: Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, width))),
    height: Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, height))),
  };
}

module.exports = {
  load, update, saveNow, dimensions, clampSize, DEFAULTS, SIZES, MIN_SIZE,
  existedOnDisk: () => existedOnDisk,
};
