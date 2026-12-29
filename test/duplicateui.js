'use strict';
/* Duplicate row: a copy staged as a new row, everything but the key.
   Run: node test/duplicateui.js   (needs cobalt-test-pg on :15432) */

const { launch, sql, reporter, HELP } = require('./uikit');

const tabs = [{ title: 'rows', sql: 'select id, label, amount, note from shop.tmp_dup order by id;' }];
const boot = `(async () => { ${HELP}
  document.querySelector('#btn-run').click();
  await waitFor('.grow[data-row="2"]');
  await w(400);
  return true; })()`;
const num = (row) => `.grow[data-row="${row}"] .gc.rownum`;

const KIT = `
  const rowText = (d) => {
    const r = document.querySelector('.grow[data-row="' + d + '"]');
    return r ? [...r.querySelectorAll('.gc[data-col]')].map(n => n.textContent) : null;
  };
  const newRows = () => document.querySelectorAll('.grow.state-new').length;
  const pending = () => { const b = document.querySelector('#pending-bar'); return b.hidden ? '' : b.querySelector('b').textContent; };
  const pick = async (row, col, label) => {
    rightClick(cellAt(row, col));
    await w(200);
    const item = menuItem(label);
    if (!item) return null;
    if (item.classList.contains('disabled')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return 'disabled';
    }
    item.click();
    await w(300);
    return 'picked';
  };
  const commit = async () => {
    document.querySelector('#pending-bar [data-act="commit"]').click();
    const yes = await waitFor('.ask-layer [data-ask="yes"]', 15);
    if (!yes) return false;
    yes.click();
    for (let i = 0; i < 30 && newRows(); i++) await w(150);
    await w(400);
    return true;
  };
`;

const t = reporter();

const reset = async () => {
  await sql('drop table if exists shop.tmp_dup');
  // `note` has a default, to tell a copied NULL from a column left to default.
  await sql(`create table shop.tmp_dup (
    id integer generated always as identity primary key,
    label text not null, amount numeric(8,2), note text default 'dflt')`);
  await sql(`insert into shop.tmp_dup (label, amount, note) values
    ('one', 1.50, 'first'), ('two', 2.50, null), ('three', 3.50, 'third')`);
};

(async () => {
  t.section('a copy is staged below, with everything but the key');
  await reset();
  {
    const r = t.ran(await launch({
      file: 'dup-one.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const how = await pick(0, 1, /^Duplicate row$/);
        const cur = document.querySelector('.gc.selected');
        return {
          how, news: newRows(), copy: rowText(3), source: rowText(0), pending: pending(),
          cursorRow: cur ? cur.parentElement.dataset.row : null,
          cursorCol: cur ? cur.dataset.col : null,
          toasts: toasts(),
        }; })()`,
    })).result;
    t.expect(r.how === 'picked', 'the cell menu offers it');
    t.expect(r.news === 1, `one new row is staged (got ${r.news})`);
    t.expect(JSON.stringify(r.copy) === '["[NULL]","one","1.50","first"]',
      `the values came across; the key did not (got ${JSON.stringify(r.copy)})`);
    t.expect(JSON.stringify(r.source) === '["1","one","1.50","first"]', 'and the original is as it was');
    t.expect(r.pending === '1 insert', `it is staged, not written (bar says ${JSON.stringify(r.pending)})`);
    t.expect(r.cursorRow === '3' && r.cursorCol === '1',
      `the cursor is on the copy, in the first column that is not the key (row ${r.cursorRow}, col ${r.cursorCol})`);
    t.expect((r.toasts || []).some((x) => /key is left for the database/.test(x)), 'and it says what happened to the key');
    const untouched = await sql('select count(*)::int as n from shop.tmp_dup');
    t.expect(untouched[0].n === 3, `nothing reached the table (still ${untouched[0].n} rows)`);
  }

  t.section('committing it writes a real second row');
  await reset();
  {
    const r = t.ran(await launch({
      file: 'dup-commit.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        await pick(1, 1, /^Duplicate row$/);          // "two", whose note is NULL
        const ok = await commit();
        return { ok, toasts: toasts(), rows: document.querySelectorAll('.grow').length }; })()`,
    })).result;
    t.expect(r.ok === true, 'Commit asks, and is answered');
    const rows = await sql('select id, label, amount::text as amount, note from shop.tmp_dup order by id');
    t.expect(rows.length === 4, `the table has four rows now (got ${rows.length})`);
    const copy = rows[3] || {};
    t.expect(copy.label === 'two' && copy.amount === '2.50', `the copy carries the values (got ${JSON.stringify(copy)})`);
    t.expect(copy.id === 4, `under a key the database gave it (got ${copy.id})`);
    // Left unset, `note` would have taken its default and the "copy" would
    // differ from the original in a column nobody touched.
    t.expect(copy.note === null, `and a NULL was copied as a NULL, not replaced by the column default (got ${JSON.stringify(copy.note)})`);
    t.expect((r.toasts || []).some((x) => /1 inserted/.test(x)), `the commit reports one insert (got ${JSON.stringify(r.toasts)})`);
  }

  t.section('a block of rows is duplicated together, and undone one at a time');
  await reset();
  {
    const r = t.ran(await launch({
      file: 'dup-block.png', tabs, prep: boot,
      click: `${num(0)}|shift:${num(1)}`,
      js: `(async () => { ${HELP} ${KIT}
        const how = await pick(0, 1, /^Duplicate 2 rows$/);
        const after = { news: newRows(), a: rowText(3), b: rowText(4), pending: pending() };
        const grid = document.querySelector('.grid');
        const undo = async () => {
          grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
          await w(200);
        };
        await undo();
        const one = newRows();
        await undo();
        return { how, after, one, none: newRows(), pendingEnd: pending() }; })()`,
    })).result;
    t.expect(r.how === 'picked', 'the menu counts the rows it will copy');
    t.expect(r.after && r.after.news === 2 && r.after.pending === '2 inserts', `two rows staged (got ${JSON.stringify(r.after)})`);
    t.expect(r.after && r.after.a[1] === 'one' && r.after.b[1] === 'two', 'in the order they were in');
    t.expect(r.one === 1 && r.none === 0, `Ctrl+Z takes them back one at a time (${r.one}, then ${r.none})`);
    t.expect(r.pendingEnd === '', 'until nothing is staged');
  }

  t.section('on a read-only connection there is nothing to stage');
  await reset();
  {
    const r = t.ran(await launch({
      file: 'dup-readonly.png', tabs, prep: boot, readOnly: true,
      js: `(async () => { ${HELP} ${KIT}
        const how = await pick(0, 1, /^Duplicate row$/);
        window.__cobaltMenu('grid:duplicateRow');
        await w(300);
        return { how, news: newRows(), toasts: toasts() }; })()`,
    })).result;
    t.expect(r.how === 'disabled', `the menu item is greyed out (got ${r.how})`);
    t.expect(r.news === 0, 'and the shortcut stages nothing');
    t.expect((r.toasts || []).some((x) => /read-only/i.test(x)), `saying why (got ${JSON.stringify(r.toasts)})`);
  }

  t.section('Delete Selected Rows means the rows that are selected');
  await reset();
  {
    const r = t.ran(await launch({
      file: 'dup-delete-block.png', tabs, prep: boot,
      click: `${num(0)}|shift:${num(1)}`,
      js: `(async () => { ${HELP} ${KIT}
        const marked = () => document.querySelectorAll('.grow.state-del').length;
        const grid = document.querySelector('.grid');
        window.__cobaltMenu('grid:deleteRow');
        await w(250);
        const first = { marked: marked(), pending: pending() };
        // One step back undoes the whole block, not a row of it.
        grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
        await w(250);
        const undone = { marked: marked(), pending: pending() };
        // The same command again on a marked block un-marks it.
        window.__cobaltMenu('grid:deleteRow');
        await w(200);
        window.__cobaltMenu('grid:deleteRow');
        await w(200);
        const toggledOff = marked();
        window.__cobaltMenu('grid:deleteRow');
        await w(200);
        const ok = await commit();
        return { first, undone, toggledOff, ok, toasts: toasts() }; })()`,
    })).result;
    t.expect(r.first && r.first.marked === 2 && r.first.pending === '2 deletes',
      `both selected rows are marked, not just the one under the cursor (got ${JSON.stringify(r.first)})`);
    t.expect(r.undone && r.undone.marked === 0 && r.undone.pending === '', `one Ctrl+Z takes the block back (got ${JSON.stringify(r.undone)})`);
    t.expect(r.toggledOff === 0, 'and the command a second time un-marks them');
    const left = await sql('select label from shop.tmp_dup order by id');
    t.expect(r.ok === true && JSON.stringify(left.map((x) => x.label)) === '["three"]',
      `committed, the two are gone and the third is not (left ${JSON.stringify(left.map((x) => x.label))})`);
  }

  t.section('and the key itself');
  await reset();
  {
    let r = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      r = t.ran(await launch({
        file: 'dup-key.png', tabs, prep: boot,
        click: num(2),
        keys: 'control+shift+D',
        js: `(async () => { ${HELP} ${KIT} await w(300); return { news: newRows(), copy: rowText(3) }; })()`,
      })).result;
      if (r.news) break;
      console.log(`    (attempt ${attempt}: the key did not reach the window; trying again)`);
    }
    t.expect(r.news === 1 && r.copy && r.copy[1] === 'three', `Ctrl+Shift+D duplicates the selected row (got ${JSON.stringify(r.copy)})`);
  }

  await sql('drop table if exists shop.tmp_dup');
  t.done();
})();
