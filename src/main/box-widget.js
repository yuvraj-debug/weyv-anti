'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const settings = require('./settings');
const win32 = require('./win32');
const { clampToDisplays, snapToEdges, setChildBounds } = require('./geometry');

/**
 * A desktop widget in a box the user drags and resizes: lyrics-window.js
 * (itself a copy of clock-window.js) made reusable, so a new widget is a
 * settings prefix and a page. Settings follow the same names as the lyrics:
 * <prefix>Enabled, X, Y, Width, Height, Layer, Locked. `query` is added to
 * the page's URL, for pages shared by several widgets.
 *
 * IPC: <prefix>:drag-start / drag-move / drag-end, <prefix>:resize and
 * <prefix>:reset-position, the same messages the lyrics box uses.
 */
function createBoxWidget({ prefix, page, query, title, min, max, place }) {
  let win = null;
  let hwnd = 0;
  let desktopParent = 0;
  let reattachTimer = null;
  let drag = null;
  let options = null;

  const key = (name) => prefix + name;

  function clampSize(width, height) {
    return {
      width: Math.round(Math.min(max.width, Math.max(min.width, width))),
      height: Math.round(Math.min(max.height, Math.max(min.height, height))),
    };
  }

  function boxSize() {
    const config = settings.load();
    return clampSize(config[key('Width')], config[key('Height')]);
  }

  function defaultPosition() {
    const area = screen.getPrimaryDisplay().workArea;
    const { x, y } = place(area, boxSize());
    return { [key('X')]: Math.round(x), [key('Y')]: Math.round(y) };
  }

  function applyBounds() {
    if (!win || win.isDestroyed()) return;
    const config = settings.load();
    const { width, height } = boxSize();
    if (config[key('X')] === null || config[key('Y')] === null) Object.assign(config, defaultPosition());
    const clamped = clampToDisplays(config[key('X')], config[key('Y')], width, height);
    config[key('X')] = clamped.x;
    config[key('Y')] = clamped.y;
    const rect = { x: clamped.x, y: clamped.y, width, height };
    if (desktopParent) setChildBounds(win, hwnd, rect);
    else win.setBounds(rect);
  }

  function applyLayer() {
    if (!win || win.isDestroyed() || !hwnd) return;
    const mode = settings.load()[key('Layer')];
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
      reattachTimer = setInterval(() => {
        if (!win || win.isDestroyed() || settings.load()[key('Layer')] !== 'desktop') return;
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

  function create() {
    if (win && !win.isDestroyed()) return;
    const { width, height } = boxSize();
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
      title,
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
    // WS_EX_LAYERED: without it a child of the desktop gets no real mouse input.
    win.setOpacity(1);
    win.loadFile(path.join(__dirname, '..', page), query ? { query } : undefined);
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
        console.log(`[${prefix}] ${message}  (${source}:${line})`);
      });
    }
  }

  function destroy() {
    if (reattachTimer) clearInterval(reattachTimer);
    reattachTimer = null;
    if (!win || win.isDestroyed()) return;
    options.release?.(win.webContents);
    if (hwnd && desktopParent) win32.detachFromDesktop(hwnd);
    win.destroy();
    win = null;
  }

  function init(opts, ipcMain) {
    options = opts;

    ipcMain.on(`${prefix}:drag-start`, (_e, point) => {
      const config = settings.load();
      if (config[key('Locked')]) return;
      const { width, height } = boxSize();
      drag = { originX: config[key('X')], originY: config[key('Y')], mouseX: point.x, mouseY: point.y, width, height };
    });
    ipcMain.on(`${prefix}:drag-move`, (_e, point) => {
      if (!drag) return;
      const moved = snapToEdges(
        drag.originX + (point.x - drag.mouseX),
        drag.originY + (point.y - drag.mouseY),
        drag.width,
        drag.height,
      );
      settings.update({ [key('X')]: moved.x, [key('Y')]: moved.y });
      applyBounds();
    });
    ipcMain.on(`${prefix}:drag-end`, () => {
      drag = null;
      settings.saveNow();
    });
    ipcMain.on(`${prefix}:resize`, (_e, size) => {
      if (settings.load()[key('Locked')]) return;
      const clamped = clampSize(size.width, size.height);
      settings.update({ [key('Width')]: clamped.width, [key('Height')]: clamped.height });
      applyBounds();
      options.changed();
    });
    ipcMain.handle(`${prefix}:reset-position`, () => {
      settings.update(defaultPosition());
      applyBounds();
      return true;
    });

    if (settings.load()[key('Enabled')]) create();
  }

  function sync(before, after) {
    if (!after[key('Enabled')]) {
      destroy();
      return;
    }
    if (!win || win.isDestroyed()) {
      create();
      return;
    }
    if (before[key('Layer')] !== after[key('Layer')]) applyLayer();
    else applyBounds();
  }

  function window() {
    return win && !win.isDestroyed() ? win : null;
  }

  return { prefix, init, sync, destroy, window };
}

module.exports = { createBoxWidget };
