'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const settings = require('./settings');
const win32 = require('./win32');
const { virtualOrigin, setChildBounds } = require('./geometry');

/**
 * Full-display windows: one per monitor, each told where it sits in the
 * whole desk so a page can draw its slice of one shared picture.
 *
 *   'desktop' windows live behind the desktop icons, as a moving wallpaper
 *             (Environments, Living wallpaper, Span).
 *   'overlay' windows float above everything and never take input
 *             (Screen glow).
 *
 * A 'desktop' set can be `transparent`: it draws over the wallpaper instead
 * of replacing it (Waves), and stays on top of the moving wallpapers. It can
 * also give a `frame(display)`: the part of each display its window covers,
 * in screen coordinates, when that is less than all of it. `reflow()` moves
 * the windows after whatever the frame depends on has changed.
 *
 * Desktop windows follow the widgets' rules: shown through Electron after
 * attaching (or rAF drops to 1fps), and paused while a window covers them.
 */

function createSceneSet({ key, page, title, mode, transparent = false, frame = null }) {
  let entries = [];
  let options = null;
  let coverTimer = null;
  let reattachTimer = null;
  let rebuildTimer = null;

  const enabled = () => !!settings.load()[key + 'Enabled'];

  function targetDisplays() {
    const all = screen.getAllDisplays();
    if (settings.load()[key + 'Displays'] === 'primary') return [screen.getPrimaryDisplay()];
    return all.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  }

  /** The whole desk, so a page can place its own display inside it. */
  function desk() {
    const displays = targetDisplays();
    const left = Math.min(...displays.map((d) => d.bounds.x));
    const top = Math.min(...displays.map((d) => d.bounds.y));
    const right = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width));
    const bottom = Math.max(...displays.map((d) => d.bounds.y + d.bounds.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** The part of a display a window of this set covers. */
  const rectFor = (display) => (frame ? frame(display) : display.bounds);

  function createFor(display, index, count) {
    const { workArea } = display;
    const rect = rectFor(display);
    // The page is told about its window, which is the whole display unless
    // the set has a frame.
    const bounds = frame ? rect : display.bounds;
    const whole = desk();
    const query = {
      index: String(index),
      display: String(display.id),
      count: String(count),
      x: String(bounds.x - whole.x),
      y: String(bounds.y - whole.y),
      w: String(bounds.width),
      h: String(bounds.height),
      // Where the display is on screen, for anything placed in screen pixels.
      sx: String(bounds.x),
      sy: String(bounds.y),
      deskW: String(whole.width),
      deskH: String(whole.height),
      // The taskbar, as a box inside this display: the part of it outside the work area.
      workX: String(workArea.x - bounds.x),
      workY: String(workArea.y - bounds.y),
      workW: String(workArea.width),
      workH: String(workArea.height),
    };

    const overlay = mode === 'overlay';
    const clear = overlay || transparent;
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      show: false,
      frame: false,
      transparent: clear,
      backgroundColor: clear ? '#00000000' : '#000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: !overlay,
      skipTaskbar: true,
      hasShadow: false,
      roundedCorners: false,
      enableLargerThanScreen: true,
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

    const entry = { win, hwnd: 0, parent: 0, display, rect, covered: false };
    win.setMenu(null);
    if (transparent && !overlay) {
      // A see-through window in the desktop has to be layered to be drawn over
      // the wallpaper, the way the widgets are (their setOpacity does it).
      win.setOpacity(1);
    }
    if (overlay) {
      win.setIgnoreMouseEvents(true);
      // Windows creates it no taller than the main screen's work area, which
      // cuts it short on a taller monitor (a vertical one, say). Sizing it
      // again gets the real height, once the pinned limits allow it.
      win.setMinimumSize(bounds.width, bounds.height);
      win.setMaximumSize(bounds.width, bounds.height);
      win.setBounds(bounds);
    }
    win.loadFile(path.join(__dirname, '..', page), { query });

    win.once('ready-to-show', () => {
      entry.hwnd = win32.toHwnd(win.getNativeWindowHandle());
      win32.makeToolWindow(entry.hwnd);
      win32.setNoActivate(entry.hwnd, true);
      if (overlay) {
        win.setAlwaysOnTop(true, 'screen-saver');
        win.showInactive();
        return;
      }
      attach(entry);
    });
    win.on('closed', () => {
      entries = entries.filter((other) => other !== entry);
    });

    if (options.dev) {
      win.webContents.on('console-message', (_e, _level, message, line, source) => {
        console.log(`[${key}:${index}] ${message}  (${source}:${line})`);
      });
    }
    return entry;
  }

  function attach(entry) {
    const { win, hwnd, display } = entry;
    if (win.isDestroyed()) return;
    entry.parent = win32.attachBehindIcons(hwnd);
    if (!entry.parent) {
      // Without a place behind the icons a full-screen window would cover
      // them and take every desktop click, so stay hidden instead.
      console.warn(`[${key}] no room behind the desktop icons; not showing`);
      return;
    }
    setChildBounds(win, hwnd, entry.rect);
    win.showInactive();
    // Showing can raise it in its parent's z-order, above the icons.
    win32.restackBehindIcons(hwnd);
    setChildBounds(win, hwnd, entry.rect);
  }

  /** Move each window to where its frame now is. */
  function reflow() {
    for (const entry of entries) {
      if (entry.win.isDestroyed()) continue;
      const rect = rectFor(entry.display);
      const same = rect.x === entry.rect.x && rect.y === entry.rect.y &&
        rect.width === entry.rect.width && rect.height === entry.rect.height;
      if (same) continue;
      entry.rect = rect;
      if (entry.hwnd && entry.parent) setChildBounds(entry.win, entry.hwnd, rect);
    }
  }

  /** Each window with the part of the screen it covers. */
  function layouts() {
    return entries.filter((entry) => !entry.win.isDestroyed()).map((entry) => ({ win: entry.win, rect: entry.rect }));
  }

  function create() {
    if (entries.length) return;
    const displays = targetDisplays();
    entries = displays.map((display, i) => createFor(display, i, displays.length));
    if (mode === 'desktop') watch();
  }

  /** Re-attach after Explorer restarts, and stop drawing while buried. */
  function watch() {
    if (!reattachTimer) {
      reattachTimer = setInterval(() => {
        for (const entry of entries) {
          if (!entry.hwnd || entry.win.isDestroyed()) continue;
          if (entry.parent && win32.getParent(entry.hwnd) === entry.parent) {
            // A moving wallpaper that started later sits above this one and
            // hides it; go back to just under the icons.
            if (transparent) win32.restackBehindIcons(entry.hwnd);
            continue;
          }
          attach(entry);
        }
      }, 4000);
    }
    if (!coverTimer && mode !== 'overlay') {
      coverTimer = setInterval(() => {
        const pause = settings.load().pauseWhenCovered;
        for (const entry of entries) {
          if (!entry.hwnd || entry.win.isDestroyed()) continue;
          const { workArea } = entry.display;
          const rect = {
            left: workArea.x,
            top: workArea.y,
            right: workArea.x + workArea.width,
            bottom: workArea.y + workArea.height,
          };
          const covered = pause && !!win32.isCovered(entry.hwnd, rect);
          if (covered === entry.covered) continue;
          entry.covered = covered;
          entry.win.webContents.send('widget:covered', covered);
        }
      }, 900);
    }
  }

  function destroy() {
    if (coverTimer) clearInterval(coverTimer);
    if (reattachTimer) clearInterval(reattachTimer);
    coverTimer = null;
    reattachTimer = null;
    const closing = entries;
    entries = [];
    for (const { win, hwnd, parent } of closing) {
      if (win.isDestroyed()) continue;
      options.release?.(win.webContents);
      if (hwnd && parent) win32.detachFromDesktop(hwnd);
      win.destroy();
    }
  }

  /** Monitors changed: start again from the new layout. */
  function rebuild() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      destroy();
      if (enabled()) create();
    }, 800);
  }

  function init(opts) {
    options = opts;
    if (enabled()) create();
    screen.on('display-added', () => entries.length && rebuild());
    screen.on('display-removed', () => entries.length && rebuild());
    screen.on('display-metrics-changed', () => entries.length && rebuild());
  }

  /** React to a settings change. */
  function sync(before, after) {
    if (!after[key + 'Enabled']) {
      destroy();
      return;
    }
    if (!entries.length) {
      create();
      return;
    }
    if (before[key + 'Displays'] !== after[key + 'Displays']) rebuild();
  }

  function windows() {
    return entries.map((entry) => entry.win).filter((win) => !win.isDestroyed());
  }

  /** The display a window of this set covers. */
  function displayOf(webContents) {
    return entries.find((entry) => !entry.win.isDestroyed() && entry.win.webContents === webContents)?.display || null;
  }

  return { init, sync, destroy, windows, desk, virtualOrigin, displayOf, reflow, layouts };
}

module.exports = { createSceneSet };
