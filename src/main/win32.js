'use strict';

/**
 * Thin Win32 layer (via koffi) used to make an Electron window behave like a
 * real desktop widget instead of a floating app window.
 *
 * The "desktop" mode uses the WorkerW technique: Explorer draws the wallpaper
 * into a window of class WorkerW that lives underneath the desktop icons.
 * Re-parenting our window there makes it part of the desktop itself, so it
 * stays behind every app, never shows in Alt-Tab, and survives Win+D.
 */

const koffi = require('koffi');

const user32 = koffi.load('user32.dll');

const FindWindowW = user32.func('__stdcall', 'FindWindowW', 'intptr_t', ['str16', 'str16']);
const FindWindowExW = user32.func('__stdcall', 'FindWindowExW', 'intptr_t', ['intptr_t', 'intptr_t', 'str16', 'str16']);
const SendMessageTimeoutW = user32.func('__stdcall', 'SendMessageTimeoutW', 'intptr_t', ['intptr_t', 'uint', 'uintptr_t', 'intptr_t', 'uint', 'uint', 'void *']);
const SetParent = user32.func('__stdcall', 'SetParent', 'intptr_t', ['intptr_t', 'intptr_t']);
const GetAncestor = user32.func('__stdcall', 'GetAncestor', 'intptr_t', ['intptr_t', 'uint']);
const GetDesktopWindow = user32.func('__stdcall', 'GetDesktopWindow', 'intptr_t', []);
const SetWindowPos = user32.func('__stdcall', 'SetWindowPos', 'bool', ['intptr_t', 'intptr_t', 'int', 'int', 'int', 'int', 'uint']);
const GetWindowLongPtrW = user32.func('__stdcall', 'GetWindowLongPtrW', 'intptr_t', ['intptr_t', 'int']);
const SetWindowLongPtrW = user32.func('__stdcall', 'SetWindowLongPtrW', 'intptr_t', ['intptr_t', 'int', 'intptr_t']);
const IsWindow = user32.func('__stdcall', 'IsWindow', 'bool', ['intptr_t']);
const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'bool', ['void *', 'intptr_t']);

const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(intptr_t hwnd, intptr_t lparam)');

const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', ['intptr_t', koffi.out(koffi.pointer(RECT))]);
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'bool', ['intptr_t']);
const IsIconic = user32.func('__stdcall', 'IsIconic', 'bool', ['intptr_t']);
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int', ['intptr_t', koffi.out(koffi.pointer('char16_t')), 'int']);
const SetForegroundWindow = user32.func('__stdcall', 'SetForegroundWindow', 'bool', ['intptr_t']);
const BringWindowToTop = user32.func('__stdcall', 'BringWindowToTop', 'bool', ['intptr_t']);
const ShowWindow = user32.func('__stdcall', 'ShowWindow', 'bool', ['intptr_t', 'int']);
const SwitchToThisWindow = user32.func('__stdcall', 'SwitchToThisWindow', 'void', ['intptr_t', 'bool']);
const AllowSetForegroundWindow = user32.func('__stdcall', 'AllowSetForegroundWindow', 'bool', ['uint']);
const ASFW_ANY = 0xFFFFFFFF;

const dwmapi = koffi.load('dwmapi.dll');
const DwmGetWindowAttribute = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int', ['intptr_t', 'uint', koffi.out(koffi.pointer('int')), 'uint']);
const DwmGetWindowRect = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int', ['intptr_t', 'uint', koffi.out(koffi.pointer(RECT)), 'uint']);
const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'intptr_t', []);
const IsZoomed = user32.func('__stdcall', 'IsZoomed', 'bool', ['intptr_t']);

// The visible frame, without the invisible resize borders Windows 10+ adds.
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;

// Hidden UWP windows stay 'visible' to the old API but are cloaked by DWM,
// and there are usually several of them covering the whole screen.
const DWMWA_CLOAKED = 14;

// The desktop shell itself is a full-screen visible window. Counting it as
// something that covers the widget would mean the widget is always hidden.
const SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'SHELLDLL_DefView', 'Button']);

const classBuffer = Buffer.alloc(512);

function classNameOf(hwnd) {
  const length = GetClassNameW(hwnd, classBuffer, 255);
  if (length <= 0) return '';
  return classBuffer.toString('ucs2', 0, length * 2);
}

// Z-order sentinels for SetWindowPos.
const HWND_TOP = 0;
const HWND_BOTTOM = 1;
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;

const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const SWP_NOZORDER = 0x0004;

const GA_PARENT = 1;

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const WS_EX_NOACTIVATE = 0x08000000;
const WS_EX_TRANSPARENT = 0x00000020;

// Undocumented message that asks Progman to spawn the wallpaper WorkerW.
const WM_SPAWN_WORKER = 0x052c;
const SMTO_NORMAL = 0x0000;

/** Extract the HWND (as a Number) from Electron's native handle Buffer. */
function toHwnd(buffer) {
  if (typeof buffer === 'number') return buffer;
  const value = buffer.length === 8 ? buffer.readBigUInt64LE(0) : BigInt(buffer.readUInt32LE(0));
  return Number(value);
}

/**
 * Locate the WorkerW that sits behind the desktop icons. Returns 0 when the
 * shell is in a state where no such window exists (e.g. Explorer restarting).
 */
function findWallpaperWorkerW() {
  const progman = FindWindowW('Progman', null);
  if (!progman) return 0;

  // Nudges Explorer into creating the split WorkerW/SHELLDLL_DefView layout.
  SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0, 0, SMTO_NORMAL, 1000, null);

  let worker = 0;
  const callback = koffi.register((hwnd) => {
    const defView = FindWindowExW(hwnd, 0, 'SHELLDLL_DefView', null);
    if (defView) {
      // The wallpaper layer is the WorkerW that immediately follows the window
      // hosting SHELLDLL_DefView in the shell's own z-order.
      worker = FindWindowExW(0, hwnd, 'WorkerW', null);
      return false;
    }
    return true;
  }, koffi.pointer(EnumWindowsProc));

  try {
    EnumWindows(callback, 0);
  } finally {
    koffi.unregister(callback);
  }

  return worker || progman;
}

/**
 * The window's real parent, or 0 when it is a plain top-level window.
 *
 * GetParent() is the wrong call here: our window is re-parented without
 * WS_CHILD, so GetParent() returns its *owner* (nothing) and reports "not
 * attached" even when the re-parent succeeded. GetAncestor(GA_PARENT) reports
 * the actual parent, and yields the desktop window when there is none.
 */
function getParent(hwnd) {
  const parent = GetAncestor(hwnd, GA_PARENT);
  return parent === GetDesktopWindow() ? 0 : parent;
}

/**
 * The window that hosts the desktop icons (SHELLDLL_DefView), or 0.
 *
 * Windows 11 24H2 keeps the icons inside Progman. Windows 10 and earlier
 * Windows 11 move them into a top-level WorkerW once the wallpaper WorkerW
 * has been spawned, and leave them in Progman until then.
 */
function findIconHost() {
  const progman = FindWindowW('Progman', null);
  if (progman && FindWindowExW(progman, 0, 'SHELLDLL_DefView', null)) return progman;
  let worker = 0;
  while ((worker = FindWindowExW(0, worker, 'WorkerW', null))) {
    if (FindWindowExW(worker, 0, 'SHELLDLL_DefView', null)) return worker;
  }
  return 0;
}

/**
 * Where a widget the user can click belongs: beside the icons, in the window
 * that hosts them. The wallpaper WorkerW is the wrong place on Windows 10 and
 * pre-24H2 Windows 11, where it lies *under* the full-screen icon view: a
 * widget there is drawn, but the icon view takes every click meant for it.
 * Falls back to the wallpaper layer when the icons can't be found.
 */
function desktopHost() {
  return findIconHost() || findWallpaperWorkerW();
}

/**
 * Parent `hwnd` into the desktop, above the icons so it gets the mouse.
 * Returns the new parent, or 0.
 */
function attachToDesktop(hwnd) {
  const progman = FindWindowW('Progman', null);
  if (!progman) return 0;
  // Settle the shell's layout first, so the icons don't move to another
  // window (taking the clicks with them) after we have attached.
  SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0, 0, SMTO_NORMAL, 1000, null);

  const parent = desktopHost();
  if (!parent) return 0;
  SetParent(hwnd, parent);
  if (getParent(hwnd) !== parent) return 0;
  SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  return parent;
}

/** Is `hwnd` still attached where attachToDesktop would put it now? */
function isOnDesktop(hwnd) {
  const parent = getParent(hwnd);
  return !!parent && parent === desktopHost();
}

/**
 * Parent `hwnd` into the desktop *behind the icons*, for windows that cover a
 * whole display. attachToDesktop is fine for small widgets, but on Windows 11
 * 24H2 it lands them in Progman above the icon view, and a full-screen window
 * there would swallow every click on the desktop.
 *
 * Old layout: a top-level WorkerW follows the window hosting the icons, and
 * that WorkerW is already beneath them. 24H2 layout: the icons
 * (SHELLDLL_DefView) and the wallpaper WorkerW are both children of Progman,
 * so the window goes into Progman and is slotted directly below the icons.
 * Returns the new parent, or 0.
 */
function attachBehindIcons(hwnd) {
  const progman = FindWindowW('Progman', null);
  if (!progman) return 0;
  SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0, 0, SMTO_NORMAL, 1000, null);

  if (FindWindowExW(progman, 0, 'SHELLDLL_DefView', null)) {
    SetParent(hwnd, progman);
    if (getParent(hwnd) !== progman) return 0;
    restackBehindIcons(hwnd);
    return progman;
  }

  const worker = findWallpaperWorkerW();
  if (!worker || worker === progman) return 0;
  SetParent(hwnd, worker);
  return getParent(hwnd) === worker ? worker : 0;
}

/** Put a window attached by attachBehindIcons back under the icons. */
function restackBehindIcons(hwnd) {
  const parent = getParent(hwnd);
  if (!parent) return;
  const defView = FindWindowExW(parent, 0, 'SHELLDLL_DefView', null);
  if (!defView) return;
  SetWindowPos(hwnd, defView, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

/**
 * The window the user is working in, as its visible frame in screen pixels,
 * or null for the desktop, the taskbar and minimised windows.
 */
function foregroundFrame() {
  const hwnd = GetForegroundWindow();
  if (!hwnd || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return null;
  const name = classNameOf(hwnd);
  if (SHELL_CLASSES.has(name) || /^Shell_.*TrayWnd$/.test(name)) return null;
  const rect = {};
  if (DwmGetWindowRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0 && !GetWindowRect(hwnd, rect)) return null;
  return {
    hwnd,
    maximized: !!IsZoomed(hwnd),
    x: rect.left,
    y: rect.top,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
  };
}

/** Return `hwnd` to being a normal top-level window. */
function detachFromDesktop(hwnd) {
  if (getParent(hwnd) === 0) return;
  SetParent(hwnd, 0);
}

function isWindow(hwnd) {
  return !!hwnd && IsWindow(hwnd);
}

/** Move/resize using raw Win32 so it works while the window is re-parented. */
function setBounds(hwnd, x, y, width, height) {
  SetWindowPos(hwnd, 0, x, y, width, height, SWP_NOZORDER | SWP_NOACTIVATE);
}

function sendToBottom(hwnd) {
  SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

function sendToTopMost(hwnd) {
  SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

function clearTopMost(hwnd) {
  SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

function show(hwnd) {
  SetWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
}

/** Keep the widget out of Alt-Tab and the taskbar. */
function makeToolWindow(hwnd) {
  const style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (style | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW);
}

/** Prevent clicks on the widget from stealing focus from the active app. */
function setNoActivate(hwnd, enabled) {
  const style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  const next = enabled ? style | WS_EX_NOACTIVATE : style & ~WS_EX_NOACTIVATE;
  if (next !== style) SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
}

function windowRect(hwnd) {
  const rect = {};
  if (!GetWindowRect(hwnd, rect)) return null;
  return rect;
}

function isCloaked(hwnd) {
  const value = [0];
  if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, value, 4) !== 0) return false;
  return value[0] !== 0;
}

/**
 * Is every pixel of `hwnd` hidden behind some other top-level window?
 *
 * The widget lives on the wallpaper, so it is underneath everything by
 * definition and any window that covers its rectangle hides it completely.
 * Rendering pixels nobody can see is the single most wasteful thing a
 * desktop widget can do, so this decides when to stop.
 */
function isCovered(hwnd, rect) {
  if (!rect) return false;
  // Holds the class name of whatever is covering us, for diagnostics.
  let covered = false;
  const myPid = process.pid;
  const otherPid = [0];

  const callback = koffi.register((other) => {
    if (other === hwnd) return true;
    if (!IsWindowVisible(other) || IsIconic(other)) return true;
    GetWindowThreadProcessId(other, otherPid);
    if (otherPid[0] === myPid) return true;

    const box = windowRect(other);
    if (!box) return true;
    // Ignore zero-size and full-virtual-screen shells like Progman.
    if (box.right - box.left < 8 || box.bottom - box.top < 8) return true;
    if (box.left > rect.left || box.top > rect.top) return true;
    if (box.right < rect.right || box.bottom < rect.bottom) return true;
    if (SHELL_CLASSES.has(classNameOf(other))) return true;

    // Invisible full-screen HUDs are common — the NVIDIA overlay and the
    // touch-keyboard host both sit over everything permanently. They never
    // take focus, whereas a real window covering the widget has to be
    // activatable, so that is the line.
    const ex = GetWindowLongPtrW(other, GWL_EXSTYLE);
    if (ex & WS_EX_NOACTIVATE || ex & WS_EX_TRANSPARENT) return true;

    if (isCloaked(other)) return true;

    covered = classNameOf(other);
    return false;
  }, koffi.pointer(EnumWindowsProc));

  try {
    EnumWindows(callback, 0);
  } finally {
    koffi.unregister(callback);
  }
  return covered;
}

/* ---------------------------------------------------------------- processes */

const kernel32 = koffi.load('kernel32.dll');
const CreateToolhelp32Snapshot = kernel32.func('__stdcall', 'CreateToolhelp32Snapshot', 'intptr_t', ['uint', 'uint']);
const Process32FirstW = kernel32.func('__stdcall', 'Process32FirstW', 'bool', ['intptr_t', 'void *']);
const Process32NextW = kernel32.func('__stdcall', 'Process32NextW', 'bool', ['intptr_t', 'void *']);
const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'bool', ['intptr_t']);
const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint', ['intptr_t', koffi.out(koffi.pointer('uint'))]);
const GetWindowTextLengthW = user32.func('__stdcall', 'GetWindowTextLengthW', 'int', ['intptr_t']);

const TH32CS_SNAPPROCESS = 0x00000002;
// PROCESSENTRY32W on 64-bit Windows: the process id at 8, the exe name (260
// UTF-16 units) at 44, 568 bytes in all.
const PROCESSENTRY_SIZE = 568;
const PROCESSENTRY_PID = 8;
const PROCESSENTRY_NAME = 44;

/**
 * Every running process as pid -> exe name ("Spotify.exe"). Empty if the
 * snapshot can't be taken.
 */
function processes() {
  const found = new Map();
  if (process.arch !== 'x64') return found;
  const snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (!snapshot || snapshot === -1) return found;
  try {
    const entry = Buffer.alloc(PROCESSENTRY_SIZE);
    entry.writeUInt32LE(PROCESSENTRY_SIZE, 0);
    let more = Process32FirstW(snapshot, entry);
    while (more) {
      const raw = entry.toString('ucs2', PROCESSENTRY_NAME, PROCESSENTRY_NAME + 520);
      const end = raw.indexOf('\u0000');
      const name = end === -1 ? raw : raw.slice(0, end);
      if (name) found.set(entry.readUInt32LE(PROCESSENTRY_PID), name);
      more = Process32NextW(snapshot, entry);
    }
  } finally {
    CloseHandle(snapshot);
  }
  return found;
}

/** The exe names of everything running, lower-cased, for "is this app open?". */
function processNames() {
  const names = new Set();
  for (const name of processes().values()) names.add(name.toLowerCase());
  return names;
}

/**
 * The apps a person would recognise as open: exe names of processes that own
 * a visible window with a title, sorted, without repeats.
 */
function windowedApps() {
  const byPid = processes();
  const names = new Map();
  const pid = [0];
  const callback = koffi.register((hwnd) => {
    if (!IsWindowVisible(hwnd) || GetWindowTextLengthW(hwnd) <= 0) return true;
    if (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) return true;
    const cloaked = [0];
    if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0]) return true;
    GetWindowThreadProcessId(hwnd, pid);
    const name = byPid.get(pid[0]);
    if (name) names.set(name.toLowerCase(), name);
    return true;
  }, koffi.pointer(EnumWindowsProc));
  try {
    EnumWindows(callback, 0);
  } finally {
    koffi.unregister(callback);
  }
  return [...names.values()].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
}

/* ------------------------------------------------------------- full screen */

const shell32 = koffi.load('shell32.dll');
const SHQueryUserNotificationState = shell32.func('__stdcall', 'SHQueryUserNotificationState', 'int', [koffi.out(koffi.pointer('int'))]);
const MonitorFromWindow = user32.func('__stdcall', 'MonitorFromWindow', 'intptr_t', ['intptr_t', 'uint']);
const MONITORINFO = koffi.struct('MONITORINFO', { cbSize: 'uint32', rcMonitor: RECT, rcWork: RECT, dwFlags: 'uint32' });
const GetMonitorInfoW = user32.func('__stdcall', 'GetMonitorInfoW', 'bool', ['intptr_t', koffi.inout(koffi.pointer(MONITORINFO))]);

const MONITOR_DEFAULTTONEAREST = 2;
// What Windows itself goes by when it holds notifications back for a game.
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;

// hwnd -> { pid, name }, so the process list is only read for a new window.
const exeCache = new Map();

function exeOf(hwnd, pid) {
  const hit = exeCache.get(hwnd);
  if (hit && hit.pid === pid) return hit.name;
  const name = processes().get(pid) || '';
  if (exeCache.size > 40) exeCache.clear();
  exeCache.set(hwnd, { pid, name });
  return name;
}

/**
 * The exe name of the app in front when it fills a whole display (exclusive
 * full screen, or a borderless window the size of the monitor), or '' when
 * the app in front is windowed, is the desktop, or is Weyv itself.
 */
function fullscreenApp() {
  const hwnd = GetForegroundWindow();
  if (!hwnd || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return '';
  const name = classNameOf(hwnd);
  if (SHELL_CLASSES.has(name) || /^Shell_.*TrayWnd$/.test(name)) return '';
  return fullscreenExe(hwnd);
}

/** The exe name behind `hwnd` if that window fills its display, else ''. */
function fullscreenExe(hwnd) {
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  if (!pid[0] || pid[0] === process.pid) return '';

  const state = [0];
  let full = SHQueryUserNotificationState(state) === 0 && state[0] === QUNS_RUNNING_D3D_FULL_SCREEN;
  if (!full) {
    const rect = {};
    const zero = { left: 0, top: 0, right: 0, bottom: 0 };
    const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: { ...zero }, rcWork: { ...zero }, dwFlags: 0 };
    const monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
    if (!monitor || !GetWindowRect(hwnd, rect) || !GetMonitorInfoW(monitor, info)) return '';
    const screen = info.rcMonitor;
    full = rect.left <= screen.left && rect.top <= screen.top && rect.right >= screen.right && rect.bottom >= screen.bottom;
  }
  return full ? exeOf(hwnd, pid[0]) : '';
}

function forceForeground(hwnd) {
  if (!hwnd) return;
  try {
    ShowWindow(hwnd, 9); // SW_RESTORE
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    SwitchToThisWindow(hwnd, true);
  } catch (err) {
    console.error('[win32] forceForeground failed:', err.message);
  }
}

function allowSetForeground() {
  try {
    AllowSetForegroundWindow(ASFW_ANY);
  } catch (err) {
    console.error('[win32] allowSetForeground failed:', err.message);
  }
}

module.exports = {
  allowSetForeground,
  forceForeground,
  fullscreenApp,
  fullscreenExe,
  processNames,
  windowedApps,
  toHwnd,
  windowRect,
  isCovered,
  classNameOf,
  attachToDesktop,
  isOnDesktop,
  desktopHost,
  attachBehindIcons,
  restackBehindIcons,
  foregroundFrame,
  detachFromDesktop,
  findWallpaperWorkerW,
  getParent,
  isWindow,
  setBounds,
  sendToBottom,
  sendToTopMost,
  clearTopMost,
  show,
  makeToolWindow,
  setNoActivate,
  HWND_TOP,
  HWND_BOTTOM,
};
