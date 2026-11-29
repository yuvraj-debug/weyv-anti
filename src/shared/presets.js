/**
 * Shared between the main process (tray menu) and the renderer (rendering), so
 * the two can never disagree about which styles and themes exist.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PulsePresets = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const STYLES = [
    { id: 'bars', label: 'Bars' },
    { id: 'mirror', label: 'Mirror' },
    { id: 'blocks', label: 'Blocks' },
    { id: 'ring', label: 'Ring' },
    { id: 'halo', label: 'Halo' },
    { id: 'wave', label: 'Waveform' },
    { id: 'aurora', label: 'Aurora' },
    { id: 'synthwave', label: 'Synthwave 3D' },
    { id: 'prism', label: 'Quantum Prism' },
    { id: 'matrix', label: 'Matrix Cascade' },
    { id: 'nebula_cloud', label: 'Cosmic Nebula' },
    { id: 'quantum_mandala', label: 'Quantum Mandala' },
    { id: 'cyber_grid', label: 'Cyber Grid 3D' },
  ];

  /** Full-screen scenes, only for the screen saver. See src/saver/scenes.js. */
  const SCENES = [
    { id: 'warp', label: 'Warp' },
    { id: 'tunnel', label: 'Tunnel' },
    { id: 'horizon', label: 'Horizon' },
    { id: 'galaxy', label: 'Galaxy' },
    { id: 'orbits', label: 'Orbits' },
    { id: 'drift', label: 'Drift' },
    { id: 'ripples', label: 'Ripples' },
    { id: 'rain', label: 'Rain' },
  ];

  /** Desktop clock layouts. See src/clock/face.js. */
  const CLOCK_STYLES = [
    { id: 'digital', label: 'Digital' },
    { id: 'stacked', label: 'Stacked' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'analog', label: 'Analog' },
    { id: 'words', label: 'Words' },
  ];

  /** What a song's own lyrics shift is stored under (lyricsSongOffsets in settings). */
  function lyricsSongKey(track) {
    return [track.title, track.artist].join('\n').toLowerCase();
  }

  /** Lyrics widget styles. See src/lyrics/view.js. */
  const LYRICS_STYLES = [
    { id: 'flow', label: 'Flow' },
    { id: 'reel', label: 'Word reel' },
    { id: 'cinema', label: 'Cinematic' },
    { id: 'kinetic', label: 'Kinetic' },
    { id: 'typewriter', label: 'Typewriter' },
    { id: 'neon', label: 'Neon' },
    { id: 'subtitle', label: 'Subtitle' },
    { id: 'stack', label: 'Stack' },
    { id: 'rise', label: 'Rise' },
    { id: 'pop', label: 'Pop' },
    { id: 'karaoke', label: 'Karaoke' },
    { id: 'scatter', label: 'Scatter' },
  ];

  /** How the lyrics move with the music, on top of any style. See src/lyrics/view.css. */
  const LYRICS_MOTIONS = [
    { id: 'none', label: 'Still' },
    { id: 'pulse', label: 'Pulse' },
    { id: 'stretch', label: 'Stretch' },
    { id: 'glow', label: 'Glow' },
    { id: 'dissolve', label: 'Dissolve' },
  ];

  /**
   * The worlds Environments chooses between. Each mood names the scene it
   * builds and the colours it is painted in. See src/env/env.js.
   */
  const ENV_MOODS = [
    { id: 'calm', label: 'Calm', hint: 'Floating, ambient', scene: 'drift', stops: ['#bae6fd', '#a5b4fc', '#f5d0fe'] },
    { id: 'dreamy', label: 'Dreamy', hint: 'Slow and spacious', scene: 'galaxy', stops: ['#c4b5fd', '#818cf8', '#f0abfc'] },
    { id: 'moody', label: 'Moody', hint: 'Dark, low and heavy', scene: 'rain', stops: ['#94a3b8', '#60a5fa', '#a78bfa'] },
    { id: 'groove', label: 'Groove', hint: 'Steady, warm pulse', scene: 'ripples', stops: ['#fde68a', '#fb923c', '#f472b6'] },
    { id: 'drive', label: 'Drive', hint: 'Mid-tempo momentum', scene: 'horizon', stops: ['#f472b6', '#c084fc', '#22d3ee'] },
    { id: 'energetic', label: 'Energetic', hint: 'Neon geometry', scene: 'tunnel', stops: ['#22d3ee', '#a855f7', '#f43f5e'] },
    { id: 'intense', label: 'Intense', hint: 'Full speed', scene: 'warp', stops: ['#facc15', '#f43f5e', '#a855f7'] },
  ];

  /** Wave patterns for the multi-monitor span. See src/span/span.js. */
  const SPAN_PATTERNS = [
    { id: 'sweep', label: 'Sweep', hint: 'Each beat crosses every screen in turn' },
    { id: 'bounce', label: 'Bounce', hint: 'Waves ricochet off the outer edges' },
    { id: 'center', label: 'Ripple out', hint: 'Rings spread from the middle of the whole desk' },
    { id: 'ribbons', label: 'Ribbons', hint: 'Light that flows unbroken from screen to screen' },
  ];

  /** Screen glow styles. See src/glow/styles.js. */
  const GLOW_STYLES = [
    { id: 'soft', label: 'Soft', hint: 'Gentle light falling off the edges' },
    { id: 'neon', label: 'Neon', hint: 'A bright glass tube with a tight halo' },
    { id: 'bars', label: 'Bars', hint: 'The spectrum standing on every edge' },
    { id: 'leds', label: 'LED strip', hint: 'Dots that swell with the music' },
    { id: 'breathe', label: 'Breathe', hint: 'The whole frame swells on the bass' },
    { id: 'comet', label: 'Comets', hint: 'Lights chasing round the screen' },
    { id: 'aurora', label: 'Aurora', hint: 'Slow curtains of drifting colour' },
    { id: 'scope', label: 'Oscilloscope', hint: 'The waveform traced along the edges' },
    { id: 'embers', label: 'Embers', hint: 'Sparks rising off the edges' },
    { id: 'prism', label: 'Prism', hint: 'Every colour, turning round the screen' },
  ];

  /** Fluid widget modes. See src/fluid/fluid.js. */
  const FLUID_MODES = [
    { id: 'liquid', label: 'Liquid' },
    { id: 'smoke', label: 'Smoke' },
    { id: 'particles', label: 'Particles' },
  ];

  /** The box visualizers' looks. See src/boxviz/scenes.js. */
  const ORB_MODES = [
    { id: 'dots', label: 'Dots' },
    { id: 'rings', label: 'Rings' },
    { id: 'spikes', label: 'Spikes' },
    { id: 'album', label: 'Album' },
  ];
  const VINYL_SPEEDS = [
    { id: '33', label: '33⅓' },
    { id: '45', label: '45' },
    { id: '78', label: '78' },
  ];
  const VINYL_RECORDS = [
    { id: 'black', label: 'Black' },
    { id: 'color', label: 'Coloured' },
    { id: 'splatter', label: 'Splatter' },
    { id: 'picture', label: 'Picture disc' },
  ];
  const VINYL_SETUPS = [
    { id: 'record', label: 'Just the record' },
    { id: 'sleeve', label: 'In its sleeve' },
    { id: 'deck', label: 'On a turntable' },
  ];
  const VINYL_DECKS = [
    { id: 'wood', label: 'Wood' },
    { id: 'matte', label: 'Matte black' },
    { id: 'acrylic', label: 'Clear acrylic' },
  ];
  const VINYL_VIEWS = [
    { id: 'top', label: 'From above' },
    { id: 'wheel', label: 'Song wheel' },
  ];
  const WATERFALL_STYLES = [
    { id: 'ridges', label: 'Ridgeline' },
    { id: 'heat', label: 'Heatmap' },
  ];
  const SCOPE_MODES = [
    { id: 'figure', label: 'Figures' },
    { id: 'circle', label: 'Circle' },
    { id: 'line', label: 'Trace' },
  ];
  const PARTICLE_MODES = [
    { id: 'burst', label: 'Burst' },
    { id: 'swarm', label: 'Swarm' },
    { id: 'galaxy', label: 'Galaxy' },
  ];
  const TERRAIN_STYLES = [
    { id: 'wire', label: 'Wireframe' },
    { id: 'solid', label: 'Solid' },
  ];
  const METER_STYLES = [
    { id: 'led', label: 'LED towers' },
    { id: 'needle', label: 'VU needles' },
  ];
  const SNOW_STYLES = [
    { id: 'snowfall', label: 'Snowfall' },
    { id: 'blizzard', label: 'Blizzard' },
    { id: 'crystals', label: 'Crystals' },
  ];
  const INFO_STYLES = [
    { id: 'bare', label: 'Straight on the wallpaper' },
    { id: 'glass', label: 'Glass card' },
  ];
  // Now playing also has a list of the songs before this one. (Its 3D tilt is
  // a separate switch, playerTilt, that works with every style.)
  const PLAYER_STYLES = [
    ...INFO_STYLES,
    { id: 'recent', label: 'Recently played' },
  ];
  /** System monitor looks. See src/info/cards.js. */
  const MONITOR_LOOKS = [
    { id: 'bars', label: 'Meters' },
    { id: 'graphs', label: 'Graphs' },
    { id: 'rings', label: 'Rings' },
  ];
  const TRAIL_STYLES = [
    { id: 'ribbon', label: 'Ribbon' },
    { id: 'sparks', label: 'Sparks' },
    { id: 'rings', label: 'Rings' },
  ];

  /**
   * Fonts that ship with Windows 11, so nothing has to be bundled or fetched.
   * `stretch` picks Bahnschrift's condensed cut through font-stretch.
   */
  const CLOCK_FONTS = [
    { id: 'modern', label: 'Modern', family: '"Segoe UI Variable Display", "Segoe UI", sans-serif' },
    { id: 'condensed', label: 'Condensed', family: 'Bahnschrift, "Segoe UI", sans-serif', stretch: 'condensed' },
    { id: 'serif', label: 'Serif', family: '"Sitka Display", Georgia, serif' },
    { id: 'mono', label: 'Mono', family: '"Cascadia Mono", Consolas, monospace' },
    { id: 'hand', label: 'Handwritten', family: '"Segoe Print", "Segoe Script", cursive' },
  ];

  /**
   * `stops` drive every gradient in the visualizer, `glow` is the bloom colour
   * and `tint` washes the card background so themes read as a whole surface.
   */
  const THEMES = [
    {
      id: 'nebula',
      label: 'Nebula',
      stops: ['#6366f1', '#a855f7', '#ec4899'],
      glow: '#a855f7',
      tint: 'rgba(76, 46, 140, 0.38)',
    },
    {
      id: 'cyberpunk',
      label: 'Cyberpunk',
      stops: ['#00f0ff', '#ff0055', '#ffe600'],
      glow: '#00f0ff',
      tint: 'rgba(0, 240, 255, 0.28)',
    },
    {
      id: 'synthwave',
      label: 'Synthwave',
      stops: ['#ff007f', '#7928ca', '#00dfd8'],
      glow: '#ff007f',
      tint: 'rgba(121, 40, 202, 0.35)',
    },
    {
      id: 'emerald',
      label: 'Emerald Matrix',
      stops: ['#059669', '#10b981', '#34d399', '#a7f3d0'],
      glow: '#10b981',
      tint: 'rgba(5, 150, 105, 0.35)',
    },
    {
      id: 'supernova',
      label: 'Supernova',
      stops: ['#ff512f', '#dd2476', '#ff9900'],
      glow: '#ff512f',
      tint: 'rgba(221, 36, 118, 0.32)',
    },
    {
      id: 'tokyo',
      label: 'Tokyo Night',
      stops: ['#7aa2f7', '#bb9af7', '#7dcfff'],
      glow: '#7aa2f7',
      tint: 'rgba(122, 162, 247, 0.32)',
    },
    {
      id: 'hyperpop',
      label: 'Hyperpop',
      stops: ['#ff2a85', '#fffb00', '#00ffea'],
      glow: '#ff2a85',
      tint: 'rgba(255, 42, 133, 0.30)',
    },
    {
      id: 'ember',
      label: 'Ember',
      stops: ['#f59e0b', '#f43f5e', '#c026d3'],
      glow: '#fb7185',
      tint: 'rgba(140, 50, 40, 0.38)',
    },
    {
      id: 'mint',
      label: 'Mint',
      stops: ['#22d3ee', '#2dd4bf', '#a3e635'],
      glow: '#2dd4bf',
      tint: 'rgba(20, 92, 90, 0.38)',
    },
    {
      id: 'ice',
      label: 'Ice',
      stops: ['#93c5fd', '#60a5fa', '#818cf8'],
      glow: '#93c5fd',
      tint: 'rgba(36, 64, 128, 0.38)',
    },
    {
      id: 'sunset',
      label: 'Sunset',
      stops: ['#fbbf24', '#fb7185', '#8b5cf6'],
      glow: '#fb923c',
      tint: 'rgba(120, 60, 90, 0.38)',
    },
    {
      id: 'mono',
      label: 'Mono',
      stops: ['#f8fafc', '#cbd5e1', '#94a3b8'],
      glow: '#e2e8f0',
      tint: 'rgba(30, 34, 44, 0.40)',
    },
  ];

  /* ------------------------------------------------- generated accent theme */

  function hexToHsl(hex) {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const int = parseInt(full, 16);
    const r = ((int >> 16) & 255) / 255;
    const g = ((int >> 8) & 255) / 255;
    const b = (int & 255) / 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };

    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return { h: h * 360, s, l };
  }

  function hslToHex(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const sat = Math.min(1, Math.max(0, s));
    const light = Math.min(1, Math.max(0, l));

    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = light - c / 2;
    let rgb;
    if (hue < 60) rgb = [c, x, 0];
    else if (hue < 120) rgb = [x, c, 0];
    else if (hue < 180) rgb = [0, c, x];
    else if (hue < 240) rgb = [0, x, c];
    else if (hue < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];

    return (
      '#' +
      rgb
        .map((channel) => Math.round((channel + m) * 255).toString(16).padStart(2, '0'))
        .join('')
    );
  }

  /**
   * Build a full theme from a single colour. The gradient sweeps a little way
   * around the hue wheel in both directions, which reads as a designed palette
   * rather than three shades of the same swatch.
   */
  function accentTheme(accent) {
    const { h, s, l } = hexToHsl(accent || '#a855f7');
    const sat = Math.max(0.45, Math.min(0.95, s));
    const light = Math.max(0.42, Math.min(0.72, l));

    return {
      id: 'custom',
      label: 'Custom',
      stops: [
        hslToHex(h - 18, sat, light + 0.05),
        hslToHex(h, sat, light),
        hslToHex(h + 22, sat, light - 0.04),
      ],
      glow: hslToHex(h, Math.min(1, sat + 0.08), light + 0.08),
      tint: (() => {
        const deep = hslToHex(h, sat * 0.8, 0.26).replace('#', '');
        const int = parseInt(deep, 16);
        return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, 0.38)`;
      })(),
    };
  }

  function tintFor(hex) {
    const { h, s } = hexToHsl(hex);
    const deep = hslToHex(h, s * 0.8, 0.26).replace('#', '');
    const int = parseInt(deep, 16);
    return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, 0.38)`;
  }

  const HEX = /^#[0-9a-f]{6}$/i;

  /**
   * A theme from three colours picked by hand, used verbatim as the gradient.
   * Unlike accentTheme nothing is derived, so any clash is the user's choice.
   */
  function gradientTheme(colours) {
    const fallback = ['#22d3ee', '#a855f7', '#f43f5e'];
    const stops = [0, 1, 2].map((i) =>
      colours && HEX.test(colours[i]) ? colours[i].toLowerCase() : fallback[i],
    );
    return { id: 'custom', label: 'Custom', stops, glow: stops[1], tint: tintFor(stops[1]) };
  }

  /**
   * Three colours that belong together: a random hue, then two neighbours on
   * the wheel either side of it, at a saturation and lightness that glow well
   * on black.
   */
  function randomPalette() {
    const h = Math.random() * 360;
    const spread = 25 + Math.random() * 55;
    const sat = 0.7 + Math.random() * 0.25;
    return [
      hslToHex(h - spread, sat, 0.62),
      hslToHex(h, sat, 0.58),
      hslToHex(h + spread, sat, 0.55),
    ];
  }

  /** Layouts for the now-playing card, and how much room each one needs. */
  const TRACK_STYLES = [
    { id: 'compact', label: 'Compact', inset: 54 },
    { id: 'centered', label: 'Centred', inset: 96 },
    { id: 'cover', label: 'Cover', inset: 78 },
    { id: 'text', label: 'Text only', inset: 46 },
  ];

  /** Backdrops for the full-screen visualizer. See src/stage/backgrounds.js. */
  const STAGE_BACKGROUNDS = [
    {
      id: 'cover',
      label: 'Album art',
      hint: 'The cover, blurred past recognition, as the light in the room.',
    },
    {
      id: 'blackhole',
      label: 'Black hole',
      hint: 'Clouds of gas spiral into the cover, dragged harder on every beat.',
    },
  ];

  function trackStyleById(id) {
    return TRACK_STYLES.find((t) => t.id === id) || TRACK_STYLES[0];
  }

  function themeById(id, accent) {
    if (id === 'custom') return accentTheme(accent);
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }

  function styleById(id) {
    return STYLES.find((s) => s.id === id) || STYLES[0];
  }

  /** The screen saver's palette: its own choice, or whatever the widget uses. */
  function saverThemeFor(settings) {
    const choice = settings.saverTheme || 'follow';
    if (choice === 'follow') return themeById(settings.theme, settings.accent);
    if (choice === 'custom') return gradientTheme(settings.saverColors);
    return themeById(choice);
  }

  return {
    STYLES,
    SCENES,
    CLOCK_STYLES,
    CLOCK_FONTS,
    LYRICS_STYLES,
    lyricsSongKey,
    LYRICS_MOTIONS,
    ENV_MOODS,
    SPAN_PATTERNS,
    GLOW_STYLES,
    FLUID_MODES,
    ORB_MODES,
    VINYL_SPEEDS,
    VINYL_RECORDS,
    VINYL_SETUPS,
    VINYL_DECKS,
    VINYL_VIEWS,
    WATERFALL_STYLES,
    SCOPE_MODES,
    PARTICLE_MODES,
    TERRAIN_STYLES,
    METER_STYLES,
    SNOW_STYLES,
    INFO_STYLES,
    PLAYER_STYLES,
    MONITOR_LOOKS,
    TRAIL_STYLES,
    THEMES,
    TRACK_STYLES,
    STAGE_BACKGROUNDS,
    themeById,
    styleById,
    trackStyleById,
    accentTheme,
    gradientTheme,
    randomPalette,
    saverThemeFor,
  };
});
