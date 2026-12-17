const fs = require('node:fs');
const path = require('node:path');

// Window size/position is a convenience preference, not application state: a
// corrupt or stale file must never prevent the app from opening. The saved
// rectangle is clamped to a work area that still exists, so a window saved on a
// disconnected monitor reopens on the current display instead of off-screen.
const DEFAULT_SIZE = { width: 1380, height: 860 };
const MIN_SIZE = { width: 640, height: 600 };
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
// A rectangle must leave at least this much of itself on a display to be reused.
const MIN_VISIBLE = 80;

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}
function clampZoom(value) {
  if (!validNumber(value)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}
function sanitize(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!validNumber(value.x) || !validNumber(value.y) || !validNumber(value.width) || !validNumber(value.height)) return null;
  if (value.width < MIN_SIZE.width || value.height < MIN_SIZE.height) return null;
  const zoomFactor = value.zoomFactor === undefined ? undefined : clampZoom(value.zoomFactor);
  return {
    x: Math.round(value.x), y: Math.round(value.y),
    width: Math.round(value.width), height: Math.round(value.height),
    maximized: value.maximized === true,
    ...(zoomFactor === undefined ? {} : { zoomFactor }),
  };
}
function overlapArea(left, right) {
  const width = Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const height = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  return width > 0 && height > 0 ? width * height : 0;
}
/** Pick the display the saved window most overlaps, if any. */
function bestDisplay(state, displays) {
  let best = null;
  let area = 0;
  for (const display of displays) {
    if (!display?.workArea) continue;
    const next = overlapArea(state, display.workArea);
    if (next > area) { area = next; best = display; }
  }
  if (!best || area < MIN_VISIBLE * MIN_VISIBLE) return null;
  return best;
}
/**
 * Turn a stored rectangle into BrowserWindow bounds. Returns `{}` when there is
 * nothing usable, which lets Electron center the default-size window.
 * @param {unknown} stored
 * @param {{workArea: {x: number, y: number, width: number, height: number}}[]} displays
 */
function placeWindow(stored, displays = []) {
  const state = sanitize(stored);
  const zoom = state?.zoomFactor;
  if (!state) return { ...DEFAULT_SIZE, maximized: false };
  const display = bestDisplay(state, displays);
  if (!display) return { ...DEFAULT_SIZE, maximized: false, ...(zoom === undefined ? {} : { zoomFactor: zoom }) };
  const work = display.workArea;
  const width = Math.max(MIN_SIZE.width, Math.min(state.width, Math.round(work.width)));
  const height = Math.max(MIN_SIZE.height, Math.min(state.height, Math.round(work.height)));
  const x = Math.min(Math.max(state.x, work.x), Math.round(work.x + work.width - width));
  const y = Math.min(Math.max(state.y, work.y), Math.round(work.y + work.height - height));
  return { x, y, width, height, maximized: state.maximized, ...(zoom === undefined ? {} : { zoomFactor: zoom }) };
}
function readWindowState(file, displays = []) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (text.length > 4096) return placeWindow(null, displays);
    return placeWindow(JSON.parse(text), displays);
  } catch {
    return placeWindow(null, displays);
  }
}
function writeWindowState(file, bounds) {
  const state = sanitize(bounds);
  if (!state) return false;
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = { x: state.x, y: state.y, width: state.width, height: state.height, maximized: state.maximized };
    if (state.zoomFactor !== undefined) payload.zoomFactor = state.zoomFactor;
    fs.writeFileSync(temp, JSON.stringify(payload), 'utf8');
    fs.renameSync(temp, file);
    return true;
  } catch {
    try { fs.rmSync(temp, { force: true }); } catch { /* Best effort. */ }
    return false;
  }
}
/**
 * Persist the normal (unmaximized) bounds after the user stops dragging or
 * resizing, plus the maximized flag on transitions. Writes are synchronous and
 * therefore complete before a quit can drop them.
 * @param {{on: Function, isDestroyed?: Function, isMaximized?: Function, getNormalBounds?: Function, getBounds: Function}} window
 */
function trackWindowState(window, file, { delay = 400 } = {}) {
  let timer = null;
  const save = () => {
    timer = null;
    try {
      if (typeof window.isDestroyed === 'function' && window.isDestroyed()) return;
      const bounds = typeof window.getNormalBounds === 'function' ? window.getNormalBounds() : window.getBounds();
      const zoomFactor = typeof window.webContents?.getZoomFactor === 'function' ? clampZoom(window.webContents.getZoomFactor()) : undefined;
      writeWindowState(file, { ...bounds, maximized: typeof window.isMaximized === 'function' && window.isMaximized(), ...(zoomFactor === undefined ? {} : { zoomFactor }) });
    } catch { /* A preference write must never break the window. */ }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, delay);
  };
  const flush = () => { if (timer) { clearTimeout(timer); save(); } };
  window.on('resize', schedule);
  window.on('move', schedule);
  window.on('maximize', schedule);
  window.on('unmaximize', schedule);
  window.on('close', flush);
  return { flush, schedule, dispose() { if (timer) clearTimeout(timer); timer = null; } };
}

module.exports = { DEFAULT_SIZE, MIN_SIZE, clampZoom, placeWindow, readWindowState, writeWindowState, trackWindowState };
