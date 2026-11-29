'use strict';

/**
 * The dashboard side of the newer widgets: Environments, Living wallpaper,
 * Screen glow, Span, Fluid, and the box visualizers Orb, Vinyl and Waterfall
 * (drawn by src/boxviz/scenes.js), plus the lyrics' motion setting.
 *
 * Each adds a card to WIDGETS and binds its panel in index.html with
 * dashboard.js's own helpers, so it behaves exactly like the older widgets.
 * Loaded after dashboard.js; dashboard.js calls WeyvFeatures.apply on every
 * settings change, .frame on every drawn frame and .shown when a panel opens.
 */

(function () {
  const {
    ENV_MOODS, SPAN_PATTERNS, GLOW_STYLES, FLUID_MODES, LYRICS_MOTIONS, STYLES, SCENES,
    ORB_MODES, VINYL_SPEEDS, VINYL_RECORDS, VINYL_SETUPS, VINYL_DECKS, VINYL_VIEWS, WATERFALL_STYLES,
    SCOPE_MODES, PARTICLE_MODES, TERRAIN_STYLES, METER_STYLES, SNOW_STYLES,
    gradientTheme, randomPalette,
  } = window.PulsePresets;

  const pct = (v) => `${Math.round(v * 100)}%`;
  // The dashboard's settings, for painters that can also be handed a tile's own.
  const current = () => settings;
  // The box visualizers: one settings prefix, page id and scene kind each.
  const BOX_KINDS = ['orb', 'vinyl', 'waterfall', 'scope', 'particles', 'terrain', 'meters', 'snow'];
  const moodById = (id) => ENV_MOODS.find((mood) => mood.id === id);
  const placeLabel = (layer) => (layer === 'top' ? 'Always on top' : 'On the desktop');
  const screensLabel = (value) => (value === 'primary' ? 'Main screen' : 'Every screen');

  /* ------------------------------------------------------------ bindings */

  Object.assign(ranges, {
    lyricsMotionAmount: bindRange('lyricsMotionAmount', 'lyricsMotionAmount', pct),
    envIntensity: bindRange('envIntensity', 'envIntensity', pct),
    wallpaperBass: bindRange('wallpaperBass', 'wallpaperBass', pct),
    wallpaperDepth: bindRange('wallpaperDepth', 'wallpaperDepth', pct),
    wallpaperSparkle: bindRange('wallpaperSparkle', 'wallpaperSparkle', pct),
    glowIntensity: bindRange('glowIntensity', 'glowIntensity', pct),
    glowThickness: bindRange('glowThickness', 'glowThickness', pct),
    spanSpeed: bindRange('spanSpeed', 'spanSpeed', pct),
    fluidReact: bindRange('fluidReact', 'fluidReact', pct),
    fluidFade: bindRange('fluidFade', 'fluidFade', pct),
    fluidWidth: bindRange('fluidWidth', 'fluidWidth', (v) => v + ' px'),
    fluidHeight: bindRange('fluidHeight', 'fluidHeight', (v) => v + ' px'),
    orbReact: bindRange('orbReact', 'orbReact', pct),
    orbSpin: bindRange('orbSpin', 'orbSpin', pct),
    waterfallSpeed: bindRange('waterfallSpeed', 'waterfallSpeed', pct),
    scopePersist: bindRange('scopePersist', 'scopePersist', pct),
    particlesAmount: bindRange('particlesAmount', 'particlesAmount', pct),
    snowAmount: bindRange('snowAmount', 'snowAmount', pct),
    terrainSpeed: bindRange('terrainSpeed', 'terrainSpeed', pct),
  });
  for (const kind of BOX_KINDS) {
    ranges[`${kind}Width`] = bindRange(`${kind}Width`, `${kind}Width`, (v) => v + ' px');
    ranges[`${kind}Height`] = bindRange(`${kind}Height`, `${kind}Height`, (v) => v + ' px');
  }

  for (const key of [
    'envEnabled', 'envAdapt', 'wallpaperEnabled', 'wallpaperLight', 'glowEnabled', 'glowTaskbar',
    'glowWindow', 'glowFullscreen', 'spanEnabled', 'spanTrails', 'fluidEnabled', 'fluidMouse',
    'fluidLocked', 'orbEnabled', 'orbLocked', 'vinylEnabled', 'vinylLocked', 'vinylArm', 'vinylClick',
    'waterfallEnabled', 'waterfallLocked',
    ...['scope', 'particles', 'terrain', 'meters', 'snow'].flatMap((kind) => [`${kind}Enabled`, `${kind}Locked`]),
  ]) {
    toggles[key] = bindToggle(key, key);
  }

  const DISPLAYS = [{ id: 'all', label: 'Every screen' }, { id: 'primary', label: 'Main screen only' }];
  const COLOUR_MODES = [
    { id: 'widget', label: 'Match the visualizer' },
    { id: 'art', label: 'Album colours' },
    { id: 'custom', label: 'My own' },
  ];
  const SEGMENTS = {
    lyricsMotion: LYRICS_MOTIONS,
    envColors: [{ id: 'mood', label: 'From the mood' }, { id: 'art', label: 'Album colours' }, { id: 'widget', label: 'Match the visualizer' }],
    envDisplays: DISPLAYS,
    wallpaperSplit: [{ id: 'auto', label: 'Find the sky' }, { id: 'horizon', label: 'At the horizon' }, { id: 'none', label: 'One layer' }],
    wallpaperFit: [{ id: 'cover', label: 'Fill the screen' }, { id: 'contain', label: 'Show it all' }],
    wallpaperDisplays: DISPLAYS,
    glowEdges: [{ id: 'all', label: 'All edges' }, { id: 'bottom', label: 'Bottom' }, { id: 'sides', label: 'Sides' }, { id: 'none', label: 'No edges' }],
    glowColorMode: COLOUR_MODES,
    glowDisplays: DISPLAYS,
    spanDirection: [{ id: 'right', label: 'Left to right' }, { id: 'left', label: 'Right to left' }],
    spanColorMode: [{ id: 'widget', label: 'Match the visualizer' }, { id: 'art', label: 'Album colours' }, { id: 'rainbow', label: 'Rainbow' }],
    fluidColorMode: COLOUR_MODES,
    fluidLayer: [{ id: 'desktop', label: 'On the desktop' }, { id: 'top', label: 'Always on top' }],
    vinylSpeed: VINYL_SPEEDS,
  };
  for (const kind of BOX_KINDS) {
    SEGMENTS[`${kind}ColorMode`] = COLOUR_MODES;
    SEGMENTS[`${kind}Layer`] = SEGMENTS.fluidLayer;
  }
  for (const [key, entries] of Object.entries(SEGMENTS)) buildSegments($(key), entries, key);

  /* --------------------------------------------------------- style tiles */

  /*
   * A choice of look, shown the way the visualizer shows its styles: a row of
   * live tiles, each drawing the widget with only its own value swapped in.
   *
   *   pickTiles(key, entries, panelId, make, overridesFor, wide)
   *
   * `make(item, entry)` builds the preview inside item.stage and returns its
   * paint(f, step, time). item.settings is the current settings with the
   * tile's own choice on top, refreshed on every settings change.
   */
  const picks = [];
  const pickKeys = new Set();

  function pickTiles(key, entries, panelId, make, overridesFor, wide) {
    const host = $(key);
    host.className = wide ? 'styles styles--pick styles--wide' : 'styles styles--pick';
    host.textContent = '';
    pickKeys.add(key);
    for (const entry of entries) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.value = entry.id;
      const stage = document.createElement('div');
      stage.className = 'tile__stage';
      const name = document.createElement('span');
      name.className = 'tile__name';
      name.textContent = entry.label;
      tile.append(stage, name);
      if (entry.hint) {
        const hint = document.createElement('span');
        hint.className = 'tile__hint';
        hint.textContent = entry.hint;
        tile.append(hint);
      }
      tile.addEventListener('click', () => patch({ [key]: entry.id }));
      host.append(tile);
      const item = {
        key,
        value: entry.id,
        panel: $(panelId),
        stage,
        overrides: overridesFor ? overridesFor(entry.id) : { [key]: entry.id },
        settings: null,
      };
      item.paint = make(item, entry);
      picks.push(item);
    }
  }

  /** A canvas filling a tile's stage. */
  function tileCanvas(item) {
    const canvas = document.createElement('canvas');
    item.stage.append(canvas);
    return surface(canvas);
  }

  let pickTurn = 0;

  /** Tiles on the open page draw at half rate, and only while they are in view. */
  function paintPicks(f, step, time) {
    pickTurn = (pickTurn + 1) % 2;
    const bottom = window.innerHeight;
    let index = 0;
    for (const item of picks) {
      if (item.panel.hidden || !item.settings) continue;
      if (index++ % 2 !== pickTurn) continue;
      const box = item.stage.getBoundingClientRect();
      if (!box.width || box.bottom < 0 || box.top > bottom) continue;
      item.paint(f, step * 2, time);
    }
  }

  function bindPalette(prefix, count, modeKey) {
    const read = () => Array.from({ length: count }, (_, i) => $(`${prefix}Color${i}`).value);
    for (let i = 0; i < count; i++) {
      $(`${prefix}Color${i}`).addEventListener('input', () => patch({ [`${prefix}Colors`]: read(), [modeKey]: 'custom' }));
    }
    $(`${prefix}Surprise`).addEventListener('click', () => {
      const colours = randomPalette();
      patch({ [`${prefix}Colors`]: count === 2 ? [colours[0], colours[2]] : colours.slice(0, 3), [modeKey]: 'custom' });
    });
  }
  bindPalette('glow', 2, 'glowColorMode');
  bindPalette('fluid', 3, 'fluidColorMode');
  for (const kind of BOX_KINDS) bindPalette(kind, 3, `${kind}ColorMode`);

  $('wallpaperPick').addEventListener('click', () => window.pulse.pickWallpaper());
  $('wallpaperUseWindows').addEventListener('click', () => patch({ wallpaperImage: null }));
  $('wallpaperShowLayers').addEventListener('change', () => {
    wallpaperPreview.showLayers = $('wallpaperShowLayers').checked;
  });
  for (const kind of ['fluid', ...BOX_KINDS]) {
    $(`${kind}ResetPosition`).addEventListener('click', () => window.pulse.boxResetPosition(kind));
  }

  /* ---------------------------------------------------------------- mood */

  let mood = null;
  window.pulse.getMood().then((value) => {
    mood = value;
    describeMood();
  });
  window.pulse.onMood((value) => {
    mood = value;
    describeMood();
    describeWidgets(settings);
  });

  function describeMood() {
    if (!settings) return;
    const caption = $('envMood');
    if (!settings.envEnabled) caption.textContent = 'Preview — turn it on to put it on your desktop';
    else if (!mood) caption.textContent = 'Starting…';
    else caption.textContent = `${mood.auto ? 'Reading the music: ' : ''}${mood.label} — ${mood.hint.toLowerCase()}`;
  }

  /** The mood the previews show: what the desktop is doing, or what was chosen. */
  function shownMood() {
    if (settings.envScene !== 'auto') return moodById(settings.envScene) || ENV_MOODS[0];
    if (settings.envEnabled && mood) return moodById(mood.id) || ENV_MOODS[0];
    // Not running: walk through the worlds so the preview shows the range.
    return ENV_MOODS[Math.floor(performance.now() / 7000) % ENV_MOODS.length];
  }

  function moodTheme(m) {
    if (settings.envColors === 'widget') return theme;
    if (settings.envColors === 'art' && stageArtTheme) return stageArtTheme;
    return gradientTheme(m.stops);
  }

  /* ----------------------------------------------------- shared drawing */

  const rgbCache = new Map();
  function rgb(hex) {
    if (!rgbCache.has(hex)) {
      const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
      rgbCache.set(hex, [(v >> 16) & 255, (v >> 8) & 255, v & 255]);
    }
    return rgbCache.get(hex);
  }
  function mix(stops, t) {
    const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
    const i = Math.floor(x);
    const a = rgb(stops[i]);
    const b = rgb(stops[Math.min(stops.length - 1, i + 1)]);
    return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * (x - i)));
  }
  const rgba = (c, a) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

  function themeFor(mode, stops) {
    if (settings?.moodSync && stageArtTheme) return stageArtTheme;
    if (mode === 'custom' && stops?.length >= 2) return gradientTheme(stops);
    if (mode === 'art' && stageArtTheme) return stageArtTheme;
    return theme;
  }

  /** Draw a scene from the screen saver into a target. */
  function paintScene(target, f, id, sceneTheme) {
    if (!target.width) return;
    const keep = { ctx: f.ctx, width: f.width, height: f.height, theme: f.theme };
    f.ctx = target.ctx;
    f.width = target.width;
    f.height = target.height;
    f.theme = sceneTheme;
    window.PulseScenes[id](f);
    Object.assign(f, keep);
  }

  /** A pretend monitor: the screen with a window on it and a taskbar. */
  function mockScreen(ctx, x, y, w, h, withWindow) {
    ctx.fillStyle = '#10121a';
    ctx.fillRect(x, y, w, h);
    const wash = ctx.createLinearGradient(x, y, x + w, y + h);
    wash.addColorStop(0, '#1d1a33');
    wash.addColorStop(1, '#0d1b2a');
    ctx.fillStyle = wash;
    ctx.fillRect(x, y, w, h);
    if (withWindow) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(x + w * 0.22, y + h * 0.16, w * 0.5, h * 0.56);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.fillRect(x + w * 0.22, y + h * 0.16, w * 0.5, h * 0.06);
    }
    ctx.fillStyle = 'rgba(14, 14, 20, 0.92)';
    ctx.fillRect(x, y + h * 0.9, w, h * 0.1);
  }

  /* ---------------------------------------------------------- glow preview */

  function paintGlow(target, f, card, settings = current()) {
    const { ctx, width: w, height: h } = target;
    if (!w) return;
    ctx.clearRect(0, 0, w, h);
    const pad = card ? 14 : 20;
    const sx = pad;
    const sy = pad;
    const sw = w - pad * 2;
    const sh = h - pad * 2;
    mockScreen(ctx, sx, sy, sw, sh, settings.glowWindow);
    const stops = themeFor(settings.glowColorMode, settings.glowColors).stops;
    const intensity = Number(settings.glowIntensity) || 0.8;
    const reach = Math.min(sw, sh) * 0.09 * (Number(settings.glowThickness) || 1);
    const sides = {
      top: { x0: sx, y0: sy, x1: sx + sw, y1: sy, nx: 0, ny: 1 },
      bottom: { x0: sx, y0: sy + sh, x1: sx + sw, y1: sy + sh, nx: 0, ny: -1 },
      left: { x0: sx, y0: sy, x1: sx, y1: sy + sh, nx: 1, ny: 0 },
      right: { x0: sx + sw, y0: sy, x1: sx + sw, y1: sy + sh, nx: -1, ny: 0 },
    };
    const edges = {
      all: [sides.top, sides.bottom, sides.left, sides.right], bottom: [sides.bottom], sides: [sides.left, sides.right], none: [],
    }[settings.glowEdges] || [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    window.WeyvGlowStyles.draw(ctx, f, stops, edges, { style: settings.glowStyle, depth: reach, intensity, scale: 0.4 });
    if (settings.glowTaskbar) {
      const barY = sy + sh * 0.94;
      const count = 48;
      const bands = (f && f.bands) ? f.bands : (window.frame ? window.frame.bands : null);
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const folded = 1 - Math.abs(t * 2 - 1);
        const level = bands ? bands[Math.min(bands.length - 1, Math.floor(folded * bands.length * 0.8))] : 0;
        const bh = 2 + level * sh * (card ? 0.38 : 0.06) * intensity;
        ctx.fillStyle = rgba(mix(stops, t), Math.min(1, 0.4 + level * 0.6) * intensity);
        ctx.fillRect(sx + (sw / count) * i + 0.5, barY - bh, sw / count - 1, bh);
      }
    }
    ctx.restore();
    if (settings.glowWindow) {
      const bass = (f && f.bass !== undefined) ? f.bass : (window.frame ? window.frame.bass : 0);
      const beat = (f && f.beat !== undefined) ? f.beat : (window.frame ? window.frame.beat : 0);
      ctx.save();
      ctx.strokeStyle = rgba(mix(stops, 0.5), Math.min(1, (0.35 + bass * 0.6 + beat * 0.4) * intensity));
      ctx.lineWidth = 1.5 + beat * 2;
      ctx.strokeRect(sx + sw * 0.22, sy + sh * 0.16, sw * 0.5, sh * 0.56);
      ctx.restore();
    }
  }

  /* ---------------------------------------------------------- span preview */

  const spanState = { pulses: [], seq: 0, seenBeatAt: 0 };

  function paintSpan(target, f, card, settings = current()) {
    const { ctx, width: w, height: h } = target;
    if (!w) return;
    const now = performance.now();
    if (engine.lastBeatAt !== spanState.seenBeatAt) {
      spanState.seenBeatAt = engine.lastBeatAt;
      if (f.beat > 0.5) spanState.pulses.push({ at: now, seq: ++spanState.seq, strength: Math.min(1, 0.45 + f.bass) });
    }
    // Something to look at with nothing playing.
    const last = spanState.pulses[spanState.pulses.length - 1];
    if (!last || now - last.at > 1800) spanState.pulses.push({ at: now, seq: ++spanState.seq, strength: 0.7 });
    spanState.pulses = spanState.pulses.filter((p) => now - p.at < 4000);

    ctx.clearRect(0, 0, w, h);
    const count = Math.max(2, Math.min(3, info.displays || 3));
    const gap = card ? 6 : 10;
    const mw = (w - gap * (count + 1)) / count;
    const mh = Math.min(h - gap * 2, mw * 0.6);
    const top = (h - mh) / 2;
    const desk = count * mw + (count - 1) * gap;
    const stops = settings.spanColorMode === 'art' && stageArtTheme ? stageArtTheme.stops : theme.stops;
    const speed = Number(settings.spanSpeed) || 1;
    const colourOf = (p) => (settings.spanColorMode === 'rainbow' ? hslColour((p.seq * 47) % 360) : mix(stops, (p.seq % 7) / 6));

    for (let m = 0; m < count; m++) {
      const left = gap + m * (mw + gap);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, mw, mh);
      ctx.clip();
      ctx.fillStyle = '#05060a';
      ctx.fillRect(left, top, mw, mh);
      ctx.globalCompositeOperation = 'lighter';
      // Ribbons in desk space, so they line up across the bezels.
      for (let r = 0; r < 3; r++) {
        const band = f.bands[4 + r * 16] || 0;
        ctx.beginPath();
        for (let x = 0; x <= mw; x += 4) {
          const gx = m * (mw + gap) + x;
          const y = top + mh * (0.35 + r * 0.15) + Math.sin(gx * (6 / desk) + now * 0.0006 * speed * (r % 2 ? -1 : 1) + r) * mh * (0.06 + band * 0.12);
          if (x === 0) ctx.moveTo(left + x, y);
          else ctx.lineTo(left + x, y);
        }
        ctx.strokeStyle = rgba(mix(stops, r / 2), 0.25 + band * 0.5);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      for (const p of spanState.pulses) {
        const t = (now - p.at) / (1500 / speed);
        if (settings.spanPattern === 'center') {
          if (t > 1) continue;
          const radius = Math.hypot(desk, mh) * 0.6 * (1 - Math.pow(1 - t, 2.2));
          ctx.beginPath();
          ctx.arc(gap + desk / 2, top + mh / 2, radius, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(colourOf(p), (1 - t) * p.strength);
          ctx.lineWidth = 2 + 6 * (1 - t);
          ctx.stroke();
          continue;
        }
        let fx;
        if (settings.spanPattern === 'bounce') {
          if (t > 2) continue;
          const leg = t <= 1 ? t : 2 - t;
          fx = p.seq % 2 ? 1 - leg : leg;
        } else {
          if (t > 1) continue;
          fx = settings.spanDirection === 'left' ? 1 - t : t;
        }
        const x = gap + fx * desk;
        const life = settings.spanPattern === 'bounce' ? 1 - t / 2 : 1 - t;
        const g = ctx.createLinearGradient(x - 26, 0, x + 26, 0);
        const c = colourOf(p);
        g.addColorStop(0, rgba(c, 0));
        g.addColorStop(0.5, rgba(c, 0.9 * life * p.strength));
        g.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x - 26, top, 52, mh);
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, top + 0.5, mw - 1, mh - 1);
    }
  }

  function hslColour(h) {
    const s = 0.85;
    const l = 0.62;
    const a = s * Math.min(l, 1 - l);
    const k = (n) => (n + h / 30) % 12;
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return [f(0), f(8), f(4)];
  }

  /* ----------------------------------------------------- wallpaper preview */

  const wallpaperPreview = { image: null, layers: null, fg: null, key: '', showLayers: true, loading: 0 };
  const sparkle = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 32, 32);
    return c;
  })();

  async function loadWallpaperPreview() {
    const token = ++wallpaperPreview.loading;
    const url = await window.pulse.getWallpaperImage(true);
    if (token !== wallpaperPreview.loading) return;
    if (!url) {
      wallpaperPreview.image = null;
      $('wallpaperSource').textContent = 'No picture yet — choose one';
      return;
    }
    const image = new Image();
    image.onload = () => {
      if (token !== wallpaperPreview.loading) return;
      wallpaperPreview.image = image;
      splitWallpaperPreview();
    };
    image.src = url;
  }

  function splitWallpaperPreview() {
    const p = wallpaperPreview;
    if (!p.image) return;
    p.layers = window.WeyvLayers.split(p.image, settings.wallpaperSplit);
    const fg = document.createElement('canvas');
    fg.width = p.image.naturalWidth;
    fg.height = p.image.naturalHeight;
    const g = fg.getContext('2d');
    g.drawImage(p.image, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(p.layers.mask, 0, 0, fg.width, fg.height);
    p.fg = p.layers.layered ? fg : null;
    // The same cut, tinted, for "show the cut".
    const tint = document.createElement('canvas');
    tint.width = fg.width;
    tint.height = fg.height;
    const t = tint.getContext('2d');
    t.fillStyle = theme.glow;
    t.fillRect(0, 0, tint.width, tint.height);
    t.globalCompositeOperation = 'destination-in';
    t.drawImage(p.layers.mask, 0, 0, tint.width, tint.height);
    p.tint = p.layers.layered ? tint : null;
    const name = settings.wallpaperImage ? settings.wallpaperImage.split(/[\\/]/).pop().replace(/^wallpaper-\d+/, 'Your picture') : 'Your Windows wallpaper';
    const cut = p.layers.layered ? ` · ${Math.round(p.layers.coverage * 100)}% background, ${p.layers.sparkles.length} sparkles` : ' · one layer';
    $('wallpaperSource').textContent = name + cut;
  }

  function paintWallpaper(target, f, card) {
    const { ctx, width: w, height: h } = target;
    const p = wallpaperPreview;
    if (!w) return;
    ctx.clearRect(0, 0, w, h);
    if (!p.image) return;
    const iw = p.image.naturalWidth;
    const ih = p.image.naturalHeight;
    const scale = Math.max(w / iw, h / ih) * 1.05;
    const t = performance.now() / 1000;
    const depth = Number(settings.wallpaperDepth) || 0;
    const dx = Math.sin(t * 0.25) * 4 * depth;
    const dy = Math.sin(t * 0.37) * 2 * depth;
    const drawAt = (source, zoom, ax, ay, ox, oy) => {
      const dw = iw * scale * zoom;
      const dh = ih * scale * zoom;
      ctx.drawImage(source, (w - dw) * ax + ox, (h - dh) * ay + oy, dw, dh);
    };
    drawAt(p.image, 1, 0.5, 0.5, -dx, -dy);
    if (p.fg) {
      const swell = 1.01 + f.bass * 0.04 * (Number(settings.wallpaperBass) || 0) + f.beat * 0.015;
      drawAt(p.fg, swell, 0.5, 0.92, dx * 1.6, dy * 1.2);
      if (!card && p.showLayers && p.tint) {
        ctx.globalAlpha = 0.28;
        drawAt(p.tint, swell, 0.5, 0.92, dx * 1.6, dy * 1.2);
        ctx.globalAlpha = 1;
      }
    }
    const amount = Number(settings.wallpaperSparkle) || 0;
    if (amount && p.layers) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bw = iw * scale;
      const bh = ih * scale;
      const ox = (w - bw) / 2 - dx;
      const oy = (h - bh) / 2 - dy;
      for (const s of p.layers.sparkles) {
        const tw = 0.5 + 0.5 * Math.sin(t * 3 * s.rate + s.phase);
        const a = Math.min(1, Math.pow(tw, 3) * (0.3 + f.treble * 1.6) * amount);
        if (a < 0.04) continue;
        const r = (card ? 3 : 5) * s.size * (0.8 + tw);
        ctx.globalAlpha = a;
        ctx.drawImage(sparkle, ox + s.x * bw - r, oy + s.y * bh - r, r * 2, r * 2);
      }
      ctx.restore();
    }
    if (settings.wallpaperLight && p.layers && f.beat > 0.05) {
      const lx = w * p.layers.light.x;
      const ly = h * p.layers.light.y;
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, Math.hypot(w, h) * 0.4);
      g.addColorStop(0, `rgba(255, 255, 255, ${0.22 * f.beat})`);
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  /* -------------------------------------------------------- fluid preview */

  const fluidPanel = { scene: window.WeyvFluidScene.create(), target: surface($('fluidPreview')), last: null };
  const fluidCanvas = $('fluidPreview');
  fluidCanvas.addEventListener('pointermove', (event) => {
    const point = { x: event.offsetX, y: event.offsetY };
    if (fluidPanel.last) {
      fluidPanel.scene.stir(point.x, point.y, point.x - fluidPanel.last.x, point.y - fluidPanel.last.y, (event.buttons & 1) === 1);
    }
    fluidPanel.last = point;
  });
  fluidCanvas.addEventListener('pointerleave', () => {
    fluidPanel.last = null;
  });

  function paintFluid(scene, target, f, step, settings = current()) {
    if (!target.width) return;
    const keep = { width: f.width, height: f.height, ctx: f.ctx };
    f.width = target.width;
    f.height = target.height;
    f.ctx = target.ctx;
    f.step = step;
    f.live = audioReady && !engine.silent ? 1 : 0;
    f.beatAt = engine.lastBeatAt;
    scene.draw(target.ctx, f, settings, themeFor(settings.fluidColorMode, settings.fluidColors));
    Object.assign(f, keep);
  }

  /* ------------------------------------------------------ box visualizers */

  const boxPanels = Object.fromEntries(BOX_KINDS.map((kind) => [
    kind,
    { scene: window.WeyvBoxViz.create(kind), target: surface($(`${kind}Preview`)) },
  ]));

  /** Draw a box visualizer into a target, as its desktop widget would. */
  function paintBox(kind, scene, target, f, step, settings = current()) {
    if (!target.width) return;
    const keep = { width: f.width, height: f.height, ctx: f.ctx };
    f.width = target.width;
    f.height = target.height;
    f.ctx = target.ctx;
    f.step = step;
    f.live = audioReady && !engine.silent ? 1 : 0;
    f.beatAt = engine.lastBeatAt;
    f.track = nowPlaying;
    const colours = themeFor(settings[`${kind}ColorMode`], settings[`${kind}Colors`]);
    scene.draw(target.ctx, f, settings, colours, stageCover);
    Object.assign(f, keep);
  }

  /* ----------------------------------------------------------- the tiles */

  /** Tiles for one setting of a box visualizer, each with a scene of its own. */
  function boxTiles(kind, key, entries, overridesFor) {
    pickTiles(key, entries, kind, (item) => {
      const scene = window.WeyvBoxViz.create(kind);
      const target = tileCanvas(item);
      return (f, step) => paintBox(kind, scene, target, f, step, item.settings);
    }, overridesFor);
  }

  boxTiles('orb', 'orbMode', ORB_MODES);
  boxTiles('vinyl', 'vinylRecord', VINYL_RECORDS);
  // The setups and turntables are seen from above, whatever view is chosen.
  boxTiles('vinyl', 'vinylSetup', VINYL_SETUPS, (id) => ({ vinylSetup: id, vinylView: 'top' }));
  boxTiles('vinyl', 'vinylDeck', VINYL_DECKS, (id) => ({ vinylDeck: id, vinylSetup: 'deck', vinylView: 'top' }));
  boxTiles('vinyl', 'vinylView', VINYL_VIEWS);
  boxTiles('waterfall', 'waterfallStyle', WATERFALL_STYLES);
  boxTiles('scope', 'scopeMode', SCOPE_MODES);
  boxTiles('particles', 'particlesMode', PARTICLE_MODES);
  boxTiles('terrain', 'terrainStyle', TERRAIN_STYLES);
  boxTiles('meters', 'metersStyle', METER_STYLES);
  boxTiles('snow', 'snowStyle', SNOW_STYLES);

  pickTiles('fluidMode', FLUID_MODES, 'fluid', (item) => {
    const scene = window.WeyvFluidScene.create();
    const target = tileCanvas(item);
    return (f, step) => paintFluid(scene, target, f, step, item.settings);
  });

  pickTiles('glowStyle', GLOW_STYLES, 'glow', (item) => {
    const target = tileCanvas(item);
    return (f) => paintGlow(target, f, true, item.settings);
  }, null, true);

  pickTiles('spanPattern', SPAN_PATTERNS, 'span', (item) => {
    const target = tileCanvas(item);
    return (f) => paintSpan(target, f, true, item.settings);
  }, null, true);

  pickTiles('envScene', [{ id: 'auto', label: 'Automatic', hint: 'Reads each song and picks the world' }, ...ENV_MOODS], 'env', (item, entry) => {
    const target = tileCanvas(item);
    return (f) => {
      // Automatic walks through the worlds, since it could land on any of them.
      const m = entry.id === 'auto' ? ENV_MOODS[Math.floor(performance.now() / 4000) % ENV_MOODS.length] : entry;
      paintScene(target, f, m.scene, moodTheme(m));
    };
  });

  /* --------------------------------------------------------- panel targets */

  const panels = {
    env: surface($('envPreview')),
    wallpaper: surface($('wallpaperPreview')),
    glow: surface($('glowPreview')),
    span: surface($('spanPreview')),
  };

  /* ---------------------------------------------------------------- cards */

  function canvasCard(host) {
    const canvas = document.createElement('canvas');
    host.append(canvas);
    return surface(canvas);
  }

  const CARDS = [
    {
      id: 'env',
      pro: true,
      label: 'Environments',
      enabledKey: 'envEnabled',
      animated: true,
      mount(host) {
        this.target = canvasCard(host);
      },
      paint() {
        const m = shownMood();
        paintScene(this.target, frame, m.scene, moodTheme(m));
      },
      status(s) {
        if (!s.envEnabled) return { on: false, text: 'Not on the desktop' };
        if (s.envScene !== 'auto') return { on: true, text: `${moodById(s.envScene)?.label || ''} · ${screensLabel(s.envDisplays)}` };
        return { on: true, text: mood ? `Automatic · ${mood.label} right now` : 'Automatic' };
      },
    },
    {
      id: 'wallpaper',
      pro: true,
      label: 'Living wallpaper',
      enabledKey: 'wallpaperEnabled',
      switchTitle: 'Bring the wallpaper to life',
      animated: true,
      mount(host) {
        this.target = canvasCard(host);
      },
      paint() {
        paintWallpaper(this.target, frame, true);
      },
      status(s) {
        if (!s.wallpaperEnabled) return { on: false, text: 'Off' };
        return { on: true, text: `${s.wallpaperImage ? 'Your picture' : 'Windows wallpaper'} · ${screensLabel(s.wallpaperDisplays)}` };
      },
    },
    {
      id: 'glow',
      pro: true,
      label: 'Screen glow',
      enabledKey: 'glowEnabled',
      switchTitle: 'Turn on screen glow',
      animated: true,
      mount(host) {
        this.target = canvasCard(host);
      },
      paint() {
        paintGlow(this.target, frame, true);
      },
      status(s) {
        if (!s.glowEnabled) return { on: false, text: 'Off' };
        const parts = [s.glowEdges === 'none' ? null : GLOW_STYLES.find((g) => g.id === s.glowStyle)?.label, s.glowTaskbar ? 'taskbar' : null, s.glowWindow ? 'window' : null].filter(Boolean);
        return { on: true, text: parts.join(', ') || 'Nothing selected' };
      },
    },
    {
      id: 'span',
      pro: true,
      label: 'Span',
      enabledKey: 'spanEnabled',
      switchTitle: 'Span every screen',
      animated: true,
      mount(host) {
        this.target = canvasCard(host);
      },
      paint() {
        paintSpan(this.target, frame, true);
      },
      status(s) {
        if (!s.spanEnabled) return { on: false, text: 'Off' };
        return { on: true, text: `${SPAN_PATTERNS.find((p) => p.id === s.spanPattern)?.label} · ${info.displays || 1} screen${info.displays === 1 ? '' : 's'}` };
      },
    },
    {
      id: 'fluid',
      pro: true,
      label: 'Fluid',
      enabledKey: 'fluidEnabled',
      animated: true,
      mount(host) {
        this.scene = window.WeyvFluidScene.create();
        this.target = canvasCard(host);
      },
      paint() {
        paintFluid(this.scene, this.target, frame, 1);
      },
      status(s) {
        if (!s.fluidEnabled) return { on: false, text: 'Not on the desktop' };
        return { on: true, text: `${FLUID_MODES.find((m) => m.id === s.fluidMode)?.label} · ${placeLabel(s.fluidLayer)}` };
      },
    },
    ...[
      { kind: 'orb', label: 'Orb', switchTitle: 'Put the orb on the desktop', describe: (s) => ORB_MODES.find((m) => m.id === s.orbMode)?.label },
      { kind: 'vinyl', label: 'Vinyl', switchTitle: 'Put the record on the desktop', describe: (s) => `${VINYL_RECORDS.find((m) => m.id === s.vinylRecord)?.label || 'Black'} · ${VINYL_SPEEDS.find((m) => m.id === s.vinylSpeed)?.label} rpm` },
      { kind: 'waterfall', label: 'Waterfall', switchTitle: 'Put the waterfall on the desktop', describe: (s) => WATERFALL_STYLES.find((m) => m.id === s.waterfallStyle)?.label },
      { kind: 'scope', label: 'Scope', switchTitle: 'Put the scope on the desktop', describe: (s) => SCOPE_MODES.find((m) => m.id === s.scopeMode)?.label },
      { kind: 'particles', label: 'Particles', switchTitle: 'Put the particles on the desktop', describe: (s) => PARTICLE_MODES.find((m) => m.id === s.particlesMode)?.label },
      { kind: 'terrain', label: 'Terrain', switchTitle: 'Put the terrain on the desktop', describe: (s) => TERRAIN_STYLES.find((m) => m.id === s.terrainStyle)?.label },
      { kind: 'meters', label: 'Meters', switchTitle: 'Put the meters on the desktop', describe: (s) => METER_STYLES.find((m) => m.id === s.metersStyle)?.label },
      { kind: 'snow', label: 'Snow', switchTitle: 'Put the snow on the desktop', describe: (s) => SNOW_STYLES.find((m) => m.id === s.snowStyle)?.label },
    ].map(({ kind, label, switchTitle, describe }) => ({
      id: kind,
      pro: true,
      label,
      enabledKey: `${kind}Enabled`,
      switchTitle,
      animated: true,
      mount(host) {
        this.scene = window.WeyvBoxViz.create(kind);
        this.target = canvasCard(host);
      },
      paint() {
        paintBox(kind, this.scene, this.target, frame, fluidStep);
      },
      status(s) {
        if (!s[`${kind}Enabled`]) return { on: false, text: 'Not on the desktop' };
        return { on: true, text: `${describe(s)} · ${placeLabel(s[`${kind}Layer`])}` };
      },
    })),
  ];

  /* -------------------------------------------------------------- hooks */

  let fluidStep = 1;

  window.WeyvFeatures = {
    themeFor,
    pickTiles,
    tileCanvas,
    apply(next) {
      for (const key of Object.keys(SEGMENTS)) markActive($(key), next[key]);
      for (const key of pickKeys) markActive($(key), next[key]);
      for (const item of picks) item.settings = { ...next, ...item.overrides };
      $('lyricsMotionAmountRow').hidden = next.lyricsMotion === 'none';
      $('spanDirection').hidden = !['sweep', 'ribbons'].includes(next.spanPattern);
      $('vinylDeckRow').hidden = next.vinylSetup !== 'deck' || next.vinylView === 'wheel';
      $('vinylSetupRow').hidden = next.vinylView === 'wheel';
      for (const [prefix, count] of [['glow', 2], ['fluid', 3], ...BOX_KINDS.map((kind) => [kind, 3])]) {
        const colours = next[`${prefix}Colors`];
        $(`${prefix}Palette`).hidden = next[`${prefix}ColorMode`] !== 'custom';
        for (let i = 0; i < count; i++) $(`${prefix}Color${i}`).value = colours[i];
        $(`${prefix}PaletteBar`).style.background = `linear-gradient(90deg, ${colours.join(', ')})`;
      }
      const shown = info.displays || 1;
      $('spanMonitors').textContent = shown > 1
        ? `Your ${shown} screens become one picture behind the desktop icons. A wave that leaves one arrives on the next exactly on the beat, and rings from the middle cross the bezels intact.`
        : 'Your screens become one picture behind the desktop icons, with waves that travel from one to the next on the beat. Only one screen is connected right now, so it works like a single wide scene until you add another.';
      describeMood();
      const before = this.previous;
      this.previous = next;
      if (!before || before.wallpaperImage !== next.wallpaperImage) loadWallpaperPreview();
      else if (before.wallpaperSplit !== next.wallpaperSplit || before.theme !== next.theme) splitWallpaperPreview();
    },

    frame(f, step, time) {
      fluidStep = step;
      if (!$('env').hidden) {
        const m = shownMood();
        paintScene(panels.env, f, m.scene, moodTheme(m));
      }
      if (!$('wallpaper').hidden) paintWallpaper(panels.wallpaper, f, false);
      if (!$('glow').hidden) paintGlow(panels.glow, f, false);
      if (!$('span').hidden) paintSpan(panels.span, f, false);
      if (!$('fluid').hidden) paintFluid(fluidPanel.scene, fluidPanel.target, f, fluidStep);
      for (const kind of BOX_KINDS) {
        if (!$(kind).hidden) paintBox(kind, boxPanels[kind].scene, boxPanels[kind].target, f, fluidStep);
      }
      paintPicks(f, step, time);
    },

    shown(id) {
    },
  };

  // dashboard.js may already have built the grid and applied settings.
  WIDGETS.push(...CARDS);
  if ($('widgetGrid').children.length) buildWidgetGrid();
  applyLicense(license);
  if (settings) applySettings(settings);
})();
