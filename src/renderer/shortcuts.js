/**
 * Every keyboard shortcut, in one list you can search.
 *
 * Built from the same command tree the menus are, so it cannot drift from what
 * the keys actually do — a hand-written list of shortcuts is wrong within a
 * month, and wrong in the worst way, because it is the thing people check.
 *
 * `hint` is included beside `accel`: a few keys work without being registered
 * as accelerators (the zoom pair, which Electron spells in a way it then
 * cannot parse), and leaving those out would make this list a liar by
 * omission.
 */

import { menuFor, formatAccel } from '../shared/commands.js';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let ctx = {
  showOverlay: () => () => {},
  platform: () => 'win32',
};

export function wire(c) { ctx = { ...ctx, ...c }; }

/** One flat list of everything that has a key, grouped by the menu it is in. */
export function rows(platform) {
  return menuFor(platform)
    .map((g) => ({
      label: g.label,
      items: g.items
        .filter((it) => !it.sep && (it.accel || it.hint || it.chord))
        .map((it) => ({
          label: it.label,
          keys: formatAccel(it.accel || it.hint || it.chord, platform),
          // Shown as a second way in, when there is a one-key one as well.
          also: it.accel && it.chord ? formatAccel(it.chord, platform) : '',
        })),
    }))
    .filter((g) => g.items.length);
}

/** Split a shortcut into its keys, so each can be drawn as a key cap. */
const caps = (keys, platform) => (platform === 'darwin'
  // The mac spelling is already a run of symbols with no separator.
  ? [keys]
  : keys.split('+'));

/**
 * One shortcut, as key caps. A two-key one like `Ctrl+K Ctrl+S` is drawn as
 * two groups with a space between, because that is what you do: press one,
 * then the other.
 */
const keyCaps = (keys, platform) => String(keys).split(' ')
  .map((part) => caps(part, platform).map((k) => `<kbd>${esc(k)}</kbd>`).join('<span class="sc-plus">+</span>'))
  .join('<span class="sc-then">then</span>');

export function openShortcuts() {
  const platform = ctx.platform();
  const groups = rows(platform);

  const node = document.createElement('div');
  node.className = 'modal shortcuts-modal';
  node.innerHTML = `
    <h2>Keyboard shortcuts</h2>
    <div class="body">
      <input type="text" id="sc-filter" class="sc-filter" spellcheck="false"
             placeholder="Filter by what it does, or by key…" />
      <div class="sc-list" id="sc-list"></div>
      <div class="sc-none" id="sc-none" hidden>Nothing matches that.</div>
    </div>
    <div class="foot">
      <span class="hint" id="sc-count"></span>
      <span class="spacer"></span>
      <button class="btn primary" data-sc="close">Close</button>
    </div>`;

  const close = ctx.showOverlay(node);
  const listEl = node.querySelector('#sc-list');
  const noneEl = node.querySelector('#sc-none');
  const countEl = node.querySelector('#sc-count');
  const filterEl = node.querySelector('#sc-filter');

  const draw = (needle) => {
    const want = needle.trim().toLowerCase();
    let shown = 0;
    listEl.innerHTML = groups.map((g) => {
      const items = g.items.filter((it) => !want
        || it.label.toLowerCase().includes(want)
        || it.keys.toLowerCase().includes(want)
        || (it.also && it.also.toLowerCase().includes(want)));
      if (!items.length) return '';
      shown += items.length;
      return `<div class="sc-group">
        <div class="sc-group-label">${esc(g.label)}</div>
        ${items.map((it) => `<div class="sc-row">
          <span class="sc-what">${esc(it.label)}</span>
          <span class="sc-keys">${keyCaps(it.keys, platform)}${it.also
    ? `<span class="sc-or">or</span>${keyCaps(it.also, platform)}` : ''}</span>
        </div>`).join('')}
      </div>`;
    }).join('');
    noneEl.hidden = shown > 0;
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    countEl.textContent = want ? `${shown} of ${total}` : `${total} shortcuts`;
  };

  draw('');
  filterEl.addEventListener('input', () => draw(filterEl.value));
  node.addEventListener('click', (e) => { if (e.target.closest('[data-sc="close"]')) close(); });
  setTimeout(() => filterEl.focus(), 0);
}
