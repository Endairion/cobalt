'use strict';
/* Selecting a block of cells: Shift+click, dragging, the row numbers, the
   keyboard — and what the status bar says the block adds up to.
   Run: node test/selectui.js   (needs cobalt-test-pg on :15432)

   The mouse here is a real one (sendInputEvent), not dispatched events. A
   click on an editable cell opens an editor, and whether a drag or a
   Shift+click gets on with that correctly depends on focus and default
   actions, which a synthetic event does not have. */

const { launch, sql, reporter, GRID_READY, HELP } = require('./uikit');
const { describe } = require('../src/shared/aggregate');

const QUERY = 'select id, customer_id, total, status from shop.orders order by id limit 20;';
const tabs = [{ title: 'orders', sql: QUERY }];
const cell = (row, col) => `.grow[data-row="${row}"] .gc[data-col="${col}"]`;
const num = (row) => `.grow[data-row="${row}"] .gc.rownum`;

const STATE = `({
  inrange: document.querySelectorAll('.gc.inrange').length,
  picked: document.querySelectorAll('.grow.picked').length,
  editor: !!document.querySelector('.cell-editor'),
  status: statusRight(),
  nativeSelection: String(window.getSelection()).length,
})`;

const t = reporter();

(async () => {
  const rows = await sql('select id, customer_id, total::text as total, status from shop.orders order by id limit 20');
  const totals = rows.map((r) => r.total);

  // The saved statement has to have run before anything can be clicked.
  const prep = GRID_READY.replace('return true;', 'return true;');
  const boot = `(async () => { ${HELP}
    document.querySelector('#btn-run').click();
    await waitFor('.grow[data-row="5"]');
    await w(400);
    return true; })()`;
  const go = (opts) => launch({ tabs, prep: boot, ...opts });
  void prep;

  t.section('Shift+click stretches a block from the cursor');
  {
    const r = t.ran(await go({
      file: 'sel-shift.png',
      click: `${cell(0, 2)}|shift:${cell(2, 2)}`,
      js: `(async () => { ${HELP} await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(r.inrange === 3, `three cells are in the block (got ${r.inrange})`);
    t.expect(r.editor === false, 'and no editor is left open on any of them');
    const want = describe(totals.slice(0, 3));
    t.expect((r.status || '').includes('3 × 1'), `the status bar gives its shape (got ${JSON.stringify(r.status)})`);
    t.expect((r.status || '').includes(want), `and what it adds up to: ${want}`);
  }

  t.section('dragging selects the block under the drag');
  {
    const r = t.ran(await go({
      file: 'sel-drag.png',
      click: `drag:${cell(0, 1)}=>${cell(3, 2)}`,
      js: `(async () => { ${HELP} await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(r.inrange === 8, `four rows by two columns (got ${r.inrange} cells)`);
    t.expect(r.editor === false, 'the editor the press opened is closed again, not left behind');
    t.expect((r.status || '').includes('4 × 2'), `the status bar says 4 × 2 (got ${JSON.stringify(r.status)})`);
    t.expect(r.nativeSelection === 0, `and the browser's own text selection is not painted over it (got ${r.nativeSelection} chars)`);
  }

  t.section('a plain click is still a click');
  {
    const r = t.ran(await go({
      file: 'sel-click.png',
      click: `drag:${cell(0, 1)}=>${cell(3, 2)}|${cell(5, 3)}`,
      js: `(async () => { ${HELP} await w(300);
        const ed = document.querySelector('.cell-editor');
        return { ...${STATE}, editing: ed ? ed.value : null }; })()`,
    })).result;
    t.expect(r.inrange === 0, `clicking elsewhere drops the block (got ${r.inrange})`);
    t.expect(r.editor === true, 'and opens the value that was clicked, as it always has');
    t.expect(r.editing === rows[5].status, `on the right cell (got ${JSON.stringify(r.editing)})`);
  }

  t.section('the row numbers select whole rows');
  {
    const r = t.ran(await go({
      file: 'sel-rows.png',
      click: `${num(1)}|shift:${num(3)}`,
      js: `(async () => { ${HELP} await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(r.picked === 3, `three rows are picked (got ${r.picked})`);
    t.expect(r.inrange === 12, `every column of each (got ${r.inrange} cells)`);
    t.expect(/^3 rows/.test(r.status || ''), `the status bar counts rows (got ${JSON.stringify(r.status)})`);
  }

  t.section('Shift with the arrows does the same from the keyboard, and Ctrl+C copies the block');
  {
    const run = t.ran(await go({
      file: 'sel-keys.png',
      click: cell(1, 2),
      keys: 'Escape,shift+Down,shift+Down,shift+Left,control+c',
      js: `(async () => { ${HELP} await w(300); return ${STATE}; })()`,
    }));
    const r = run.result;
    t.expect(r.inrange === 6, `three rows by two columns (got ${r.inrange} cells)`);
    const want = [1, 2, 3].map((i) => `${rows[i].customer_id}\t${rows[i].total}`).join('\n');
    t.expect(run.copied[run.copied.length - 1] === want,
      `the clipboard gets the block, tab-separated (got ${JSON.stringify(run.copied)})`);
  }

  t.section('Ctrl+A selects every row, rather than every piece of text in the window');
  {
    const r = t.ran(await go({
      file: 'sel-all.png',
      click: cell(1, 2),
      keys: 'Escape,control+a',
      js: `(async () => { ${HELP} await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(/^20 rows/.test(r.status || ''), `the status bar says 20 rows (got ${JSON.stringify(r.status)})`);
    t.expect(r.nativeSelection === 0, `nothing else in the window was selected (got ${r.nativeSelection} chars)`);
  }

  t.section('Escape drops the block; right-clicking inside one keeps it');
  {
    const r = t.ran(await go({
      file: 'sel-menu.png',
      click: `${cell(0, 2)}|shift:${cell(2, 2)}`,
      js: `(async () => { ${HELP} await w(300);
        rightClick(cellAt(1, 2));
        await w(250);
        const labels = menuLabels();
        const kept = document.querySelectorAll('.gc.inrange').length;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await w(150);
        // Outside the block, the menu is about that one row again.
        rightClick(cellAt(6, 2));
        await w(250);
        const after = menuLabels();
        const dropped = document.querySelectorAll('.gc.inrange').length;
        return { labels, kept, after, dropped }; })()`,
    })).result;
    t.expect(r.kept === 3, `the block survives the right-click (got ${r.kept})`);
    t.expect((r.labels || []).includes('Copy 3 rows as'), `and the menu is about the block (got ${JSON.stringify(r.labels)})`);
    t.expect(r.dropped === 0, 'right-clicking outside it moves on');
    t.expect((r.after || []).includes('Copy row as'), 'to a menu about that one row');
  }

  t.done();
})();
