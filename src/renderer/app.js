import { SqlEditor } from './editor.js';
import { ResultGrid } from './grid.js';
import * as connections from './connections.js';
import * as about from './about.js';
import * as shortcuts from './shortcuts.js';
import * as perf from './perf.js';
import { isReadOnlyStatement } from '../shared/sqlkind.js';
import { unguardedWrites, describe as describeWrite } from '../shared/sqlguard.js';
import * as history from './history.js';
import * as saved from './saved.js';
import { showMenu } from './menu.js';
import { validateWhere, andWith, conditionFor } from '../shared/whereclause.js';
import { ROW_FORMATS, rowsAs, inList } from '../shared/clip.js';
import { changesToSql } from '../shared/changesql.js';
import { resolveRelation } from '../shared/sqlname.js';
import { format as formatSql, formatScript } from '../shared/sqlformat.js';
import * as appmenu from './appmenu.js';
import * as inspector from './inspector.js';
import * as schemaops from './schemaops.js';
import * as transfer from './transfer.js';
import * as processes from './processes.js';
import * as health from './health.js';
import * as dbsearch from './dbsearch.js';
import * as confirm from './confirm.js';

const api = window.cobalt;
const $ = (id) => document.getElementById(id);

const el = {
  sidebar: $('sidebar'),
  connBar: $('conn-bar'),
  tree: $('tree'),
  filter: $('schema-filter'),
  sidebarFoot: $('sidebar-foot'),
  sidebarResizer: $('sidebar-resizer'),
  tabstrip: $('tabstrip'),
  tabOverflow: $('tab-overflow'),
  sidebarToggle: $('sidebar-toggle'),
  workarea: $('workarea'),
  editorHost: $('editor-host'),
  editorHint: $('editor-hint'),
  paneResizer: $('pane-resizer'),
  resultTabs: $('result-tabs'),
  gridToolbar: $('grid-toolbar'),
  gridHost: $('grid-host'),
  inspector: $('inspector'),
  inspResizer: $('insp-resizer'),
  statusLeft: $('status-left'),
  statusRight: $('status-right'),
  chordHint: $('chord-hint'),
  overlay: $('overlay'),
  toastHost: $('toast-host'),
  btnRun: $('btn-run'),
  btnRunAll: $('btn-run-all'),
  btnCancel: $('btn-cancel'),
  btnNewConn: $('btn-new-connection'),
  btnConn: $('btn-conn'),
  btnExplain: $('btn-explain'),
  btnBenchmark: $('btn-benchmark'),
  btnHistory: $('btn-history'),
  btnSaved: $('btn-saved'),
  btnMore: $('btn-more'),
  dataHead: $('data-head'),
  pendingBar: $('pending-bar'),
  filterBar: $('filter-bar'),
  fbInput: $('fb-input'),
  fbMsg: $('fb-msg'),
  appMenu: $('app-menu'),
};

/* ------------------------------ state ------------------------------ */

const state = {
  saved: [],              // saved connection records
  conns: new Map(),       // liveId -> { id, savedId, name, database, serverVersion, tree, expanded:Set, readOnly }
  activeConnId: null,
  tabs: [],
  activeTabId: null,
  tabSeq: 0,
  filter: '',
  pageSize: 500,
  appInfo: null,            // version + build details from the main process
  expandedConns: new Set(),   // savedIds whose subtree is folded open
  pins: {},                   // savedId -> ['schema|table', …] kept at the top of that connection
  closedTabs: [],             // what Ctrl+Shift+T brings back, newest last
};

let editor = null;

/* ------------------------------ helpers ------------------------------ */

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function toast(message, kind = '') {
  if (kind === 'err') console.error('[cobalt]', message);
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = message;
  el.toastHost.append(node);
  setTimeout(() => {
    node.style.transition = 'opacity 200ms';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 220);
  }, kind === 'err' || kind === 'warn' ? 6000 : 3000);
}

function fmtMs(ms) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

const fmtNum = (n) => Number(n).toLocaleString();

const qid = (s) => (/^[a-z_][a-z0-9_]*$/.test(s) ? s : '"' + String(s).replace(/"/g, '""') + '"');
const qrel = (schema, name) => (schema === 'public' ? qid(name) : `${qid(schema)}.${qid(name)}`);

/* ------------------------------- tabs ------------------------------- */

function activeTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

/**
 * The lowest "Query N" not currently on screen.
 *
 * Deliberately not the id counter: ids must never be reused, but the label is
 * just how a person refers to the tab, so closing Query 2 should free the name.
 * Sharing one counter made the number climb every time a tab was closed —
 * including the replacement tab opened when you close the last one.
 */
function nextQueryNumber() {
  const used = new Set();
  for (const t of state.tabs) {
    const m = /^Query (\d+)$/.exec(t.title);
    if (m) used.add(Number(m[1]));
  }
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function newTab({ connId = state.activeConnId, title, sql = '', run = false, kind = 'query' } = {}) {
  const id = `t${++state.tabSeq}`;                 // unique for the session, never reused
  const tab = {
    id,
    connId,
    kind,
    title: title || `Query ${nextQueryNumber()}`,
    editorState: editor.makeState(sql),
    results: [],
    engines: [{ id: 'postgres', label: 'PostgreSQL', defaultPort: 5432, defaultDatabase: 'postgres' }],
    activeResult: 0,
    grid: null,
    running: false,
    filePath: null,
    dirtyDoc: false,
  };
  state.tabs.push(tab);
  selectTab(id);
  if (run) runScript(false);
  saveWorkspace();
  return tab;
}

function selectTab(id) {
  const current = activeTab();
  if (current && current.id === id) return;
  if (current) current.editorState = editor.state;   // stash the outgoing document
  state.activeTabId = id;
  const tab = activeTab();
  if (tab) {
    editor.swapState(tab.editorState);
    if (tab.connId && state.conns.has(tab.connId)) state.activeConnId = tab.connId;
  }
  renderTabs();
  renderSidebar();
  renderResults();
  updateToolbar();
  renderStatus();
  applyWorkareaMode();
  if (!el.filterBar.hidden) {
    const t = activeTab();
    el.fbInput.value = t && t.pageState ? t.pageState.where : '';
    setFilterMessage('');
  }
}

async function closeTab(id) {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const tab = state.tabs[idx];
  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Unsaved grid changes',
      message: `"${tab.title}" has ${tab.grid.changeSummary()} that have not been committed.`,
      detail: 'Closing the tab discards them.',
      confirmLabel: 'Discard and close',
      destructive: true,
    });
    if (!ok) return;
  }
  rememberClosed(tab, idx);
  if (tab.connId) api.query.release(tab.connId, tab.id).catch(() => {});
  if (tab.grid) tab.grid.destroy();
  state.tabs.splice(idx, 1);
  if (state.activeTabId === id) {
    const next = state.tabs[idx] || state.tabs[idx - 1];
    if (next) {
      // Avoid swapping the dead tab's state back in.
      state.activeTabId = next.id;
      editor.swapState(next.editorState);
    } else {
      // Closing the last tab leaves a fresh one behind rather than an empty window.
      state.activeTabId = null;
      newTab();
      return;
    }
  }
  renderTabs();
  renderResults();
  updateToolbar();
  applyWorkareaMode();
  saveWorkspace();
}

/**
 * Close a lot of tabs at once.
 *
 * One question for the lot of them, not one per tab: being asked the same
 * thing fifteen times is how people learn to click through dialogs, and the
 * answer was always going to be the same anyway. The tabs carrying staged
 * edits are named, because "3 tabs" is not enough to decide on.
 */
async function closeTabs(doomed, { what }) {
  if (!doomed.length) { toast(`No ${what} to close.`); return; }

  const dirty = doomed.filter((t) => t.grid && t.grid.dirtyCount());
  if (dirty.length) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: dirty.length === 1
        ? `"${dirty[0].title}" has ${dirty[0].grid.changeSummary()} that have not been committed.`
        : `${dirty.length} of these tabs have changes that have not been committed.`,
      detail: dirty.map((t) => `${t.title} — ${t.grid.changeSummary()}`).join('\n'),
      confirmLabel: `Discard and close ${doomed.length}`,
      destructive: true,
      code: dirty.length > 1,
    });
    if (!ok) return;
  }

  for (const tab of doomed) {
    rememberClosed(tab, state.tabs.indexOf(tab));
    if (tab.connId) api.query.release(tab.connId, tab.id).catch(() => {});
    if (tab.grid) tab.grid.destroy();
  }
  const gone = new Set(doomed.map((t) => t.id));
  state.tabs = state.tabs.filter((t) => !gone.has(t.id));

  if (!state.tabs.length) {
    // The window is never left with nothing in it.
    state.activeTabId = null;
    newTab();
    return;
  }
  if (gone.has(state.activeTabId)) {
    state.activeTabId = state.tabs[0].id;
    editor.swapState(state.tabs[0].editorState);
  }
  renderTabs();
  renderResults();
  updateToolbar();
  applyWorkareaMode();
  saveWorkspace();
  toast(`Closed ${doomed.length} tab${doomed.length === 1 ? '' : 's'}.`);
}

/**
 * Keep enough of a closing tab to bring it back.
 *
 * What comes back is the statement, the name and the connection — not the
 * result, and not edits that were staged in the grid. Those were either
 * committed or knowingly thrown away on the way out, and silently restoring a
 * discarded edit would be worse than losing it.
 */
const CLOSED_TABS_KEPT = 20;

function rememberClosed(tab, index) {
  const live = tab.id === state.activeTabId && editor;
  const sql = live ? editor.getValue() : tab.editorState.doc.toString();
  // An empty scratch tab is not something anyone wants back.
  if (!sql.trim()) return;
  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  state.closedTabs.push({
    title: tab.title,
    sql,
    kind: tab.kind,
    source: tab.source || null,
    savedId: conn ? conn.savedId : (tab.savedId || null),
    index,
  });
  if (state.closedTabs.length > CLOSED_TABS_KEPT) state.closedTabs.shift();
}

/** Ctrl+Shift+T: the tab closed most recently, back where it was. */
function reopenClosedTab() {
  const rec = state.closedTabs.pop();
  if (!rec) { toast('No closed tab to reopen.'); return; }
  const conn = rec.savedId ? liveFor(rec.savedId) : null;
  // A browse tab is its rows, so it only comes back as one if there is a
  // connection to fetch them from; otherwise the statement is what there is.
  const asData = rec.kind === 'data' && !!conn;
  const tab = newTab({
    title: rec.title,
    sql: rec.sql,
    connId: conn ? conn.id : null,
    kind: asData ? 'data' : 'query',
    run: asData,
  });
  if (!conn) tab.savedId = rec.savedId;       // reattached when that connection opens
  if (asData) tab.source = rec.source;

  // Back to where it was in the strip, as near as the strip still allows.
  const at = state.tabs.indexOf(tab);
  const want = Math.max(0, Math.min(state.tabs.length - 1, rec.index));
  if (at !== want) {
    state.tabs.splice(at, 1);
    state.tabs.splice(want, 0, tab);
  }
  renderTabs();
  renderSidebar();
  applyWorkareaMode();
  saveWorkspace();
}

const closeAllTabs = () => closeTabs([...state.tabs], { what: 'tabs' });
const closeOtherTabs = () => closeTabs(
  state.tabs.filter((t) => t.id !== state.activeTabId), { what: 'other tabs' });

/**
 * Hide the tree, for a laptop screen where it is eating a third of the width.
 *
 * A class rather than a width of zero: the resizer goes with it, so there is
 * no invisible one-pixel strip left behind to catch the pointer, and the width
 * you chose is still there when it comes back.
 */
function toggleSidebar(show) {
  const next = show === undefined ? !state.sidebarHidden : !show;
  state.sidebarHidden = next;
  document.body.classList.toggle('no-sidebar', next);
  if (el.sidebarToggle) {
    el.sidebarToggle.setAttribute('aria-pressed', String(!next));
    el.sidebarToggle.title = next ? 'Show sidebar (Ctrl+B)' : 'Hide sidebar (Ctrl+B)';
  }
  saveWorkspace();
  // The grid measures itself against the space it has.
  const tab = activeTab();
  if (tab && tab.grid) tab.grid.render();
}

/**
 * Ask the server to recount, then re-read the tree so you can see that it did.
 *
 * The numbers beside the tables are the planner's estimates, and the server
 * only refreshes them when it gets round to the table. Doing this without the
 * refresh afterwards would leave the sidebar showing exactly what it showed
 * before, which looks like nothing happened.
 */
async function analyzeDatabase() {
  const connId = state.activeConnId;
  const conn = connId ? state.conns.get(connId) : null;
  if (!conn) { toast('No connection.'); return; }

  setStatus('Updating statistics…');
  try {
    const r = await api.connections.analyze(connId);
    await loadSchema(connId);
    toast(`Statistics updated · ${fmtMs(r.elapsedMs)}`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    setStatus('');
  }
}

/** The database picker, from the keyboard rather than the connection's row. */
function openDatabaseForActive() {
  const connId = state.activeConnId;
  if (!connId || !state.conns.has(connId)) { toast('No connection to switch database on.'); return; }
  const row = el.tree.querySelector(`[data-dbpicker="${connId}"]`)
    || el.tree.querySelector('.tree-row.conn.live')
    || el.tree;
  openDatabasePicker(connId, row);
}

/**
 * The DDL of whatever table you are looking at: the one being browsed, or the
 * one the result came from. Typing a query about a table is exactly when you
 * cannot remember whether the column is text or varchar.
 */
async function showTableDdl() {
  const tab = activeTab();
  if (!tab || !tab.connId) { toast('No connection.'); return; }
  const res = tab.results[tab.activeResult];
  const source = tab.source || (res && res.source);
  if (!source || !source.table) {
    toast('No table here — browse one, or run a query that reads from a single table.');
    return;
  }
  try {
    const text = await api.connections.ddl(tab.connId, source.schema, source.table);
    newTab({ title: `${source.table} DDL`, sql: `${text}\n`, connId: tab.connId });
  } catch (err) { toast(err.message, 'err'); }
}

function cycleTab(delta) {
  if (state.tabs.length < 2) return;
  const i = state.tabs.findIndex((t) => t.id === state.activeTabId);
  const next = state.tabs[(i + delta + state.tabs.length) % state.tabs.length];
  selectTab(next.id);
}

function renderTabs() {
  const parts = state.tabs.map((t) => {
    const conn = t.connId ? state.conns.get(t.connId) : null;
    const saved = conn ? state.saved.find((x) => x.id === conn.savedId) : null;
    const dirty = t.grid && t.grid.dirtyCount() ? '<span class="t-dirty"></span>' : '';
    const stripe = saved && saved.color
      ? `<span class="t-color" style="background:${esc(saved.color)}"></span>` : '';
    return `<div class="tab${t.id === state.activeTabId ? ' active' : ''}" data-tab="${t.id}" title="${esc(conn ? conn.name + ' · ' + conn.database : 'No connection')}">
      ${stripe}${dirty}<span class="t-label">${esc(t.title)}</span>
      <button class="t-close" data-close="${t.id}">×</button>
    </div>`;
  });
  parts.push('<button class="tab-add" id="tab-add" title="New tab (Ctrl+T)">+</button>');
  el.tabstrip.innerHTML = parts.join('');
  showActiveTab();
  updateTabOverflow();
}

/**
 * Keep the tab you are on where you can see it.
 *
 * `scrollIntoView` on its own jumps the whole strip around when the tab is
 * already visible, so this only moves when it has to, and only as far as it
 * has to.
 */
function showActiveTab() {
  const tab = el.tabstrip.querySelector('.tab.active');
  if (!tab) return;
  const strip = el.tabstrip.getBoundingClientRect();
  const at = tab.getBoundingClientRect();
  if (at.left < strip.left) el.tabstrip.scrollLeft -= strip.left - at.left;
  else if (at.right > strip.right) el.tabstrip.scrollLeft += at.right - strip.right;
}

/** The button only appears when there is something it could show you. */
function updateTabOverflow() {
  if (!el.tabOverflow) return;
  const strip = el.tabstrip;
  const hidden = strip.scrollWidth - strip.clientWidth > 2;
  el.tabOverflow.hidden = !hidden;
  if (hidden) el.tabOverflow.title = `All ${state.tabs.length} tabs`;
  // Fade whichever end has more behind it, so a half-cut tab reads as "there
  // is more this way" rather than as a rendering fault.
  strip.classList.toggle('fade-left', hidden && strip.scrollLeft > 2);
  strip.classList.toggle('fade-right',
    hidden && strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 2);
}

/** Every tab at once, for when the strip has run out of room. */
function openTabList(anchor) {
  showMenu([
    { header: `${state.tabs.length} tab${state.tabs.length === 1 ? '' : 's'}` },
    ...state.tabs.map((t) => {
      const conn = t.connId ? state.conns.get(t.connId) : null;
      const current = t.id === state.activeTabId;
      return {
        label: t.title,
        sub: current ? '\u2713' : (conn ? conn.database : ''),
        disabled: current,
        run: () => selectTab(t.id),
      };
    }),
  ], anchor || el.tabOverflow);
}

// A vertical wheel over a strip that only scrolls sideways does nothing at
// all by default, which reads as "these tabs are stuck".
el.tabstrip.addEventListener('wheel', (e) => {
  if (e.deltaY === 0 || e.ctrlKey) return;      // Ctrl+wheel is zoom
  const before = el.tabstrip.scrollLeft;
  el.tabstrip.scrollLeft += e.deltaY;
  if (el.tabstrip.scrollLeft !== before) e.preventDefault();
}, { passive: false });

el.tabstrip.addEventListener('scroll', () => updateTabOverflow());
window.addEventListener('resize', () => { showActiveTab(); updateTabOverflow(); });

el.tabOverflow.addEventListener('click', () => openTabList(el.tabOverflow));
el.sidebarToggle.addEventListener('click', () => toggleSidebar());

el.tabstrip.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) { closeTab(close.dataset.close); return; }
  if (e.target.id === 'tab-add') { newTab(); return; }
  const tab = e.target.closest('[data-tab]');
  if (tab) selectTab(tab.dataset.tab);
});

/* --------------------------- connections --------------------------- */

async function refreshSaved() {
  state.saved = await api.connections.list();
  renderConnBar();
}

function renderConnBar() {
  const n = state.saved.length;
  const open = state.conns.size;
  el.connBar.innerHTML =
    `<div class="conn-head">
       <span class="conn-head-label">Connections${n ? ` · ${open}/${n} open` : ''}</span>
       <button class="mini-btn" data-manage="1" title="Manage connections (Ctrl+Shift+O)">Manage</button>
     </div>`;
}

el.connBar.addEventListener('click', (e) => {
  if (e.target.closest('[data-manage]')) openConnectionManager();
});

/** The live connection for a saved record, if it is currently open. */
function liveFor(savedId) {
  return [...state.conns.values()].find((c) => c.savedId === savedId) || null;
}

/** Make `connId` the active connection and bind the current tab to it. */
function focusConnection(connId, { bindTab = true } = {}) {
  if (!state.conns.has(connId)) return;
  state.activeConnId = connId;
  const t = activeTab();
  if (t && bindTab && t.connId !== connId) bindTabToConnection(t, connId);
  const conn = state.conns.get(connId);
  if (conn && conn.tree) editor.setSchema(conn.tree);
  renderSidebar();
  renderTabs();
  renderStatus();
  updateToolbar();
}

/** Point a tab at a different connection, releasing its old backend session. */
function bindTabToConnection(tab, connId) {
  if (tab.connId === connId) return;
  if (tab.connId) api.query.release(tab.connId, tab.id).catch(() => {});
  tab.connId = connId;
  const conn = state.conns.get(connId);
  tab.savedId = conn ? conn.savedId : null;
  tab.filterBaseSql = null;
  saveWorkspace();
}

async function connect(savedId, overrides) {
  const saved = state.saved.find((s) => s.id === savedId);
  setStatus(`Connecting to ${saved ? saved.name : savedId}…`);
  try {
    const info = await api.connections.open(savedId, overrides);
    state.conns.set(info.id, {
      id: info.id,
      savedId,
      name: info.name,
      database: info.database,
      serverVersion: info.serverVersion,
      engine: info.engine || 'postgres',
      engineLabel: info.engineLabel || 'PostgreSQL',
      hasSchemas: info.hasSchemas !== false,
      readOnly: !!info.readOnly,
      tree: null,
      expanded: new Set(),
    });
    state.activeConnId = info.id;
    state.expandedConns.add(savedId);
    for (const t of state.tabs) {
      if (!t.connId && t.savedId === savedId) t.connId = info.id;
    }
    const t = activeTab();
    if (t && !t.connId) t.connId = info.id;
    renderSidebar();
    await loadSchema(info.id);
    toast(`Connected to ${info.name} · ${info.engineLabel || 'PostgreSQL'} ${info.serverVersion}`, 'ok');
    updateToolbar();
    renderStatus();
    return info.id;
  } catch (err) {
    const message = err.message || '';
    // An SSH failure also says "password", and asking for the database password
    // would be both the wrong question and — at startup, where nobody is there
    // to answer — a modal the app never gets past.
    const isSsh = message.startsWith('SSH:');
    if (!isSsh && /password|authentication/i.test(message)) {
      const pw = await promptPassword(saved ? saved.name : 'connection');
      if (pw != null) return connect(savedId, { password: pw });
    }
    toast(`Connect failed: ${message}`, 'err');
    setStatus(message);
    state.lastConnectError = message;
    renderSidebar();
    return null;
  }
}

async function disconnect(connId) {
  const conn = state.conns.get(connId);
  if (!conn) return;
  for (const t of state.tabs) if (t.connId === connId) t.connId = null;
  state.conns.delete(connId);
  state.expandedConns.delete(conn.savedId);
  if (state.activeConnId === connId) state.activeConnId = [...state.conns.keys()][0] || null;
  await api.connections.close(connId).catch(() => {});
  renderSidebar();
  renderStatus();
  updateToolbar();
}

async function loadSchema(connId) {
  const conn = state.conns.get(connId);
  if (!conn) return;
  setStatus('Loading schema…');
  try {
    const tree = await api.connections.schema(connId);
    conn.tree = tree;
    conn.fks = null;          // re-read alongside the schema
    conn.objects = null;      // and so does the object catalogue
    // An exact count is only exact as of when it was taken. A refresh is the
    // user saying "show me how things are now", so the old figures go rather
    // than sit there looking current.
    conn.exact = new Map();
    if (!conn.expanded.size) {
      // Open something with tables in it. Empty schemas are listed now, and a
      // database whose public schema is empty would otherwise open on a schema
      // showing nothing, which looks like a failure to load.
      const used = tree.schemas.filter((s) => s.relations.length);
      const first = used.find((s) => s.name === 'public') || used[0] || tree.schemas[0];
      if (first) conn.expanded.add(`schema:${first.name}`);
    }
    renderSidebar();
    if (connId === state.activeConnId) editor.setSchema(tree);
    // A result drawn before the schema arrived has no comments on its headers
    // yet. Only the tab on screen is done here: a grid that is hidden has no
    // height to draw its rows into, and re-rendering it would leave it showing
    // a dozen rows until someone scrolled. The others catch up when shown.
    const shown = activeTab();
    if (shown && shown.connId === connId) markColumnNotes(shown);
    setStatus('');
  } catch (err) {
    toast(`Schema load failed: ${err.message}`, 'err');
    setStatus('');
  }
}

/* ------------------------------- tree ------------------------------- */

/**
 * One tree rooted at every saved connection, so several can be open and
 * expanded side by side and you can jump between them without disconnecting.
 */
function renderSidebar() {
  renderConnBar();
  const needle = state.filter.trim().toLowerCase();
  const out = [];
  let shownTotal = 0;

  if (!state.saved.length) {
    el.tree.innerHTML = '<div class="tree-empty">No connections yet.<br><button class="btn small" data-newconn="1">Add one</button></div>';
    el.sidebarFoot.textContent = '';
    return;
  }

  let lastGroup = null;
  for (const saved of state.saved) {
    const group = (saved.group || '').trim();
    if (group !== lastGroup) {
      if (group) out.push(`<div class="tree-group-label">${esc(group)}</div>`);
      lastGroup = group;
    }

    const live = liveFor(saved.id);
    const isActive = live && live.id === state.activeConnId;
    const open = live && state.expandedConns.has(saved.id);
    const colorBar = saved.color ? `<span class="conn-color" style="background:${esc(saved.color)}"></span>` : '';

    out.push(`<div class="tree-row conn${live ? ' live' : ''}${isActive ? ' active' : ''}" data-conn="${esc(saved.id)}"
        title="${esc(saved.user ? saved.user + '@' : '')}${esc(saved.host)}:${saved.port}/${esc(saved.database)}${saved.readOnly ? ' · read-only' : ''}">
      ${colorBar}
      <span class="twisty">${live ? (open ? '&#9662;' : '&#9656;') : ''}</span>
      <span class="dot"></span>
      <span class="name">${esc(saved.name)}</span>
      ${saved.readOnly ? '<span class="ro-flag" title="read-only">RO</span>' : ''}
      ${live
    ? `<button class="meta db-pick" data-dbpicker="${esc(live.id)}"
         title="${esc(live.database)} — click to open a different database on this server">${esc(live.database)}</button>`
    : '<span class="meta"></span>'}
      <button class="row-btn" data-connmenu="${esc(saved.id)}" title="Connection actions">&#8943;</button>
    </div>`);

    if (!open || !live) continue;
    if (!live.tree) { out.push('<div class="tree-row loading">loading schema...</div>'); continue; }

    const anyRelations = live.tree.schemas.some((x) => x.relations.length);
    if (!anyRelations && !needle) {
      out.push(emptyDatabaseRows(live));
      continue;
    }

    // Pinned tables first. A database with a couple of hundred tables is mostly
    // tables you never open, and the handful you do should not need finding.
    const pinned = pinnedRelations(live, saved.id)
      .filter((p) => !needle || p.rel.name.toLowerCase().includes(needle));
    if (pinned.length) {
      out.push(`<div class="tree-row pin-head"><span class="name">Pinned</span><span class="meta">${pinned.length}</span></div>`);
      for (const { schema, rel } of pinned) out.push(relationRow(live, schema, rel, { pinned: true }));
    }

    for (const sch of live.tree.schemas) {
      const relations = needle
        ? sch.relations.filter((r) =>
            r.name.toLowerCase().includes(needle) ||
            r.columns.some((c) => c.name.toLowerCase().includes(needle)))
        : sch.relations;
      if (needle && !relations.length) continue;

      const key = `schema:${sch.name}`;
      const sopen = needle ? true : live.expanded.has(key);
      out.push(`<div class="tree-row schema" data-conn-scope="${esc(live.id)}" data-schema="${esc(sch.name)}" data-toggle="${esc(key)}" title="${esc(sch.name)} — right-click to add a table">
        <span class="twisty">${sopen ? '&#9662;' : '&#9656;'}</span>
        <span class="name">${esc(sch.name)}</span>
        <span class="meta">${relations.length}</span>
      </div>`);
      if (!sopen) continue;

      out.push(schemaObjectRows(live, sch.name, needle));

      for (const r of relations) {
        shownTotal++;
        const ckey = `rel:${sch.name}.${r.name}`;
        const copen = live.expanded.has(ckey);
        out.push(relationRow(live, sch.name, r));
        if (copen) {
          for (const c of r.columns) {
            out.push(`<div class="tree-row column" data-conn-scope="${esc(live.id)}" data-column="${esc(sch.name)}|${esc(r.name)}|${esc(c.name)}" title="${esc(c.name)} ${esc(c.type)}${c.comment ? `\n${esc(c.comment)}` : ''} — right-click to change it">
              <span class="name">${c.isPk ? '<span class="pk">PK </span>' : ''}${esc(c.name)}</span>
              <span class="ctype">${esc(c.type)}</span>
            </div>`);
          }
          out.push(objectRows(live, sch.name, r.name));
        }
      }
    }
  }

  el.tree.innerHTML = out.join('') || '<div class="tree-empty">No matches.</div>';
  const act = state.conns.get(state.activeConnId);
  el.sidebarFoot.textContent = act
    ? `${act.database} · ${act.engineLabel || 'PostgreSQL'} ${act.serverVersion}${needle ? ` · ${shownTotal} matches` : ''}`
    : `${state.saved.length} saved · none connected`;
}

const kindLabel = (k) => ({ r: 'T', p: 'P', v: 'V', m: 'MV', f: 'F' }[k] || '?');

const relKeyOf = (schema, name) => `${schema}|${name}`;

/** The pinned tables of a connection that still exist, in the order they were pinned. */
function pinnedRelations(live, savedId) {
  const out = [];
  for (const key of state.pins[savedId] || []) {
    const [schema, name] = key.split('|');
    const rel = findRelation(live, schema, name);
    // A pin for a table that is not here is kept, not shown: the connection
    // may simply be pointed at a different database for the moment.
    if (rel) out.push({ schema, rel });
  }
  return out;
}

const isPinned = (savedId, schema, name) =>
  (state.pins[savedId] || []).includes(relKeyOf(schema, name));

function togglePin(savedId, schema, name) {
  const key = relKeyOf(schema, name);
  const list = state.pins[savedId] || [];
  state.pins[savedId] = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
  if (!state.pins[savedId].length) delete state.pins[savedId];
  renderSidebar();
  saveWorkspace();
}

/**
 * What goes beside a table: the exact count if one has been asked for, the
 * planner's estimate otherwise.
 *
 * The two are written differently on purpose. An estimate is rounded ("8.0k")
 * and an exact count is every digit ("8,000"), so a figure can be told from a
 * guess at a glance — and an exact zero is shown, where an estimate of zero is
 * left blank because it cannot be told from "never measured".
 */
function rowCountMeta(live, schema, r) {
  const exact = live.exact && live.exact.get(relKeyOf(schema, r.name));
  if (exact) {
    return `<span class="meta exact" title="${esc(`${fmtNum(exact.count)} rows, counted at ${exact.at} — right-click to count again`)}">${fmtNum(exact.count)}</span>`;
  }
  return `<span class="meta">${r.estRows > 0 ? approx(r.estRows) : ''}</span>`;
}

/** One table's row in the tree — used for the pinned copy as well as the real one. */
function relationRow(live, schema, r, { pinned = false } = {}) {
  const ckey = `rel:${schema}.${r.name}`;
  const copen = live.expanded.has(ckey);
  const isOpen = tabForTable(live.id, schema, r.name);
  const many = live.tree.schemas.filter((x) => x.relations.length).length > 1;
  const title = `${schema}.${r.name}${r.comment ? ` — ${r.comment}` : ''}`
    + (pinned ? ' — pinned; click to browse' : ' — click to browse, arrow for columns');
  return `<div class="tree-row rel${isOpen ? ' browsing' : ''}${pinned ? ' pinned' : ''}" data-conn-scope="${esc(live.id)}" data-rel="${esc(schema)}|${esc(r.name)}" title="${esc(title)}">
    ${pinned
    ? '<span class="twisty pin-mark" aria-hidden="true">&#9679;</span>'
    : `<span class="twisty" data-toggle="${esc(ckey)}" data-conn-scope="${esc(live.id)}">${copen ? '&#9662;' : '&#9656;'}</span>`}
    <span class="kind ${r.kind}">${kindLabel(r.kind)}</span>
    <span class="name">${esc(r.name)}${pinned && many ? `<span class="pin-schema">${esc(schema)}</span>` : ''}</span>
    ${rowCountMeta(live, schema, r)}
  </div>`;
}

/**
 * Count a table for real, and put the figure where the estimate was.
 *
 * It reads the table, so it is asked for rather than done — on a big one it
 * takes as long as that takes, and the status bar says it is happening.
 */
async function countTableRows(connId, schema, name) {
  const conn = state.conns.get(connId);
  if (!conn) return;
  setStatus(`Counting ${schema}.${name}…`);
  try {
    const r = await api.connections.countTable(connId, schema, name);
    if (!conn.exact) conn.exact = new Map();
    conn.exact.set(relKeyOf(schema, name), {
      count: r.count,
      at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    renderSidebar();
    toast(`${schema}.${name} holds ${fmtNum(r.count)} row${r.count === 1 ? '' : 's'} · counted in ${fmtMs(r.elapsedMs)}`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    setStatus('');
  }
}

/**
 * Every database on this server, so you can move between them without editing
 * the connection. One server usually holds several — an app database beside
 * its test twin — and having to go through the dialog to look at the other one
 * is the sort of friction you stop noticing and just put up with.
 */
function openDatabasePicker(connId, anchorEl) {
  const live = state.conns.get(connId);
  if (!live) return;
  const names = (live.tree && live.tree.databases) || [];

  if (!names.length) {
    // The list arrives with the schema, so before that there is nothing to show.
    showMenu([{ header: 'Databases' }, { label: 'Still reading the server…', disabled: true }], anchorEl);
    return;
  }

  showMenu([
    { header: `${live.name} · ${names.length} database${names.length === 1 ? '' : 's'}` },
    ...names.map((name) => ({
      label: name,
      // The one you are in is shown as a tick rather than being left out, so the
      // list is the same shape every time you open it.
      sub: name === live.database ? '✓' : '',
      disabled: name === live.database,
      run: () => switchDatabase(connId, name),
    })),
    { sep: true },
    // Here because this is where you come looking when the one you want is not
    // on the server yet.
    ...schemaops.connectionMenuItems({
      connId,
      engine: live.engine || 'postgres',
      readOnly: !!live.readOnly,
      database: live.database,
    }),
  ], anchorEl);
}

/**
 * A connection can succeed and still show nothing, because it opened a database
 * that happens to be empty — `postgres` is the usual one, since it is the
 * default in the connection dialog and exists on every server. A blank sidebar
 * with a green dot beside it is a confusing way to find that out, so say it,
 * and list what else is on the server.
 */
function emptyDatabaseRows(live) {
  const here = live.database || '';
  const others = (live.tree.databases || []).filter((d) => d !== here);
  const out = [`<div class="db-empty">
    <div class="db-empty-head">No tables in <strong>${esc(here)}</strong>.</div>`];

  if (others.length) {
    out.push(`<div class="db-empty-sub">This server also has:</div>`);
    for (const d of others) {
      out.push(`<button class="db-switch" data-switchdb="${esc(live.id)}|${esc(d)}"
        title="Reconnect ${esc(live.name)} to ${esc(d)} and remember it">${esc(d)}</button>`);
    }
  } else {
    out.push('<div class="db-empty-sub">There are no other databases on this server.</div>');
  }
  out.push('</div>');
  return out.join('');
}

/**
 * Point a saved connection at a different database and reopen it. The choice is
 * saved, because having to make it twice would be the annoying half of this.
 */
async function switchDatabase(connId, database) {
  const live = state.conns.get(connId);
  if (!live) return;
  const saved = state.saved.find((x) => x.id === live.savedId);
  if (!saved) { toast('That connection is not saved any more.', 'err'); return; }
  try {
    // The password is left out on purpose: undefined means "keep the stored one".
    await api.connections.save({ ...saved, password: undefined, database });
    await refreshSaved();
    await disconnect(connId);
    await connect(saved.id);
    toast(`${saved.name} now opens ${database}.`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

const bytesShort = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v < 1024) return `${v}B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)}kB`;
  if (v < 1024 * 1024 * 1024) return `${Math.round(v / 1024 / 1024)}MB`;
  return `${(v / 1024 / 1024 / 1024).toFixed(1)}GB`;
};

/**
 * Indexes, keys and triggers under an expanded table.
 *
 * The catalogue is fetched once per connection, the first time anything is
 * expanded, rather than alongside the schema — a database with thousands of
 * tables should not pay for it on every refresh.
 */
function objectRows(live, schema, table) {
  if (!live.objects) { loadObjects(live.id); return '<div class="tree-row loading sub">reading objects…</div>'; }
  const t = live.objects.byTable[`${schema}.${table}`];
  if (!t) return '';
  const out = [];
  const group = (label, rows, render) => {
    if (!rows.length) return;
    out.push(`<div class="tree-row objgroup"><span class="name">${esc(label)}</span><span class="meta">${rows.length}</span></div>`);
    for (const r of rows) out.push(render(r));
  };

  group('Indexes', t.indexes, (i) => `
    <div class="tree-row object" data-conn-scope="${esc(live.id)}"
         data-index="${esc(schema)}|${esc(table)}|${esc(i.name)}${i.primary ? '|pk' : ''}"
         title="${esc(i.definition || '')}">
      <span class="kind idx">${i.primary ? 'PK' : i.unique ? 'UQ' : 'IX'}</span>
      <span class="name">${esc(i.name)}</span>
      <span class="meta">${esc(bytesShort(i.bytes))}</span>
    </div>`);

  // A primary key and its index are the same thing said twice, and the index
  // list above already showed it.
  group('Keys', t.constraints.filter((c) => c.type !== 'primary key' && c.type !== 'unique'), (c) => `
    <div class="tree-row object" title="${esc(c.definition || '')}">
      <span class="kind con">${esc(String(c.type || '?').split(' ').map((w) => w[0]).join('').toUpperCase())}</span>
      <span class="name">${esc(c.name)}</span>
      <span class="meta">${esc(c.type)}</span>
    </div>`);

  group('Triggers', t.triggers, (g) => `
    <div class="tree-row object${g.enabled === false ? ' off' : ''}" title="${esc(g.definition || '')}">
      <span class="kind trg">TR</span>
      <span class="name">${esc(g.name)}</span>
      <span class="meta">${g.enabled === false ? 'disabled' : ''}</span>
    </div>`);

  return out.join('');
}

/** Functions and sequences, which belong to the schema rather than a table. */
function schemaObjectRows(live, schema, needle) {
  if (!live.objects) return '';
  const s = live.objects.bySchema[schema];
  if (!s) return '';
  const out = [];
  const folder = (label, rows, key, render) => {
    const matching = needle ? rows.filter((r) => r.name.toLowerCase().includes(needle)) : rows;
    if (!matching.length) return;
    const open = needle ? true : live.expanded.has(key);
    out.push(`<div class="tree-row objgroup folder" data-conn-scope="${esc(live.id)}" data-toggle="${esc(key)}">
      <span class="twisty">${open ? '&#9662;' : '&#9656;'}</span>
      <span class="name">${esc(label)}</span><span class="meta">${matching.length}</span>
    </div>`);
    if (open) for (const r of matching) out.push(render(r));
  };

  folder('Functions', s.routines, `routines:${schema}`, (r) => `
    <div class="tree-row object" title="${esc(`${r.kind} ${r.name}(${r.args || ''})${r.returns ? ` returns ${r.returns}` : ''}`)}">
      <span class="kind fn">${r.kind === 'procedure' ? 'PR' : 'FN'}</span>
      <span class="name">${esc(r.name)}</span>
      <span class="meta">${esc(r.returns || '')}</span>
    </div>`);

  folder('Sequences', s.sequences, `sequences:${schema}`, (r) => `
    <div class="tree-row object" title="${esc(`${r.name} — starts at ${r.start_value}, step ${r.increment}`)}">
      <span class="kind seq">SQ</span>
      <span class="name">${esc(r.name)}</span>
      <span class="meta">${esc(r.type || '')}</span>
    </div>`);

  return out.join('');
}

/** Fetch the object catalogue once per connection, then redraw. */
async function loadObjects(connId) {
  const conn = state.conns.get(connId);
  if (!conn || conn.objectsLoading || conn.objects) return;
  conn.objectsLoading = true;
  try {
    conn.objects = await api.connections.objects(connId);
  } catch (err) {
    conn.objects = { byTable: {}, bySchema: {}, counts: {}, error: err.message };
  } finally {
    conn.objectsLoading = false;
    renderSidebar();
  }
}

/** The loaded schema is the only description of a relation the renderer has. */
function findRelation(conn, schema, name) {
  if (!conn || !conn.tree) return null;
  const sch = conn.tree.schemas.find((x) => x.name === schema);
  return sch ? sch.relations.find((r) => r.name === name) || null : null;
}

function findColumn(conn, schema, table, colName) {
  const rel = findRelation(conn, schema, table);
  return rel ? rel.columns.find((c) => c.name === colName) || null : null;
}

dbsearch.wire({
  showOverlay: (node, opts) => showOverlay(node, opts),
  search: (connId, opts) => api.connections.search(connId, `search:${connId}`, opts),
  // Stop between tables: the running query is cancelled on its own session and
  // the loop notices, rather than the search carrying on regardless.
  cancel: (connId) => api.query.cancel(connId, `search:${connId}`),
  connName: (connId) => {
    const c = state.conns.get(connId);
    return c ? `${c.name} · ${c.database}` : '';
  },
  openMatch: async (connId, match, how) => {
    try {
      const where = await api.connections.searchFilter(connId, {
        column: match.column, needle: how.needle, mode: how.mode, caseSensitive: how.caseSensitive,
      });
      openTableTab(match.schema, match.table, connId);
      // The tab has to finish its first query before a filter means anything.
      await waitForResult();
      showFilterBar();
      el.fbInput.value = where;
      await applyWhere(where);
    } catch (err) { toast(err.message, 'err'); }
  },
  toast: (m, kind) => toast(m, kind),
});

health.wire({
  showOverlay: (node, opts) => showOverlay(node, opts),
  stats: (connId) => api.connections.serverStats(connId),
  metrics: () => api.app.metrics(),
  // What this window is actually holding, which is the other half of "why is
  // it using that much memory".
  grids: () => {
    let rows = 0;
    let dirty = 0;
    for (const t of state.tabs) {
      if (!t.grid) continue;
      rows += t.grid.rows.length;
      dirty += t.grid.dirtyCount();
    }
    return { tabs: state.tabs.length, rows, dirty };
  },
  connName: (connId) => {
    const c = state.conns.get(connId);
    return c ? `${c.name} · ${c.database}` : '';
  },
  copy: (text) => api.ui.copy(text),
  toast: (m, kind) => toast(m, kind),
});

processes.wire({
  showOverlay: (node, opts) => showOverlay(node, opts),
  list: (connId) => api.connections.processList(connId),
  kill: (connId, pid, opts) => api.connections.killQuery(connId, pid, opts),
  confirm: (opts) => confirm.ask(opts),
  copy: (text) => api.ui.copy(text),
  toast: (m, kind) => toast(m, kind),
  connName: (connId) => {
    const c = state.conns.get(connId);
    return c ? `${c.name} · ${c.engineLabel || ''}` : '';
  },
});

transfer.wire({
  showOverlay: (node) => showOverlay(node),
  saveText: (name, text, opts) => api.files.saveText(name, text, opts),
  openText: (opts) => api.files.openText(opts),
  importRows: (connId, spec) => api.connections.importRows(connId, spec),
  // New rows change the row estimate in the tree, and may have changed nothing
  // else; re-reading the schema is cheap next to the import itself.
  refresh: (connId) => loadSchema(connId),
  copy: (text) => api.ui.copy(text),
  toast: (m, kind) => toast(m, kind),
});

schemaops.wire({
  showOverlay: (node) => showOverlay(node),
  runDdl: (connId, sql) => api.connections.runDdl(connId, sql),
  // A schema change invalidates autocomplete, the tree and the FK map, so the
  // whole thing is re-read rather than patched.
  refresh: (connId) => loadSchema(connId),
  confirm: (opts) => confirm.ask(opts),
  copy: (text) => api.ui.copy(text),
  toast: (m) => toast(m),
  openSql: (sql, connId) => newTab({ title: 'Schema change', sql: `${sql}\n`, connId }),
});

function approx(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

el.tree.addEventListener('click', async (e) => {
  if (e.target.closest('[data-newconn]')) { openConnectionDialog(null); return; }

  const picker = e.target.closest('[data-dbpicker]');
  if (picker) {
    e.stopPropagation();
    openDatabasePicker(picker.dataset.dbpicker, picker);
    return;
  }

  const swap = e.target.closest('[data-switchdb]');
  if (swap) {
    e.stopPropagation();
    const [connId, database] = swap.dataset.switchdb.split('|');
    await switchDatabase(connId, database);
    return;
  }

  const menuBtn = e.target.closest('[data-connmenu]');
  if (menuBtn) {
    e.stopPropagation();
    openConnectionMenu(menuBtn.dataset.connmenu, menuBtn);
    return;
  }

  // A connection row: connect if needed, otherwise focus it and fold open/closed.
  const connRow = e.target.closest('[data-conn]');
  if (connRow) {
    const savedId = connRow.dataset.conn;
    const live = liveFor(savedId);
    if (!live) {
      const id = await connect(savedId);
      if (id) state.expandedConns.add(savedId);
      renderSidebar();
      return;
    }
    if (state.activeConnId !== live.id) {
      state.expandedConns.add(savedId);
      focusConnection(live.id);
      return;
    }
    if (state.expandedConns.has(savedId)) state.expandedConns.delete(savedId);
    else state.expandedConns.add(savedId);
    renderSidebar();
    return;
  }

  // The twisty folds a schema or table open; clicking anywhere else on a table
  // row browses it, which is the common case.
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) {
    const conn = state.conns.get(toggle.dataset.connScope);
    if (!conn) return;
    if (conn.id !== state.activeConnId) focusConnection(conn.id);
    const key = toggle.dataset.toggle;
    if (conn.expanded.has(key)) conn.expanded.delete(key);
    else conn.expanded.add(key);
    renderSidebar();
    return;
  }

  const relRow = e.target.closest('[data-rel]');
  if (relRow) {
    const conn = state.conns.get(relRow.dataset.connScope);
    if (!conn) return;
    if (conn.id !== state.activeConnId) focusConnection(conn.id);
    const [schema, name] = relRow.dataset.rel.split('|');
    browseTable(schema, name, conn.id).catch((err) => toast(err.message, 'err'));
  }
});

el.tree.addEventListener('dblclick', (e) => {
  const row = e.target.closest('[data-rel]');
  if (!row) return;
  const conn = state.conns.get(row.dataset.connScope);
  if (!conn) return;
  if (conn.id !== state.activeConnId) focusConnection(conn.id);
  const [schema, name] = row.dataset.rel.split('|');
  openTableTab(schema, name, conn.id);      // a separate, persistent query tab
});

el.tree.addEventListener('contextmenu', async (e) => {
  const colRow = e.target.closest('[data-column]');
  if (colRow) {
    e.preventDefault();
    const conn = state.conns.get(colRow.dataset.connScope);
    if (!conn) return;
    const [schema, table, colName] = colRow.dataset.column.split('|');
    const column = findColumn(conn, schema, table, colName);
    if (!column) return;
    showMenu([
      { header: `${table}.${colName}` },
      { label: 'Copy name', run: () => { api.ui.copy(colName); toast('Copied.'); } },
      { sep: true },
      ...schemaops.columnMenuItems({
        connId: conn.id, schema, table, column,
        readOnly: !!conn.readOnly, engine: conn.engine || 'postgres',
      }),
    ], colRow);
    return;
  }

  const relRow = e.target.closest('[data-rel]');
  if (relRow) {
    e.preventDefault();
    const conn = state.conns.get(relRow.dataset.connScope);
    if (!conn) return;
    const [schema, name] = relRow.dataset.rel.split('|');
    const rel = findRelation(conn, schema, name);
    showMenu([
      { header: `${schema}.${name}` },
      { label: 'Browse', run: () => openTableTab(schema, name, conn.id) },
      {
        label: 'Show DDL',
        run: async () => {
          try {
            const text = await api.connections.ddl(conn.id, schema, name);
            newTab({ title: `${name} DDL`, sql: `${text}\n`, connId: conn.id });
          } catch (err) { toast(err.message, 'err'); }
        },
      },
      { label: 'Copy name', run: () => { api.ui.copy(`${schema}.${name}`); toast('Copied.'); } },
      {
        label: 'Count rows',
        sub: 'exact',
        run: () => countTableRows(conn.id, schema, name),
      },
      {
        label: isPinned(conn.savedId, schema, name) ? 'Unpin' : 'Pin to top',
        run: () => togglePin(conn.savedId, schema, name),
      },
      { sep: true },
      {
        label: 'Import CSV…',
        disabled: !!conn.readOnly || !rel || !(rel.kind === 'r' || rel.kind === 'p'),
        run: () => transfer.openImport({
          connId: conn.id, schema, table: name, targetColumns: rel ? rel.columns : [],
        }),
      },
      ...schemaops.tableMenuItems({
        connId: conn.id, schema, table: name,
        kind: rel ? rel.kind : 'r',
        columns: rel ? rel.columns : [],
        readOnly: !!conn.readOnly,
        engine: conn.engine || 'postgres',
      }),
    ], relRow);
    return;
  }

  const idxRow = e.target.closest('[data-index]');
  if (idxRow) {
    e.preventDefault();
    const conn = state.conns.get(idxRow.dataset.connScope);
    if (!conn) return;
    const [schema, table, name, pk] = idxRow.dataset.index.split('|');
    showMenu([
      { header: name },
      { label: 'Copy name', run: () => { api.ui.copy(name); toast('Copied.'); } },
      { sep: true },
      ...schemaops.indexMenuItems({
        connId: conn.id, schema, table, name, primary: pk === 'pk',
        readOnly: !!conn.readOnly, engine: conn.engine || 'postgres',
      }),
    ], idxRow);
    return;
  }

  const schemaRow = e.target.closest('[data-schema]');
  if (schemaRow) {
    e.preventDefault();
    const conn = state.conns.get(schemaRow.dataset.connScope);
    if (!conn) return;
    const schema = schemaRow.dataset.schema;
    showMenu([
      { header: schema },
      { label: 'Copy name', run: () => { api.ui.copy(schema); toast('Copied.'); } },
      { sep: true },
      ...schemaops.schemaMenuItems({
        connId: conn.id, schema,
        readOnly: !!conn.readOnly, engine: conn.engine || 'postgres',
      }),
    ], schemaRow);
    return;
  }

  const connRow = e.target.closest('[data-conn]');
  if (connRow) {
    e.preventDefault();
    openConnectionMenu(connRow.dataset.conn, connRow);
  }
});

el.filter.addEventListener('input', () => {
  state.filter = el.filter.value;
  renderSidebar();
});

function openTableTab(schema, name, connId) {
  const sql = `SELECT *\nFROM ${qrel(schema, name)};`;
  newTab({ title: name, sql, run: true, kind: 'data', connId: connId || state.activeConnId });
}

/** Wait for the active tab to have a result to filter, or give up quietly. */
function waitForResult(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const tab = activeTab();
      if (tab && tab.pageState && !tab.running) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(tick, 80);
    };
    tick();
  });
}

/* ----------------------------- running ----------------------------- */

async function runScript(all) {
  const tab = activeTab();
  if (!tab) return;
  if (!ensureConnection(tab)) return;
  if (tab.running) { toast('Query already running in this tab.'); return; }

  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: `The grid has ${tab.grid.changeSummary()} that have not been committed.`,
      detail: 'Running a new query discards them.',
      confirmLabel: 'Discard and run',
      destructive: true,
    });
    if (!ok) return;
  }

  let sql;
  let offset = 0;
  if (all) {
    sql = editor.getValue();
  } else {
    const st = editor.currentStatement();
    if (!st || !st.sql.trim()) { toast('Nothing to run.'); return; }
    sql = st.sql;
    offset = st.start;
  }
  if (!sql.trim()) { toast('Nothing to run.'); return; }

  // A single read-only statement goes through the pager, so sorting and
  // scrolling reach the whole result rather than the first page of it.
  const single = editor.splitStatements(sql).filter((x) => x.sql.trim());

  // Before anything runs, and before the read-only fast path, since a
  // statement that only reads is never one of these.
  if (!await confirmUnguarded(tab, single.map((x) => x.sql))) return;

  if (single.length === 1 && isReadOnlyStatement(single[0].sql)) {
    tab.pageState = newPageState(single[0].sql.trim().replace(/;+\s*$/, ''));
    tab.filterBaseSql = null;
    tab.running = true;
    updateToolbar();
    const started = Date.now();
    try {
      await loadPage(tab);
      const res = tab.results[0] || {};
      recordHistory(tab, {
        sql: tab.pageState.baseSql,
        durationMs: Date.now() - started,
        rowCount: res.error ? null : (res.rows ? res.rows.length : null),
        error: res.error ? res.error.message : null,
      });
    } finally { tab.running = false; updateToolbar(); renderTabs(); }
    return;
  }

  tab.running = true;
  tab.pageState = null;
  tab.filterBaseSql = null;          // a fresh run is the new filter base
  tab.runStarted = Date.now();
  updateToolbar();
  setStatus('Running…');
  const ticker = setInterval(() => setStatus(`Running… ${fmtMs(Date.now() - tab.runStarted)}`), 200);

  try {
    const { results } = await api.query.run(tab.connId, tab.id, sql, { maxRows: 10000 });
    results.forEach((r) => { r.docOffset = offset + (r.start || 0); });
    tab.results = results;
    tab.activeResult = results.findIndex((r) => r.error) !== -1
      ? results.findIndex((r) => r.error)
      : 0;
    renderResults();
    for (const r of results) {
      recordHistory(tab, {
        sql: r.sql,
        durationMs: r.elapsedMs,
        rowCount: r.error ? null : (r.rows && r.rows.length ? r.rows.length : r.rowCount),
        error: r.error ? r.error.message : null,
      });
    }
    const failed = results.find((r) => r.error);
    if (failed) {
      const pos = failed.error.position;
      if (pos) editor.highlightError(failed.docOffset, pos);
      setStatus('');
    } else {
      const total = results.reduce((a, r) => a + (r.elapsedMs || 0), 0);
      const rowsBack = results.reduce((a, r) => a + (r.rows ? r.rows.length : 0), 0);
      setStatus(`${results.length} statement${results.length > 1 ? 's' : ''} · ${fmtNum(rowsBack)} rows · ${fmtMs(total)}`);
    }
  } catch (err) {
    tab.results = [{ error: { message: err.message, detail: err.detail, hint: err.hint }, sql }];
    tab.activeResult = 0;
    renderResults();
    setStatus('');
  } finally {
    clearInterval(ticker);
    tab.running = false;
    updateToolbar();
    renderTabs();
  }
}

/**
 * Re-run the current result's query with column filters applied.
 * The base SQL is remembered per tab so successive edits filter the original
 * query rather than stacking wrappers on the previous filtered one.
 */
async function applyFilters(tab, specs) {
  const res = tab.results[tab.activeResult];
  if (!res || res.error || !tab.connId) return;
  if (!tab.filterBaseSql) tab.filterBaseSql = res.baseSql || res.sql;
  const baseSql = tab.filterBaseSql;

  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: `Re-running with a filter discards ${tab.grid.changeSummary()}.`,
      confirmLabel: 'Discard and filter',
      destructive: true,
    });
    if (!ok) return;
    tab.grid.discard();
  }

  setStatus(specs.length ? 'Filtering…' : 'Clearing filter…');
  tab.reloadingFilter = true;
  try {
    const { results } = await api.query.filter(tab.connId, tab.id, baseSql, specs, { maxRows: 10000 });
    const next = results[0];
    if (next.error) {
      toast(next.error.message, 'err');
      setStatus('');
      return;
    }
    next.baseSql = baseSql;
    tab.results[tab.activeResult] = next;
    renderResults();
    setStatus(
      `${fmtNum(next.rows.length)}${next.truncated ? '+' : ''} rows · ${fmtMs(next.elapsedMs)}` +
      (specs.length ? ` · ${specs.length} filter${specs.length > 1 ? 's' : ''}` : '')
    );
  } catch (err) {
    toast(`Filter failed: ${err.message}`, 'err');
    setStatus('');
  } finally {
    tab.reloadingFilter = false;
  }
}

async function cancelQuery() {
  const tab = activeTab();
  if (!tab || !tab.running || !tab.connId) return;
  try {
    await api.query.cancel(tab.connId, tab.id);
    toast('Cancel requested.');
  } catch (err) { toast(err.message, 'err'); }
}

/* -------------------------- performance tools -------------------------- */

perf.wire({
  showOverlay: (node) => showOverlay(node),
  copy: (text) => api.ui.copy(text),
  toast: (text) => toast(text),
});

/** Statements to benchmark: the selection if there is one, else the whole tab. */
function benchmarkVariants() {
  const state = editor.state;
  const sel = state.selection.main;
  const text = sel.from !== sel.to ? state.sliceDoc(sel.from, sel.to) : editor.getValue();
  const stmts = splitForPerf(text);
  return stmts.map((sql, i) => ({
    label: String.fromCharCode(65 + i),
    sql,
    readOnly: /^\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*(with|select|table|values|explain|show)\b/i.test(sql)
      && !(/^\s*with\b/i.test(sql.trim()) && /\b(insert|update|delete|merge)\b/i.test(sql)),
  }));
}

function splitForPerf(text) {
  return editor.splitStatements(text).map((s) => s.sql.trim().replace(/;+\s*$/, '')).filter(Boolean);
}

async function runBenchmark() {
  const tab = activeTab();
  if (!ensureConnection(tab)) return;
  if (tab.running) { toast('This tab is busy.'); return; }
  const variants = benchmarkVariants();
  if (!variants.length) { toast('Nothing to benchmark.'); return; }
  if (variants.length === 1) {
    toast('Benchmarking one statement — select two or more to compare them.');
  }

  perf.openBenchmarkDialog(variants, async (opts) => {
    tab.running = true;
    updateToolbar();
    const started = Date.now();
    const stop = api.query.onBenchProgress(({ phase, done, total }) => {
      setStatus(`${phase === 'warmup' ? 'Warming up' : 'Benchmarking'}… ${done}/${total} · ${fmtMs(Date.now() - started)}`);
    });
    try {
      const res = await api.query.benchmark(tab.connId, tab.id, variants, opts);
      tab.results = [res];
      tab.activeResult = 0;
      renderResults();
      const c = res.comparison;
      setStatus(c.winner
        ? `${c.winner.label} is ${c.ratio.toFixed(2)}x faster · ${fmtMs(res.elapsedMs)}`
        : `No clear winner · ${fmtMs(res.elapsedMs)}`);
    } catch (err) {
      toast(err.message, 'err');
      setStatus('');
    } finally {
      stop();
      tab.running = false;
      updateToolbar();
    }
  });
}

async function runExplain(analyze) {
  const tab = activeTab();
  if (!ensureConnection(tab)) return;
  if (tab.running) { toast('This tab is busy.'); return; }
  const st = editor.currentStatement();
  if (!st || !st.sql.trim()) { toast('Nothing to explain.'); return; }
  const sql = st.sql.trim().replace(/;+\s*$/, '');

  tab.running = true;
  updateToolbar();
  setStatus(analyze ? 'Running EXPLAIN ANALYZE…' : 'Planning…');
  try {
    const res = await api.query.explain(tab.connId, tab.id, sql, { analyze });
    tab.results = [res];
    tab.activeResult = 0;
    renderResults();
    setStatus(res.error ? '' : (analyze
      ? `planning ${fmtMs(res.planningMs)} · execution ${fmtMs(res.executionMs)}`
      : 'estimated plan — nothing was executed'));
  } catch (err) {
    toast(err.message, 'err');
    setStatus('');
  } finally {
    tab.running = false;
    updateToolbar();
  }
}

/* ------------------------- foreign key travel ------------------------- */

/** Foreign keys are fetched once per connection and cached alongside the schema. */
async function loadForeignKeys(connId) {
  const conn = state.conns.get(connId);
  if (!conn || conn.fks) return conn ? conn.fks : null;
  try {
    conn.fks = await api.connections.fks(connId);
  } catch {
    conn.fks = { outgoing: {}, incoming: {} };
  }
  return conn.fks;
}

const relKey = (source) => (source ? `${source.schema}.${source.table}` : null);

/** Tell the grid which of its columns are foreign keys, so it can mark them. */
async function markForeignKeys(tab) {
  const res = tab.results[tab.activeResult];
  if (!tab.grid || !res || !res.source || !tab.connId) return;
  const fks = await loadForeignKeys(tab.connId);
  if (!fks || tab.results[tab.activeResult] !== res) return;
  tab.grid.setForeignKeys(fks.outgoing[relKey(res.source)] || []);
}

/**
 * Tell the grid which of its columns have a comment in the schema.
 *
 * Only for a result that comes from one table, since that is the only time a
 * column in the grid is known to be a particular column in the database.
 */
function markColumnNotes(tab) {
  if (!tab || !tab.grid) return;
  const res = tab.results[tab.activeResult];
  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  const source = (res && res.source) || null;
  const rel = source ? findRelation(conn, source.schema, source.table) : null;
  const notes = new Map();
  if (rel) for (const c of rel.columns) if (c.comment) notes.set(c.name, c.comment);
  tab.grid.setColumnNotes(notes);
}

const literal = (v) => (v === null || v === undefined
  ? 'NULL'
  : `'${String(v).replace(/'/g, "''")}'`);

const whereFor = (cols, values) => cols
  .map((c, i) => (values[i] === null || values[i] === undefined
    ? `${qid(c)} IS NULL`
    : `${qid(c)} = ${literal(values[i])}`))
  .join('\n  AND ');

function openRelated({ tab, schema, table, columns, values, title }) {
  const sql = `SELECT *\nFROM ${qrel(schema, table)}\nWHERE ${whereFor(columns, values)};`;
  newTab({ title, sql, run: true, kind: 'data', connId: tab.connId });
}

/**
 * The cell menu: follow a foreign key out to the row it points at, or walk back
 * from this row to everything referencing it.
 */
async function openCellMenu(tab, rowIdx, colIdx, at) {
  const grid = tab.grid;
  const res = tab.results[tab.activeResult];
  if (!grid || !res) return;
  const column = grid.columns[colIdx];
  const value = grid.valueAt(rowIdx, colIdx);
  const items = [];

  const fks = res.source && tab.connId ? await loadForeignKeys(tab.connId) : null;
  const here = relKey(res.source);
  const colIndexByName = new Map(grid.columns.map((c, i) => [c.sourceColumn || c.name, i]));

  // Outgoing: this row holds a key pointing somewhere else.
  for (const fk of (fks && here ? fks.outgoing[here] || [] : [])) {
    const idxs = fk.columns.map((n) => colIndexByName.get(n));
    if (idxs.some((i) => i === undefined)) continue;          // key column not selected
    if (!idxs.includes(colIdx)) continue;                     // not the column clicked
    const values = idxs.map((i) => grid.valueAt(rowIdx, i));
    const label = `Go to ${fk.refSchema}.${fk.refTable}`;
    if (values.every((v) => v === null || v === undefined)) {
      items.push({ label, sub: 'value is null', disabled: true });
    } else {
      items.push({
        label,
        sub: `${fk.refColumns.join(', ')} = ${values.map((v) => String(v)).join(', ')}`,
        run: () => openRelated({
          tab, schema: fk.refSchema, table: fk.refTable,
          columns: fk.refColumns, values,
          title: `${fk.refTable} ${values.join('/')}`,
        }),
      });
    }
  }

  // Incoming: rows elsewhere pointing at this one.
  const incoming = (fks && here ? fks.incoming[here] || [] : [])
    .map((fk) => {
      const idxs = fk.refColumns.map((n) => colIndexByName.get(n));
      if (idxs.some((i) => i === undefined)) return null;      // referenced column not selected
      return { fk, values: idxs.map((i) => grid.valueAt(rowIdx, i)) };
    })
    .filter(Boolean)
    .filter((x) => x.values.some((v) => v !== null && v !== undefined));

  if (incoming.length) {
    if (items.length) items.push({ sep: true });
    items.push({ header: 'Referenced by' });
    for (const { fk, values } of incoming) {
      items.push({
        label: `${fk.schema}.${fk.table}`,
        sub: fk.columns.join(', '),
        run: () => openRelated({
          tab, schema: fk.schema, table: fk.table,
          columns: fk.columns, values,
          title: `${fk.table} by ${fk.columns[0]}`,
        }),
      });
    }
  }

  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  const engine = (conn && conn.engine) || 'postgres';
  const colName = column ? column.name : '';
  // A filter is a condition on the wrapped query, so it needs a result that
  // was paged, and a column name that means one column.
  const canFilter = !!tab.pageState && !!column && !grid.ambiguous(colName);
  const filterBy = (verb, v) => addCondition(conditionFor({ verb, column: colName, value: v, engine }));
  const isNull = value === null || value === undefined;

  if (items.length) items.push({ sep: true });
  items.push({
    label: 'Filter by this value',
    sub: colName,
    disabled: !canFilter || isNull,
    run: () => filterBy('equals', value),
  });
  items.push({
    label: 'Filter',
    disabled: !canFilter,
    items: [
      { header: colName },
      { label: 'Exclude this value', disabled: isNull, run: () => filterBy('differs', value) },
      { label: 'Is null', run: () => filterBy('null') },
      { label: 'Is not null', run: () => filterBy('notNull') },
      { sep: true },
      {
        label: 'Contains…',
        run: async () => {
          const answer = await confirm.form({
            title: `Filter ${colName}`,
            fields: [{
              key: 'text', label: 'Contains', value: isNull ? '' : String(value),
              hint: 'Any case, anywhere in the value. % and _ are matched as written.',
            }],
            confirmLabel: 'Filter',
          });
          if (answer && String(answer.text) !== '') filterBy('contains', answer.text);
        },
      },
    ],
  });

  items.push({ sep: true });
  items.push({ label: 'Copy value', run: () => { api.ui.copy(value === null ? '' : String(value)); toast('Copied.'); } });
  items.push({
    label: 'Copy column name',
    run: () => { api.ui.copy(colName); toast('Copied.'); },
  });

  // Row-wise actions apply to the block when there is one, and to the row the
  // menu was opened on when there is not.
  const rows = grid.selectedRows();
  const many = rows.length > 1;
  items.push({
    label: many ? `Copy ${fmtNum(rows.length)} rows as` : 'Copy row as',
    items: ROW_FORMATS.map((f) => ({ label: f.label, run: () => copyRowsAs(tab, f.id) })),
  });
  items.push({
    label: 'Copy column as IN list',
    sub: many ? `${fmtNum(rows.length)} rows` : 'every loaded row',
    run: () => copyColumnAsInList(tab, colIdx),
  });

  items.push({ sep: true });
  items.push({
    label: many ? `Duplicate ${fmtNum(rows.length)} rows` : 'Duplicate row',
    sub: 'Ctrl+Shift+D',
    disabled: !grid.editable,
    run: () => duplicateRows(),
  });
  const frozenHere = grid.visibleCols.indexOf(colIdx) + 1;
  items.push(grid.frozen && frozenHere === grid.frozen
    ? { label: 'Unfreeze columns', run: () => grid.setFrozen(0) }
    : {
      label: frozenHere === 1 ? 'Freeze this column' : `Freeze the first ${frozenHere} columns`,
      disabled: frozenHere >= grid.visibleCols.length,
      run: () => grid.freezeThrough(colIdx),
    });
  if (grid.frozen && frozenHere !== grid.frozen) {
    items.push({ label: 'Unfreeze columns', run: () => grid.setFrozen(0) });
  }
  items.push({
    label: 'Hide this column',
    disabled: grid.columns.length < 2,
    run: () => { grid.setHidden([...grid.hiddenCols, colIdx]); renderGridToolbar(); },
  });

  showMenu(items, at);
}

/* ------------------------- copying out of the grid ------------------------- */

/** The selected rows — or the cursor's — as [columns, rows], visible columns only. */
function selectedRowData(grid) {
  const vis = grid.visibleCols;
  const columns = vis.map((i) => grid.columns[i]);
  const rows = grid.selectedRows().map((d) => vis.map((c) => grid.valueAt(d, c)));
  return { columns, rows };
}

/**
 * Put rows on the clipboard as INSERTs, JSON, Markdown or TSV.
 *
 * The same text Export writes to a file, without the file: moving a row to
 * another environment or pasting a result into a ticket should not involve a
 * save dialog.
 */
function copyRowsAs(tab, format) {
  const grid = tab && tab.grid;
  if (!grid || !grid.totalRows()) { toast('No rows to copy.'); return; }
  const { columns, rows } = selectedRowData(grid);
  const res = tab.results[tab.activeResult];
  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  const text = rowsAs(format, columns, rows, {
    engine: (conn && conn.engine) || 'postgres',
    source: (res && res.source) || tab.source || null,
  });
  api.ui.copy(text);
  const what = (ROW_FORMATS.find((f) => f.id === format) || {}).label || format;
  const noTable = format === 'sql' && !((res && res.source) || tab.source);
  toast(`Copied ${fmtNum(rows.length)} row${rows.length === 1 ? '' : 's'} as ${what}`
    + (noTable ? ' — the result is not from one table, so the INSERT names a placeholder.' : '.'));
}

/**
 * One column as `(1, 2, 3)`, ready to follow `where id in`.
 *
 * Over the block when there is one, otherwise over every row loaded — and
 * "loaded" is said out loud when the result has more pages, because a list
 * that silently stops at row 500 is a wrong answer that looks like a right one.
 */
function copyColumnAsInList(tab, colIdx) {
  const grid = tab && tab.grid;
  if (!grid || !grid.totalRows()) { toast('No rows to copy.'); return; }
  const block = grid.range();
  const col = colIdx === undefined ? grid.cursor.col : colIdx;
  const rows = block && block.r2 > block.r1
    ? grid.selectedRows()
    : Array.from({ length: grid.totalRows() }, (_, d) => d);
  const list = inList(grid.columnValues(col, rows), grid.columns[col]);
  if (!list.count) { toast('Nothing but NULLs in that column.'); return; }
  api.ui.copy(list.text);
  const partial = !(block && block.r2 > block.r1) && tab.pageState && tab.pageState.hasMore;
  const bits = [`Copied ${fmtNum(list.count)} value${list.count === 1 ? '' : 's'}`];
  if (list.duplicates) bits.push(`${fmtNum(list.duplicates)} duplicate${list.duplicates === 1 ? '' : 's'} dropped`);
  if (list.nulls) bits.push(`${fmtNum(list.nulls)} NULL${list.nulls === 1 ? '' : 's'} left out`);
  if (partial) bits.push(`from the ${fmtNum(rows.length)} rows loaded so far, not the whole result`);
  toast(`${bits.join(' · ')}.`, partial ? 'warn' : '');
}

/** The staged changes as the SQL that Commit would run, on the clipboard. */
function copyChangesAsSql() {
  const tab = activeTab();
  const grid = tab && tab.grid;
  const change = grid ? grid.buildChanges() : null;
  if (!change) { toast('Nothing staged to copy.'); return; }
  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  const text = changesToSql(change, { engine: (conn && conn.engine) || 'postgres' });
  api.ui.copy(text);
  toast(`Copied ${grid.changeSummary()} as SQL. Nothing has been written.`);
}

/** Stage copies of the selected rows, keys left for the database to fill. */
function duplicateRows() {
  const tab = activeTab();
  const grid = tab && tab.grid;
  if (!grid || !grid.totalRows()) { toast('No row to duplicate.'); return; }
  if (!grid.editable) {
    const res = tab.results[tab.activeResult];
    toast(grid.readOnly ? 'This connection is read-only.'
      : (res && res.notEditableReason) || 'This result is read-only.');
    return;
  }
  const n = grid.duplicateRows();
  if (n) toast(`${n === 1 ? 'Copy' : `${fmtNum(n)} copies`} staged below — the key is left for the database to fill.`);
}

/* ---------------------------- inspector ---------------------------- */

inspector.wire({ panel: el.inspector, resizer: el.inspResizer }, {
  onStage: (rowIdx, colIdx, value) => {
    const g = activeTab() && activeTab().grid;
    if (!g) return;
    if (g.stageValue(rowIdx, colIdx, value)) toast('Staged — commit to write it.');
  },
  onPick: (colIdx) => {
    const g = activeTab() && activeTab().grid;
    if (!g) return;
    // Picking a field you had hidden brings the column back rather than
    // silently landing the cursor on a different one.
    if (g.hiddenCols.has(colIdx)) {
      const next = new Set(g.hiddenCols);
      next.delete(colIdx);
      g.setHidden([...next]);
      renderGridToolbar();
    }
    g.setCursor(g.cursor.row, colIdx, { scroll: true });
  },
  onChange: () => { renderGridToolbar(); renderInspector(); },
  copy: (text) => api.ui.copy(text),
  toast: (m) => toast(m),
});

/** What the panel needs about the cell under the cursor, and the row it is in. */
function inspectorPayload() {
  const tab = activeTab();
  const g = tab && tab.grid;
  const res = tab && tab.results[tab.activeResult];
  if (!g || !res || res.error || !g.columns.length || !g.totalRows()) return { hasResult: false };
  const { row, col } = g.cursor;
  return {
    hasResult: true,
    columns: g.columns,
    rowIdx: row,
    colIdx: col,
    value: g.valueAt(row, col),
    editable: !!g.editable && !g.readOnly,
    rowLabel: `Row ${row + 1} of ${fmtNum(g.totalRows())}`,
    fields: g.columns.map((c, i) => ({
      name: c.name,
      type: c.dataType,
      value: g.valueAt(row, i),
      edited: g.isEdited(row, i),
      hidden: g.hiddenCols.has(i),
    })),
  };
}

function renderInspector() {
  if (!inspector.isOpen()) return;
  inspector.render(inspectorPayload());
}

function toggleInspector() { inspector.toggle(); }

/* ----------------------------- history ----------------------------- */

history.wire({
  search: (opts) => api.history.search(opts),
  stats: () => api.history.stats(),
  clear: () => api.history.clear(),
  confirm: (opts) => confirm.ask(opts),
  showOverlay: (node) => showOverlay(node),
  activeConnection: () => {
    const tab = activeTab();
    const conn = tab && tab.connId ? state.conns.get(tab.connId) : state.conns.get(state.activeConnId);
    return conn || null;
  },
  insertIntoEditor: (sql) => {
    const tab = activeTab();
    if (!tab) return;
    editor.replaceAll(sql, sql.length);
    editor.focus();
    toast('Loaded from history.');
  },
  openInNewTab: (sql) => newTab({ sql, title: undefined }),
});

/* -------------------------- saved queries -------------------------- */

saved.wire({
  list: () => api.saved.list(),
  put: (entry) => api.saved.put(entry),
  remove: (id) => api.saved.remove(id),
  used: (id) => api.saved.used(id),
  stats: () => api.saved.stats(),
  confirm: (opts) => confirm.ask(opts),
  form: (opts) => confirm.form(opts),
  tell: (opts) => confirm.tell(opts),
  toast: (text) => toast(text),
  showOverlay: (node) => showOverlay(node),
  activeConnection: () => {
    const tab = activeTab();
    const conn = tab && tab.connId ? state.conns.get(tab.connId) : state.conns.get(state.activeConnId);
    return conn || null;
  },
  /**
   * What "save this query" means: the selection if there is one, otherwise the
   * whole tab. Not the statement under the caret — a saved query is often a
   * script of several, and the box shows the text in an editable field anyway,
   * so trimming it there is one keystroke.
   */
  currentSql: () => {
    const sel = editor.currentStatement();
    if (sel && sel.fromSelection) return sel.sql;
    return editor.getValue();
  },
  insertIntoEditor: (sql, name) => {
    if (!activeTab()) { newTab({ sql, title: name }); return; }
    editor.replaceAll(sql, sql.length);
    editor.focus();
    toast(name ? `Loaded "${name}".` : 'Loaded from the library.');
  },
  openInNewTab: (sql, name) => newTab({ sql, title: name }),
});

/**
 * Record one execution. Called for the action, not for each page fetched —
 * scrolling a result should not fill the history with the same statement.
 */
function recordHistory(tab, { sql, durationMs, rowCount, error, kind = 'query' }) {
  const conn = tab && tab.connId ? state.conns.get(tab.connId) : null;
  api.history.add({
    sql,
    connectionId: conn ? conn.savedId : null,
    connectionName: conn ? conn.name : null,
    database: conn ? conn.database : null,
    durationMs,
    rowCount,
    error: error || null,
    kind,
  }).catch(() => { /* history must never interrupt a query */ });
}

/* --------------------------- filter bar --------------------------- */

/**
 * One expression for the whole result rather than a box per column: you do not
 * have to find the column to filter on it, and conditions can span columns.
 * It is appended to the wrapper as `where (...)`, validated first for anything
 * that would end the statement.
 */
function showFilterBar(show) {
  const tab = activeTab();
  const wanted = show === undefined ? el.filterBar.hidden : show;
  el.filterBar.hidden = !wanted;
  if (!wanted) return;
  el.fbInput.value = tab && tab.pageState ? tab.pageState.where : '';
  setFilterMessage('');
  el.fbInput.focus();
  el.fbInput.select();
}

function setFilterMessage(text, kind = '') {
  el.fbMsg.textContent = text;
  el.fbMsg.className = `fb-msg ${kind}`;
}

async function applyWhere(expr) {
  const tab = activeTab();
  if (!tab || !tab.pageState) return;
  const text = String(expr == null ? el.fbInput.value : expr).trim();

  const check = validateWhere(text);
  if (!check.ok) { setFilterMessage(check.error, 'err'); el.fbInput.focus(); return; }

  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: `Filtering discards ${tab.grid.changeSummary()}.`,
      confirmLabel: 'Discard and filter',
      destructive: true,
    });
    if (!ok) return;
    tab.grid.discard();
  }

  tab.pageState.where = text;
  tab.pageState.total = null;
  el.fbInput.value = text;
  setFilterMessage(text ? 'Filtered' : '', text ? 'ok' : '');
  await loadPage(tab);
  // A bad expression comes back as a normal query error; say so next to the box.
  const res = tab.results[tab.activeResult];
  if (res && res.error) setFilterMessage(res.error.message, 'err');
  renderGridToolbar();
}

el.filterBar.addEventListener('click', (e) => {
  const act = e.target.closest('[data-fb]');
  if (!act) return;
  if (act.dataset.fb === 'apply') applyWhere();
  else if (act.dataset.fb === 'clear') { el.fbInput.value = ''; applyWhere(''); }
});

el.fbInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); applyWhere(); }
  else if (e.key === 'Escape') {
    e.preventDefault();
    const tab = activeTab();
    if (el.fbInput.value) { el.fbInput.value = ''; applyWhere(''); }
    else showFilterBar(false);
  }
});

/** Add a condition to whatever is already in the box. */
function addCondition(condition) {
  const tab = activeTab();
  if (!tab || !tab.pageState) return;
  showFilterBar(true);
  applyWhere(andWith(tab.pageState.where, condition));
}

/* ------------------------- column visibility ------------------------- */

function openColumnChooser(anchorEl) {
  const tab = activeTab();
  const grid = tab && tab.grid;
  if (!grid || !grid.columns.length) return;

  document.querySelectorAll('.col-panel').forEach((n) => n.remove());
  const panel = document.createElement('div');
  panel.className = 'col-panel';
  panel.innerHTML = `
    <div class="cp-head">
      <span>Columns</span>
      <span class="spacer"></span>
      <button class="btn small ghost" data-cp="all">All</button>
      <button class="btn small ghost" data-cp="none">None</button>
    </div>
    <div class="cp-list">
      ${grid.columns.map((c, i) => `
        <label class="cp-row">
          <input type="checkbox" data-col="${i}" ${grid.hiddenCols.has(i) ? '' : 'checked'} />
          <span class="cp-name">${esc(c.name)}</span>
          ${c.dataType ? `<span class="cp-type">${esc(c.dataType)}</span>` : ''}
        </label>`).join('')}
    </div>`;
  document.body.append(panel);

  const r = anchorEl.getBoundingClientRect();
  panel.style.left = `${Math.max(6, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8))}px`;
  panel.style.top = `${Math.min(r.bottom + 4, window.innerHeight - panel.offsetHeight - 8)}px`;

  const apply = () => {
    const hidden = [...panel.querySelectorAll('input[data-col]')]
      .filter((b) => !b.checked)
      .map((b) => Number(b.dataset.col));
    grid.setHidden(hidden);
    // setHidden can refuse to hide the last column; mirror whatever it settled on.
    panel.querySelectorAll('input[data-col]').forEach((b) => {
      b.checked = !grid.hiddenCols.has(Number(b.dataset.col));
    });
    renderGridToolbar();
  };

  panel.addEventListener('change', apply);
  panel.addEventListener('click', (e) => {
    const act = e.target.closest('[data-cp]');
    if (!act) return;
    const on = act.dataset.cp === 'all';
    panel.querySelectorAll('input[data-col]').forEach((b) => { b.checked = on; });
    apply();
  });

  const close = () => {
    panel.remove();
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const onDown = (e) => { if (!panel.contains(e.target) && e.target !== anchorEl) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => {
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
}

/* ---------------------------- browsing ---------------------------- */

/** The browse tab currently showing this table, if any. */
function tabForTable(connId, schema, table) {
  return state.tabs.find((t) => t.kind === 'data' && t.connId === connId
    && t.source && t.source.schema === schema && t.source.table === table) || null;
}

/** One browse tab per connection, which follows what you click. */
function browseTabFor(connId) {
  return state.tabs.find((t) => t.kind === 'data' && t.connId === connId) || null;
}

/**
 * Show a table's rows straight away, with no query in the way.
 *
 * The statement still exists — it is what paging, sorting and filtering build
 * on, and "Open as query" hands it to a normal tab — it just does not need to
 * occupy the screen to look at a table.
 */
async function browseTable(schema, table, connId) {
  const sql = `SELECT *\nFROM ${qrel(schema, table)};`;
  const existing = browseTabFor(connId);

  // One browse tab per connection, so opening another table replaces what is
  // in this one — including anything staged on it. That used to happen in
  // silence, which is the worst way to lose work: no error, no question, the
  // edits simply were not there any more.
  if (existing && existing.grid && existing.grid.dirtyCount()) {
    const from = existing.source ? `${existing.source.schema}.${existing.source.table}` : existing.title;
    const answer = await confirm.choose({
      title: 'Uncommitted changes',
      message: `${existing.grid.changeSummary()} on ${from} have not been written.`,
      detail: `Opening ${schema}.${table} replaces what is on screen. Committing writes them first; `
        + 'discarding throws them away.',
      buttons: [
        { key: 'stay', label: 'Stay here', kind: 'ghost' },
        { key: 'discard', label: 'Discard', kind: 'danger' },
        { key: 'commit', label: 'Commit', kind: 'primary' },
      ],
    });
    // Escape, the backdrop and Stay here all mean the same thing.
    if (answer !== 'discard' && answer !== 'commit') return;
    if (answer === 'commit') {
      selectTab(existing.id);
      if (!await commitGrid({ confirmed: true })) return;   // the write failed
    } else {
      existing.grid.discard();
    }
    existing.saveDeclined = false;
  }

  const tab = existing || newTab({ connId, kind: 'data', title: table, sql });

  tab.kind = 'data';
  tab.source = { schema, table };
  tab.title = table;
  if (existing) {
    selectTab(existing.id);
    editor.replaceAll(sql, sql.length);
  }
  tab.pageState = newPageState(sql);
  tab.results = [];
  tab.activeResult = 0;

  renderTabs();
  renderSidebar();
  applyWorkareaMode();
  loadPage(tab);
}

/** Hide the editor for a browse tab; it has nothing to edit. */
function applyWorkareaMode() {
  const tab = activeTab();
  const browsing = !!(tab && tab.kind === 'data');
  el.workarea.classList.toggle('data-mode', browsing);
  el.dataHead.hidden = !browsing;
  if (!browsing) return;

  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  el.dataHead.innerHTML = `
    <span class="dh-table">${esc(tab.source ? `${tab.source.schema}.${tab.source.table}` : tab.title)}</span>
    ${conn ? `<span class="dh-conn">${esc(conn.name)} · ${esc(conn.database)}</span>` : ''}
    <span class="spacer"></span>
    <button class="btn small ghost" data-data="refresh" title="Reload (Ctrl+Enter)">Refresh</button>
    <button class="btn small ghost" data-data="query">Open as query</button>`;
}

el.dataHead.addEventListener('click', (e) => {
  const act = e.target.closest('[data-data]');
  if (!act) return;
  const tab = activeTab();
  if (!tab) return;
  if (act.dataset.data === 'refresh') { loadPage(tab); return; }
  if (act.dataset.data === 'query') {
    // Turn this into an ordinary query tab, statement and all.
    tab.kind = 'query';
    tab.title = `${tab.source ? tab.source.table : tab.title} query`;
    tab.source = null;
    renderTabs();
    renderSidebar();
    applyWorkareaMode();
    editor.focus();
  }
});

/** Commands that need a database say so by offering one, not just complaining. */
function ensureConnection(tab) {
  if (tab && tab.connId && state.conns.has(tab.connId)) return true;
  if (!state.saved.length) {
    toast('No connections yet — add one first.', 'err');
    openConnectionDialog(null);
    return false;
  }
  toast('This tab has no connection — choose one.', 'err');
  connections.openConnectionPicker(el.btnConn);
  return false;
}

/* ------------------------------ paging ------------------------------ */

const PAGE_SIZES = [200, 500, 1000, 5000];

function newPageState(baseSql) {
  return {
    baseSql,
    filters: [],
    where: '',
    sort: [],
    limit: state.pageSize,
    loaded: 0,
    hasMore: false,
    nextAfter: null,
    total: null,          // filled in only when the count is asked for
  };
}

/**
 * Fetch a page of the active result.
 *
 * `append` continues from where the last page ended — by keyset when the server
 * says that is safe, otherwise by offset. Anything else (a sort, a filter, a
 * page-size change) restarts from the top, because the ordering changed.
 */
async function loadPage(tab, { append = false } = {}) {
  const ps = tab.pageState;
  if (!ps || !tab.connId || !state.conns.has(tab.connId)) return;

  const opts = {
    filters: ps.filters,
    where: ps.where,
    sort: ps.sort,
    limit: ps.limit,
    offset: append ? ps.loaded : 0,
    after: append ? ps.nextAfter : null,
  };

  if (!append) setStatus('Running…');
  try {
    const { results } = await api.query.page(tab.connId, tab.id, ps.baseSql, opts);
    const res = results[0];
    if (res.error) {
      if (append) { if (tab.grid) tab.grid.loadingMore = false; toast(res.error.message, 'err'); }
      else { tab.results = [res]; tab.activeResult = 0; renderResults(); }
      setStatus('');
      return;
    }

    ps.hasMore = res.page.hasMore;
    ps.nextAfter = res.page.nextAfter;

    if (append && tab.grid) {
      ps.loaded += res.rows.length;
      tab.grid.load(res, { keepFilters: true, append: true });
      tab.results[tab.activeResult] = { ...res, rows: tab.grid.rows };
      renderGridToolbar();
    } else {
      ps.loaded = res.rows.length;
      tab.results = [res];
      tab.activeResult = 0;
      tab.reloadingFilter = true;      // keep the filter boxes as typed
      renderResults();
      tab.reloadingFilter = false;
    }
    setStatus(pageStatus(tab));
  } catch (err) {
    if (tab.grid) tab.grid.loadingMore = false;
    toast(err.message, 'err');
    setStatus('');
  }
}

function pageStatus(tab) {
  const ps = tab.pageState;
  if (!ps) return '';
  const bits = [`${fmtNum(ps.loaded)}${ps.hasMore ? '+' : ''} rows`];
  if (ps.total != null) bits.push(`of ${fmtNum(ps.total)}`);
  if (ps.sort.length) bits.push(`sorted by ${ps.sort.map((x) => `${x.name} ${x.dir}`).join(', ')}`);
  if (ps.where) bits.push('filtered');
  return bits.join(' · ');
}

async function applySort(tab, sort) {
  if (!tab.pageState) return;
  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: `Re-sorting discards ${tab.grid.changeSummary()}.`,
      confirmLabel: 'Discard and sort',
      destructive: true,
    });
    if (!ok) return;
    tab.grid.discard();
  }
  tab.pageState.sort = sort;
  await loadPage(tab);
}

async function countRows(tab) {
  const ps = tab.pageState;
  if (!ps) return;
  setStatus('Counting…');
  try {
    const { count, elapsedMs } = await api.query.count(tab.connId, tab.id, ps.baseSql, ps.filters, ps.where);
    ps.total = count;
    renderGridToolbar();
    setStatus(`${fmtNum(count)} rows total · counted in ${fmtMs(elapsedMs)}`);
  } catch (err) {
    toast(err.message, 'err');
    setStatus('');
  }
}

async function setPageSize(tab, size) {
  if (!tab.pageState) return;
  state.pageSize = size;
  tab.pageState.limit = size;
  await loadPage(tab);
  saveWorkspace();
}

/* ----------------------------- results ----------------------------- */

function renderResults() {
  const tab = activeTab();
  // Hide every tab's grid, then show the active one.
  for (const t of state.tabs) if (t.grid) t.grid.el.style.display = 'none';
  el.gridHost.querySelectorAll('.grid-empty, .error-box, .perf-box').forEach((n) => n.remove());

  if (!tab) { el.resultTabs.innerHTML = ''; el.gridToolbar.innerHTML = ''; return; }

  el.resultTabs.innerHTML = tab.results.map((r, i) => {
    const label = r.kind === 'benchmark' ? 'Benchmark'
      : r.kind === 'plan' ? (r.analyze ? 'Plan (analyzed)' : 'Plan')
      : r.error
      ? 'Error'
      : (r.rows && r.columns && r.columns.length
          ? `${fmtNum(r.rows.length)}${r.truncated ? '+' : ''} rows`
          : `${r.command || 'OK'}${r.rowCount != null ? ' ' + r.rowCount : ''}`);
    return `<div class="rtab${i === tab.activeResult ? ' active' : ''}${r.error ? ' err' : ''}" data-r="${i}">${i + 1}. ${esc(label)}</div>`;
  }).join('');

  const res = tab.results[tab.activeResult];
  if (!res) {
    el.gridToolbar.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'grid-empty';
    empty.innerHTML = '<div>Run a query to see results.</div><div style="opacity:.6">Ctrl+Enter runs the statement under the cursor · Ctrl+P opens a table</div>';
    el.gridHost.append(empty);
    return;
  }

  if (res.kind === 'benchmark') {
    el.gridToolbar.innerHTML = `<span class="pill">benchmark</span><span class="pill">${res.variants.length} variants</span><span class="pill">${res.opts.runs} runs each</span>`;
    perf.renderBenchmark(el.gridHost, res);
    return;
  }
  if (res.kind === 'plan') {
    el.gridToolbar.innerHTML = `<span class="pill">${res.analyze ? 'EXPLAIN ANALYZE' : 'EXPLAIN'}</span>`;
    perf.renderPlan(el.gridHost, res);
    return;
  }

  if (res.error) {
    el.gridToolbar.innerHTML = '';
    renderError(res);
    return;
  }

  if (!res.columns || !res.columns.length) {
    el.gridToolbar.innerHTML = `<span class="pill">${esc(res.command || 'OK')}</span><span class="pill">${res.rowCount ?? 0} rows affected</span><span class="pill">${fmtMs(res.elapsedMs)}</span>`;
    const empty = document.createElement('div');
    empty.className = 'grid-empty';
    empty.textContent = `${res.command || 'Statement'} completed — ${res.rowCount ?? 0} row(s) affected in ${fmtMs(res.elapsedMs)}.`;
    el.gridHost.append(empty);
    return;
  }

  if (!tab.grid) {
    tab.grid = new ResultGrid(el.gridHost, {
      onDirtyChange: () => { renderGridToolbar(); renderPendingBar(); renderTabs(); },
      onStatus: (s) => { el.statusRight.textContent = s; },
      onSort: (sort) => applySort(tab, sort),
      onNeedMore: () => loadPage(tab, { append: true }),
      onCellMenu: (row, col, at) => openCellMenu(tab, row, col, at),
      onCursor: () => renderInspector(),
      onRowLeave: () => askToSave(tab),
      readOnly: !!(state.conns.get(tab.connId) || {}).readOnly,
    });
  }
  tab.grid.el.style.display = '';
  if (tab.grid.result !== res) {
    tab.grid.load(res, { keepFilters: !!tab.reloadingFilter });
    markForeignKeys(tab);
  } else {
    // Anything that re-rendered this grid while it was hidden did so with no
    // height to work with, and drew only the first few rows. Now that it has
    // its space back, draw what actually fits.
    tab.grid.renderRows();
  }
  // Every time the grid comes on screen, not only when its result is new: the
  // schema may have arrived, or changed, while this tab was in the background.
  markColumnNotes(tab);
  renderGridToolbar();
  renderInspector();
}

function renderGridToolbar() {
  const tab = activeTab();
  const res = tab && tab.results[tab.activeResult];
  if (!tab || !res || res.error || !res.columns || !res.columns.length) return;
  const g = tab.grid;
  const dirty = g ? g.dirtyCount() : 0;
  const bits = [];
  const ps = tab.pageState;
  const loaded = g ? g.rows.length : res.rows.length;
  bits.push(ps
    ? `<span class="pill" title="rows fetched so far">${fmtNum(loaded)}${ps.hasMore ? '+' : ''} rows${ps.total != null ? ` of ${fmtNum(ps.total)}` : ''}</span>`
    : `<span class="pill">${fmtNum(res.rows.length)}${res.truncated ? '+ (capped)' : ''} rows</span>`);
  if (ps && ps.hasMore && ps.total == null) {
    bits.push('<button class="btn small ghost pill-btn" data-act="count" title="Run COUNT(*) over the whole result">count all</button>');
  }
  if (ps && res.page && res.page.strategy === 'keyset') {
    bits.push('<span class="pill" title="Paging by key rather than OFFSET, so deep pages stay fast">keyset</span>');
  }
  bits.push(`<span class="pill">${fmtMs(res.elapsedMs)}</span>`);
  if (res.source) bits.push(`<span class="pill">${esc(res.source.schema)}.${esc(res.source.table)}</span>`);
  // The connection flag outranks the result: a read-only connection must not
  // advertise editing even when the result itself would support it.
  const connReadOnly = !!(g && g.readOnly);
  const canEdit = g ? g.editable : res.editable;
  if (connReadOnly) {
    bits.push('<span class="pill warn" title="This connection is marked read-only. Edit it in the connection settings to allow changes.">read-only connection</span>');
  } else if (!res.editable) {
    bits.push(`<span class="pill warn" title="${esc(res.notEditableReason || '')}">read-only</span>`);
  }
  const whereText = ps ? ps.where : '';
  if (whereText) bits.push(`<span class="pill on" title="${esc(whereText)}">filtered</span>`);
  const nHidden = g ? g.hiddenCols.size : 0;
  if (nHidden) bits.push(`<span class="pill">${nHidden} column${nHidden > 1 ? 's' : ''} hidden</span>`);

  const filterBtn =
    `<button class="btn small ${el.filterBar.hidden ? 'ghost' : 'primary'}" data-act="filter" title="Filter these rows (Ctrl+Shift+F)">Filter</button>` +
    (whereText ? '<button class="btn small ghost" data-act="clearFilters">Clear</button>' : '') +
    '<button class="btn small ghost" data-act="columns" title="Choose which columns to show">Columns</button>' +
    `<button class="btn small ${inspector.isOpen() ? 'primary' : 'ghost'}" data-act="inspect" title="Show the value under the cursor in full (Ctrl+I)">Value</button>`;

  // Commit sits with Filter rather than after the row tools: it is the button
  // you go looking for once you have changed something, and it was reading as
  // part of "+ Row / Delete row" down there.
  const commitBtn =
    `<button class="btn small ${dirty ? 'primary' : 'ghost'}" data-act="commit" ${dirty ? '' : 'disabled'}
      title="Write the staged changes to the database (Ctrl+Shift+S)">Commit${dirty ? ` (${g.changeSummary()})` : ''}</button>`;

  const actions = canEdit
    ? `<span class="spacer"></span>
       ${commitBtn}
       <button class="btn small ghost" data-act="discard" ${dirty ? '' : 'disabled'}>Discard</button>
       ${filterBtn}
       <button class="btn small ghost" data-act="add">+ Row</button>
       <button class="btn small ghost" data-act="del">Delete row</button>
       ${pageSizePicker(ps)}
       <button class="btn small ghost" data-act="csv" title="Export these rows as CSV, JSON, SQL or Markdown">Export</button>`
    : `<span class="spacer"></span>${filterBtn}${pageSizePicker(ps)}<button class="btn small ghost" data-act="csv" title="Export these rows as CSV, JSON, SQL or Markdown">Export</button>`;

  el.gridToolbar.innerHTML = bits.join('') + actions;
  renderPendingBar();
}

/**
 * Roughly how many rows a table holds, from the schema tree rather than a
 * COUNT: the estimate is already in hand, and "about 8,000" answers the
 * question "is this the whole table?" just as well as the exact figure would.
 */
function roughRows(conn, table) {
  if (!conn || !conn.tree || !table) return null;
  const bare = (n) => String(n).replace(/^["`\[]|["`\]]$/g, '');
  const parts = String(table).split('.').map(bare);
  const [schema, name] = parts.length > 1 ? parts : [null, parts[0]];
  for (const sch of conn.tree.schemas || []) {
    if (schema && sch.name !== schema) continue;
    for (const r of sch.relations || []) {
      if (r.name !== name) continue;
      const n = Number(r.estRows);
      // Postgres reports -1 for a table it has never analyzed, meaning "no
      // idea" rather than a count. Saying "about -1 rows" is worse than
      // saying nothing.
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
  }
  return null;
}

/**
 * `delete from orders` is one clause away from `delete from orders where id =
 * 1`, and nothing about running it looks different until the row count comes
 * back. So anything that would take a whole table asks first.
 */
async function confirmUnguarded(tab, statements) {
  const risky = unguardedWrites(statements);
  if (!risky.length) return true;

  const conn = tab.connId ? state.conns.get(tab.connId) : null;
  const countOf = (f) => {
    const n = roughRows(conn, f.table);
    return n == null ? '' : ` — about ${approx(n)} row${n === 1 ? '' : 's'}`;
  };

  if (risky.length === 1) {
    const f = risky[0];
    const verb = { update: 'Update', delete: 'Delete', truncate: 'Empty' }[f.verb];
    return confirm.ask({
      title: `${verb} every row?`,
      message: f.verb === 'truncate'
        ? `${describeWrite(f)} empties the table${countOf(f)}.`
        : `${describeWrite(f)} has no WHERE clause${countOf(f)}.`,
      detail: f.verb === 'truncate'
        ? 'Every row goes, and no trigger sees them go.'
        : `It applies to every row in the table, not some of them. Add a WHERE to ${f.verb} only what you meant to.`,
      confirmLabel: `${verb} every row`,
      destructive: true,
    });
  }

  return confirm.ask({
    title: 'Statements with no WHERE',
    message: `${risky.length} of these change every row in their table.`,
    detail: risky.map((f) => `${describeWrite(f)}${countOf(f)}`).join('\n'),
    confirmLabel: 'Run them anyway',
    destructive: true,
    code: true,
  });
}

/**
 * Staged edits are invisible to the database until Commit, and people quite
 * reasonably worry otherwise, so say it outright while any are pending.
 */
function renderPendingBar() {
  const tab = activeTab();
  const g = tab && tab.grid;
  const n = g ? g.dirtyCount() : 0;
  el.pendingBar.hidden = !n;
  if (!n) return;
  el.pendingBar.innerHTML = `
    <span class="pb-dot"></span>
    <span><b>${esc(g.changeSummary())}</b> staged — nothing has been written to the database yet.</span>
    <span class="pb-hint">Ctrl+Z undoes the last one</span>
    <span class="spacer"></span>
    <button class="btn small ghost" data-act="copysql" title="Copy these changes as the SQL that Commit would run">Copy as SQL</button>
    <button class="btn small ghost" data-act="discard">Discard all</button>
    <button class="btn small primary" data-act="commit">Commit</button>`;
}

function pageSizePicker(ps) {
  if (!ps) return '';
  return `<select class="page-size" data-act="pagesize" title="Rows per page">
    ${PAGE_SIZES.map((n) => `<option value="${n}"${n === ps.limit ? ' selected' : ''}>${n} / page</option>`).join('')}
  </select>`;
}

el.gridToolbar.addEventListener('change', (e) => {
  const sel = e.target.closest('[data-act="pagesize"]');
  if (!sel) return;
  const tab = activeTab();
  if (tab) setPageSize(tab, Number(sel.value));
});

el.pendingBar.addEventListener('click', (e) => el.gridToolbar.dispatchEvent(
  new CustomEvent('toolbar-action', { detail: e.target.closest('[data-act]') })));

/** Shared by the result toolbar and the pending-changes bar. */
function handleGridAction(actEl) {
  const act = actEl && actEl.dataset.act;
  if (!act) return;
  const tab = activeTab();
  if (!tab || !tab.grid) return;
  switch (act) {
    case 'add': tab.grid.addRow(); break;
    case 'del': tab.grid.toggleDelete(); break;
    case 'commit': commitGrid(); break;
    case 'discard': tab.grid.discard(); tab.saveDeclined = false; renderGridToolbar(); break;
    case 'copysql': copyChangesAsSql(); break;
    case 'csv': exportResult(); break;
    case 'inspect': toggleInspector(); break;
    case 'count': countRows(tab); break;
    case 'filter': showFilterBar(); renderGridToolbar(); break;
    case 'clearFilters': el.fbInput.value = ''; applyWhere(''); break;
    case 'columns': openColumnChooser(actEl); break;
  }
}

el.gridToolbar.addEventListener('click', (e) => handleGridAction(e.target.closest('[data-act]')));
el.pendingBar.addEventListener('click', (e) => handleGridAction(e.target.closest('[data-act]')));

el.resultTabs.addEventListener('click', async (e) => {
  const r = e.target.closest('[data-r]');
  if (!r) return;
  const tab = activeTab();
  if (!tab) return;
  const idx = Number(r.dataset.r);
  if (idx === tab.activeResult) return;
  if (tab.grid && tab.grid.dirtyCount()) {
    const ok = await confirm.ask({
      title: 'Uncommitted changes',
      message: `Switching result sets discards ${tab.grid.changeSummary()}.`,
      confirmLabel: 'Discard',
      destructive: true,
    });
    if (!ok) return;
    tab.grid.discard();
  }
  tab.activeResult = idx;
  renderResults();
});

function renderError(res) {
  const e = res.error;
  const box = document.createElement('div');
  box.className = 'error-box';
  const rows = [];
  rows.push(`<div class="emsg">${esc(e.message)}</div>`);
  if (e.code) rows.push(`<div class="erow"><b>SQLSTATE</b> ${esc(e.code)}</div>`);
  if (e.detail) rows.push(`<div class="erow"><b>Detail</b> ${esc(e.detail)}</div>`);
  if (e.hint) rows.push(`<div class="erow"><b>Hint</b> ${esc(e.hint)}</div>`);
  if (e.where) rows.push(`<div class="erow"><b>Context</b> ${esc(e.where)}</div>`);
  if (e.statement) {
    const stmt = e.statement;
    if (e.position) {
      const p = Math.max(0, Number(e.position) - 1);
      const before = stmt.slice(0, p);
      const lineStart = before.lastIndexOf('\n') + 1;
      const lineEnd = stmt.indexOf('\n', p) === -1 ? stmt.length : stmt.indexOf('\n', p);
      const line = stmt.slice(lineStart, lineEnd);
      const caret = ' '.repeat(p - lineStart) + '^';
      rows.push(`<pre>${esc(line)}\n<span class="caret">${esc(caret)}</span></pre>`);
    } else {
      rows.push(`<pre>${esc(stmt.trim().slice(0, 2000))}</pre>`);
    }
  }
  box.innerHTML = rows.join('');
  el.gridHost.append(box);
}

/**
 * Finishing a row is the moment to ask whether to write it.
 *
 * Moving between the columns of one row is still the middle of that row, so
 * nothing is said; moving off it means you are done, and this asks.
 *
 * "Not now" is taken at its word: the change stays staged, and the question
 * stops for the rest of this batch rather than coming back on the next row.
 * Someone correcting one column down a list of rows leaves a row on every
 * Enter, and asking each time is how people learn to dismiss dialogs without
 * reading them. The bar along the bottom goes on saying nothing is written,
 * and Commit is right there; the question comes back once the batch has been
 * committed or discarded.
 */
async function askToSave(tab) {
  if (!tab || !tab.grid || tab.savePromptOpen || tab.saveDeclined) return;
  if (!tab.grid.dirtyCount()) return;
  tab.savePromptOpen = true;
  try {
    const wrote = await commitGrid({ asked: true });
    if (!wrote) tab.saveDeclined = true;
  } finally {
    tab.savePromptOpen = false;
  }
}

/**
 * Resolves true if the changes were written.
 *
 * `confirmed` is for a caller that has already asked — choosing Commit in the
 * "you have uncommitted changes" question is an answer, and asking again on top
 * of it would be asking the same thing twice.
 */
async function commitGrid({ asked = false, confirmed = false } = {}) {
  const tab = activeTab();
  if (!tab || !tab.grid) return false;
  const change = tab.grid.buildChanges();
  if (!change) return false;
  const summary = tab.grid.changeSummary();
  const ok = confirmed || await confirm.ask({
    title: asked ? 'Commit this row?' : 'Commit changes',
    message: `Apply ${summary} to ${change.source.schema}.${change.source.table}?`,
    detail: asked
      ? 'Runs inside a single transaction. Not now leaves it staged — nothing is lost, '
        + 'and Commit writes it whenever you are ready.'
      : 'Runs inside a single transaction; any failure rolls the whole batch back.',
    confirmLabel: 'Commit',
    cancelLabel: asked ? 'Not now' : 'Cancel',
    destructive: !!change.deletes.length,
  });
  if (!ok) return false;
  try {
    const applied = await api.query.apply(tab.connId, change);
    toast(`Committed: ${applied.updated} updated, ${applied.inserted} inserted, ${applied.deleted} deleted.`, 'ok');
    tab.grid.discard();
    tab.saveDeclined = false;
    // Show what is actually there now. A paged or browsed tab reloads its page,
    // which keeps the filter and the position; a plain query tab re-runs.
    if (tab.pageState) await loadPage(tab);
    else await runScript(false);
    return true;
  } catch (err) {
    const pg = err.pgError || {};
    toast(`Commit failed (rolled back): ${pg.detail || err.message}`, 'err');
    return false;
  }
}

function exportResult() {
  const tab = activeTab();
  if (!tab || !tab.grid) return;
  const g = tab.grid;
  const res = tab.results[tab.activeResult];
  // Hidden columns are hidden here too: what you see is what you get.
  const vis = g.visibleCols;
  const columns = vis.map((i) => g.columns[i]);
  const rows = [];
  for (let d = 0; d < g.totalRows(); d++) rows.push(vis.map((c) => g.valueAt(d, c)));
  const conn = state.conns.get(tab.connId);
  transfer.openExport({
    columns,
    rows,
    engine: conn ? conn.engine : 'postgres',
    source: res && res.source,
    title: tab.title,
    hasMore: !!(tab.pageState && tab.pageState.hasMore),
  });
}

/**
 * Tidy up the statement under the caret, or exactly what is selected.
 *
 * Only that span is rewritten, so the rest of a long script — and its undo
 * history — is left alone. Ctrl+Z takes it back in one step.
 */
function formatCurrent() {
  if (!editor) return;
  const st = editor.currentStatement();
  if (!st || !st.sql.trim()) { toast('Nothing to format.'); return; }
  try {
    const out = formatSql(st.sql);
    if (out === st.sql.trim()) { toast('Already tidy.'); return; }
    // A statement's span starts right after the previous semicolon, so it owns
    // the blank line above it. Replacing the whole span would delete that and
    // glue this statement onto the one before.
    const lead = /^\s*/.exec(st.sql)[0];
    editor.replaceRange(st.start, st.end, lead + out);
  } catch (err) { toast(`Could not format: ${err.message}`, 'err'); }
}

function formatEverything() {
  if (!editor) return;
  const text = editor.getValue();
  if (!text.trim()) { toast('Nothing to format.'); return; }
  try {
    const out = formatScript(text);
    if (out === text.trim()) { toast('Already tidy.'); return; }
    editor.replaceAll(out, out.length);
  } catch (err) { toast(`Could not format: ${err.message}`, 'err'); }
}

/* ----------------------------- toolbar ----------------------------- */

function updateToolbar() {
  renderConnPicker();
  const tab = activeTab();
  const running = !!(tab && tab.running);
  el.btnRun.disabled = running;
  el.btnRunAll.disabled = running;
  el.btnCancel.classList.toggle('hidden', !running);
  const n = editor ? editor.statementCount() : 0;
  el.editorHint.textContent = tab && tab.connId && state.conns.has(tab.connId)
    ? `${n} statement${n === 1 ? '' : 's'}`
    : 'not connected';
}

function setStatus(text) { el.statusLeft.textContent = text; }

function renderStatus() {
  const tab = activeTab();
  const conn = tab && tab.connId ? state.conns.get(tab.connId) : null;
  el.statusRight.textContent = conn
    ? `${conn.name} · ${conn.database}${conn.readOnly ? ' · read-only' : ''}`
    : 'no connection';
}

el.btnRun.addEventListener('click', () => runScript(false));
el.btnRunAll.addEventListener('click', () => runScript(true));
el.btnCancel.addEventListener('click', cancelQuery);
el.btnNewConn.addEventListener('click', () => openConnectionDialog(null));
el.btnExplain.addEventListener('click', () => runExplain(false));
el.btnBenchmark.addEventListener('click', () => runBenchmark());
el.btnHistory.addEventListener('click', () => history.openHistory());
el.btnSaved.addEventListener('click', () => saved.openLibrary());
el.btnMore.addEventListener('click', () => appmenu.openMenuGroup('Query', el.btnMore));

appmenu.wire({
  platform: () => api.platform,
  command: (id) => menuCommand(id),
  role: (name) => api.app.role(name).catch(() => {}),
});
el.appMenu.addEventListener('click', () => appmenu.openAppMenu(el.appMenu));

/* ------------------------ connection manager ------------------------ */

async function duplicateConnection(savedId) {
  try {
    const copy = await api.connections.duplicate(savedId);
    await refreshSaved();
    renderSidebar();
    toast(`Duplicated as "${copy.name}".`, 'ok');
    return copy;
  } catch (err) { toast(err.message, 'err'); return null; }
}

async function reorderConnections(ids) {
  try {
    state.saved = await api.connections.reorder(ids);
    renderSidebar();
  } catch (err) { toast(err.message, 'err'); }
}

/** Confirm, disconnect if live, then forget the saved record. */
async function deleteConnection(saved) {
  const ok = await confirm.ask({
    title: 'Delete connection',
    message: `Delete "${saved.name}"?`,
    detail: 'This removes the saved connection and its stored password. Nothing on the server changes.',
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return false;
  const live = liveFor(saved.id);
  if (live) await disconnect(live.id);
  await api.connections.remove(saved.id);
  await refreshSaved();
  renderSidebar();
  return true;
}

/** Bind the active tab to a connection and make it the focused one. */
function useForCurrentTab(connId) {
  const tab = activeTab();
  if (!tab || !state.conns.has(connId)) return;
  bindTabToConnection(tab, connId);
  focusConnection(connId, { bindTab: false });
  const conn = state.conns.get(connId);
  toast(`"${tab.title}" now runs on ${conn.name} · ${conn.database}.`);
}

function newTabOn(connId) {
  const conn = state.conns.get(connId);
  if (!conn) return;
  newTab({ connId, title: `${conn.name} query` });
  focusConnection(connId, { bindTab: false });
}

connections.wire({
  saved: () => state.saved,
  liveFor,
  connect,
  disconnect,
  loadSchema,
  switchDatabase,
  createMenuItems: (opts) => schemaops.connectionMenuItems(opts),
  duplicate: duplicateConnection,
  reorder: reorderConnections,
  deleteConnection,
  useForCurrentTab,
  newTabOn,
  openConnectionDialog: (rec) => openConnectionDialog(rec),
  showOverlay: (node) => showOverlay(node),
  refreshSaved,
  save: (rec) => api.connections.save(rec),
  test: (rec) => api.connections.test(rec),
});

const openConnectionManager = (id) => connections.openConnectionManager(id);
const openConnectionMenu = (id, anchor) => connections.openConnectionMenu(id, anchor);

/** The connection chip in the editor toolbar, showing where this tab runs. */
function renderConnPicker() {
  const tab = activeTab();
  const conn = tab && tab.connId ? state.conns.get(tab.connId) : null;
  const saved = conn ? state.saved.find((x) => x.id === conn.savedId) : null;
  const color = saved && saved.color ? saved.color : null;
  el.btnConn.innerHTML = conn
    ? `<span class="conn-color" style="background:${color || 'var(--text-faint)'}"></span>` +
      `<span class="cp-name">${esc(conn.name)}</span><span class="cp-db">${esc(conn.database)}</span>` +
      (conn.readOnly ? '<span class="ro-flag">RO</span>' : '')
    : '<span class="conn-color" style="background:var(--red)"></span><span class="cp-name">No connection</span>';
  el.btnConn.title = conn
    ? `This tab runs on ${conn.name} (${conn.database}). Click to switch — Ctrl+K.`
    : 'This tab is not attached to a connection. Click to pick one — Ctrl+K.';
  el.btnConn.classList.toggle('unset', !conn);
}

el.btnConn.addEventListener('click', () => connections.openConnectionPicker(el.btnConn));

/* ------------------------- version & history ------------------------- */

shortcuts.wire({
  showOverlay: (node) => showOverlay(node),
  platform: () => api.platform,
});

about.wire({
  info: () => state.appInfo,
  activeConnection: () => state.conns.get(state.activeConnId) || null,
  showOverlay: (node) => showOverlay(node),
  copy: (text) => api.ui.copy(text),
  toast: (text) => toast(text),
});

function renderVersionBadge() {
  if (!state.appInfo) return;
  const badge = $('version-badge');
  if (!badge) return;
  badge.textContent = `v${state.appInfo.version}`;
  badge.title = `Cobalt ${state.appInfo.version} - ${state.appInfo.releases[0].title}. Click for the version history.`;
}

/* ------------------------------ modals ------------------------------ */

function showOverlay(node, { onClose } = {}) {
  el.overlay.innerHTML = '';
  el.overlay.append(node);
  el.overlay.classList.remove('hidden');
  const close = () => {
    el.overlay.classList.add('hidden');
    el.overlay.innerHTML = '';
    document.removeEventListener('keydown', onKey, true);
    if (onClose) onClose();
    editor.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  document.addEventListener('keydown', onKey, true);
  el.overlay.onmousedown = (e) => { if (e.target === el.overlay) close(); };
  return close;
}

function openConnectionDialog(record) {
  const r = record || { name: '', host: 'localhost', port: 5432, database: 'postgres', user: '', ssl: 'disable', readOnly: false };
  const engine = r.engine || 'postgres';
  const ssh = r.ssh || { enabled: false, host: '', port: 22, user: '', auth: 'password', keyPath: '' };
  const sshOn = !!ssh.enabled;
  const node = document.createElement('div');
  node.className = 'modal';
  node.innerHTML = `
    <h2>${record ? 'Edit connection' : 'New connection'}</h2>
    <div class="body">
      <div class="row2">
        <div class="field"><label>Name</label><input id="f-name" value="${esc(r.name)}" placeholder="Local dev" /></div>
        <div class="field"><label>Engine</label>
          <select id="f-engine">
            ${state.engines.map((e) => `<option value="${esc(e.id)}"${e.id === engine ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="row2">
        <div class="field"><label>Host</label><input id="f-host" value="${esc(r.host)}" /></div>
        <div class="field"><label>Port</label><input id="f-port" value="${esc(r.port)}" /></div>
      </div>
      <div class="row3">
        <div class="field"><label>Database</label><input id="f-db" value="${esc(r.database)}" /></div>
        <div class="field"><label>User</label><input id="f-user" value="${esc(r.user)}" /></div>
      </div>
      <div class="row3">
        <div class="field"><label>Password${r.hasPassword ? ' (stored — leave blank to keep)' : ''}</label><input id="f-pass" type="password" value="" /></div>
        <div class="field"><label>SSL</label>
          <select id="f-ssl">
            <option value="disable"${r.ssl === 'disable' ? ' selected' : ''}>disable</option>
            <option value="require"${r.ssl === 'require' ? ' selected' : ''}>require (no cert check)</option>
            <option value="verify"${r.ssl === 'verify' ? ' selected' : ''}>verify-full</option>
          </select>
        </div>
      </div>
      <div class="field" style="flex-direction:row;align-items:center;gap:8px">
        <input id="f-ro" type="checkbox" ${r.readOnly ? 'checked' : ''} style="width:auto" />
        <label for="f-ro" style="cursor:pointer">Treat as read-only (disable grid editing)</label>
      </div>

      <label class="op-check ssh-toggle">
        <input id="f-ssh" type="checkbox" ${sshOn ? 'checked' : ''} />
        <span>Connect through an SSH tunnel</span>
        <span class="hint">the host and port above are as the jump box sees them</span>
      </label>

      <div class="ssh-block" id="f-ssh-block" ${sshOn ? '' : 'hidden'}>
        <div class="row3">
          <div class="field"><label>SSH host</label><input id="f-ssh-host" value="${esc(ssh.host)}" placeholder="bastion.example.com" /></div>
          <div class="field"><label>SSH port</label><input id="f-ssh-port" value="${esc(ssh.port || 22)}" /></div>
        </div>
        <div class="row2">
          <div class="field"><label>SSH user</label><input id="f-ssh-user" value="${esc(ssh.user)}" /></div>
          <div class="field"><label>Authenticate with</label>
            <select id="f-ssh-auth">
              <option value="password"${ssh.auth !== 'key' ? ' selected' : ''}>password</option>
              <option value="key"${ssh.auth === 'key' ? ' selected' : ''}>private key</option>
            </select>
          </div>
        </div>
        <div class="field" id="f-ssh-passrow" ${ssh.auth === 'key' ? 'hidden' : ''}>
          <label>SSH password${r.hasSshPassword ? ' (stored — leave blank to keep)' : ''}</label>
          <input id="f-ssh-pass" type="password" value="" />
        </div>
        <div id="f-ssh-keyrow" ${ssh.auth === 'key' ? '' : 'hidden'}>
          <div class="field">
            <label>Private key</label>
            <div class="pickrow">
              <input id="f-ssh-key" value="${esc(ssh.keyPath)}" placeholder="C:/Users/you/.ssh/id_ed25519" spellcheck="false" />
              <button class="btn small" id="f-ssh-browse" type="button">Browse…</button>
            </div>
          </div>
          <div class="field">
            <label>Key passphrase${r.hasSshPassphrase ? ' (stored — leave blank to keep)' : ''}</label>
            <input id="f-ssh-phrase" type="password" value="" />
          </div>
        </div>
      </div>

      <div class="form-msg" id="f-msg"></div>
    </div>
    <div class="foot">
      <button class="btn" id="f-test">Test</button>
      ${record ? '<button class="btn ghost" id="f-del">Delete</button>' : ''}
      <span class="spacer"></span>
      <button class="btn ghost" id="f-cancel">Cancel</button>
      <button class="btn primary" id="f-save">${record ? 'Save' : 'Save & connect'}</button>
    </div>`;

  const close = showOverlay(node);
  const g = (id) => node.querySelector('#' + id);
  const msg = g('f-msg');
  let engineNow = engine;
  const collect = () => ({
    id: record ? record.id : undefined,
    savedId: record ? record.id : undefined,
    name: g('f-name').value.trim() || 'Untitled',
    host: g('f-host').value.trim() || 'localhost',
    port: Number(g('f-port').value) || 5432,
    database: g('f-db').value.trim() || 'postgres',
    user: g('f-user').value.trim(),
    password: g('f-pass').value,
    ssl: g('f-ssl').value,
    engine: g('f-engine').value,
    readOnly: g('f-ro').checked,
    ssh: {
      enabled: g('f-ssh').checked,
      host: g('f-ssh-host').value.trim(),
      port: Number(g('f-ssh-port').value) || 22,
      user: g('f-ssh-user').value.trim(),
      auth: g('f-ssh-auth').value,
      keyPath: g('f-ssh-key').value.trim(),
    },
    sshPassword: g('f-ssh-pass').value,
    sshPassphrase: g('f-ssh-phrase').value,
  });

  // Switching engine moves the port and database to that engine's defaults,
  // but only when they are still the previous engine's defaults — never over
  // something typed.
  g('f-engine').addEventListener('change', (e) => {
    const was = state.engines.find((x) => x.id === engineNow) || {};
    const now = state.engines.find((x) => x.id === e.target.value) || {};
    if (String(g('f-port').value) === String(was.defaultPort)) g('f-port').value = now.defaultPort;
    if (g('f-db').value === was.defaultDatabase) g('f-db').value = now.defaultDatabase;
    engineNow = e.target.value;
  });

  g('f-ssh').addEventListener('change', (e) => { g('f-ssh-block').hidden = !e.target.checked; });
  g('f-ssh-auth').addEventListener('change', (e) => {
    const byKey = e.target.value === 'key';
    g('f-ssh-keyrow').hidden = !byKey;
    g('f-ssh-passrow').hidden = byKey;
  });
  g('f-ssh-browse').addEventListener('click', async () => {
    const picked = await api.files.pickFile({ label: 'Private key', extensions: ['*'] });
    if (picked) g('f-ssh-key').value = picked;
  });

  g('f-test').addEventListener('click', async () => {
    msg.className = 'form-msg';
    msg.textContent = 'Testing…';
    try {
      const info = await api.connections.test(collect());
      msg.className = 'form-msg ok';
      msg.textContent = `OK — ${info.engineLabel || 'PostgreSQL'} ${info.serverVersion}, database "${info.database}".`;
    } catch (err) {
      msg.className = 'form-msg err';
      msg.textContent = err.message;
    }
  });

  g('f-save').addEventListener('click', async () => {
    const data = collect();
    // Blank secrets on an existing record mean "keep the stored ones".
    if (record && data.password === '') delete data.password;
    if (record && data.sshPassword === '') delete data.sshPassword;
    if (record && data.sshPassphrase === '') delete data.sshPassphrase;
    try {
      const savedRec = await api.connections.save(data);
      await refreshSaved();
      close();
      if (!record) await connect(savedRec.id);
      else {
        const live = [...state.conns.values()].find((c) => c.savedId === savedRec.id);
        if (live) live.name = savedRec.name;
        renderConnBar();
      }
    } catch (err) {
      msg.className = 'form-msg err';
      msg.textContent = err.message;
    }
  });

  if (record) {
    g('f-del').addEventListener('click', async () => {
      const ok = await confirm.ask({
        title: 'Delete connection',
        message: `Delete "${record.name}"?`,
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      const live = [...state.conns.values()].find((c) => c.savedId === record.id);
      if (live) await disconnect(live.id);
      await api.connections.remove(record.id);
      await refreshSaved();
      close();
    });
  }

  g('f-cancel').addEventListener('click', close);
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter') g('f-save').click(); });
  setTimeout(() => g('f-name').focus(), 0);
}

function promptPassword(name) {
  return new Promise((resolve) => {
    const node = document.createElement('div');
    node.className = 'modal';
    node.style.width = '400px';
    node.innerHTML = `
      <h2>Password for ${esc(name)}</h2>
      <div class="body"><div class="field"><label>Password</label><input id="p-pass" type="password" /></div></div>
      <div class="foot"><span class="spacer"></span>
        <button class="btn ghost" id="p-cancel">Cancel</button>
        <button class="btn primary" id="p-ok">Connect</button></div>`;
    let done = false;
    const close = showOverlay(node, { onClose: () => { if (!done) resolve(null); } });
    const input = node.querySelector('#p-pass');
    const ok = () => { done = true; const v = input.value; close(); resolve(v); };
    node.querySelector('#p-ok').addEventListener('click', ok);
    node.querySelector('#p-cancel').addEventListener('click', () => { done = true; close(); resolve(null); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    setTimeout(() => input.focus(), 0);
  });
}

/* ----------------------------- palette ----------------------------- */

function openPalette(items, { placeholder = 'Search…', onPick }) {
  const node = document.createElement('div');
  node.className = 'palette';
  node.innerHTML = `<input type="text" placeholder="${esc(placeholder)}" spellcheck="false" /><div class="list"></div>`;
  const close = showOverlay(node);
  const input = node.querySelector('input');
  const list = node.querySelector('.list');
  let filtered = items;
  let sel = 0;

  const draw = () => {
    if (!filtered.length) { list.innerHTML = '<div class="empty">No matches</div>'; return; }
    list.innerHTML = filtered.slice(0, 300).map((it, i) => `
      <div class="pitem${i === sel ? ' sel' : ''}" data-i="${i}">
        ${it.kind ? `<span class="p-kind kind ${esc(it.kindClass || '')}">${esc(it.kind)}</span>` : ''}
        <span class="p-main">${esc(it.label)}</span>
        ${it.sub ? `<span class="p-sub">${esc(it.sub)}</span>` : ''}
      </div>`).join('');
    const selEl = list.querySelector('.pitem.sel');
    if (selEl) selEl.scrollIntoView({ block: 'nearest' });
  };

  const apply = () => {
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? items.filter((it) => (it.label + ' ' + (it.sub || '')).toLowerCase().includes(q))
      : items;
    sel = 0;
    draw();
  };

  input.addEventListener('input', apply);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(filtered.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') {
      const item = filtered[sel];
      if (item) { close(); onPick(item); }
      e.preventDefault();
    }
  });
  list.addEventListener('click', (e) => {
    const it = e.target.closest('[data-i]');
    if (!it) return;
    const item = filtered[Number(it.dataset.i)];
    close();
    onPick(item);
  });
  draw();
  setTimeout(() => input.focus(), 0);
}

function openTablePalette() {
  const conn = state.conns.get(state.activeConnId);
  if (!conn || !conn.tree) { toast('Connect first.'); return; }
  const items = [];
  for (const s of conn.tree.schemas) {
    for (const r of s.relations) {
      items.push({
        label: s.name === 'public' ? r.name : `${s.name}.${r.name}`,
        sub: `${r.columns.length} cols`,
        kind: kindLabel(r.kind),
        kindClass: r.kind,
        schema: s.name,
        name: r.name,
      });
    }
  }
  openPalette(items, {
    placeholder: 'Open table…',
    onPick: (it) => openTableTab(it.schema, it.name),
  });
}

function openCommandPalette() {
  const cmds = [
    { label: 'New query tab', run: () => newTab() },
    { label: 'New connection…', run: () => openConnectionDialog(null) },
    { label: 'Manage connections…', run: () => openConnectionManager() },
    { label: 'Keyboard shortcuts', sub: 'F1', run: () => shortcuts.openShortcuts() },
    { label: 'About Cobalt', sub: 'version & build', run: () => about.openAbout() },
    { label: 'Version history', run: () => about.openChangelog() },
    { label: 'Switch this tab to another connection…', run: () => connections.openConnectionPicker(el.btnConn) },
    { label: 'Refresh schema', run: () => state.activeConnId && loadSchema(state.activeConnId) },
    { label: 'Run current statement', run: () => runScript(false) },
    { label: 'Run whole script', run: () => runScript(true) },
    { label: 'Benchmark statements…', sub: 'compare timings', run: runBenchmark },
    { label: 'Explain', run: () => runExplain(false) },
    { label: 'Explain analyze', run: () => runExplain(true) },
    { label: 'Export result…', sub: 'CSV, JSON, SQL, Markdown', run: exportResult },
    { label: 'Commit grid changes', run: commitGrid },
    { label: 'Copy staged changes as SQL', run: copyChangesAsSql },
    { label: 'Duplicate row', sub: 'Ctrl+Shift+D', run: duplicateRows },
    { label: 'Copy rows as INSERT statements', run: () => copyRowsAs(activeTab(), 'sql') },
    { label: 'Copy rows as JSON', run: () => copyRowsAs(activeTab(), 'json') },
    { label: 'Copy rows as Markdown table', run: () => copyRowsAs(activeTab(), 'markdown') },
    { label: 'Copy column as IN list', run: () => copyColumnAsInList(activeTab()) },
    { label: 'Reopen closed tab', sub: 'Ctrl+Shift+T', run: reopenClosedTab },
    { label: 'Query history…', sub: 'Ctrl+H', run: () => history.openHistory() },
    { label: 'Saved queries…', sub: 'Ctrl+Shift+Q', run: () => saved.openLibrary() },
    { label: 'Save query…', sub: 'Ctrl+K Ctrl+Q', run: () => saved.saveCurrent() },
    { label: 'Open SQL file…', run: openFile },
    { label: 'Save SQL as…', run: saveFile },
    { label: 'Copy result as TSV', run: () => {
        const t = activeTab();
        if (t && t.grid) { api.ui.copy(t.grid.copyAllAsTsv()); toast('Result copied.'); }
      } },
    ...[...state.conns.values()].map((c) => ({
      label: `Disconnect ${c.name}`, sub: c.database, run: () => disconnect(c.id),
    })),
    ...state.saved
      .filter((s) => ![...state.conns.values()].some((c) => c.savedId === s.id))
      .map((s) => ({ label: `Connect to ${s.name}`, sub: `${s.host}:${s.port}`, run: () => connect(s.id) })),
  ];
  openPalette(cmds, { placeholder: 'Command…', onPick: (it) => it.run() });
}

/* ------------------------------- files ------------------------------- */

async function openFile() {
  const f = await api.files.open();
  if (!f) return;
  const name = f.path.split(/[\\/]/).pop();
  const tab = newTab({ title: name, sql: f.text });
  tab.filePath = f.path;
  renderTabs();
}

async function saveFile() {
  const tab = activeTab();
  if (!tab) return;
  const path = await api.files.save(`${tab.title.replace(/[^\w.-]+/g, '_')}.sql`, editor.getValue());
  if (path) {
    tab.filePath = path;
    tab.title = path.split(/[\\/]/).pop();
    renderTabs();
    toast(`Saved ${path}`, 'ok');
  }
}

/* ---------------------------- persistence ---------------------------- */

let saveTimer = null;
function saveWorkspace() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const current = activeTab();
    const ws = {
      tabs: state.tabs.map((t) => ({
        title: t.title,
        sql: t === current ? editor.getValue() : t.editorState.doc.toString(),
        savedId: (t.connId && state.conns.get(t.connId) ? state.conns.get(t.connId).savedId : t.savedId) || null,
      })),
      activeIndex: state.tabs.findIndex((t) => t.id === state.activeTabId),
      pageSize: state.pageSize,
      openConnections: [...state.conns.values()].map((c) => c.savedId).filter(Boolean),
      activeSavedId: state.activeConnId && state.conns.get(state.activeConnId)
        ? state.conns.get(state.activeConnId).savedId : null,
      sidebarHidden: !!state.sidebarHidden,
      pins: state.pins,
      sidebarWidth: getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w').trim(),
      editorHeight: getComputedStyle(document.documentElement).getPropertyValue('--editor-h').trim(),
    };
    api.workspace.set(ws).catch(() => {});
  }, 600);
}

async function restoreWorkspace() {
  let ws = null;
  try { ws = await api.workspace.get(); } catch { /* first run */ }
  if (ws && PAGE_SIZES.includes(ws.pageSize)) state.pageSize = ws.pageSize;
  if (ws && ws.sidebarWidth) document.documentElement.style.setProperty('--sidebar-w', ws.sidebarWidth);
  if (ws && ws.sidebarHidden) toggleSidebar(false);
  if (ws && ws.pins && typeof ws.pins === 'object') {
    for (const [savedId, list] of Object.entries(ws.pins)) {
      if (Array.isArray(list) && list.length) state.pins[savedId] = list.filter((k) => typeof k === 'string');
    }
  }
  if (ws && ws.editorHeight) document.documentElement.style.setProperty('--editor-h', ws.editorHeight);

  if (ws && ws.tabs && ws.tabs.length) {
    for (const t of ws.tabs) {
      const tab = newTab({ title: t.title, sql: t.sql, connId: null });
      tab.savedId = t.savedId || null;      // reattached once that connection opens
    }
    const idx = Math.max(0, Math.min(state.tabs.length - 1, ws.activeIndex ?? 0));
    selectTab(state.tabs[idx].id);
    return ws;
  }
  newTab({ title: 'Query 1', sql: '-- Connect on the left, then Ctrl+Enter to run.\nselect version();\n' });
  return ws;
}

/**
 * Reopen whatever was connected last time.
 *
 * Without this, anyone with more than one saved connection starts disconnected,
 * and every command needing a database refuses — which reads as the app being
 * broken rather than as nothing being connected.
 */
async function restoreConnections(ws) {
  const wanted = (ws && Array.isArray(ws.openConnections) ? ws.openConnections : [])
    .filter((id) => state.saved.some((sv) => sv.id === id));

  // One connection failing must not stop the others, and must not stop the
  // window from finishing its startup.
  const tryConnect = async (savedId) => {
    try { return await connect(savedId); }
    catch (err) { toast(`Connect failed: ${err.message}`, 'err'); return null; }
  };

  if (wanted.length) {
    for (const savedId of wanted) await tryConnect(savedId);
    const active = ws.activeSavedId ? liveFor(ws.activeSavedId) : null;
    if (active) focusConnection(active.id, { bindTab: false });
  } else if (state.saved.length) {
    // Nothing remembered yet: open the first one rather than starting with no
    // database, which leaves every command refusing and looks like a fault.
    // From here on the set that was open is restored instead.
    await tryConnect(state.saved[0].id);
  }

  // Give every tab a connection: its own if it remembers one, else the active.
  for (const t of state.tabs) {
    if (t.connId) continue;
    const own = t.savedId ? liveFor(t.savedId) : null;
    t.connId = own ? own.id : state.activeConnId;
  }
}

/* ----------------------------- resizers ----------------------------- */

function makeResizer(node, axis, varName, min, max) {
  node.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startPos = axis === 'x' ? e.clientX : e.clientY;
    const rect = axis === 'x'
      ? el.sidebar.getBoundingClientRect()
      : $('editor-pane').getBoundingClientRect();
    const startSize = axis === 'x' ? rect.width : rect.height;
    const areaH = el.workarea.getBoundingClientRect().height;
    const move = (ev) => {
      const delta = (axis === 'x' ? ev.clientX : ev.clientY) - startPos;
      let next = startSize + delta;
      next = Math.max(min, Math.min(max(), next));
      document.documentElement.style.setProperty(
        varName, axis === 'x' ? `${Math.round(next)}px` : `${((next / areaH) * 100).toFixed(1)}%`
      );
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.style.cursor = '';
      saveWorkspace();
      const t = activeTab();
      if (t && t.grid) t.grid.render();
    };
    document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

makeResizer(el.sidebarResizer, 'x', '--sidebar-w', 180, () => window.innerWidth * 0.5);
makeResizer(el.paneResizer, 'y', '--editor-h', 80, () => el.workarea.getBoundingClientRect().height - 120);

window.addEventListener('resize', () => {
  const t = activeTab();
  if (t && t.grid) t.grid.render();
});

/* --------------------------- window chrome --------------------------- */

/**
 * The window is frameless everywhere except macOS, which keeps its traffic
 * lights. Everything else draws its own controls at the end of the tab strip;
 * double-clicking the drag region still maximises, because Chromium handles
 * that for `-webkit-app-region: drag` areas.
 */
function applyWindowState(st) {
  if (!st) return;
  document.body.classList.toggle('is-maximized', !!st.maximized || !!st.fullScreen);
  document.body.classList.toggle('is-blurred', st.focused === false);
  const max = $('win-max');
  if (max) {
    max.title = st.maximized ? 'Restore' : 'Maximise';
    max.setAttribute('aria-label', max.title);
  }
}

function initWindowChrome() {
  if (api.platform === 'darwin') document.body.classList.add('is-mac');
  $('win-min').addEventListener('click', () => api.window.minimize());
  $('win-max').addEventListener('click', () => api.window.toggleMaximize());
  $('win-close').addEventListener('click', () => api.window.close());
  api.window.onState(applyWindowState);
  api.window.state().then(applyWindowState).catch(() => {});
}

/* ------------------------------- menu ------------------------------- */

function menuCommand(cmd) {
  window.__cobaltLastCommand = cmd;
  const tab = activeTab();
  switch (cmd) {
    case 'help:update': api.app.checkUpdates(); break;
    case 'view:sidebar': toggleSidebar(); break;
    case 'tab:closeAll': closeAllTabs(); break;
    case 'tab:reopen': reopenClosedTab(); break;
    case 'tab:closeOthers': closeOtherTabs(); break;
    case 'connection:database': openDatabaseForActive(); break;
    case 'schema:ddl': showTableDdl(); break;
    case 'schema:analyze': analyzeDatabase(); break;
    case 'help:shortcuts': shortcuts.openShortcuts(); break;
    case 'help:about': about.openAbout(); break;
    case 'help:changelog': about.openChangelog(); break;
    case 'help:whatsnew': about.openWhatsNew(state.appInfo ? [state.appInfo.releases[0]] : []); break;
    case 'connection:new': openConnectionDialog(null); break;
    case 'connection:manage': openConnectionManager(); break;
    case 'connection:switch': connections.openConnectionPicker(el.btnConn); break;
    case 'tab:new': newTab(); break;
    case 'tab:close': if (tab) closeTab(tab.id); break;
    case 'tab:next': cycleTab(1); break;
    case 'tab:prev': cycleTab(-1); break;
    case 'query:run': runScript(false); break;
    case 'query:runAll': runScript(true); break;
    case 'query:cancel': cancelQuery(); break;
    case 'edit:format': formatCurrent(); break;
    case 'edit:formatAll': formatEverything(); break;
    case 'perf:benchmark': runBenchmark(); break;
    case 'perf:explain': runExplain(false); break;
    case 'perf:explainAnalyze': runExplain(true); break;
    case 'grid:commit': commitGrid(); break;
    case 'grid:discard': if (tab && tab.grid) { tab.grid.discard(); renderGridToolbar(); } break;
    case 'grid:addRow': if (tab && tab.grid) tab.grid.addRow(); break;
    case 'grid:deleteRow': if (tab && tab.grid) tab.grid.toggleDelete(); break;
    case 'grid:duplicateRow': duplicateRows(); break;
    case 'grid:copyChanges': copyChangesAsSql(); break;
    case 'grid:filter': showFilterBar(); renderGridToolbar(); break;
    case 'grid:clearFilters': el.fbInput.value = ''; applyWhere(''); break;
    case 'grid:columns':
      if (tab && tab.grid) openColumnChooser(el.gridToolbar.querySelector('[data-act="columns"]') || el.gridToolbar);
      break;
    case 'grid:inspect': toggleInspector(); break;
    case 'result:export': exportResult(); break;
    case 'history:open': history.openHistory(); break;
    case 'query:save': saved.saveCurrent(); break;
    case 'query:library': saved.openLibrary(); break;
    case 'search:database':
      if (state.activeConnId) dbsearch.openSearch(state.activeConnId);
      else toast('Connect to a database first.', 'err');
      break;
    case 'server:health':
      if (state.activeConnId) health.openHealth(state.activeConnId);
      else toast('Connect to a database first.', 'err');
      break;
    case 'server:processes':
      if (state.activeConnId) processes.openProcessList(state.activeConnId);
      else toast('Connect to a database first.', 'err');
      break;
    case 'palette:tables': openTablePalette(); break;
    case 'palette:commands': openCommandPalette(); break;
    case 'focus:editor': editor.focus(); break;
    case 'schema:refresh': if (state.activeConnId) loadSchema(state.activeConnId); break;
    case 'file:open': openFile(); break;
    case 'file:save': saveFile(); break;
  }
}

api.ui.onMenu(menuCommand);

// A half-pressed two-key shortcut says so, the way VS Code does. Without it
// the app looks like it ignored the key.
if (api.ui.onChord) {
  api.ui.onChord((label) => {
    el.chordHint.hidden = !label;
    el.chordHint.textContent = label ? `${label} — waiting for the second key` : '';
  });
}

// The main process has questions of its own — an update is ready, a check
// failed — and a Windows message box for those would look just as out of place.
if (api.ui.onAsk) {
  api.ui.onAsk(async (payload) => {
    // Acknowledge first: the main process falls back to a native box if nobody
    // picks the question up, and a person may take a while to answer.
    api.ui.ackAsk(payload.id);
    const answer = await confirm.ask(payload);
    api.ui.replyAsk(payload.id, answer);
  });
}

// An update downloading in the background says so rather than being invisible,
// but never takes over the window — it installs when you quit.
if (api.ui.onUpdateStatus) {
  api.ui.onUpdateStatus((s) => {
    if (s.kind === 'downloading') setStatus(`Downloading Cobalt ${s.version}…`);
    else if (s.kind === 'progress') setStatus(`Downloading update… ${s.percent}%`);
    else if (s.kind === 'ready') {
      setStatus(`Cobalt ${s.version} is ready — it installs when you quit.`);
      toast(`Update ${s.version} downloaded. It installs when you quit.`, 'ok');
    }
  });
}

/* ------------------------------- boot ------------------------------- */

async function boot() {
  initWindowChrome();

  editor = new SqlEditor(el.editorHost, {
    onChange: () => { updateToolbar(); saveWorkspace(); },
    onRun: () => runScript(false),
    onRunAll: () => runScript(true),
    // Ctrl+click on a table name opens the table. The lookup is against the
    // schema of the connection this tab runs on, so the same name in two
    // databases goes to the one the query would actually hit.
    resolveName: (hit) => {
      const tab = activeTab();
      const conn = tab && tab.connId ? state.conns.get(tab.connId) : null;
      if (!conn || !conn.tree) return null;
      const rel = resolveRelation(conn.tree, hit.parts);
      return rel ? { ...rel, connId: conn.id } : null;
    },
    onOpenName: (rel) => {
      browseTable(rel.schema, rel.name, rel.connId).catch((err) => toast(err.message, 'err'));
    },
    onCursor: (c) => {
      const tab = activeTab();
      const conn = tab && tab.connId ? state.conns.get(tab.connId) : null;
      el.statusRight.textContent =
        `Ln ${c.line}, Col ${c.col}${c.selected ? ` · ${c.selected} selected` : ''}` +
        (conn ? `   ·   ${conn.name} · ${conn.database}` : '');
    },
  });

  try {
    state.appInfo = await api.app.info();
    renderVersionBadge();
  } catch { /* version panel simply stays blank */ }

  try { state.engines = await api.app.engines(); }
  catch { /* the built-in default is enough to open the dialog */ }

  await refreshSaved();
  const ws = await restoreWorkspace();
  await restoreConnections(ws);

  updateToolbar();
  renderStatus();
  renderSidebar();
  editor.focus();
  // Readiness signal: connections restored, schema loaded, first paint done.
  document.body.dataset.ready = '1';

  // First run of a build the user has not seen: show what changed, once.
  try {
    const unseen = await api.app.unseenReleases();
    if (unseen.releases.length) about.openWhatsNew(unseen.releases, unseen.from);
  } catch { /* never block startup on this */ }
}

// Small read-only probes the UI tests drive the grid through.
window.__cobaltGridRows = () => {
  const t = activeTab();
  return t && t.grid ? t.grid.rows.length : 0;
};
window.__cobaltSetSql = (sql) => editor.replaceAll(sql, sql.length);
window.__cobaltGetSql = () => editor.getValue();
window.__cobaltTypeSql = (text) => editor.type(text);
window.__cobaltSetCaret = (pos) => editor.setCaret(pos);
window.__cobaltSelect = (from, to) => editor.select(from, to);
window.__cobaltMenu = (cmd) => menuCommand(cmd);
window.__cobaltInspector = () => inspector.debugState();
// Drives the import dialog without an OS file picker, which a test cannot answer.
window.__cobaltImport = (schema, table, name, text) => {
  const conn = state.conns.get(state.activeConnId);
  const rel = findRelation(conn, schema, table);
  transfer.openImport({
    connId: conn.id, schema, table,
    targetColumns: rel ? rel.columns : [],
    file: { name, text, bytes: text.length, path: name },
  });
};
window.__cobaltCursor = () => {
  const t = activeTab();
  return t && t.grid ? { ...t.grid.cursor } : { row: -1, col: -1 };
};
window.__cobaltDirty = () => {
  const t = activeTab();
  return t && t.grid ? t.grid.dirtyCount() : 0;
};
window.__cobaltCell = (row, col) => {
  const t = activeTab();
  return t && t.grid ? t.grid.valueAt(row, col) : null;
};

/** Debug snapshot for the smoke harness (and for poking around in devtools). */
window.__cobalt = () => ({
  activeTabId: state.activeTabId,
  activeConnId: state.activeConnId,
  connections: [...state.conns.keys()],
  tabs: state.tabs.map((t) => ({
    id: t.id, title: t.title, connId: t.connId, running: t.running,
    results: t.results.length, activeResult: t.activeResult,
    firstResult: t.results[t.activeResult]
      ? (t.results[t.activeResult].error
          ? { error: t.results[t.activeResult].error.message }
          : { rows: (t.results[t.activeResult].rows || []).length, editable: t.results[t.activeResult].editable })
      : null,
  })),
});

boot();

// The version badge opens the history.
document.getElementById('version-badge').addEventListener('click', () => about.openChangelog());
