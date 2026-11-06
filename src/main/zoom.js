'use strict';

/**
 * Making everything bigger or smaller.
 *
 * Electron gives the zoom roles default accelerators, and on a US keyboard
 * Zoom In's is Ctrl+Plus — which is Ctrl+Shift+= , because + is the shifted
 * face of that key. So the key people actually press to zoom in, Ctrl+= , did
 * nothing at all, while Ctrl+- zoomed out happily. Half a feature, and the
 * menu listed no shortcut to explain the other half.
 *
 * Every zoom key is answered here now, not only the missing ones. The menu
 * items are still roles, so they draw their own accelerator text and still
 * work when clicked, but a role accelerator does its zooming inside Chromium
 * without telling anyone — which would leave nothing written down and no one
 * place that knows the answer. The caller stops the key reaching the role.
 *
 * Nothing here keeps its own copy of the level: it asks the window, which is
 * the only thing that really knows. A cached number drifts the moment anything
 * else changes the zoom, and every step after that is then measured from a
 * figure that was already wrong.
 *
 * The level is remembered between runs. Someone who makes the text bigger did
 * not mean "until I close it".
 */

const STEP = 0.5;
const MIN = -8;      // about 25%
const MAX = 9;       // about 500%

let store = null;

/** Chromium's own formula, so what we report matches what it renders. */
const factorFor = (n) => 1.2 ** n;
const clamp = (n) => Math.max(MIN, Math.min(MAX, n));

const alive = (win) => !!(win && !win.isDestroyed() && win.webContents);
const level = (win) => (alive(win) ? win.webContents.getZoomLevel() : 0);
const percent = (win) => Math.round(factorFor(level(win)) * 100);

function apply(win, next, { remember = true } = {}) {
  const value = clamp(next);
  if (alive(win)) win.webContents.setZoomLevel(value);
  if (remember && store) {
    // A settings file we cannot write is not worth refusing to zoom over.
    try { store.setZoom(value); } catch { /* noop */ }
  }
  return value;
}

/** The three things the menu asks for. */
const zoomIn = (win) => apply(win, level(win) + STEP);
const zoomOut = (win) => apply(win, level(win) - STEP);
const reset = (win) => apply(win, 0);

/**
 * Every key that means "bigger", "smaller" or "actual size".
 *
 * `=` and `+` are the same physical key, shifted or not, and the numpad has
 * its own pair; `-` is likewise `_` when shifted. They all plainly mean the
 * same thing, so they all do it. Alt is excluded: Ctrl+Alt+- types a dash on
 * several European layouts, and claiming it would stop people writing one.
 */
function handleKey(win, input) {
  if (!input || input.type !== 'keyDown') return false;
  if (!(input.control || input.meta) || input.alt) return false;

  const key = String(input.key || '');
  const code = String(input.code || '');

  if (key === '=' || key === '+' || code === 'NumpadAdd') { zoomIn(win); return true; }
  if (key === '-' || key === '_' || code === 'NumpadSubtract') { zoomOut(win); return true; }
  if (key === '0' || code === 'Numpad0') { reset(win); return true; }
  return false;
}

/**
 * Ctrl with the wheel. Chromium says it was asked for and leaves the decision
 * to us, which is why this does not happen on its own.
 */
function handleWheel(win, zoomDirection) {
  return zoomDirection === 'in' ? zoomIn(win) : zoomOut(win);
}

/** Put the remembered level back, before the window is first shown. */
function restore(win, s) {
  store = s;
  const saved = store && typeof store.getZoom === 'function' ? store.getZoom() : 0;
  // Restoring is not a change, so it is not written back.
  return apply(win, Number(saved) || 0, { remember: false });
}

module.exports = {
  STEP, MIN, MAX,
  factorFor, level, percent,
  zoomIn, zoomOut, reset,
  handleKey, handleWheel, restore,
};
