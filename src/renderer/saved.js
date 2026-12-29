/**
 * The saved query library.
 *
 * Query history records everything you ran; this holds the handful you want
 * again by name. The difference matters in use: history is a haystack you
 * search by remembering a fragment of the text, and a library is a list you
 * read. So a saved query carries a name, a note and tags, and the list is
 * ordered by name, by what you reached for last, or by what you reach for
 * most — none of which history can offer, because it is ordered by time and
 * has thousands of rows.
 *
 * Placeholders are what stop it becoming a pile of near-duplicates: a
 * statement that differs only by an id or a date is saved once, with
 * `{{tenant}}` where the value goes, and the value is asked for on use.
 */

import { placeholders, fillPlaceholders, hasPlaceholders, suggestName, matchSaved, sortSaved, allTags, parseTags } from '../shared/saved.js';

let ctx = null;
export function wire(context) { ctx = context; }

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function ago(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!isFinite(then)) return '';
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 45) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

/** Flatten a statement onto one line for the list. */
function oneLine(sql) {
  const t = String(sql).replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 120 ? `${t.slice(0, 120)}…` : t;
}

/* ------------------------- saving and editing ------------------------- */

/**
 * The new/edit box. `rec` is an existing record, or null for a new one with
 * `sql` prefilled from the editor.
 *
 * Returns the saved record, or null if it was dismissed.
 */
async function editBox(rec, sql) {
  const conn = ctx.activeConnection();
  const existing = rec || {};
  const text = String(existing.sql || sql || '').trim();

  const answer = await ctx.form({
    title: rec ? 'Edit saved query' : 'Save query',
    fields: [
      {
        key: 'name', label: 'Name',
        value: existing.name || suggestName(text),
        placeholder: 'Stuck jobs',
      },
      {
        key: 'description', label: 'Note (optional)',
        value: existing.description || '',
        placeholder: 'What this is for, or what to read in the result',
      },
      {
        key: 'tags', label: 'Tags (optional)',
        value: (existing.tags || []).join(', '),
        placeholder: 'ops, reporting',
        hint: 'Separated by commas. The library filters on them.',
      },
      {
        key: 'sql', label: 'Statement', type: 'textarea', rows: 8, value: text,
        hint: 'Write {{name}} anywhere a value should be asked for, or {{limit=100}} to offer a default.',
      },
      {
        key: 'pin', label: conn ? `Note that it was written for ${conn.name}` : 'Note the connection',
        type: 'checkbox',
        value: rec ? !!existing.connectionId : !!conn,
      },
    ],
    confirmLabel: rec ? 'Save changes' : 'Save',
    wide: true,
  });
  if (!answer) return null;
  if (!String(answer.sql || '').trim()) {
    await ctx.tell({ title: 'Nothing to save', message: 'A saved query needs a statement.' });
    return null;
  }

  const keep = answer.pin;
  const saved = await ctx.put({
    id: existing.id || null,
    name: answer.name,
    description: answer.description,
    tags: parseTags(answer.tags),
    sql: answer.sql,
    // Editing keeps whichever connection it was filed under rather than
    // re-stamping it with whatever happens to be open now.
    connectionId: keep ? (existing.connectionId || (conn ? conn.savedId : null)) : null,
    connectionName: keep ? (existing.connectionName || (conn ? conn.name : null)) : null,
  });
  return saved;
}

/** Ctrl+K Ctrl+Q: save what is in the editor. */
export async function saveCurrent() {
  const sql = ctx.currentSql();
  if (!String(sql || '').trim()) {
    ctx.toast('Nothing in the editor to save.');
    return null;
  }
  const saved = await editBox(null, sql);
  if (saved) ctx.toast(`Saved as "${saved.name}".`);
  return saved;
}

/* ---------------------------- placeholders ---------------------------- */

/**
 * Ask for the placeholder values, then return the finished statement.
 *
 * Returns null if the box was dismissed, so the caller does nothing — putting
 * a half-filled statement in the editor would be worse than putting nothing.
 */
async function resolveSql(rec) {
  const slots = placeholders(rec.sql);
  if (!slots.length) return rec.sql;

  const answer = await ctx.form({
    title: rec.name,
    message: slots.length === 1 ? 'This query asks for one value.' : `This query asks for ${slots.length} values.`,
    fields: slots.map((p) => ({
      key: p.name,
      label: p.name,
      value: p.fallback,
      placeholder: p.fallback ? '' : 'value',
    })),
    confirmLabel: 'Use',
  });
  if (!answer) return null;
  return fillPlaceholders(rec.sql, answer);
}

/* ------------------------------ the library ------------------------------ */

export async function openLibrary() {
  const node = document.createElement('div');
  node.className = 'modal saved-modal';
  node.innerHTML = `
    <h2>Saved queries</h2>
    <div class="saved-body">
      <div class="saved-left">
        <input class="saved-search" id="q-search" type="text" placeholder="Search names, notes, tags, SQL…" spellcheck="false" />
        <div class="saved-filters">
          <select id="q-sort" title="Order">
            <option value="name">By name</option>
            <option value="recent">Recently used</option>
            <option value="used">Most used</option>
          </select>
          <select id="q-tag" title="Tag"><option value="">All tags</option></select>
          <label class="checkline"><input type="checkbox" id="q-thisconn" /> This connection</label>
        </div>
        <div class="saved-rows" id="q-rows"></div>
      </div>
      <div class="saved-right">
        <div class="saved-title" id="q-name"></div>
        <pre class="saved-sql" id="q-sql"></pre>
        <div class="saved-meta" id="q-meta"></div>
      </div>
    </div>
    <div class="foot">
      <span class="hint" id="q-stats"></span>
      <span class="spacer"></span>
      <button class="btn ghost" id="q-delete">Delete</button>
      <button class="btn ghost" id="q-edit">Edit…</button>
      <button class="btn ghost" id="q-newtab">Open in new tab</button>
      <button class="btn primary" id="q-use">Use in editor</button>
    </div>`;

  const close = ctx.showOverlay(node);
  const $ = (id) => node.querySelector(`#${id}`);
  let rows = [];
  let sel = 0;
  let selectedId = null;
  // Every keystroke in the search box starts a read. They are local and quick,
  // but nothing guarantees they come back in the order they went out, and a
  // slow one landing last would draw the results of a search you have already
  // typed past.
  let generation = 0;

  const load = async () => {
    const mine = ++generation;
    const conn = ctx.activeConnection();
    const all = await ctx.list();
    if (mine !== generation) return;

    // Keep the tag list in step with what is actually saved, and keep the
    // chosen tag selected if it still exists.
    const tags = allTags(all);
    const chosen = $('q-tag').value;
    $('q-tag').innerHTML = `<option value="">All tags</option>${
      tags.map((t) => `<option value="${esc(t)}"${t === chosen ? ' selected' : ''}>${esc(t)}</option>`).join('')}`;

    const tag = $('q-tag').value;
    rows = sortSaved(
      all.filter((r) => matchSaved(r, $('q-search').value))
        .filter((r) => !tag || (r.tags || []).includes(tag))
        .filter((r) => !($('q-thisconn').checked && conn) || r.connectionId === conn.savedId),
      $('q-sort').value,
    );

    // Hold the selection on the same query across a reload, so editing one
    // does not jump you back to the top of the list.
    const at = selectedId ? rows.findIndex((r) => r.id === selectedId) : -1;
    sel = at >= 0 ? at : 0;
    draw();
    await showStats();
  };

  const current = () => rows[sel] || null;

  const draw = () => {
    const conn = ctx.activeConnection();
    selectedId = current() ? current().id : null;

    if (!rows.length) {
      const empty = $('q-search').value || $('q-tag').value || $('q-thisconn').checked
        ? 'Nothing matches.'
        : 'Nothing saved yet — write a statement and press Ctrl+K Ctrl+Q.';
      $('q-rows').innerHTML = `<div class="mgr-empty">${esc(empty)}</div>`;
      $('q-name').textContent = '';
      $('q-sql').textContent = '';
      $('q-meta').innerHTML = '';
      for (const id of ['q-use', 'q-newtab', 'q-edit', 'q-delete']) $(id).disabled = true;
      return;
    }
    for (const id of ['q-use', 'q-newtab', 'q-edit', 'q-delete']) $(id).disabled = false;

    $('q-rows').innerHTML = rows.map((r, i) => `
      <div class="saved-row${i === sel ? ' sel' : ''}" data-i="${i}">
        <div class="saved-row-name">
          ${esc(r.name)}
          ${hasPlaceholders(r.sql) ? '<span class="saved-badge" title="Asks for values when used">{{ }}</span>' : ''}
        </div>
        <div class="saved-sub">
          ${r.description ? `<span>${esc(oneLine(r.description))}</span>` : `<span class="dim">${esc(oneLine(r.sql))}</span>`}
        </div>
        <div class="saved-sub">
          ${(r.tags || []).map((t) => `<span class="saved-tag">${esc(t)}</span>`).join('')}
          ${r.uses ? `<span class="dim">used ${r.uses}\u00d7 · ${esc(ago(r.lastUsedAt))}</span>` : '<span class="dim">never used</span>'}
        </div>
      </div>`).join('');

    const r = current();
    $('q-name').textContent = r.name;
    $('q-sql').textContent = r.sql;
    const slots = placeholders(r.sql);
    const foreign = r.connectionId && conn && r.connectionId !== conn.savedId;
    $('q-meta').innerHTML = [
      r.description ? `<div>${esc(r.description)}</div>` : '',
      slots.length
        ? `<div><b>Asks for</b> ${slots.map((p) => esc(p.name) + (p.fallback ? ` (${esc(p.fallback)})` : '')).join(', ')}</div>`
        : '',
      r.connectionName
        ? `<div><b>Written for</b> ${esc(r.connectionName)}${foreign ? ' <span class="saved-warn">— not the connection you are on</span>' : ''}</div>`
        : '',
      `<div><b>Saved</b> ${esc(ago(r.createdAt))}${r.updatedAt && r.updatedAt !== r.createdAt ? ` · edited ${esc(ago(r.updatedAt))}` : ''}</div>`,
      r.uses ? `<div><b>Used</b> ${r.uses} time${r.uses === 1 ? '' : 's'}, last ${esc(ago(r.lastUsedAt))}</div>` : '',
    ].join('');

    const selEl = $('q-rows').querySelector('.saved-row.sel');
    if (selEl) selEl.scrollIntoView({ block: 'nearest' });
  };

  const use = async (newTab) => {
    const r = current();
    if (!r) return;
    const sql = await resolveSql(r);
    if (sql == null) return;              // the values box was dismissed
    await ctx.used(r.id);
    close();
    if (newTab) ctx.openInNewTab(sql, r.name);
    else ctx.insertIntoEditor(sql, r.name);
  };

  const showStats = async () => {
    try {
      const st = await ctx.stats();
      $('q-stats').textContent = st.count
        ? `${st.count} saved${rows.length !== st.count ? ` · ${rows.length} shown` : ''}`
        : 'Nothing saved yet';
    } catch { /* the footer is decoration */ }
  };

  $('q-search').addEventListener('input', load);
  $('q-sort').addEventListener('change', load);
  $('q-tag').addEventListener('change', load);
  $('q-thisconn').addEventListener('change', load);

  $('q-rows').addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    if (!row) return;
    sel = Number(row.dataset.i);
    draw();
  });
  $('q-rows').addEventListener('dblclick', () => use(false));
  $('q-use').addEventListener('click', () => use(false));
  $('q-newtab').addEventListener('click', () => use(true));

  $('q-edit').addEventListener('click', async () => {
    const r = current();
    if (!r) return;
    const saved = await editBox(r, null);
    if (saved) { selectedId = saved.id; await load(); }
  });

  $('q-delete').addEventListener('click', async () => {
    const r = current();
    if (!r) return;
    const ok = await ctx.confirm({
      title: 'Delete saved query',
      message: `Delete "${r.name}"?`,
      detail: 'The statement is removed from the library. Nothing on any server changes.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    await ctx.remove(r.id);
    selectedId = null;
    await load();
  });

  const move = (by) => {
    if (!rows.length) return;
    sel = Math.max(0, Math.min(rows.length - 1, sel + by));
    draw();
  };
  node.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { move(1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { move(-1); e.preventDefault(); }
    else if (e.key === 'Enter' && e.target.id === 'q-search') { use(e.shiftKey); e.preventDefault(); }
  });

  await load();
  setTimeout(() => $('q-search').focus(), 0);
}
