'use strict';

const fs = require('fs');
const path = require('path');
const {
  app, BrowserWindow, ipcMain, screen, desktopCapturer,
  globalShortcut, shell, session, dialog, nativeImage, net, powerMonitor,
} = require('electron');

const settings = require('./settings');
const win32 = require('./win32');
const { buildTray, destroyTray, refreshTray, setAudioDevices } = require('./tray');
const loopback = require('./loopback');
const nowplaying = require('./nowplaying');
const artwork = require('./artwork');
const screensaver = require('./screensaver');
const clock = require('./clock-window');
const lyricsWindow = require('./lyrics-window');
const lyrics = require('./lyrics');
const updater = require('./updater');
const license = require('./license');
const { createSceneSet } = require('./scene-window');
const { createBoxWidget } = require('./box-widget');
const stats = require('./stats');
const weather = require('./weather');
const sysmon = require('./sysmon');
const gaming = require('./gaming');
const profiles = require('./profiles');
const { clampToDisplays, snapToEdges, setChildBounds } = require('./geometry');

// Full-screen pieces, one window per monitor. The first three are moving
// wallpapers behind the icons, and only one of those runs at a time.
const environments = createSceneSet({ key: 'env', page: 'env/index.html', title: 'Weyv Environment', mode: 'desktop' });
const livingWallpaper = createSceneSet({ key: 'wallpaper', page: 'wallpaper/index.html', title: 'Weyv Wallpaper', mode: 'desktop' });
const span = createSceneSet({ key: 'span', page: 'span/index.html', title: 'Weyv Span', mode: 'desktop' });
const screenGlow = createSceneSet({ key: 'glow', page: 'glow/index.html', title: 'Weyv Glow', mode: 'overlay' });
const backdrop = createSceneSet({ key: 'backdrop', page: 'backdrop/index.html', title: 'Weyv Backdrop', mode: 'desktop' });
const cursorTrail = createSceneSet({ key: 'trail', page: 'trail/index.html', title: 'Weyv Trail', mode: 'overlay' });
// Ribbons of light over the wallpaper (not instead of it). Its windows are
// strips, only as tall as the band of ribbons: a see-through window is
// redrawn whole, and a full screen of one costs more than everything else.
const waves = createSceneSet({
  key: 'waves', page: 'waves/index.html', title: 'Weyv Waves', mode: 'desktop', transparent: true, frame: wavesFrame,
});
const DESKTOP_SCENES = [
  ['envEnabled', environments], ['wallpaperEnabled', livingWallpaper], ['spanEnabled', span], ['backdropEnabled', backdrop],
];
const SCENE_SETS = [environments, livingWallpaper, span, screenGlow, backdrop, cursorTrail, waves];

const fluid = createBoxWidget({
  prefix: 'fluid',
  page: 'fluid/index.html',
  title: 'Weyv Fluid',
  min: { width: 180, height: 140 },
  max: { width: 4000, height: 3000 },
  place: (area, size) => ({ x: area.x + 64, y: area.y + area.height - size.height - 96 }),
});

// Visualizers in a box, all on one page (src/boxviz) told which one by ?kind=.
const boxVisualizers = [
  { kind: 'orb', title: 'Weyv Orb', place: (area, size) => ({ x: area.x + area.width - size.width - 80, y: area.y + area.height * 0.3 }) },
  { kind: 'vinyl', title: 'Weyv Vinyl', place: (area, size) => ({ x: area.x + area.width - size.width - 80, y: area.y + area.height - size.height - 96 }) },
  { kind: 'waterfall', title: 'Weyv Waterfall', place: (area, size) => ({ x: area.x + (area.width - size.width) / 2, y: area.y + area.height - size.height - 96 }) },
  { kind: 'scope', title: 'Weyv Scope', place: (area, size) => ({ x: area.x + 80, y: area.y + area.height * 0.3 }) },
  { kind: 'particles', title: 'Weyv Particles', place: (area, size) => ({ x: area.x + (area.width - size.width) / 2, y: area.y + area.height * 0.2 }) },
  { kind: 'terrain', title: 'Weyv Terrain', place: (area, size) => ({ x: area.x + (area.width - size.width) / 2, y: area.y + area.height - size.height - 96 }) },
  { kind: 'meters', title: 'Weyv Meters', place: (area, size) => ({ x: area.x + 80, y: area.y + area.height - size.height - 96 }) },
  { kind: 'snow', title: 'Weyv Snow', place: (area, size) => ({ x: area.x + 96, y: area.y + (area.height - size.height) / 2 }) },
].map(({ kind, title, place }) => createBoxWidget({
  prefix: kind,
  page: 'boxviz/index.html',
  query: { kind },
  title,
  min: { width: 160, height: 120 },
  max: { width: 4000, height: 3000 },
  place,
}));

// Information widgets, all on one page (src/info) told which by ?kind=.
const infoWidgets = [
  { kind: 'player', title: 'Weyv Now Playing', min: { width: 240, height: 90 }, place: (area, size) => ({ x: area.x + 64, y: area.y + area.height - size.height - 96 }) },
  { kind: 'stats', title: 'Weyv Stats', min: { width: 220, height: 160 }, place: (area, size) => ({ x: area.x + area.width - size.width - 80, y: area.y + 80 }) },
  { kind: 'calendar', title: 'Weyv Calendar', min: { width: 200, height: 200 }, place: (area, size) => ({ x: area.x + area.width - size.width - 80, y: area.y + area.height * 0.4 }) },
  { kind: 'weather', title: 'Weyv Weather', min: { width: 220, height: 120 }, place: (area, size) => ({ x: area.x + 80, y: area.y + 80 }) },
  { kind: 'monitor', title: 'Weyv System Monitor', min: { width: 200, height: 90 }, place: (area, size) => ({ x: area.x + 80, y: area.y + area.height * 0.4 }) },
].map(({ kind, title, min, place }) => createBoxWidget({
  prefix: kind,
  page: 'info/index.html',
  query: { kind },
  title,
  min,
  max: { width: 2400, height: 1600 },
  place,
}));

/** Every window that renders from the settings or reacts to effects. */
function featureWindows() {
  return [
    ...environments.windows(),
    ...livingWallpaper.windows(),
    ...span.windows(),
    ...screenGlow.windows(),
    ...backdrop.windows(),
    ...cursorTrail.windows(),
    ...waves.windows(),
    fluid.window(),
    ...boxVisualizers.map((box) => box.window()),
    ...infoWidgets.map((box) => box.window()),
  ].filter(Boolean);
}

let widget = null;
let dashboard = null;
let quitting = false;
let saverWindows = [];
let stageWindow = null;

// Launched by the .scr stub: show only the screen saver, no widget, no tray.
const SCREEN_SAVER_MODE = process.argv.includes('--screensaver');
const DEV = process.argv.includes('--dev');

// Renderers get their own argv, so dev-ness has to be handed to them.
const DEV_ARGS = DEV ? ['--pulse-dev'] : [];
let hwnd = 0;
let desktopParent = 0;
let reattachTimer = null;
let coverTimer = null;
let covered = false;
let drag = null;

// Transparent, GPU-composited windows behave better on Windows with this on.
// Optimized compositor and hardware switches for smooth CPU & GPU execution
app.commandLine.appendSwitch('enable-transparent-visuals');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('gpu-memory-buffer-compositor-resources');
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('high-dpi-support', '1');

/* ------------------------------------------------------------------ geometry */

/**
 * Resolve the configured size. Presets are fixed, 'banner' spans the display
 * the widget currently sits on, and 'custom' is whatever it was dragged to.
 */
function homeDisplay() {
  const config = settings.load();
  if (config.x === null || config.y === null) return screen.getPrimaryDisplay();
  return screen.getDisplayMatching({ x: config.x, y: config.y, width: 200, height: 120 });
}

function widgetSize() {
  const config = settings.load();

  if (config.size === 'custom') {
    return settings.clampSize(config.customWidth, config.customHeight);
  }

  if (config.size === 'banner') {
    const area = homeDisplay().workArea;
    return settings.clampSize(area.width, Math.round(Math.min(280, area.height * 0.26)));
  }

  return settings.dimensions(config.size);
}

/** First-run placement: inset from the top-right of the primary display. */
function defaultPosition(width, height) {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + area.width - width - 48),
    y: Math.round(area.y + 64),
  };
}

/**
 * Apply the stored position and size. While parented into the wallpaper layer
 * we position with raw Win32 in parent-relative coordinates, because Electron
 * still believes the window is top-level.
 */
function applyBounds() {
  if (!widget || widget.isDestroyed()) return;
  const config = settings.load();
  const { width, height } = widgetSize();

  if (config.x === null || config.y === null) {
    Object.assign(config, defaultPosition(width, height));
  }
  if (config.size === 'banner') {
    // A banner is meant to span its display, so pin it to that edge rather
    // than letting the generic clamp drag it toward a neighbouring monitor.
    const area = homeDisplay().workArea;
    config.x = area.x;
    config.y = Math.round(Math.min(Math.max(config.y, area.y), area.y + area.height - height));
  } else {
    const clamped = clampToDisplays(config.x, config.y, width, height);
    config.x = clamped.x;
    config.y = clamped.y;
  }

  if (desktopParent) {
    setChildBounds(widget, hwnd, { x: config.x, y: config.y, width, height });
  } else {
    widget.setBounds({ x: config.x, y: config.y, width, height });
  }
}

/* --------------------------------------------------------------- layer modes */

/**
 * `desktop` glues the widget to the wallpaper, `top` floats it above
 * everything, `normal` leaves it in the regular window stack.
 */
function applyLayer() {
  if (!widget || widget.isDestroyed()) return;
  const mode = settings.load().layer;

  if (reattachTimer) {
    clearInterval(reattachTimer);
    reattachTimer = null;
  }

  if (mode !== 'desktop' && desktopParent) {
    win32.detachFromDesktop(hwnd);
    desktopParent = 0;
  }

  if (mode === 'desktop') {
    widget.setAlwaysOnTop(false);
    desktopParent = win32.attachToDesktop(hwnd);
    if (!desktopParent) {
      // The shell is not cooperating (rare). Degrade to a bottom-most window so
      // the widget stays usable rather than failing outright.
      console.warn('[layer] wallpaper layer unavailable, falling back to bottom-most');
      win32.sendToBottom(hwnd);
    }
    win32.setNoActivate(hwnd, true);
    // Explorer restarts and wallpaper changes destroy WorkerW; re-attach.
    reattachTimer = setInterval(() => {
      if (!widget || widget.isDestroyed()) return;
      if (settings.load().layer !== 'desktop') return;
      if (desktopParent && win32.isOnDesktop(hwnd)) return;
      desktopParent = win32.attachToDesktop(hwnd);
      if (desktopParent) applyBounds();
    }, 4000);
  } else if (mode === 'top') {
    win32.setNoActivate(hwnd, true);
    widget.setAlwaysOnTop(true, 'screen-saver');
  } else {
    win32.setNoActivate(hwnd, false);
    widget.setAlwaysOnTop(false);
    win32.clearTopMost(hwnd);
  }

  win32.makeToolWindow(hwnd);
  win32.show(hwnd);
  applyBounds();
  if (process.argv.includes('--dev')) {
    console.log(`[layer] mode=${mode} hwnd=${hwnd} parent=${win32.getParent(hwnd)} target=${desktopParent}`);
  }
  refreshTray();
  broadcastSettings();
}

/** Bring the widget somewhere the user can definitely see it. */
function revealWidget() {
  if (!widget || widget.isDestroyed()) return;
  if (!widget.isVisible()) widget.showInactive();

  if (settings.load().layer === 'desktop') {
    // It cannot be raised above apps while it lives on the wallpaper, so hop to
    // the top-most layer briefly and let the user see where it sits.
    win32.detachFromDesktop(hwnd);
    desktopParent = 0;
    widget.setAlwaysOnTop(true, 'screen-saver');
    applyBounds();
    setTimeout(() => {
      if (widget && !widget.isDestroyed() && settings.load().layer === 'desktop') applyLayer();
    }, 2500);
  } else {
    win32.show(hwnd);
  }
}

/* ------------------------------------------------------------- idle savings */

/**
 * A widget on the wallpaper is hidden whenever anything is maximised over it,
 * which is most of the time. Rendering then costs a full core for pixels that
 * cannot be seen, so the renderer is told to stop until it is uncovered.
 */
function watchCoverage() {
  if (coverTimer) clearInterval(coverTimer);

  coverTimer = setInterval(() => {
    if (!widget || widget.isDestroyed() || !hwnd) return;

    const config = settings.load();
    const eligible = config.pauseWhenCovered && config.layer === 'desktop' && widget.isVisible();
    // isCovered reports the class name of whatever is on top, which is worth
    // seeing in the log when this misbehaves.
    const by = eligible ? win32.isCovered(hwnd, win32.windowRect(hwnd)) : false;
    const next = !!by;

    if (next === covered) return;
    covered = next;
    widget.webContents.send('widget:covered', covered);
    if (DEV) {
      console.log(covered ? '[cover] paused, hidden behind ' + by : '[cover] resumed, visible again');
    }
  }, 700);
}

/* -------------------------------------------------------------------- window */

function createWidget() {
  const config = settings.load();
  const { width, height } = widgetSize();

  widget = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    acceptFirstMouse: true,
    roundedCorners: false,
    title: 'Weyv',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: DEV_ARGS,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  widget.setMenu(null);
  widget.setOpacity(config.opacity);
  widget.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  widget.once('ready-to-show', () => {
    hwnd = win32.toHwnd(widget.getNativeWindowHandle());
    if (settings.load().visualizerEnabled !== false) widget.showInactive();
    applyLayer();
    watchCoverage();
  });

  widget.on('closed', () => {
    widget = null;
  });

  widget.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.argv.includes('--dev')) {
    // Mirror renderer logs into the terminal so `npm run dev` shows everything.
    widget.webContents.on('console-message', (_e, level, message, line, source) => {
      console.log(`[renderer] ${message}  (${source}:${line})`);
    });
    if (!process.argv.includes('--no-devtools')) {
      widget.webContents.openDevTools({ mode: 'detach' });
    }
  }
}

/* -------------------------------------------------------------- screen saver */

/**
 * Cover every display. Each monitor gets its own window so the visualizer fills
 * the screen it is on rather than being stretched across the whole desktop.
 */
function openScreenSaver() {
  if (saverWindows.length) return;

  for (const display of screen.getAllDisplays()) {
    const window = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      show: false,
      frame: false,
      fullscreen: true,
      skipTaskbar: true,
      backgroundColor: '#000000',
      title: 'Weyv Screen Saver',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
      additionalArguments: DEV_ARGS,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    window.setMenu(null);
    window.setAlwaysOnTop(true, 'screen-saver');
    window.loadFile(path.join(__dirname, '..', 'saver', 'index.html'));
    window.once('ready-to-show', () => {
      window.show();
      window.focus();
    });

    if (process.argv.includes('--dev')) {
      window.webContents.on('console-message', (_e, _l, message, line, source) => {
        console.log(`[saver] ${message}  (${source}:${line})`);
      });
    }

    saverWindows.push(window);
  }
}

/** Tear the saver down; in dedicated saver mode that ends the process too. */
function closeScreenSaver() {
  const windows = saverWindows;
  saverWindows = [];
  for (const window of windows) {
    if (!window.isDestroyed()) {
      loopback.close(window.webContents);
      nowplaying.unwatch(window.webContents);
      window.destroy();
    }
  }
  if (SCREEN_SAVER_MODE) app.quit();
}

/* ---------------------------------------------------------------- fullscreen */

/**
 * The visualizer full screen over the current track's cover art, with media
 * controls: a "now playing" layer for Spotify or whatever else is playing.
 *
 * Unlike the screen saver it is interactive and stays until closed (Esc, the
 * close button or Ctrl+Alt+F), and it opens on the display the cursor is on.
 */
function openStage() {
  if (stageWindow && !stageWindow.isDestroyed()) {
    stageWindow.show();
    stageWindow.focus();
    return;
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const window = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    show: false,
    frame: false,
    fullscreen: true,
    backgroundColor: '#000000',
    title: 'Weyv',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: DEV_ARGS,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  window.setMenu(null);
  window.loadFile(path.join(__dirname, '..', 'stage', 'index.html'));
  window.once('ready-to-show', () => {
    window.show();
    window.focus();
  });

  // Above the widgets (which can be always-on-top) while in use, but Alt-Tab
  // to another app and it steps back like any normal window.
  window.on('focus', () => window.setAlwaysOnTop(true, 'screen-saver'));
  window.on('blur', () => window.setAlwaysOnTop(false));
  window.on('closed', () => {
    if (stageWindow === window) stageWindow = null;
  });

  if (DEV) {
    window.webContents.on('console-message', (_e, _l, message, line, source) => {
      console.log(`[stage] ${message}  (${source}:${line})`);
    });
  }

  stageWindow = window;
}

function closeStage() {
  const window = stageWindow;
  stageWindow = null;
  if (window && !window.isDestroyed()) {
    loopback.close(window.webContents);
    nowplaying.unwatch(window.webContents);
    window.destroy();
  }
}

function toggleStage() {
  if (stageWindow && !stageWindow.isDestroyed()) closeStage();
  else openStage();
}

/* ---------------------------------------------------------------- dashboard */

function bringWindowToForeground(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.center();
  win.setAlwaysOnTop(true);
  win.focus();
  win.moveTop();
  try {
    const handle = win32.toHwnd(win.getNativeWindowHandle());
    win32.forceForeground(handle);
  } catch {}
  win.once('blur', () => {
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(false);
    }
  });
}

/**
 * The settings window is a normal app window: it can be closed and reopened
 * freely while the widget keeps running on the desktop behind it.
 */
function openDashboard() {
  if (dashboard && !dashboard.isDestroyed()) {
    bringWindowToForeground(dashboard);
    return dashboard;
  }

  const primary = screen.getPrimaryDisplay();
  const area = primary ? primary.workArea : { x: 0, y: 0, width: 1280, height: 800 };
  const width = Math.min(1020, area.width - 40);
  const height = Math.min(700, area.height - 40);

  dashboard = new BrowserWindow({
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    minWidth: Math.min(900, area.width),
    minHeight: Math.min(620, area.height),
    center: true,
    show: true,
    frame: false,
    resizable: true,
    backgroundColor: '#0a0a0f',
    roundedCorners: true,
    title: 'Weyv Ultra',
    alwaysOnTop: true,
    skipTaskbar: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: DEV_ARGS,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  dashboard.setMenu(null);
  dashboard.loadFile(path.join(__dirname, '..', 'dashboard', 'index.html'));
  bringWindowToForeground(dashboard);
  dashboard.once('ready-to-show', () => {
    bringWindowToForeground(dashboard);
  });

  // Hiding drops the audio subscription, so the renderer has to pick it back
  // up when the window returns.
  dashboard.on('show', () => dashboard.webContents.send('dashboard:visibility', true));

  // Closing the dashboard must never take the widget down with it.
  dashboard.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    loopback.close(dashboard.webContents);
    nowplaying.unwatch(dashboard.webContents);
    dashboard.webContents.send('dashboard:visibility', false);
    dashboard.hide();
  });

  dashboard.on('closed', () => {
    dashboard = null;
  });

  dashboard.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.argv.includes('--dev')) {
    dashboard.webContents.on('console-message', (_e, _level, message, line, source) => {
      console.log(`[dashboard] ${message}  (${source}:${line})`);
    });
  }

  return dashboard;
}

/** Open the dashboard, optionally straight onto one panel (e.g. 'clock'). */
function showDashboard(section) {
  const window = openDashboard();
  if (!section) return;
  // A freshly created dashboard is not listening yet; send once it loads.
  if (window.webContents.isLoading()) {
    window.webContents.once('did-finish-load', () => window.webContents.send('dashboard:navigate', section));
  } else {
    window.webContents.send('dashboard:navigate', section);
  }
}

/* ------------------------------------------------------------- audio capture */

/**
 * Routes getDisplayMedia() to WASAPI loopback so the visualizer reacts to
 * whatever the system is playing, with no window picker in the way.
 */
function installLoopbackHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          callback({ video: sources[0], audio: 'loopback' });
        })
        .catch((err) => {
          console.error('[audio] could not enumerate sources:', err.message);
          callback({});
        });
    },
    { useSystemPicker: false },
  );

  // The renderer only ever asks for loopback or the microphone; grant silently.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => {
    done(permission === 'media' || permission === 'audioCapture');
  });
}

/* ------------------------------------------------------------------ features */

/**
 * Screen glow follows the window in use, and steps aside for full-screen
 * apps. Polled, because Windows has no cheap
 * "foreground moved" event.
 */
let foregroundTimer = null;
let lastForeground = '';
let foregroundValue = { frame: null, fullscreen: false, displayId: 0 };

function watchForeground() {
  const config = settings.load();
  const needed = (config.glowEnabled && (config.glowWindow || !config.glowFullscreen));
  if (!needed) {
    if (foregroundTimer) clearInterval(foregroundTimer);
    foregroundTimer = null;
    lastForeground = '';
    return;
  }
  if (foregroundTimer) return;
  foregroundTimer = setInterval(() => {
    const raw = win32.foregroundFrame();
    // Win32 measures in physical pixels; the pages lay out in DIPs.
    const frame = raw ? { ...screen.screenToDipRect(null, raw), maximized: raw.maximized } : null;
    let fullscreen = false;
    let displayId = 0;
    if (frame) {
      const { bounds, id } = screen.getDisplayMatching(frame);
      displayId = id;
      fullscreen = frame.x <= bounds.x && frame.y <= bounds.y &&
        frame.x + frame.width >= bounds.x + bounds.width && frame.y + frame.height >= bounds.y + bounds.height;
    }
    const value = { frame, fullscreen, displayId };
    const signature = JSON.stringify(value);
    if (signature === lastForeground) return;
    lastForeground = signature;
    foregroundValue = value;
    for (const window of screenGlow.windows()) window.webContents.send('glow:focus', value);
  }, 120);
}

/**
 * The cursor trail can't see the mouse (its windows ignore it), so the
 * position is polled here and sent along, only while the trail is on.
 */
let cursorTimer = null;
let lastCursor = '';

function watchCursor() {
  if (!settings.load().trailEnabled) {
    if (cursorTimer) clearInterval(cursorTimer);
    cursorTimer = null;
    return;
  }
  if (cursorTimer) return;
  cursorTimer = setInterval(() => {
    const point = screen.getCursorScreenPoint();
    const signature = point.x + ',' + point.y;
    if (signature === lastCursor) return;
    lastCursor = signature;
    for (const window of cursorTrail.windows()) window.webContents.send('trail:cursor', point);
  }, 16);
}

/**
 * The strip of a display the Waves cover: the full width, centred on the
 * band's place up the main screen (so it lines up from one monitor to the
 * next), and a little taller than the band so a loud ribbon isn't cut off.
 * The band's height mirrors bandFor in src/waves/scene.js.
 */
function wavesFrame(display) {
  const config = settings.load();
  const { bounds } = display;
  const main = screen.getPrimaryDisplay().bounds;
  const band = Math.min(bounds.height * 0.7, 380 * (config.wavesSize ?? 1));
  const height = Math.min(bounds.height, Math.round(band * 1.15));
  const centre = main.y + main.height * (config.wavesY ?? 0.5);
  const y = Math.round(Math.min(Math.max(centre - height / 2, bounds.y), bounds.y + bounds.height - height));
  return { x: bounds.x, y, width: bounds.width, height };
}

/**
 * The ribbons fade out around any widget that sits over them, so the Waves
 * windows need to know where every widget is, including while one is being
 * dragged. Their boxes are read here, in screen coordinates, only while
 * Waves is on.
 */
let boxTimer = null;
let lastBoxes = '';
let boxValue = [];
const handles = new WeakMap();

function widgetBoxes() {
  const all = [
    [widget, 'visualizer'],
    [clock.window(), 'clock'],
    [lyricsWindow.window(), 'lyrics'],
    [fluid.window(), 'fluid'],
    ...boxVisualizers.map((box) => [box.window(), box.prefix]),
    ...infoWidgets.map((box) => [box.window(), box.prefix]),
  ];
  const boxes = [];
  for (const [win, kind] of all) {
    if (!win || win.isDestroyed() || !win.isVisible()) continue;
    if (!handles.has(win)) handles.set(win, win32.toHwnd(win.getNativeWindowHandle()));
    const rect = win32.windowRect(handles.get(win));
    if (!rect) continue;
    // Win32 measures in physical pixels; the pages lay out in DIPs.
    const box = screen.screenToDipRect(null, {
      x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top,
    });
    boxes.push({ kind, x: box.x, y: box.y, width: box.width, height: box.height });
  }
  return boxes;
}

/** What one Waves window needs: where it is, and the widgets. */
const wavesLayout = (rect) => ({ origin: { x: rect.x, y: rect.y }, boxes: boxValue });

function sendWavesLayout() {
  for (const { win, rect } of waves.layouts()) win.webContents.send('waves:layout', wavesLayout(rect));
}

function watchBoxes() {
  if (!settings.load().wavesEnabled) {
    if (boxTimer) clearInterval(boxTimer);
    boxTimer = null;
    lastBoxes = '';
    return;
  }
  if (boxTimer) return;
  let counter = 0;
  boxTimer = setInterval(() => {
    // When dragging, check every 40ms for high responsiveness. When idle, check every 200ms (every 5th tick) to save CPU.
    if (!drag && ++counter % 5 !== 0) return;
    const boxes = widgetBoxes();
    const signature = JSON.stringify(boxes);
    if (signature === lastBoxes) return;
    lastBoxes = signature;
    boxValue = boxes;
    sendWavesLayout();
  }, 40);
}

/** Send the stats to the stats widget, at most twice a second. */
let statsPending = null;
function statsChanged() {
  if (statsPending) return;
  statsPending = setTimeout(() => {
    statsPending = null;
    const value = stats.summary();
    for (const box of infoWidgets) {
      const window = box.window();
      if (window && box.prefix === 'stats') window.webContents.send('stats:changed', value);
    }
  }, 500);
}

function weatherChanged(value) {
  for (const window of [dashboard, infoWidgets.find((box) => box.prefix === 'weather').window()]) {
    if (window && !window.isDestroyed()) window.webContents.send('weather:changed', value);
  }
}

const weatherSettings = () => ({ place: settings.load().weatherPlace, units: settings.load().weatherUnits });

/** Each new reading goes to the System monitor widget. */
function monitorChanged(value) {
  const window = infoWidgets.find((box) => box.prefix === 'monitor').window();
  if (window) window.webContents.send('monitor:changed', value);
}

const WALLPAPER_DIR = () => path.join(app.getPath('userData'), 'wallpapers');
const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif' };

/** Copy the chosen picture into the app's own folder, so moving the original is harmless. */
async function pickWallpaper() {
  const parent = dashboard && !dashboard.isDestroyed() ? dashboard : undefined;
  const result = await dialog.showOpenDialog(parent, {
    title: 'Choose a wallpaper',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: Object.keys(IMAGE_TYPES).map((ext) => ext.slice(1)) }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const source = result.filePaths[0];
  const ext = path.extname(source).toLowerCase();
  if (!IMAGE_TYPES[ext]) return null;
  fs.mkdirSync(WALLPAPER_DIR(), { recursive: true });
  const target = path.join(WALLPAPER_DIR(), `wallpaper-${Date.now()}${ext}`);
  fs.copyFileSync(source, target);
  const previous = settings.load().wallpaperImage;
  patchSettings({ wallpaperImage: target });
  if (previous && previous !== target && path.dirname(previous) === WALLPAPER_DIR()) {
    fs.promises.unlink(previous).catch(() => {});
  }
  return target;
}

/**
 * The picture as a data URL: the pages' CSP only lets them load images that
 * way. With nothing chosen it is the user's current Windows wallpaper, which
 * Explorer keeps a copy of (with no extension, so sniff the type).
 */
function wallpaperImage(thumbnail) {
  let file = settings.load().wallpaperImage;
  if (!file || !fs.existsSync(file)) {
    file = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
    if (!fs.existsSync(file)) return null;
  }
  if (thumbnail) {
    const image = nativeImage.createFromBuffer(fs.readFileSync(file));
    // nativeImage reads JPEG and PNG only; anything else goes over whole.
    if (!image.isEmpty()) return image.resize({ width: 640, quality: 'good' }).toDataURL();
  }
  const data = fs.readFileSync(file);
  let type = IMAGE_TYPES[path.extname(file).toLowerCase()];
  if (!type) type = data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0x42 && data[1] === 0x4d ? 'image/bmp' : 'image/jpeg';
  return `data:${type};base64,${data.toString('base64')}`;
}

function registerFeatureIpc() {

  // Environments report the mood they settled on, for the dashboard to show.
  let mood = null;
  ipcMain.on('env:mood', (_e, value) => {
    mood = value;
    // The other monitors follow the first, so the whole desk is one world.
    for (const window of [dashboard, ...environments.windows()]) {
      if (window && !window.isDestroyed()) window.webContents.send('env:mood', value);
    }
  });
  ipcMain.handle('env:mood', () => mood);

  // One clock for every monitor: a beat heard by any span window starts the
  // same wave everywhere, stamped with the time it started.
  let lastSpanBeat = 0;
  let spanSeq = 0;
  ipcMain.on('span:beat', (_e, strength) => {
    const now = Date.now();
    if (now - lastSpanBeat < 150) return;
    lastSpanBeat = now;
    const pulse = { at: now, strength: Math.min(1, Math.max(0.2, strength || 0.6)), seq: ++spanSeq };
    for (const window of span.windows()) window.webContents.send('span:pulse', pulse);
  });

  // A window that has just opened asks, rather than wait for the focus to move.
  ipcMain.handle('glow:focus', () => foregroundValue);
  ipcMain.handle('waves:layout', (event) => {
    const mine = waves.layouts().find(({ win }) => win.webContents === event.sender);
    boxValue = widgetBoxes();
    return mine ? wavesLayout(mine.rect) : null;
  });

  ipcMain.handle('wallpaper:pick', () => pickWallpaper());
  ipcMain.handle('wallpaper:image', (_e, thumbnail) => wallpaperImage(!!thumbnail));

  ipcMain.handle('stats:get', () => stats.summary());
  ipcMain.handle('stats:reset', () => {
    stats.reset();
    return stats.summary();
  });
  ipcMain.handle('weather:search', (_e, name) => weather.search(name));
  ipcMain.handle('weather:get', (_e, force) => {
    const { place, units } = weatherSettings();
    return weather.forecast(place, units, !!force);
  });
  // Asking keeps the monitor running a few seconds, which is how the
  // dashboard's previews get readings while the widget itself is off.
  ipcMain.handle('monitor:get', () => sysmon.snapshot());
  ipcMain.handle('gaming:get', () => gaming.state());

  ipcMain.handle('profiles:save', (_e, name) => profiles.save(name));
  ipcMain.handle('profiles:apply', (_e, id) => profiles.apply(id));
  ipcMain.handle('profiles:update', (_e, id, changes) => profiles.update(id, changes));
  ipcMain.handle('profiles:delete', (_e, id) => profiles.remove(id));
  ipcMain.handle('profiles:apps', () => profiles.apps());

}

/* ----------------------------------------------------------------------- IPC */

/** Both windows render from the same settings, so both hear about changes. */
function broadcastSettings() {
  const value = settings.load();
  for (const window of [widget, dashboard, clock.window(), lyricsWindow.window(), stageWindow, ...saverWindows, ...featureWindows()]) {
    if (window && !window.isDestroyed()) window.webContents.send('settings:changed', value);
  }
}

function broadcastPower(onBattery) {
  for (const window of [widget, dashboard, clock.window(), lyricsWindow.window(), stageWindow, ...saverWindows, ...featureWindows()]) {
    if (window && !window.isDestroyed()) window.webContents.send('power:battery', onBattery);
  }
}

// Whether Pro was on last time we looked, so a trial running out mid-session is noticed.
let wasPro = null;

/** Turn Pro widgets off once a trial ends, while Weyv is running or at startup. */
function checkLicense() {
  const pro = license.isPro();
  if (wasPro && !pro) {
    patchSettings(license.lockedOff(settings.load()));
    licenseChanged();
  }
  wasPro = pro;
}

function licenseChanged() {
  wasPro = license.isPro();
  refreshTray();
  if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.send('license:changed', license.state());
}

/**
 * Widgets still being worked on, as [dashboard card id, the setting that
 * turns it on]. Run from source they are all there; an installed copy leaves
 * them out of the dashboard and the tray and never turns them on. Take a
 * widget off this list to release it.
 */
const UNRELEASED = [];

function patchSettings(patch) {
  // Pro widgets stay off without Pro, whether asked by the dashboard or the tray.
  patch = license.allow(patch);
  for (const [, key] of UNRELEASED) if (patch[key]) patch = { ...patch, [key]: false };
  // A copy: load() hands back the live object, which update() changes in place,
  // so comparing against it afterwards would always find nothing changed.
  const before = { ...settings.load() };
  const layerChanged = patch.layer !== undefined && patch.layer !== before.layer;
  const sizeChanged =
    (patch.size !== undefined && patch.size !== before.size) ||
    (patch.customWidth !== undefined && patch.customWidth !== before.customWidth) ||
    (patch.customHeight !== undefined && patch.customHeight !== before.customHeight);
  const opacityChanged = patch.opacity !== undefined && patch.opacity !== before.opacity;

  // Two moving wallpapers would fight over the same pixels; turning one on
  // turns the others off.
  for (const [key] of DESKTOP_SCENES) {
    if (patch[key] === true && !before[key]) {
      for (const [other] of DESKTOP_SCENES) if (other !== key) patch[other] = false;
    }
  }

  const next = settings.update(patch);

  if (opacityChanged && widget && !widget.isDestroyed()) widget.setOpacity(next.opacity);
  if (patch.visualizerEnabled !== undefined && patch.visualizerEnabled !== before.visualizerEnabled) {
    // Turned on from the Widgets page, it should also say where it is.
    if (next.visualizerEnabled) revealWidget();
    else if (widget && !widget.isDestroyed()) widget.hide();
  }
  if (patch.saverEnabled !== undefined && patch.saverEnabled !== before.saverEnabled) {
    if (next.saverEnabled) {
      const result = screensaver.enable(next.saverTimeout);
      // Remember what we displaced so disabling can put it back.
      if (result.ok && result.previous) settings.update({ saverPrevious: result.previous });
      if (!result.ok) settings.update({ saverEnabled: false });
    } else {
      screensaver.disable(before.saverPrevious);
      settings.update({ saverPrevious: null });
    }
  }
  if (patch.saverTimeout !== undefined && patch.saverTimeout !== before.saverTimeout) {
    screensaver.setTimeout(next.saverTimeout);
  }
  if (patch.launchAtLogin !== undefined && patch.launchAtLogin !== before.launchAtLogin) {
    app.setLoginItemSettings({ openAtLogin: next.launchAtLogin, path: process.execPath });
  }
  if (Object.keys(patch).some((key) => key.startsWith('clock'))) clock.sync(before, next);
  if (Object.keys(patch).some((key) => key.startsWith('lyrics'))) lyricsWindow.sync(before, next);
  const touched = (prefix) => Object.keys(patch).some((key) => key.startsWith(prefix));
  if (touched('env')) environments.sync(before, next);
  if (touched('wallpaper')) livingWallpaper.sync(before, next);
  if (touched('span')) span.sync(before, next);
  if (touched('glow')) {
    screenGlow.sync(before, next);
    watchForeground();
  }
  if (touched('fluid')) fluid.sync(before, next);
  for (const box of boxVisualizers) if (touched(box.prefix)) box.sync(before, next);
  for (const box of infoWidgets) if (touched(box.prefix)) box.sync(before, next);
  if (touched('backdrop')) backdrop.sync(before, next);
  if (touched('trail')) {
    cursorTrail.sync(before, next);
    watchCursor();
  }
  if (touched('waves')) {
    waves.sync(before, next);
    // The band moved or changed height: move the strips, and tell them.
    waves.reflow();
    sendWavesLayout();
    watchBoxes();
  }
  if (touched('stats')) stats.setActive(!!next.statsEnabled);
  if (touched('monitor')) sysmon.setActive(!!next.monitorEnabled);
  if (touched('pauseWhenGaming') || touched('performanceMode')) gaming.sync();
  if (touched('profile')) profiles.changed();
  if (touched('weather')) {
    weather.setActive(false);
    weather.setActive(!!next.weatherEnabled, weatherSettings);
  }
  if (layerChanged) {
    applyLayer();
    return next;
  }
  // A profile moves the visualizer as well as resizing it.
  const moved = (patch.x !== undefined && patch.x !== before.x) || (patch.y !== undefined && patch.y !== before.y);
  if (sizeChanged || moved) applyBounds();
  refreshTray();
  broadcastSettings();
  return next;
}

function registerIpc() {
  registerFeatureIpc();
  ipcMain.handle('settings:get', () => settings.load());
  ipcMain.handle('settings:set', (_e, patch) => patchSettings(patch || {}));

  ipcMain.on('widget:drag-start', (_e, point) => {
    if (settings.load().locked) return;
    const config = settings.load();
    const { width, height } = widgetSize();
    drag = {
      originX: config.x,
      originY: config.y,
      mouseX: point.x,
      mouseY: point.y,
      width,
      height,
    };
  });

  ipcMain.on('widget:drag-move', (_e, point) => {
    if (!drag) return;
    const moved = snapToEdges(
      drag.originX + (point.x - drag.mouseX),
      drag.originY + (point.y - drag.mouseY),
      drag.width,
      drag.height,
    );
    settings.update({ x: moved.x, y: moved.y });
    applyBounds();
  });

  ipcMain.on('widget:resize', (_e, size) => {
    const clamped = settings.clampSize(size.width, size.height);
    settings.update({ size: 'custom', customWidth: clamped.width, customHeight: clamped.height });
    applyBounds();
    broadcastSettings();
    refreshTray();
  });

  ipcMain.on('widget:drag-end', () => {
    drag = null;
    settings.saveNow();
  });

  ipcMain.on('widget:reveal', () => revealWidget());
  ipcMain.on('widget:hide', () => patchSettings({ visualizerEnabled: false }));
  ipcMain.on('widget:quit', () => app.quit());

  // Surfaced in the tray tooltip so the user can tell whether capture works.
  ipcMain.on('audio:status', (_e, status) => {
    if (process.argv.includes('--dev')) {
      console.log(`[audio] ${status.ok ? 'live' : 'failed'}: ${status.message}` +
        (status.failures && status.failures.length ? `  (tried: ${status.failures.join('; ')})` : ''));
    }
    refreshTray(status);
  });
  ipcMain.on('audio:devices', (_e, devices) => setAudioDevices(devices));

  // Kicks from the visualizer, passed on to the clock and the lyrics.
  let lastBeatAt = 0;
  ipcMain.on('audio:beat', (_e, strength) => {
    const now = Date.now();
    if (now - lastBeatAt < 120) return;
    lastBeatAt = now;
    const target = clock.window();
    if (target && settings.load().clockBeat) target.webContents.send('audio:beat', strength);
    const words = lyricsWindow.window();
    const config = settings.load();
    if (words && (config.lyricsBeat || (config.lyricsMotion || 'none') !== 'none')) {
      words.webContents.send('audio:beat', strength);
    }
  });

  ipcMain.handle('power:is-battery', () => {
    try {
      return powerMonitor.isOnBatteryPower();
    } catch {
      return false;
    }
  });

  ipcMain.handle('loopback:open', (event) => loopback.open(event.sender));
  ipcMain.handle('nowplaying:watch', (event) => nowplaying.watch(event.sender));
  ipcMain.on('nowplaying:unwatch', (event) => nowplaying.unwatch(event.sender));
  ipcMain.handle('nowplaying:timeline', () => nowplaying.getTimeline());
  ipcMain.handle('lyrics:lookup', (_e, track) => lyrics.lookup(track));
  ipcMain.on('dashboard:open', (_e, section) => showDashboard(section));
  ipcMain.on('saver:preview', () => openScreenSaver());
  ipcMain.on('saver:exit', () => closeScreenSaver());
  ipcMain.handle('saver:status', () => screensaver.status());
  ipcMain.on('stage:open', () => openStage());
  ipcMain.on('stage:exit', () => closeStage());
  ipcMain.on('media:command', (_e, name) => nowplaying.command(name));
  ipcMain.handle('artwork:lookup', (_e, track) => (settings.load().stageHiRes === false ? null : artwork.lookup(track)));
  ipcMain.on('dashboard:close', () => dashboard && !dashboard.isDestroyed() && dashboard.close());
  ipcMain.on('dashboard:minimize', () => dashboard && !dashboard.isDestroyed() && dashboard.minimize());

  ipcMain.handle('update:get', () => updater.getState());
  ipcMain.on('update:check', () => updater.check(true));
  ipcMain.on('update:install', () => updater.install());

  ipcMain.handle('license:get', () => license.state());
  ipcMain.handle('license:activate', (_e, key) => {
    const result = license.activate(key);
    if (result.ok) licenseChanged();
    return result;
  });
  ipcMain.handle('license:remove', () => {
    license.deactivate();
    // Copies bought before the free version are still Pro without the key.
    if (!license.isPro()) patchSettings(license.lockedOff(settings.load()));
    licenseChanged();
    return license.state();
  });
  ipcMain.on('license:buy', () => shell.openExternal(license.BUY_URL));
  ipcMain.handle('license:trial', async () => {
    const result = await license.startTrial(net.fetch);
    if (result.ok) licenseChanged();
    return result;
  });

  ipcMain.handle('app:info', () => ({
    resolvedSize: widgetSize(),
    maxSize: (() => {
      const displays = screen.getAllDisplays();
      return {
        width: Math.max(...displays.map((d) => d.workArea.width)),
        height: Math.max(...displays.map((d) => d.workArea.height)),
      };
    })(),
    version: app.getVersion(),
    unreleased: UNRELEASED.map(([id]) => id),
    displays: screen.getAllDisplays().length,
    hotkey: 'Ctrl+Alt+M',
    sizes: settings.SIZES,
    launchAtLogin: app.getLoginItemSettings().openAtLogin,
  }));

  ipcMain.handle('app:reset-position', () => {
    const { width, height } = widgetSize();
    const home = defaultPosition(width, height);
    settings.update(home);
    applyBounds();
    broadcastSettings();
    return home;
  });
  ipcMain.on('loopback:close', (event) => loopback.close(event.sender));
}

/* --------------------------------------------------------------- app startup */

/*
 * Screen-saver mode is its own process on purpose. Windows treats the .scr stub
 * exiting as the saver finishing, and the stub waits on whatever it launched —
 * so this must not hand off to an already-running instance and exit.
 */
if (SCREEN_SAVER_MODE) {
  app.whenReady().then(() => {
    app.setAppUserModelId('com.weyv.app');
    registerIpc();
    try {
      powerMonitor.on('on-battery', () => broadcastPower(true));
      powerMonitor.on('on-ac', () => broadcastPower(false));
    } catch {}
    openScreenSaver();
  });
} else if (!app.requestSingleInstanceLock()) {
  try {
    win32.allowSetForeground();
  } catch {}
  app.quit();
} else {
  app.on('second-instance', () => {
    openDashboard();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.weyv.app');
    installLoopbackHandler();
    registerIpc();
    try {
      powerMonitor.on('on-battery', () => broadcastPower(true));
      powerMonitor.on('on-ac', () => broadcastPower(false));
    } catch {}
    // Before any widget opens: a key that was removed (or settings copied from
    // a Pro install) must not bring Pro widgets back.
    license.migrate();
    if (!license.isPro()) settings.update(license.lockedOff(settings.load()));
    wasPro = license.isPro();
    setInterval(checkLicense, 10 * 60 * 1000);
    createWidget();
    const widgetOptions = {
      devArgs: DEV_ARGS,
      dev: DEV,
      changed: () => {
        broadcastSettings();
        refreshTray();
      },
    };
    clock.init(widgetOptions, ipcMain);
    lyricsWindow.init(widgetOptions, ipcMain);
    // Pages that subscribed to audio or now-playing must let go when closed.
    const featureOptions = {
      ...widgetOptions,
      release: (webContents) => {
        loopback.close(webContents);
        nowplaying.unwatch(webContents);
      },
    };
    for (const set of SCENE_SETS) set.init(featureOptions);
    fluid.init(featureOptions, ipcMain);
    for (const box of boxVisualizers) box.init(featureOptions, ipcMain);
    for (const box of infoWidgets) box.init(featureOptions, ipcMain);
    stats.init(statsChanged);
    stats.setActive(!!settings.load().statsEnabled);
    weather.init(weatherChanged);
    weather.setActive(!!settings.load().weatherEnabled, weatherSettings);
    sysmon.init(monitorChanged);
    sysmon.setActive(!!settings.load().monitorEnabled);
    profiles.init({ patch: patchSettings, isPro: license.isPro });
    gaming.sync();
    watchForeground();
    watchCursor();
    watchBoxes();
    buildTray({
      openDashboard: showDashboard,
      getSettings: () => settings.load(),
      setSettings: patchSettings,
      reveal: revealWidget,
      openStage,
      quit: () => app.quit(),
      getUpdate: updater.getState,
      installUpdate: updater.install,
      checkForUpdate: () => updater.check(true),
      isPro: license.isPro,
      buyPro: () => shell.openExternal(license.BUY_URL),
      applyProfile: profiles.apply,
      saveProfile: () => {
        profiles.save();
        showDashboard('profiles');
      },
    });
    updater.init({
      // The prompt sits on the dashboard when it is open, else on its own.
      parent: () => (dashboard && !dashboard.isDestroyed() && dashboard.isVisible() ? dashboard : null),
      changed: (state) => {
        refreshTray();
        if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.send('update:changed', state);
      },
    });

    openDashboard();

    // The screen saver page is hidden for now, so anyone who turned it on would
    // have no way back. Put their previous screen saver back instead.
    if (settings.load().saverEnabled) patchSettings({ saverEnabled: false });

    // Through the setting, so the Widgets page and the tray agree with it.
    globalShortcut.register('Control+Alt+M', () => {
      patchSettings({ visualizerEnabled: !settings.load().visualizerEnabled });
    });
    globalShortcut.register('Control+Alt+F', toggleStage);

    // Displays coming and going can leave the widget stranded off-screen.
    screen.on('display-metrics-changed', applyBounds);
    screen.on('display-removed', applyBounds);
    screen.on('display-added', applyBounds);
  });
}

// The tray keeps the app alive; closing the widget window should not exit.
app.on('window-all-closed', () => {});

app.on('before-quit', () => {
  quitting = true;
  loopback.stop();
  nowplaying.stop();
  settings.saveNow();
  if (reattachTimer) clearInterval(reattachTimer);
  if (coverTimer) clearInterval(coverTimer);
  globalShortcut.unregisterAll();
  destroyTray();
  if (hwnd && desktopParent) win32.detachFromDesktop(hwnd);
  clock.destroy();
  lyricsWindow.destroy();
  for (const set of SCENE_SETS) set.destroy();
  fluid.destroy();
  for (const box of boxVisualizers) box.destroy();
  for (const box of infoWidgets) box.destroy();
  if (foregroundTimer) clearInterval(foregroundTimer);
  if (cursorTimer) clearInterval(cursorTimer);
  stats.setActive(false);
  stats.flush();
  sysmon.stop();
  gaming.stop();
  profiles.stop();
  weather.setActive(false);
});
