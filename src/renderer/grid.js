/**
 * Virtualized, editable result grid.
 *
 * Rows arrive as arrays (pg rowMode:'array') so duplicate column names survive.
 * Edits are staged locally — nothing hits the database until commit() is called
 * by the app with the change set this grid produces.
 */

import { describe as describeCells } from '../shared/aggregate.js';

const ROW_H = 24;
const HEAD_H = 26;
const NUM_W = 52;
const MIN_W = 54;
const MAX_AUTO_W = 380;
const OVERSCAN = 8;

const NUMERIC_OIDS = new Set([20, 21, 23, 26, 700, 701, 1700]);

const escAttr = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let measureCtx = null;
function textWidth(s, font) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
}

const NULL_TOKEN = Symbol('null');
const UNSET = Symbol('unset');   // no staged value for this cell

export class ResultGrid {
  constructor(host, { onDirtyChange, onStatus, onFilter, onSort, onNeedMore, onCellMenu, onCursor, onRowLeave, readOnly = false } = {}) {
    this.host = host;
    this.onDirtyChange = onDirtyChange || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onFilter = onFilter || (() => {});
    this.onSort = onSort || (() => {});
    this.onNeedMore = onNeedMore || (() => {});
    this.onCellMenu = onCellMenu || (() => {});
    this.onCursor = onCursor || (() => {});
    this.onRowLeave = onRowLeave || (() => {});
    this.loadingMore = false;
    this.readOnly = readOnly;
    this.hiddenCols = new Set();   // column indexes the viewer chose to hide

    this.result = null;
    this.columns = [];
    this.rows = [];
    this.order = [];
    this.widths = [];
    this.sort = null;

    this.edits = new Map();     // rowIdx -> Map(colIdx -> value|NULL_TOKEN)
    this.deletes = new Set();   // rowIdx
    this.inserts = [];          // { id, values: Map(colIdx -> value|NULL_TOKEN) }
    this.insertSeq = 0;
    this.undoStack = [];

    this.cursor = { row: 0, col: 0 };
    this.editing = null;

    // A block of cells runs from `anchor` to the cursor; with no anchor the
    // selection is just the cell the cursor is on.
    this.anchor = null;
    this.fullRows = false;      // made from the row numbers, so it spans every column
    this.frozen = 0;            // leading visible columns that stay put when scrolling sideways
    this.sized = new Set();     // columns whose width the user set by hand
    this.notes = new Map();     // column name -> its comment in the schema

    this.el = document.createElement('div');
    this.el.className = 'grid';
    this.el.tabIndex = 0;
    this.inner = document.createElement('div');
    this.inner.className = 'grid-inner';
    this.head = document.createElement('div');
    this.head.className = 'grid-head';
    this.body = document.createElement('div');
    this.body.className = 'grid-body';
    this.inner.append(this.head, this.body);
    this.el.append(this.inner);
    host.append(this.el);

    this.el.addEventListener('scroll', () => {
      this.renderRows();
      this.maybeLoadMore();
    });
    this.el.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.el.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.el.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.el.addEventListener('contextmenu', (e) => {
      const cell = e.target.closest('.gc[data-col]');
      if (!cell) return;
      e.preventDefault();
      const row = Number(cell.parentElement.dataset.row);
      const col = Number(cell.dataset.col);
      this.commitEditor();
      // Right-clicking inside a block is a question about the block, so it
      // must not collapse it to the one cell under the pointer.
      if (!this.inRange(row, col)) this.setCursor(row, col);
      this.onCellMenu(row, col, { left: e.clientX, top: e.clientY, bottom: e.clientY });
    });
    this.head.addEventListener('click', (e) => this.onHeadClick(e));
    this.head.addEventListener('mousedown', (e) => this.onHeadMouseDown(e));

  }

  /* ------------------------ column visibility ------------------------ */

  headOffset() { return HEAD_H; }

  /** Indexes of the columns actually drawn, in display order. */
  get visibleCols() {
    const out = [];
    for (let i = 0; i < this.columns.length; i++) if (!this.hiddenCols.has(i)) out.push(i);
    return out;
  }

  setHidden(indexes) {
    this.hiddenCols = new Set(indexes);
    // Never hide every column; an empty grid is not a useful thing to look at.
    if (this.columns.length && this.hiddenCols.size >= this.columns.length) this.hiddenCols.delete(0);
    if (this.hiddenCols.has(this.cursor.col)) {
      const first = this.visibleCols[0];
      if (first !== undefined) this.cursor.col = first;
    }
    // Hiding columns can leave fewer on screen than were frozen. At least one
    // has to stay free to scroll, or the frozen ones are the whole grid.
    this.frozen = Math.min(this.frozen, Math.max(0, this.visibleCols.length - 1));
    this.render();
  }

  /** Column names that appear more than once can't be referenced unambiguously. */
  ambiguous(name) {
    return this.columns.filter((c) => c.name === name).length > 1;
  }

  /* ----------------------------- data ----------------------------- */

  /** Column name -> the foreign key it belongs to, for the header marker. */
  setForeignKeys(outgoing) {
    this.fkByColumn = new Map();
    for (const fk of outgoing || []) {
      // Only single-column keys get a header marker; composite ones still work
      // from the context menu, where every part can be shown.
      if (fk.columns.length === 1) this.fkByColumn.set(fk.columns[0], fk);
    }
    if (!this.columns.length) return;
    if (this.fitHeads()) this.render(); else this.renderHead();
  }

  load(result, { keepFilters = false, append = false } = {}) {
    // Appending the next page must not disturb what is already on screen: the
    // staged edits are keyed by row index, and those indices stay valid.
    if (append) {
      const start = this.rows.length;
      const incoming = result.rows || [];
      this.rows = this.rows.concat(incoming);
      for (let i = 0; i < incoming.length; i++) this.order.push(start + i);
      this.result = { ...result, rows: this.rows };
      this.loadingMore = false;
      this.render();
      return;
    }

    const sameShape = this.columns.length === (result.columns || []).length
      && this.columns.every((c, i) => c.name === result.columns[i].name);
    if (!sameShape) {                              // a different result, a different set of columns
      this.hiddenCols = new Set();
      this.frozen = 0;
      this.notes = new Map();
      this.sized = new Set();
    }
    this.anchor = null;
    this.fullRows = false;
    this.result = result;
    this.columns = result.columns || [];
    this.rows = result.rows || [];
    this.order = this.rows.map((_, i) => i);
    // Sorting is the server's job now; this just mirrors what it was asked for.
    this.sort = result.page && result.page.sort && result.page.sort.length
      ? { name: result.page.sort[0].name, dir: result.page.sort[0].dir }
      : null;
    this.loadingMore = false;
    this.edits.clear();
    this.deletes.clear();
    this.inserts = [];
    this.undoStack = [];
    this.cursor = { row: 0, col: 0 };
    // Keep column widths steady across a re-run, so the grid doesn't reflow
    // under the cursor every time you sort or type a filter.
    if (!keepFilters || !this.widths.length || this.widths.length !== this.columns.length) this.autoSize();
    this.render();
    this.onDirtyChange(this.dirtyCount());
  }

  get hasMore() { return !!(this.result && this.result.page && this.result.page.hasMore); }

  /** Ask for the next page once the viewport is within a few rows of the end. */
  maybeLoadMore() {
    if (!this.hasMore || this.loadingMore || this.editing) return;
    const remaining = this.el.scrollHeight - (this.el.scrollTop + this.el.clientHeight);
    if (remaining > ROW_H * 12) return;
    this.loadingMore = true;
    this.onNeedMore();
  }

  get editable() {
    return !!(this.result && this.result.editable) && !this.readOnly;
  }

  /**
   * How wide a header has to be to show everything it draws: the name, the
   * type, and whichever of the PK, FK and comment marks it carries. The marks
   * were not counted once, so the narrowest column in most tables — the key —
   * had its name cut down to "i…" by its own badge.
   */
  headWidth(ci) {
    const c = this.columns[ci];
    const headFont = '11.5px -apple-system, "Segoe UI", Inter, sans-serif';
    const source = c.sourceColumn || c.name;
    let w = textWidth(c.name, headFont) + 26;
    if (c.dataType) w += textWidth(shortType(c.dataType), '10px sans-serif') + 8;
    if (this.result && this.result.key && this.result.key.includes(ci)) w += 19;
    if (this.fkByColumn && this.fkByColumn.get(source)) w += 19;
    if (this.notes.get(source)) w += 17;
    return Math.ceil(w);
  }

  /**
   * Widen any column whose header no longer fits. The keys and the comments
   * arrive after the rows do, so a column sized for its name alone can turn
   * out to need room for a mark as well. Never narrows, and never touches a
   * width that was dragged.
   */
  fitHeads() {
    let changed = false;
    this.columns.forEach((_, i) => {
      if (this.sized.has(i)) return;
      const need = Math.max(MIN_W, Math.min(MAX_AUTO_W, this.headWidth(i)));
      if ((this.widths[i] || 0) < need) { this.widths[i] = need; changed = true; }
    });
    return changed;
  }

  autoSize() {
    // Every width is about to be worked out afresh, so none is hand-set now.
    this.sized = new Set();
    const cellFont = '12px "Cascadia Mono", Consolas, monospace';
    const sample = Math.min(this.rows.length, 120);
    this.widths = this.columns.map((c, ci) => {
      let w = this.headWidth(ci);
      for (let i = 0; i < sample; i++) {
        const v = this.rows[i][ci];
        const s = v === null ? '[NULL]' : String(v);
        const cut = s.length > 60 ? s.slice(0, 60) : s;
        const cw = textWidth(cut, cellFont) + 18;
        if (cw > w) w = cw;
        if (w >= MAX_AUTO_W) break;
      }
      return Math.max(MIN_W, Math.min(MAX_AUTO_W, Math.ceil(w)));
    });
  }

  totalRows() { return this.order.length - 0 + this.inserts.length; }

  /**
   * Logical row at a display index: {kind:'row', idx}, {kind:'new', pos}, or
   * {kind:'none'} when the index is past the end — which happens readily on an
   * empty result, where row 0 exists on screen but addresses nothing.
   */
  at(display) {
    if (display >= 0 && display < this.order.length) return { kind: 'row', idx: this.order[display] };
    const pos = display - this.order.length;
    return pos >= 0 && pos < this.inserts.length ? { kind: 'new', pos } : { kind: 'none' };
  }

  valueAt(display, col) {
    const ref = this.at(display);
    if (ref.kind === 'none') return null;
    if (ref.kind === 'new') {
      const v = this.inserts[ref.pos].values.get(col);
      return v === undefined ? null : (v === NULL_TOKEN ? null : v);
    }
    const e = this.edits.get(ref.idx);
    if (e && e.has(col)) {
      const v = e.get(col);
      return v === NULL_TOKEN ? null : v;
    }
    return this.rows[ref.idx][col];
  }

  isEdited(display, col) {
    const ref = this.at(display);
    if (ref.kind === 'none') return false;
    if (ref.kind === 'new') return this.inserts[ref.pos].values.has(col);
    const e = this.edits.get(ref.idx);
    return !!(e && e.has(col));
  }

  rowState(display) {
    const ref = this.at(display);
    if (ref.kind === 'none') return '';
    if (ref.kind === 'new') return 'new';
    if (this.deletes.has(ref.idx)) return 'del';
    if (this.edits.has(ref.idx)) return 'dirty';
    return '';
  }

  /** Whether one display row has anything staged on it. */
  rowIsDirty(display) {
    const ref = this.at(display);
    if (ref.kind === 'row') {
      return this.deletes.has(ref.idx) || !!(this.edits.get(ref.idx) || {}).size;
    }
    if (ref.kind === 'new') return !!this.inserts[ref.pos];
    return false;
  }

  dirtyCount() {
    let n = this.inserts.length + this.deletes.size;
    for (const [idx] of this.edits) if (!this.deletes.has(idx)) n++;
    return n;
  }

  /* ---------------------------- selection ---------------------------- */

  /** The selected block as { r1, r2, cols }, or null when it is just the cursor. */
  range() {
    if (!this.anchor) return null;
    const vis = this.visibleCols;
    const total = this.totalRows();
    if (!vis.length || !total) return null;
    const r1 = Math.max(0, Math.min(this.anchor.row, this.cursor.row));
    const r2 = Math.min(total - 1, Math.max(this.anchor.row, this.cursor.row));
    if (this.fullRows) return { r1, r2, cols: vis };
    const a = vis.indexOf(this.anchor.col);
    const b = vis.indexOf(this.cursor.col);
    if (a === -1 || b === -1) return null;
    const cols = vis.slice(Math.min(a, b), Math.max(a, b) + 1);
    if (r1 === r2 && cols.length === 1) return null;
    return { r1, r2, cols };
  }

  inRange(display, col) {
    const r = this.range();
    return !!r && display >= r.r1 && display <= r.r2 && r.cols.includes(col);
  }

  /** The display rows a row-wise action applies to: the block's, or the cursor's. */
  selectedRows() {
    if (!this.totalRows()) return [];
    const r = this.range();
    if (!r) return [this.cursor.row];
    const out = [];
    for (let d = r.r1; d <= r.r2; d++) out.push(d);
    return out;
  }

  /** Every value in the block, row by row; the one under the cursor without a block. */
  selectedValues() {
    if (!this.totalRows() || !this.columns.length) return [];
    const r = this.range();
    if (!r) return [this.valueAt(this.cursor.row, this.cursor.col)];
    const out = [];
    for (let d = r.r1; d <= r.r2; d++) for (const c of r.cols) out.push(this.valueAt(d, c));
    return out;
  }

  /** One column's values over the given display rows. */
  columnValues(col, rows) {
    return rows.map((d) => this.valueAt(d, col));
  }

  clearRange() {
    if (!this.anchor) return false;
    this.anchor = null;
    this.fullRows = false;
    this.renderRows();
    this.emitCellStatus();
    return true;
  }

  /** Select whole rows, as clicking the row numbers does. */
  pickRows(row, extend = false) {
    const total = this.totalRows();
    if (!total) return;
    this.commitEditor();
    const r = Math.max(0, Math.min(total - 1, row));
    const from = extend ? (this.anchor ? this.anchor.row : this.cursor.row) : r;
    const before = this.cursor.row;
    this.anchor = { row: from, col: this.visibleCols[0] ?? 0 };
    this.fullRows = true;
    this.cursor = { row: r, col: this.cursor.col };
    this.renderRows();
    this.emitCellStatus();
    if (before !== r && this.rowIsDirty(before)) this.onRowLeave(before);
  }

  selectAll() {
    const total = this.totalRows();
    if (!total) return;
    this.commitEditor();
    this.anchor = { row: 0, col: this.visibleCols[0] ?? 0 };
    this.fullRows = true;
    this.cursor = { row: total - 1, col: this.cursor.col };
    this.renderRows();
    this.emitCellStatus();
  }

  /* ------------------------- frozen columns ------------------------- */

  /** Width taken by the frozen columns, not counting the row numbers. */
  frozenWidth() {
    return this.visibleCols.slice(0, this.frozen).reduce((a, i) => a + (this.widths[i] || 0), 0);
  }

  /**
   * Keep the first `n` visible columns in place while the rest scroll under
   * them. Refused when they would leave no room for anything else: a grid
   * whose frozen part fills the window cannot be scrolled to the other
   * columns at all, and there would be no obvious way back.
   */
  setFrozen(n) {
    const vis = this.visibleCols;
    const want = Math.max(0, Math.min(vis.length - 1, Number(n) || 0));
    const width = vis.slice(0, want).reduce((a, i) => a + (this.widths[i] || 0), 0);
    const room = this.el.clientWidth - NUM_W;
    if (want > 0 && room > 0 && width > room - 120) {
      this.onStatus('Those columns are too wide to freeze — there would be no room left to scroll the rest.');
      return false;
    }
    this.frozen = want;
    this.render();
    return true;
  }

  /** Freeze everything up to and including this column. */
  freezeThrough(col) {
    const at = this.visibleCols.indexOf(col);
    return at === -1 ? false : this.setFrozen(at + 1);
  }

  /** Comments from the schema, shown on the headers of the columns that have one. */
  setColumnNotes(notes) {
    this.notes = notes instanceof Map ? notes : new Map(Object.entries(notes || {}));
    if (!this.columns.length) return;
    if (this.fitHeads()) this.render(); else this.renderHead();
  }

  /** Left offsets of the frozen columns, keyed by column index. */
  frozenOffsets() {
    const out = new Map();
    let x = NUM_W;
    for (const i of this.visibleCols.slice(0, this.frozen)) {
      out.set(i, x);
      x += this.widths[i] || 0;
    }
    return out;
  }

  /* ----------------------------- render ----------------------------- */

  render() {
    this.renderHead();
    this.body.style.height = `${this.totalRows() * ROW_H}px`;
    this.inner.style.width = `${this.totalWidth()}px`;
    this.renderRows();
  }

  totalWidth() {
    return NUM_W + this.visibleCols.reduce((a, i) => a + (this.widths[i] || 0), 0);
  }

  renderHead() {
    const parts = [`<div class="gh rownum" style="width:${NUM_W}px">#</div>`];
    const frozenAt = this.frozenOffsets();
    const lastFrozen = this.frozen ? this.visibleCols[this.frozen - 1] : -1;
    this.visibleCols.forEach((i) => {
      const c = this.columns[i];
      const pk = this.result && this.result.key && this.result.key.includes(i);
      const fk = this.fkByColumn && this.fkByColumn.get(c.sourceColumn || c.name);
      const arrow = this.sort && this.sort.name === c.name ? (this.sort.dir === 'asc' ? ' ↑' : ' ↓') : '';
      const note = this.notes.get(c.sourceColumn || c.name) || '';
      const pinned = frozenAt.has(i);
      const title = `${c.name}${c.dataType ? ' · ' + c.dataType : ''}${note ? '\n' + note : ''}`;
      parts.push(
        `<div class="gh${pinned ? ' frozen' : ''}${i === lastFrozen ? ' frozen-edge' : ''}${note ? ' has-note' : ''}" data-col="${i}" ` +
        `style="width:${this.widths[i]}px${pinned ? `;left:${frozenAt.get(i)}px` : ''}" title="${escAttr(title)}">` +
        (pk ? '<span class="gh-pk">PK</span>' : '') +
        (fk ? `<span class="gh-fk" title="references ${escAttr(fk.refSchema)}.${escAttr(fk.refTable)}">FK</span>` : '') +
        `<span class="gh-name">${esc(c.name)}${arrow}</span>` +
        (note ? '<span class="gh-note" aria-hidden="true">i</span>' : '') +
        (c.dataType ? `<span class="gh-type">${esc(shortType(c.dataType))}</span>` : '') +
        `<span class="gh-resize" data-resize="${i}"></span></div>`
      );
    });
    this.head.innerHTML = parts.join('');
    this.head.style.width = `${this.totalWidth()}px`;
  }

  renderRows() {
    const total = this.totalRows();
    const scrollTop = this.el.scrollTop;
    const head = this.headOffset();
    const viewH = this.el.clientHeight - head;
    let first = Math.max(0, Math.floor((scrollTop - head) / ROW_H) - OVERSCAN);
    let last = Math.min(total, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
    if (total === 0) {
      this.body.innerHTML = '';
      return;
    }
    const out = [];
    const block = this.range();
    const blockCols = block ? new Set(block.cols) : null;
    const frozenAt = this.frozenOffsets();
    const lastFrozen = this.frozen ? this.visibleCols[this.frozen - 1] : -1;
    for (let d = first; d < last; d++) {
      const state = this.rowState(d);
      const isCursorRow = d === this.cursor.row;
      const inBlockRow = !!block && d >= block.r1 && d <= block.r2;
      const picked = inBlockRow && this.fullRows;
      out.push(`<div class="grow${state ? ' state-' + state : ''}${isCursorRow ? ' cursor-row' : ''}${picked ? ' picked' : ''}" style="top:${d * ROW_H}px;width:${this.totalWidth()}px" data-row="${d}">`);
      const ref = this.at(d);
      const label = ref.kind === 'new' ? '+' : String(d + 1);
      out.push(`<div class="gc rownum" style="width:${NUM_W}px">${label}</div>`);
      for (const c of this.visibleCols) {
        const v = this.valueAt(d, c);
        const isNull = v === null || v === undefined;
        const numeric = NUMERIC_OIDS.has(this.columns[c].dataTypeID);
        const sel = d === this.cursor.row && c === this.cursor.col;
        const cls = ['gc'];
        if (isNull) cls.push('null');
        if (numeric && !isNull) cls.push('num');
        if (sel) cls.push('selected');
        if (inBlockRow && blockCols.has(c)) cls.push('inrange');
        if (this.isEdited(d, c)) cls.push('edited');
        const pinned = frozenAt.has(c);
        if (pinned) cls.push('frozen');
        if (c === lastFrozen) cls.push('frozen-edge');
        const text = isNull ? '[NULL]' : display(v);
        out.push(`<div class="${cls.join(' ')}" style="width:${this.widths[c]}px${pinned ? `;left:${frozenAt.get(c)}px` : ''}" data-col="${c}">${esc(text)}</div>`);
      }
      out.push('</div>');
    }
    this.body.innerHTML = out.join('');
  }

  /* --------------------------- interaction --------------------------- */

  onHeadMouseDown(e) {
    const handle = e.target.closest('[data-resize]');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const col = Number(handle.dataset.resize);
    const startX = e.clientX;
    const startW = this.widths[col];
    const move = (ev) => {
      this.widths[col] = Math.max(MIN_W, startW + (ev.clientX - startX));
      // A width someone chose is theirs: nothing widens it again behind them.
      this.sized.add(col);
      this.render();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  /**
   * Clicking a header cycles ascending, descending, unsorted — and asks the
   * server to re-run with that ORDER BY. Sorting only the rows already fetched
   * would be a lie the moment the result has more than one page.
   */
  onHeadClick(e) {
    if (e.target.closest('[data-resize]')) return;
    const gh = e.target.closest('.gh[data-col]');
    if (!gh) return;
    const col = Number(gh.dataset.col);
    const column = this.columns[col];
    if (!column) return;
    if (this.ambiguous(column.name)) {
      this.onStatus(`"${column.name}" appears more than once in this result, so it can't be sorted unambiguously.`);
      return;
    }
    const current = this.sort && this.sort.name === column.name ? this.sort.dir : null;
    const next = current === 'asc' ? 'desc' : current === 'desc' ? null : 'asc';
    this.onSort(next ? [{ name: column.name, dir: next }] : []);
  }

  onMouseDown(e) {
    // The right button opens the cell menu, which has a handler of its own.
    if (e.button !== 0) return;

    // The row numbers select whole rows, as they do in a spreadsheet. Shift
    // carries the selection on from where it started.
    const num = e.target.closest('.gc.rownum');
    if (num && this.body.contains(num)) {
      this.pickRows(Number(num.parentElement.dataset.row), e.shiftKey);
      this.el.focus();
      e.preventDefault();
      return;
    }

    const cell = e.target.closest('.gc[data-col]');
    if (!cell) return;
    const row = Number(cell.parentElement.dataset.row);
    const col = Number(cell.dataset.col);

    // Shift+click stretches a block from the cursor to here. It never opens an
    // editor: the click is about the range, not about this one value.
    if (e.shiftKey) {
      this.commitEditor();
      this.setCursor(row, col, { extend: true });
      this.el.focus();
      e.preventDefault();
      return;
    }
    // Clicking the cell already being edited would otherwise close and reopen
    // the editor under the pointer, losing the caret position you clicked at.
    if (this.editing && this.editing.row === row && this.editing.col === col) return;
    this.commitEditor();
    this.setCursor(row, col);
    this.el.focus();
    // Clicking a value puts you in it. `quiet` because a read-only result would
    // otherwise complain on every single click.
    if (this.beginEdit(undefined, { quiet: true })) {
      // And the press must not go on to do what a press normally does, which is
      // move focus to what was clicked. That happens after this handler returns,
      // so it would land on the grid, blur the editor that was just opened, and
      // close it again — leaving a click that looks like it did nothing.
      e.preventDefault();
    }
    this.trackDrag(row, col);
  }

  /**
   * Holding the button and moving to another cell selects the block between
   * them.
   *
   * The press has already put the cursor on the first cell and, on an editable
   * result, opened it — a press cannot know yet whether it is a click or the
   * start of a drag. So the moment the pointer reaches a different cell the
   * editor is closed again, untouched, and the press turns out to have been a
   * drag all along.
   */
  trackDrag(row, col) {
    const stop = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', stop, true);
      this.el.classList.remove('dragging');
    };
    const move = (ev) => {
      if (!(ev.buttons & 1)) { stop(); return; }
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const gc = under && under.closest ? under.closest('.gc[data-col]') : null;
      if (!gc || !this.body.contains(gc)) return;
      const r = Number(gc.parentElement.dataset.row);
      const c = Number(gc.dataset.col);
      if (r === this.cursor.row && c === this.cursor.col) return;
      if (this.editing) this.cancelEditor({ focus: false });
      if (!this.anchor) this.anchor = { row, col };
      this.fullRows = false;
      this.cursor = { row: r, col: c };
      // The browser would otherwise paint its own text selection across the
      // cells as well, which is a second, different highlight of the same drag.
      this.el.classList.add('dragging');
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.rangeCount) sel.removeAllRanges();
      this.el.focus();
      this.renderRows();
      this.emitCellStatus();
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', stop, true);
  }

  onDoubleClick(e) {
    const cell = e.target.closest('.gc[data-col]');
    if (!cell) return;
    // The first click already opened it; this is only here for the case where
    // it could not, so the reason gets said out loud.
    if (!this.editing) this.beginEdit();
  }

  setCursor(row, col, { scroll = false, extend = false } = {}) {
    const total = this.totalRows();
    const vis = this.visibleCols;
    // Moving the cursor ends a block unless the move was asked to stretch it,
    // in which case the block starts from wherever the cursor was.
    if (extend) {
      if (!this.anchor) this.anchor = { row: this.cursor.row, col: this.cursor.col };
      // Stretching a row selection sideways makes no sense, so it stays rows.
    } else {
      this.anchor = null;
      this.fullRows = false;
    }
    let nextCol = Math.max(0, Math.min(this.columns.length - 1, col));
    if (this.hiddenCols.has(nextCol) && vis.length) {
      // Land on the nearest column that is actually on screen.
      nextCol = vis.reduce((best, i) =>
        Math.abs(i - nextCol) < Math.abs(best - nextCol) ? i : best, vis[0]);
    }
    const before = this.cursor.row;
    this.cursor = { row: Math.max(0, Math.min(total - 1, row)), col: nextCol };
    if (scroll) this.scrollToCursor();
    this.renderRows();
    this.emitCellStatus();
    // Leaving a row you changed is the moment the change is finished, which is
    // when it is worth asking whether to write it. Moving between columns of
    // the same row is not — you are still in the middle of the row.
    if (before !== this.cursor.row && this.rowIsDirty(before)) this.onRowLeave(before);
  }

  /** Move the cursor by whole visible columns, so hidden ones are skipped. */
  stepCol(delta, { extend = false } = {}) {
    const vis = this.visibleCols;
    if (!vis.length) return;
    const at = vis.indexOf(this.cursor.col);
    const next = vis[Math.max(0, Math.min(vis.length - 1, (at === -1 ? 0 : at) + delta))];
    this.setCursor(this.cursor.row, next, { scroll: true, extend });
  }

  emitCellStatus() {
    // Anything that moves the cursor or changes the value under it comes
    // through here, which makes it the one place the inspector has to hear.
    this.onCursor();
    if (!this.columns.length || !this.totalRows()) return;
    const block = this.range();
    if (block) {
      const rows = block.r2 - block.r1 + 1;
      const what = this.fullRows
        ? `${rows.toLocaleString('en-US')} row${rows === 1 ? '' : 's'}`
        : `${rows.toLocaleString('en-US')} × ${block.cols.length}`;
      const sums = describeCells(this.selectedValues());
      this.onStatus(sums ? `${what}  —  ${sums}` : what);
      return;
    }
    const v = this.valueAt(this.cursor.row, this.cursor.col);
    const col = this.columns[this.cursor.col];
    this.onStatus(
      `${col.name}${col.dataType ? ' · ' + col.dataType : ''}  —  ` +
      (v === null ? 'NULL' : `${String(v).length} chars`)
    );
  }

  scrollToCursor() {
    const top = this.cursor.row * ROW_H;
    const viewTop = this.el.scrollTop;
    const viewBottom = viewTop + this.el.clientHeight - this.headOffset();
    if (top < viewTop) this.el.scrollTop = top;
    else if (top + ROW_H > viewBottom) this.el.scrollTop = top + ROW_H - this.el.clientHeight + this.headOffset();

    let x = NUM_W;
    for (const i of this.visibleCols) {
      if (i >= this.cursor.col) break;
      x += this.widths[i] || 0;
    }
    const w = this.widths[this.cursor.col] || 0;
    // A frozen column is always on screen, and the others have to clear the
    // frozen ones as well as the row numbers to count as visible.
    const frozenCols = this.visibleCols.slice(0, this.frozen);
    if (frozenCols.includes(this.cursor.col)) return;
    const lead = NUM_W + this.frozenWidth();
    if (x < this.el.scrollLeft + lead) this.el.scrollLeft = Math.max(0, x - lead);
    else if (x + w > this.el.scrollLeft + this.el.clientWidth) this.el.scrollLeft = x + w - this.el.clientWidth;
  }

  onKeyDown(e) {
    if (this.editing) return;
    // The filter inputs and the cell editor live inside the grid element, so
    // their keystrokes bubble here. Without this, typing in a filter box opens
    // a cell editor on whatever the cursor was on, and Enter to apply a filter
    // does the same.
    const t = e.target;
    if (t && t !== this.el && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const { row, col } = this.cursor;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') { this.undoLast(); e.preventDefault(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'c') { this.copySelection(); e.preventDefault(); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') { this.selectAll(); e.preventDefault(); return; }
    if (mod && e.key === '0') { this.setValue(row, col, NULL_TOKEN); e.preventDefault(); return; }

    // Shift with an arrow stretches the block instead of moving off it.
    const extend = e.shiftKey;
    switch (e.key) {
      case 'ArrowDown': this.setCursor(row + 1, col, { scroll: true, extend }); e.preventDefault(); break;
      case 'ArrowUp': this.setCursor(row - 1, col, { scroll: true, extend }); e.preventDefault(); break;
      case 'ArrowLeft': this.stepCol(-1, { extend }); e.preventDefault(); break;
      case 'ArrowRight': this.stepCol(1, { extend }); e.preventDefault(); break;
      case 'Tab':
        this.stepCol(e.shiftKey ? -1 : 1); e.preventDefault(); break;
      case 'PageDown':
        this.setCursor(row + Math.floor(this.el.clientHeight / ROW_H), col, { scroll: true }); e.preventDefault(); break;
      case 'PageUp':
        this.setCursor(row - Math.floor(this.el.clientHeight / ROW_H), col, { scroll: true }); e.preventDefault(); break;
      case 'Home': {
        const vis = this.visibleCols;
        this.setCursor(mod ? 0 : row, vis[0] ?? 0, { scroll: true }); e.preventDefault(); break;
      }
      case 'End': {
        const vis = this.visibleCols;
        this.setCursor(mod ? this.totalRows() - 1 : row, vis[vis.length - 1] ?? 0, { scroll: true });
        e.preventDefault(); break;
      }
      case 'Enter': case 'F2':
        this.beginEdit(); e.preventDefault(); break;
      case 'Escape':
        // Only swallowed when there was a block to drop, so Escape still does
        // whatever else it does when there was not.
        if (this.clearRange()) e.preventDefault();
        break;
      default:
        if (!mod && !e.altKey && e.key.length === 1) { this.beginEdit(e.key); e.preventDefault(); }
    }
  }

  copyCell() {
    const v = this.valueAt(this.cursor.row, this.cursor.col);
    window.cobalt.ui.copy(v === null ? '' : String(v));
    this.onStatus('Cell copied.');
  }

  /**
   * Ctrl+C: the cell, or the block as tab-separated lines — which is what a
   * spreadsheet expects to be handed, so it pastes into one as a block.
   */
  copySelection() {
    const block = this.range();
    if (!block) { this.copyCell(); return; }
    const lines = [];
    for (let d = block.r1; d <= block.r2; d++) {
      lines.push(block.cols.map((c) => {
        const v = this.valueAt(d, c);
        return v === null || v === undefined ? '' : String(v).replace(/[\t\n\r]/g, ' ');
      }).join('\t'));
    }
    window.cobalt.ui.copy(lines.join('\n'));
    const cells = lines.length * block.cols.length;
    this.onStatus(`${cells.toLocaleString('en-US')} cells copied.`);
  }

  copyAllAsTsv() {
    const vis = this.visibleCols;
    const lines = [vis.map((i) => this.columns[i].name).join('\t')];
    for (let d = 0; d < this.totalRows(); d++) {
      const cells = vis.map((c) => {
        const v = this.valueAt(d, c);
        return v === null ? '' : String(v).replace(/[\t\n\r]/g, ' ');
      });
      lines.push(cells.join('\t'));
    }
    return lines.join('\n');
  }

  toCsv() {
    const q = (s) => (/[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    const vis = this.visibleCols;
    const lines = [vis.map((i) => q(this.columns[i].name)).join(',')];
    for (let d = 0; d < this.totalRows(); d++) {
      lines.push(vis.map((c) => {
        const v = this.valueAt(d, c);
        return v === null ? '' : q(String(v));
      }).join(','));
    }
    return lines.join('\r\n');
  }

  /* ------------------------------ editing ------------------------------ */

  /**
   * `quiet` is for the edit a click asks for rather than one you asked for by
   * name: there is no point telling someone the result is read-only every time
   * they click a cell in it.
   */
  /** Resolves to true if an editor is now open. */
  beginEdit(seedChar, { quiet = false } = {}) {
    if (!this.totalRows() || !this.columns.length) return false;
    // Never stack two editors on top of each other. Typing over a cell that is
    // already open replaces what is in it, which is what the keystroke meant.
    if (this.editing) this.commitEditor();
    if (!this.editable) {
      if (!quiet) {
        this.onStatus(this.result && this.result.notEditableReason ? this.result.notEditableReason : 'Result is read-only.');
      }
      return false;
    }
    const ref = this.at(this.cursor.row);
    if (ref.kind === 'none') return false;
    if (ref.kind === 'row' && this.deletes.has(ref.idx)) {
      if (!quiet) this.onStatus('Row is marked for deletion.');
      return false;
    }
    const rowEl = this.body.querySelector(`.grow[data-row="${this.cursor.row}"]`);
    if (!rowEl) { this.scrollToCursor(); this.renderRows(); }
    const cellEl = this.body.querySelector(`.grow[data-row="${this.cursor.row}"] .gc[data-col="${this.cursor.col}"]`);
    if (!cellEl) return false;

    const current = this.valueAt(this.cursor.row, this.cursor.col);
    const input = document.createElement('textarea');
    input.className = 'cell-editor';
    input.spellcheck = false;
    input.value = seedChar !== undefined ? seedChar : (current === null ? '' : String(current));

    const rect = cellEl.getBoundingClientRect();
    const hostRect = this.host.getBoundingClientRect();
    const multiline = String(input.value).includes('\n') || String(input.value).length > 80;
    input.style.left = `${rect.left - hostRect.left}px`;
    input.style.top = `${rect.top - hostRect.top}px`;
    input.style.width = `${Math.max(rect.width, multiline ? 340 : rect.width)}px`;
    input.style.height = `${multiline ? 120 : rect.height}px`;
    input.style.lineHeight = multiline ? '1.45' : `${ROW_H - 2}px`;

    this.host.append(input);
    input.focus();
    if (seedChar !== undefined) input.setSelectionRange(input.value.length, input.value.length);
    else input.select();

    this.editing = { input, row: this.cursor.row, col: this.cursor.col, wasNull: current === null };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { this.cancelEditor(); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
        this.commitEditor();
        this.setCursor(this.cursor.row + 1, this.cursor.col, { scroll: true });
        this.el.focus();
        e.preventDefault(); e.stopPropagation();
        return;
      }
      if (e.key === 'Tab') {
        this.commitEditor();
        this.setCursor(this.cursor.row, this.cursor.col + (e.shiftKey ? -1 : 1), { scroll: true });
        this.el.focus();
        e.preventDefault(); e.stopPropagation();
      }
    });
    input.addEventListener('blur', () => this.commitEditor());
    return true;
  }

  cancelEditor({ focus = true } = {}) {
    if (!this.editing) return;
    // Forgotten first, removed second. Taking a focused element out of the
    // page blurs it there and then, and blur commits whatever is still marked
    // as being edited — so in the other order Escape wrote the text it was
    // pressed to throw away, and then failed removing an element that the
    // commit had already removed.
    const { input } = this.editing;
    this.editing = null;
    input.remove();
    if (focus) this.el.focus();
  }

  commitEditor() {
    if (!this.editing) return;
    const { input, row, col, wasNull } = this.editing;
    const text = input.value;
    this.editing = null;
    input.remove();
    const original = this.originalValue(row, col);
    // An untouched NULL stays NULL rather than becoming an empty string.
    if (wasNull && text === '') { this.renderRows(); return; }
    const next = text;
    if (original !== null && String(original) === next) {
      // Opening a cell and closing it again without typing is not an edit, so
      // it must not leave an undo step behind for Ctrl+Z to spend itself on.
      if (this.stagedAt(row, col) !== undefined) this.clearEdit(row, col);
      else this.renderRows();
    } else {
      this.setValue(row, col, next);
    }
  }

  originalValue(display, col) {
    const ref = this.at(display);
    if (ref.kind !== 'row') return null;
    return this.rows[ref.idx][col];
  }

  setValue(display, col, value) {
    const ref = this.at(display);
    if (ref.kind === 'none') return;
    this.undoStack.push({ kind: 'cell', display, col, prev: this.stagedAt(display, col) });
    if (ref.kind === 'new') {
      this.inserts[ref.pos].values.set(col, value);
    } else {
      const orig = this.rows[ref.idx][col];
      const isSame = (value === NULL_TOKEN && orig === null) || (value !== NULL_TOKEN && orig !== null && String(orig) === String(value));
      let e = this.edits.get(ref.idx);
      if (isSame) {
        if (e) { e.delete(col); if (!e.size) this.edits.delete(ref.idx); }
      } else {
        if (!e) { e = new Map(); this.edits.set(ref.idx, e); }
        e.set(col, value);
      }
    }
    this.renderRows();
    this.onDirtyChange(this.dirtyCount());
    this.emitCellStatus();
  }

  /**
   * Stage a value from outside the grid — the inspector's editor. `null` means
   * SQL NULL. Goes through setValue, so it lands on the same pending set, the
   * same undo stack and the same "nothing is written yet" bar.
   */
  stageValue(display, col, value) {
    if (!this.editable) { this.onStatus('This result is read-only.'); return false; }
    if (this.at(display).kind === 'none') return false;
    // The inspector has just said what this cell should be. An editor still
    // open on it is holding the old text, and letting it commit on blur would
    // quietly undo what was set here. Focus stays where it is.
    if (this.editing) this.cancelEditor({ focus: false });
    this.setValue(display, col, value === null ? NULL_TOKEN : String(value));
    return true;
  }

  clearEdit(display, col) {
    const ref = this.at(display);
    if (ref.kind === 'none') return;
    this.undoStack.push({ kind: 'cell', display, col, prev: this.stagedAt(display, col) });
    if (ref.kind === 'new') this.inserts[ref.pos].values.delete(col);
    else {
      const e = this.edits.get(ref.idx);
      if (e) { e.delete(col); if (!e.size) this.edits.delete(ref.idx); }
    }
    this.renderRows();
    this.onDirtyChange(this.dirtyCount());
  }

  addRow() {
    if (!this.editable) { this.onStatus('This result is read-only.'); return; }
    this.inserts.push({ id: ++this.insertSeq, values: new Map() });
    this.undoStack.push({ kind: 'insert', pos: this.inserts.length - 1 });
    this.render();
    this.setCursor(this.totalRows() - 1, 0, { scroll: true });
    this.onDirtyChange(this.dirtyCount());
  }

  /**
   * Stage a copy of the selected rows as new ones.
   *
   * Everything comes across except the key: a copy with the same primary key
   * is not a second row, it is a constraint violation. Left unset, the key
   * takes its default — the next value of the sequence, usually — and where it
   * has none it is the one cell left to fill in. A NULL is copied as a NULL,
   * not left for the column default to replace with something the original
   * never had.
   *
   * Returns how many rows were staged.
   */
  duplicateRows() {
    if (!this.editable) {
      this.onStatus(this.result && this.result.notEditableReason
        ? this.result.notEditableReason : 'This result is read-only.');
      return 0;
    }
    this.commitEditor();
    const rows = this.selectedRows().filter((d) => this.at(d).kind !== 'none');
    if (!rows.length) return 0;
    const key = new Set((this.result && this.result.key) || []);
    for (const d of rows) {
      const values = new Map();
      for (let c = 0; c < this.columns.length; c++) {
        if (key.has(c)) continue;
        const v = this.valueAt(d, c);
        values.set(c, v === null || v === undefined ? NULL_TOKEN : v);
      }
      this.inserts.push({ id: ++this.insertSeq, values });
      this.undoStack.push({ kind: 'insert', pos: this.inserts.length - 1 });
    }
    this.render();
    // Land on the first copy, in the first column that is not the key — which
    // is where the first thing you would want to change is.
    const firstCopy = this.totalRows() - rows.length;
    const startCol = this.visibleCols.find((c) => !key.has(c)) ?? this.visibleCols[0] ?? 0;
    this.setCursor(firstCopy, startCol, { scroll: true });
    this.onDirtyChange(this.dirtyCount());
    return rows.length;
  }

  toggleDelete() {
    if (!this.editable) { this.onStatus('This result is read-only.'); return; }
    if (!this.totalRows()) return;
    // With whole rows selected, the command means all of them: it is called
    // "Delete Selected Rows", and marking one row out of five selected would
    // be doing something other than what it says.
    const block = this.range();
    if (block && block.r2 > block.r1) { this.toggleDeleteRows(this.selectedRows()); return; }
    const ref = this.at(this.cursor.row);
    if (ref.kind === 'none') return;
    if (ref.kind === 'new') {
      this.inserts.splice(ref.pos, 1);
      this.render();
    } else {
      this.undoStack.push({ kind: 'delete', idx: ref.idx, was: this.deletes.has(ref.idx) });
      if (this.deletes.has(ref.idx)) this.deletes.delete(ref.idx);
      else this.deletes.add(ref.idx);
      this.renderRows();
    }
    this.onDirtyChange(this.dirtyCount());
  }

  /**
   * Mark several rows for deletion at once, or un-mark them.
   *
   * It un-marks only when every one of them is already marked; a mixed block
   * ends up all marked, since "delete these" asked of a selection that is half
   * deleted already means the rest too. The whole block is one step to undo.
   * Rows that were only ever staged as new are simply dropped, as one is.
   */
  toggleDeleteRows(displayRows) {
    const refs = displayRows.map((d) => this.at(d));
    const real = refs.filter((r) => r.kind === 'row').map((r) => r.idx);
    const fresh = refs.filter((r) => r.kind === 'new').map((r) => r.pos).sort((a, b) => b - a);
    const unmark = real.length > 0 && real.every((idx) => this.deletes.has(idx));
    const items = [];
    for (const idx of real) {
      const was = this.deletes.has(idx);
      if (unmark === !was) continue;                 // already the way it is going
      items.push({ idx, was });
      if (unmark) this.deletes.delete(idx); else this.deletes.add(idx);
    }
    if (items.length) this.undoStack.push({ kind: 'deletes', items });
    for (const pos of fresh) this.inserts.splice(pos, 1);
    if (fresh.length) {
      // The block ran onto rows that no longer exist.
      this.anchor = null;
      this.fullRows = false;
      this.cursor = { row: Math.max(0, Math.min(this.totalRows() - 1, this.cursor.row)), col: this.cursor.col };
    }
    this.render();
    this.onDirtyChange(this.dirtyCount());
    this.emitCellStatus();
  }

  discard() {
    this.undoStack = [];
    this.edits.clear();
    this.deletes.clear();
    this.inserts = [];
    this.render();
    this.onDirtyChange(0);
  }

  /** The staged value for a cell, or UNSET when nothing is staged there. */
  stagedAt(display, col) {
    const ref = this.at(display);
    if (ref.kind === 'none') return UNSET;
    if (ref.kind === 'new') {
      const m = this.inserts[ref.pos].values;
      return m.has(col) ? m.get(col) : UNSET;
    }
    const e = this.edits.get(ref.idx);
    return e && e.has(col) ? e.get(col) : UNSET;
  }

  /** Put a staged value back exactly as it was, UNSET meaning "not staged". */
  applyStaged(display, col, v) {
    const ref = this.at(display);
    if (ref.kind === 'none') return;
    if (ref.kind === 'new') {
      if (v === UNSET) this.inserts[ref.pos].values.delete(col);
      else this.inserts[ref.pos].values.set(col, v);
      return;
    }
    let e = this.edits.get(ref.idx);
    if (v === UNSET) {
      if (e) { e.delete(col); if (!e.size) this.edits.delete(ref.idx); }
      return;
    }
    if (!e) { e = new Map(); this.edits.set(ref.idx, e); }
    e.set(col, v);
  }

  /**
   * Step back one staged change. Nothing here has reached the database, so this
   * is only unwinding what is on screen -- but a mistyped cell should not mean
   * discarding every other edit to get rid of it.
   */
  undoLast() {
    const op = this.undoStack.pop();
    if (!op) { this.onStatus('Nothing to undo.'); return false; }
    if (op.kind === 'cell') {
      this.applyStaged(op.display, op.col, op.prev);
      this.cursor = { row: Math.min(op.display, this.totalRows() - 1), col: op.col };
    } else if (op.kind === 'insert') {
      this.inserts.splice(op.pos, 1);
    } else if (op.kind === 'delete') {
      if (op.was) this.deletes.add(op.idx); else this.deletes.delete(op.idx);
    } else if (op.kind === 'deletes') {
      for (const it of op.items) {
        if (it.was) this.deletes.add(it.idx); else this.deletes.delete(it.idx);
      }
    }
    this.render();
    this.onDirtyChange(this.dirtyCount());
    this.onStatus(this.dirtyCount() ? `Undone. ${this.changeSummary()} still staged.` : 'Undone. Nothing staged.');
    return true;
  }

  /** The change set for the main process, or null when nothing is staged. */
  buildChanges() {
    if (!this.editable || !this.dirtyCount()) return null;
    const { source, key } = this.result;
    const unwrap = (v) => (v === NULL_TOKEN ? null : v);
    const keyValues = (rowIdx) => key.map((c) => this.rows[rowIdx][c]);

    const updates = [];
    for (const [rowIdx, cells] of this.edits) {
      if (this.deletes.has(rowIdx)) continue;
      const set = {};
      for (const [col, val] of cells) set[col] = unwrap(val);
      updates.push({ keyValues: keyValues(rowIdx), set });
    }
    const deletes = [...this.deletes].map((rowIdx) => ({ keyValues: keyValues(rowIdx) }));
    const inserts = this.inserts.map((ins) => {
      const values = {};
      for (const [col, val] of ins.values) values[col] = unwrap(val);
      return { values };
    });
    return { source, columns: this.columns, key, updates, inserts, deletes };
  }

  /** Human-readable preview of what commit() will run. */
  changeSummary() {
    const c = this.buildChanges();
    if (!c) return '';
    const bits = [];
    if (c.updates.length) bits.push(`${c.updates.length} update${c.updates.length > 1 ? 's' : ''}`);
    if (c.inserts.length) bits.push(`${c.inserts.length} insert${c.inserts.length > 1 ? 's' : ''}`);
    if (c.deletes.length) bits.push(`${c.deletes.length} delete${c.deletes.length > 1 ? 's' : ''}`);
    return bits.join(', ');
  }

  destroy() {
    this.cancelEditor();
    this.el.remove();
  }
}

/* ------------------------------ helpers ------------------------------ */

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function display(v) {
  const s = typeof v === 'string' ? v : String(v);
  return s.length > 500 ? s.slice(0, 500) + '…' : s.replace(/\n/g, '⏎');
}

function shortType(t) {
  return t
    .replace('character varying', 'varchar')
    .replace('timestamp with time zone', 'timestamptz')
    .replace('timestamp without time zone', 'timestamp')
    .replace('double precision', 'float8');
}

export { NULL_TOKEN };
