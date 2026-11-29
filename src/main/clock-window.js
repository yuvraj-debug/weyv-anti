'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const settings = require('./settings');
const win32 = require('./win32');
const { clampToDisplays, snapToEdges, setChildBounds } = require('./geometry');

/**
 * The desktop clock: a second widget, independent of the visualizer.
 *
 * It is built the same way as the visualizer widget in main.js, on purpose:
 * the same window options, the same wallpaper-layer handling, and a box whose
 * position and size are stored and applied as they are. The user drags it and
 * resizes it from the corner grip; the page scales the clock to fill the box.
 */

let win = null;
let hwnd = 0;
let desktopParent = 0;
let reattachTimer = null;
let drag = null;
let options = null;

// Hard limits for a freely resized clock.
const MIN_WIDTH = 120;
const MIN_HEIGHT = 60;
const MAX_WIDTH = 4000;
const MAX_HEIGHT = 3000;

/* ------------------------------------------------------------------ geometry */

function clampSize(width, height) {
  return {
    width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))),
    height: Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height))),
  };
}

function clockSize() {
  const config = settings.load();
  return clampSize(config.clockWidth, config.clockHeight);
}

/** First run: top-left of the primary display, clear of the corner. */
function defaultPosition() {
  const area = screen.getPrimaryDisplay().workArea;
  return { clockX: area.x + 64, clockY: area.y + 56 };
}

function applyBounds() {
  if (!win || win.isDestroyed()) return;
  const config = settings.load();
  const { width, height } = clockSize();

  if (config.clockX === null || config.clockY === null) Object.assign(config, defaultPosition());
  const clamped = clampToDisplays(config.clockX, config.clockY, width, height);
  config.clockX = clamped.x;
  config.clockY = clamped.y;

  const rect = { x: config.clockX, y: config.clockY, width, height };
  if (desktopParent) setChildBounds(win, hwnd, rect);
  else win.setBounds(rect);
}

/* -------------------------------------------------------------------- layers */

function applyLayer() {
  if (!win || win.isDestroyed() || !hwnd) return;
  const mode = settings.load().clockLayer;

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
      if (!win || win.isDestroyed() || settings.load().clockLayer !== 'desktop') return;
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
  const { width, height } = clockSize();

  // The same window as the visualizer widget's (createWidget in main.js).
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
    title: 'Weyv Clock',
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
  // Not about opacity: this makes the window WS_EX_LAYERED, as the visualizer's
  // setOpacity call does for it. A non-layered child of the desktop's Progman
  // window never receives real mouse input on current Windows 11, so without
  // this the clock could not be hovered, clicked or dragged at all.
  win.setOpacity(1);
  win.loadFile(path.join(__dirname, '..', 'clock', 'index.html'));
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
      console.log(`[clock] ${message}  (${source}:${line})`);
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

  // Drag and resize: the visualizer's handlers in main.js, for the clock.
  ipcMain.on('clock:drag-start', (_e, point) => {
    const config = settings.load();
    if (config.clockLocked) return;
    const { width, height } = clockSize();
    drag = {
      originX: config.clockX,
      originY: config.clockY,
      mouseX: point.x,
      mouseY: point.y,
      width,
      height,
    };
  });

  ipcMain.on('clock:drag-move', (_e, point) => {
    if (!drag) return;
    const moved = snapToEdges(
      drag.originX + (point.x - drag.mouseX),
      drag.originY + (point.y - drag.mouseY),
      drag.width,
      drag.height,
    );
    settings.update({ clockX: moved.x, clockY: moved.y });
    applyBounds();
  });

  ipcMain.on('clock:drag-end', () => {
    drag = null;
    settings.saveNow();
  });

  ipcMain.on('clock:resize', (_e, size) => {
    if (settings.load().clockLocked) return;
    const clamped = clampSize(size.width, size.height);
    settings.update({ clockWidth: clamped.width, clockHeight: clamped.height });
    applyBounds();
    options.changed();
  });

  ipcMain.handle('clock:reset-position', () => {
    settings.update(defaultPosition());
    applyBounds();
    return true;
  });

  if (settings.load().clockEnabled) create();
}

/** React to a settings change. */
function sync(before, after) {
  if (!after.clockEnabled) {
    destroy();
    return;
  }
  if (!win || win.isDestroyed()) {
    create();
    return;
  }
  if (before.clockLayer !== after.clockLayer) applyLayer();
  else applyBounds();
}

function window() {
  return win && !win.isDestroyed() ? win : null;
}

module.exports = { init, sync, destroy, window };
