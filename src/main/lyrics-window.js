'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const settings = require('./settings');
const win32 = require('./win32');
const { clampToDisplays, snapToEdges, setChildBounds } = require('./geometry');

/**
 * The lyrics widget: the words of whatever is playing, in time with it.
 *
 * A copy of the clock's window (clock-window.js), which is itself built like
 * the visualizer's: the same window options, the same wallpaper-layer
 * handling, and a box whose position and size are stored and applied as they
 * are. The user drags it and resizes it from the corner grip; the page sizes
 * the words to the box.
 */

let win = null;
let hwnd = 0;
let desktopParent = 0;
let reattachTimer = null;
let drag = null;
let options = null;

// Hard limits for a freely resized lyrics box.
const MIN_WIDTH = 200;
const MIN_HEIGHT = 80;
const MAX_WIDTH = 4000;
const MAX_HEIGHT = 3000;

/* ------------------------------------------------------------------ geometry */

function clampSize(width, height) {
  return {
    width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))),
    height: Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height))),
  };
}

function lyricsSize() {
  const config = settings.load();
  return clampSize(config.lyricsWidth, config.lyricsHeight);
}

/** First run: centred along the bottom of the primary display, like subtitles. */
function defaultPosition() {
  const area = screen.getPrimaryDisplay().workArea;
  const { width, height } = lyricsSize();
  return {
    lyricsX: Math.round(area.x + (area.width - width) / 2),
    lyricsY: Math.round(area.y + area.height - height - 72),
  };
}

function applyBounds() {
  if (!win || win.isDestroyed()) return;
  const config = settings.load();
  const { width, height } = lyricsSize();

  if (config.lyricsX === null || config.lyricsY === null) Object.assign(config, defaultPosition());
  const clamped = clampToDisplays(config.lyricsX, config.lyricsY, width, height);
  config.lyricsX = clamped.x;
  config.lyricsY = clamped.y;

  const rect = { x: config.lyricsX, y: config.lyricsY, width, height };
  if (desktopParent) setChildBounds(win, hwnd, rect);
  else win.setBounds(rect);
}

/* -------------------------------------------------------------------- layers */

function applyLayer() {
  if (!win || win.isDestroyed() || !hwnd) return;
  const mode = settings.load().lyricsLayer;

  if (reattachTimer) {
    clearInterval(reattachTimer);
    reattachTimer = null;
  }
  if (mode !== 'desktop' && desktopParent) {
    win32.detachFromDesktop(hwnd);
    desktopParent = 0;
  }

  if (mode === 'desktop') {
    win.setAlwaysOnTop(false);
    desktopParent = win32.attachToDesktop(hwnd);
    if (!desktopParent) win32.sendToBottom(hwnd);
    win32.setNoActivate(hwnd, true);
    // Explorer restarts and wallpaper changes destroy WorkerW; re-attach.
    reattachTimer = setInterval(() => {
      if (!win || win.isDestroyed() || settings.load().lyricsLayer !== 'desktop') return;
      if (desktopParent && win32.isOnDesktop(hwnd)) return;
      desktopParent = win32.attachToDesktop(hwnd);
      if (desktopParent) applyBounds();
    }, 4000);
  } else {
    win32.setNoActivate(hwnd, true);
    win.setAlwaysOnTop(true, 'screen-saver');
  }

  win32.makeToolWindow(hwnd);
  win32.show(hwnd);
  applyBounds();
}

/* ------------------------------------------------------------------- window */

function create() {
  if (win && !win.isDestroyed()) return;
  const { width, height } = lyricsSize();

  // The same window as the clock's and the visualizer's (createWidget in main.js).
  win = new BrowserWindow({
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
    title: 'Weyv Lyrics',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: options.devArgs,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  win.setMenu(null);
  // Not about opacity: it makes the window WS_EX_LAYERED, without which a child
  // of the desktop never gets real mouse input (see clock-window.js).
  win.setOpacity(1);
  win.loadFile(path.join(__dirname, '..', 'lyrics', 'index.html'));
  win.once('ready-to-show', () => {
    hwnd = win32.toHwnd(win.getNativeWindowHandle());
    win.showInactive();
    applyLayer();
  });
  win.on('closed', () => {
    win = null;
    hwnd = 0;
    desktopParent = 0;
  });

  if (options.dev) {
    win.webContents.on('console-message', (_e, _level, message, line, source) => {
      console.log(`[lyrics] ${message}  (${source}:${line})`);
    });
  }
}

function destroy() {
  if (reattachTimer) clearInterval(reattachTimer);
  reattachTimer = null;
  if (!win || win.isDestroyed()) return;
  if (hwnd && desktopParent) win32.detachFromDesktop(hwnd);
  win.destroy();
  win = null;
}

/* --------------------------------------------------------------------- API */

/**
 * Call once at startup. `opts` is { devArgs, dev, changed }, where `changed`
 * tells the rest of the app that settings moved (the dashboard sliders follow
 * a resize from the grip).
 */
function init(opts, ipcMain) {
  options = opts;

  // Drag and resize: the visualizer's handlers in main.js, for the lyrics box.
  ipcMain.on('lyrics:drag-start', (_e, point) => {
    const config = settings.load();
    if (config.lyricsLocked) return;
    const { width, height } = lyricsSize();
    drag = {
      originX: config.lyricsX,
      originY: config.lyricsY,
      mouseX: point.x,
      mouseY: point.y,
      width,
      height,
    };
  });

  ipcMain.on('lyrics:drag-move', (_e, point) => {
    if (!drag) return;
    const moved = snapToEdges(
      drag.originX + (point.x - drag.mouseX),
      drag.originY + (point.y - drag.mouseY),
      drag.width,
      drag.height,
    );
    settings.update({ lyricsX: moved.x, lyricsY: moved.y });
    applyBounds();
  });

  ipcMain.on('lyrics:drag-end', () => {
    drag = null;
    settings.saveNow();
  });

  ipcMain.on('lyrics:resize', (_e, size) => {
    if (settings.load().lyricsLocked) return;
    const clamped = clampSize(size.width, size.height);
    settings.update({ lyricsWidth: clamped.width, lyricsHeight: clamped.height });
    applyBounds();
    options.changed();
  });

  ipcMain.handle('lyrics:reset-position', () => {
    settings.update(defaultPosition());
    applyBounds();
    return true;
  });

  if (settings.load().lyricsEnabled) create();
}

/** React to a settings change. */
function sync(before, after) {
  if (!after.lyricsEnabled) {
    destroy();
    return;
  }
  if (!win || win.isDestroyed()) {
    create();
    return;
  }
  if (before.lyricsLayer !== after.lyricsLayer) applyLayer();
  else applyBounds();
}

function window() {
  return win && !win.isDestroyed() ? win : null;
}

module.exports = { init, sync, destroy, window };
