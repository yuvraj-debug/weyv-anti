'use strict';

(function () {
  /**
   * The running parts every newer Weyv page shares: the audio engine, the
   * ambient motion it falls back to when nothing plays, the frame-rate cap,
   * pausing while covered, and now playing with the cover's colours.
   * renderer.js and saver.js grew their own copies of this before it existed.
   *
   *   const live = WeyvLive.start({ canvas, draw(frame, live), ... });
   *
   * `frame` is the visualizers' frame (bands, peaks, wave, level, bass, mid,
   * treble, beat, time, theme), plus `step` (this frame's length in 60fps
   * frames), `live` (0 idle .. 1 music) and `beatAt` (when the last kick landed).
   */

  const { themeById, gradientTheme } = window.PulsePresets;
  const { AudioEngine, BAND_COUNT } = window.PulseAudio;
  const visualizers = window.PulseVisualizers;

  // Frames per second in Performance mode while a game is being played.
  const GAMING_RATE = 15;

  /** Numbers the main process put in this window's URL (see scene-window.js). */
  function params() {
    const query = new URLSearchParams(location.search);
    const out = {};
    for (const [key, value] of query) out[key] = Number(value);
    return out;
  }

  function start(options) {
    const { canvas, draw } = options;
    const ctx = canvas.getContext('2d', { alpha: !options.opaque, desynchronized: true });
    const engine = new AudioEngine();

    let settings = null;
    let paused = false;
    // While a game is being played: stop drawing, or draw slowly (main/gaming.js).
    let gaming = { pause: false, slow: false };
    let isOnBattery = false;
    let audioReady = false;

    function updateLivePower() {
      const isPowerSaving = isOnBattery || !!settings?.performanceMode;
      window.PulseVisualizers?.setLowPowerMode(isPowerSaving);
      resize();
    }

    window.pulse.isBattery?.().then((bat) => {
      isOnBattery = !!bat;
      updateLivePower();
    });

    window.pulse.onBattery?.((bat) => {
      isOnBattery = !!bat;
      updateLivePower();
    });

    window.pulse.onLoopbackStart?.((info) => {
      audioReady = true;
    });
    let restartToken = 0;
    let idleMix = 1;
    let nowPlaying = { playing: false };
    let artTheme = null;
    let artImage = null;
    let artSrc = '';
    let lastFrameAt = 0;
    let lastDrawAt = 0;
    const size = { width: 0, height: 0, dpr: 1 };

    const bands = new Float32Array(BAND_COUNT);
    const peaks = new Float32Array(BAND_COUNT);
    const wave = new Float32Array(256);
    const frame = {
      ctx, width: 0, height: 0, bands, peaks, wave,
      level: 0, bass: 0, mid: 0, treble: 0, beat: 0, time: 0,
      theme: themeById('nebula'), glow: true, density: 1,
      step: 1, live: 0, beatAt: 0,
    };

    function resize() {
      const isPowerSaving = isOnBattery || !!settings?.performanceMode;
      const maxLimit = isPowerSaving ? 1.5 : (options.maxDpr || 2);
      const dpr = Math.min(maxLimit, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      size.width = rect.width;
      size.height = rect.height;
      size.dpr = dpr;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      options.onResize?.(size);
    }
    new ResizeObserver(resize).observe(canvas);

    function shouldDraw(time) {
      if (paused || gaming.pause || !settings || !size.width) return false;
      let target = options.frameRate?.(settings) ?? (settings.frameRate > 0 ? settings.frameRate : 60);
      if (gaming.slow) target = Math.min(target, GAMING_RATE);
      const isPowerSaving = isOnBattery || !!settings?.performanceMode;
      const idleCap = isPowerSaving ? 16 : (options.idleRate || 24);
      const rate = idleMix > 0.85 ? Math.min(target, idleCap) : target;
      if (time - lastDrawAt < 1000 / rate - 1) return false;
      lastDrawAt = time;
      return true;
    }

    function render(time) {
      requestAnimationFrame(render);
      if (!shouldDraw(time)) return;
      const dt = lastFrameAt ? Math.min(100, Math.max(4, time - lastFrameAt)) : 16.667;
      lastFrameAt = time;
      frame.step = dt / 16.667;

      if (audioReady) engine.update();
      const idle = !audioReady || engine.silent;
      idleMix += ((idle ? 1 : 0) - idleMix) * (1 - Math.pow(1 - 0.045, frame.step));
      const live = 1 - idleMix;

      visualizers.fillAmbient(bands, peaks, wave, time);
      if (audioReady && live > 0) {
        for (let i = 0; i < BAND_COUNT; i++) {
          bands[i] = bands[i] * idleMix + engine.bands[i] * live;
          peaks[i] = peaks[i] * idleMix + engine.peaks[i] * live;
        }
        for (let i = 0; i < wave.length; i++) wave[i] = wave[i] * idleMix + engine.wave[i] * live;
      }
      frame.level = engine.level * live + 0.12 * idleMix;
      frame.bass = engine.bass * live + 0.1 * idleMix;
      frame.mid = engine.mid * live + 0.08 * idleMix;
      frame.treble = engine.treble * live + 0.06 * idleMix;
      frame.beat = engine.beat * live;
      frame.live = live;
      frame.beatAt = live > 0.5 ? engine.lastBeatAt : frame.beatAt;
      frame.time = time;
      frame.width = size.width;
      frame.height = size.height;
      frame.glow = settings.glow;
      frame.density = settings.density;

      draw(frame, api);
    }

    async function startAudio(source) {
      const token = ++restartToken;
      audioReady = false;
      const status = await engine.start(source);
      if (token !== restartToken) return;
      audioReady = status.ok;
      engine.setSensitivity(settings.sensitivity);
      engine.setSmoothing(settings.smoothing);
    }

    function applySettings(next) {
      const previous = settings;
      settings = next;
      updateLivePower();
      engine.setSensitivity(next.sensitivity);
      engine.setSmoothing(next.smoothing);
      options.onSettings?.(next, previous, api);
      if (!previous || previous.source !== next.source) startAudio(next.source);
    }

    /** Colours from the cover, worked out once per cover. */
    function applyNowPlaying(state) {
      nowPlaying = state || { playing: false };
      const art = nowPlaying.playing ? nowPlaying.art || '' : '';
      if (art !== artSrc) {
        artSrc = art;
        artTheme = null;
        artImage = null;
        if (art) {
          const image = new Image();
          image.onload = () => {
            if (artSrc !== art) return;
            artImage = image;
            artTheme = window.WeyvCoverPalette ? window.WeyvCoverPalette.fromImage(image) : null;
            options.onNowPlaying?.(nowPlaying, api);
          };
          image.src = art;
        }
      }
      options.onNowPlaying?.(nowPlaying, api);
    }

    /**
     * The colours for a widget-style colour setting:
     * 'widget' the visualizer's theme, 'art' the cover's (falling back to the
     * widget's), 'custom' the user's own stops.
     */
    function themeFor(mode, stops) {
      // Mood sync (Pro): the cover's colours win everywhere while a song has a cover.
      if (settings?.moodSync && artTheme) return artTheme;
      if (mode === 'custom' && stops && stops.length >= 2) return gradientTheme(stops);
      if (mode === 'art' && artTheme) return artTheme;
      // The visualizer set to Album colours: matching it means the cover's too.
      if (settings?.theme === 'art' && artTheme) return artTheme;
      return themeById(settings?.theme || 'nebula', settings?.accent);
    }

    const api = {
      ctx,
      frame,
      engine,
      size,
      params: params(),
      settings: () => settings,
      nowPlaying: () => nowPlaying,
      artImage: () => artImage,
      artTheme: () => artTheme,
      themeFor,
    };

    window.pulse.onSettingsChanged(applySettings);
    window.pulse.onCovered((value) => {
      paused = !!value;
    });
    window.pulse.onGaming((value) => {
      gaming = value || { pause: false, slow: false };
    });
    window.pulse.onNowPlaying(applyNowPlaying);
    window.pulse.getSettings().then(async (initial) => {
      applySettings(initial);
      resize();
      applyNowPlaying(await window.pulse.watchNowPlaying());
    });
    requestAnimationFrame(render);
    return api;
  }

  window.WeyvLive = { start, params };
})();
