'use strict';

/**
 * Two-key shortcuts, the way VS Code does them.
 *
 * Ctrl+K on its own does nothing but wait. Press Ctrl+S after it and you get
 * the keyboard shortcuts; Ctrl+C after it switches connection. An Electron
 * menu accelerator cannot express that — a menu item holds one key
 * combination and fires the moment it is pressed — so the prefix is taken here
 * instead, before any accelerator sees it, and the second key decides what
 * actually happens.
 *
 * Two deliberate differences from VS Code.
 *
 * A key that is not part of the chord goes on to do whatever it normally does,
 * rather than being swallowed with a complaint. Pressing Ctrl+K by mistake and
 * then carrying on typing should cost you nothing.
 *
 * And the wait lapses after a few seconds. VS Code waits forever, which is
 * fine when a status bar is telling you so; here a prefix pressed by accident
 * and forgotten would sit there ready to eat the next keystroke, which is a
 * strange thing to debug.
 */

const TIMEOUT_MS = 3000;

/** Keys that are only ever half of something else. */
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

const PREFIXES = {
  'mod+k': {
    label: 'Ctrl+K',
    // The second key is looked up as pressed first, then with Ctrl added. So
    // Ctrl+K S reaches the same place as Ctrl+K Ctrl+S, which saves a lot of
    // pedantry — unless the bare letter means something of its own, as W does,
    // in which case the exact match wins and the two stay different. That is
    // VS Code's arrangement for these keys, and it is the one people's hands
    // already know.
    next: {
      'mod+s': 'help:shortcuts',
      'mod+c': 'connection:switch',
      'mod+d': 'connection:database',
      'mod+t': 'schema:ddl',
      'mod+a': 'schema:analyze',
      // Ctrl+Q quits. Registering it here means the chord swallows it, so
      // Ctrl+K Ctrl+Q saves a query rather than closing the app, and the bare
      // Ctrl+K Q reaches the same place through the fallback below.
      'mod+q': 'query:save',
      'mod+w': 'tab:closeAll',
      w: 'tab:closeOthers',
    },
  },
};

const NOTHING = { swallow: false, command: null };

let pending = null;
let timer = null;
let onPending = () => {};

function wire({ onPending: fn } = {}) {
  if (fn) onPending = fn;
}

function clear() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (pending) { pending = null; onPending(null); }
}

/** `Ctrl+Shift+S` becomes `mod+shift+s`, so a table can be written by hand. */
function normalize(input) {
  const key = String(input.key || '');
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const parts = [];
  if (input.control || input.meta) parts.push('mod');
  if (input.alt) parts.push('alt');
  if (input.shift) parts.push('shift');
  parts.push(key.toLowerCase());
  return parts.join('+');
}

/**
 * Returns { swallow, command }. `swallow` means the caller should stop the key
 * going any further; `command` is a menu command id to run.
 */
function handle(input) {
  if (!input || input.type !== 'keyDown') return NOTHING;

  const key = normalize(input);
  // Holding Ctrl down for the second half must not count as the second half.
  if (!key) return NOTHING;

  if (pending) {
    const { next } = PREFIXES[pending];
    // Exactly as pressed, then with Ctrl added — so a bare letter falls through
    // to the Ctrl form unless it has a meaning of its own.
    const command = next[key] || (key.startsWith('mod+') ? null : next[`mod+${key}`]) || null;
    const escaped = key === 'escape';
    clear();
    if (command) return { swallow: true, command };
    // Anything else gets on with its own life; Escape is only ever "forget it".
    return { swallow: escaped, command: null };
  }

  const prefix = PREFIXES[key];
  if (!prefix) return NOTHING;

  pending = key;
  onPending(prefix.label);
  timer = setTimeout(clear, TIMEOUT_MS);
  return { swallow: true, command: null };
}

/** For tests, and for a window that goes away mid-chord. */
const reset = () => clear();
const waiting = () => (pending ? PREFIXES[pending].label : null);

module.exports = { TIMEOUT_MS, wire, handle, reset, waiting };
