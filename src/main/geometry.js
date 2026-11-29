'use strict';

const { screen } = require('electron');
const win32 = require('./win32');

/** Screen geometry shared by the desktop widgets (visualizer and clock). */

const SNAP_DISTANCE = 18;

/** Top-left of the virtual desktop; WorkerW child coords are relative to it. */
function virtualOrigin() {
  const displays = screen.getAllDisplays();
  return {
    x: Math.min(...displays.map((d) => d.bounds.x)),
    y: Math.min(...displays.map((d) => d.bounds.y)),
  };
}

/** Keep a widget reachable even if a monitor was unplugged since last run. */
function clampToDisplays(x, y, width, height) {
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
  return {
    x: Math.round(Math.min(Math.max(x, area.x - width * 0.25), area.x + area.width - width * 0.75)),
    y: Math.round(Math.min(Math.max(y, area.y - height * 0.25), area.y + area.height - height * 0.75)),
  };
}

/** Pull a widget onto nearby work-area edges while dragging. */
function snapToEdges(x, y, width, height) {
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
  let sx = x;
  let sy = y;
  if (Math.abs(x - area.x) < SNAP_DISTANCE) sx = area.x;
  if (Math.abs(x + width - (area.x + area.width)) < SNAP_DISTANCE) sx = area.x + area.width - width;
  if (Math.abs(y - area.y) < SNAP_DISTANCE) sy = area.y;
  if (Math.abs(y + height - (area.y + area.height)) < SNAP_DISTANCE) sy = area.y + area.height - height;
  return { x: Math.round(sx), y: Math.round(sy) };
}

/**
 * Move and resize a widget that has been re-parented into the wallpaper layer.
 *
 * Electron still thinks the window is top-level, so its own setBounds would use
 * the wrong coordinate space; raw Win32 in parent coordinates is needed. But a
 * non-resizable Electron window pins its minimum and maximum size to whatever
 * it currently is, and Windows enforces that on every resize, so SetWindowPos
 * alone quietly keeps the old size. Moving the pinned limits to the new size
 * first lets it through without touching the window's style.
 *
 * `rect` is in Electron's scaled units (DIPs) like every other position here,
 * but SetWindowPos takes real pixels. At 100% display scaling they're the same;
 * at 200% a widget would sit at half its x/y and half its size, so it could
 * never be dragged past the middle of the screen. Both the rect and the
 * desktop's origin are converted, each by its own monitor's scale.
 */
function setChildBounds(win, hwnd, rect) {
  const physical = screen.dipToScreenRect(null, rect);
  const corners = screen.getAllDisplays().map((d) => screen.dipToScreenRect(null, d.bounds));
  const origin = {
    x: Math.min(...corners.map((c) => c.x)),
    y: Math.min(...corners.map((c) => c.y)),
  };
  win.setMinimumSize(rect.width, rect.height);
  win.setMaximumSize(rect.width, rect.height);
  win32.setBounds(hwnd, physical.x - origin.x, physical.y - origin.y, physical.width, physical.height);
}

module.exports = { virtualOrigin, clampToDisplays, snapToEdges, setChildBounds };
