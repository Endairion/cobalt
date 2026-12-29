'use strict';
/* Copying out of the grid: rows as INSERT / JSON / Markdown, a column as an
   IN list, and the staged changes as the SQL that Commit would run.
   Run: node test/copyasui.js   (needs cobalt-test-pg on :15432) */

const { launch, sql, reporter, HELP } = require('./uikit');

const boot = `(async () => { ${HELP}
  document.querySelector('#btn-run').click();
  await waitFor('.grow[data-row="2"]');
  await w(400);
  return true; })()`;
const cell = (row, col) => `.grow[data-row="${row}"] .gc[data-col="${col}"]`;
const num = (row) => `.grow[data-row="${row}"] .gc.rownum`;

/* Open the cell menu on a cell and pick an item, going through a submenu when
   `sub` is given. Returns whether the item was there to pick. */
const PICK = `
  const pick = async (row, col, item, sub) => {
    rightClick(cellAt(row, col));
    await w(200);
    if (sub) {
      if (!await openSub(sub)) return false;
    }
    const target = menuItem(item);
    if (!target) return false;
    target.click();
    await w(250);
    return true;
  };
`;

const t = reporter();

(async () => {
  // `order by o.id`, not `order by id`: the latter would sort the text alias,
  // and 1, 10, 100 are not the first three orders.
  const first = await sql('select o.id::text as id, o.customer_id::text as customer_id, o.total::text as total, o.status from shop.orders o order by o.id limit 3');

  t.section('the selected rows, as the text you would otherwise export to a file');
  {
    const run = t.ran(await launch({
      file: 'copy-rows.png',
      tabs: [{ title: 'orders', sql: 'select id, customer_id, total, status from shop.orders order by id limit 20;' }],
      prep: boot,
      click: `${num(0)}|shift:${num(1)}`,
      js: `(async () => { ${HELP} ${PICK}
        const done = [];
        for (const fmt of [/INSERT/, /JSON/, /Markdown/, /Tab-separated/]) {
          done.push(await pick(0, 1, fmt, /Copy 2 rows as/));
        }
        return { done, toasts: toasts() }; })()`,
    }));
    const [insert, json, md, tsv] = run.copied;
    t.expect((run.result.done || []).every(Boolean), `all four formats are on the menu (got ${JSON.stringify(run.result.done)})`);

    const wantInsert = 'INSERT INTO shop.orders (id, customer_id, total, status) VALUES\n'
      + `  (${first[0].id}, ${first[0].customer_id}, '${first[0].total}', '${first[0].status}'),\n`
      + `  (${first[1].id}, ${first[1].customer_id}, '${first[1].total}', '${first[1].status}');`;
    t.expect(insert === wantInsert, `INSERT names the table and carries both rows (got ${JSON.stringify(insert)})`);

    let parsed = null;
    try { parsed = JSON.parse(json); } catch { /* reported below */ }
    t.expect(Array.isArray(parsed) && parsed.length === 2, 'JSON is an array of the two rows');
    t.expect(!!parsed && String(parsed[1].id) === first[1].id && parsed[1].status === first[1].status
      && String(parsed[1].total) === String(Number(first[1].total)),
      `with the right values in it (got ${JSON.stringify(parsed && parsed[1])})`);

    const mdLines = String(md || '').split('\n');
    t.expect(mdLines[0] === '| id | customer_id | total | status |' && mdLines.length === 4,
      `Markdown is a header, a rule and two rows (got ${JSON.stringify(mdLines)})`);
    t.expect(String(tsv || '').split(/\r?\n/)[0] === 'id\tcustomer_id\ttotal\tstatus',
      'tab-separated starts with the header row');
    t.expect((run.result.toasts || []).some((x) => /Copied 2 rows as INSERT statements\./.test(x)),
      `and each says what it copied (got ${JSON.stringify(run.result.toasts)})`);
  }

  t.section('with no block, the row the menu was opened on');
  {
    const run = t.ran(await launch({
      file: 'copy-one.png',
      tabs: [{ title: 'orders', sql: 'select id, customer_id, total, status from shop.orders order by id limit 20;' }],
      prep: boot,
      js: `(async () => { ${HELP} ${PICK}
        return { ok: await pick(2, 1, /JSON/, /Copy row as/) }; })()`,
    }));
    let parsed = null;
    try { parsed = JSON.parse(run.copied[0]); } catch { /* below */ }
    t.expect(!!parsed && parsed.length === 1 && String(parsed[0].id) === first[2].id,
      `row three, and only row three (got ${JSON.stringify(run.copied[0])})`);
  }

  t.section('a column as an IN list');
  {
    // Every loaded row, on a result that has more pages than are loaded.
    const loaded = await sql('select o.customer_id::text as customer_id from shop.orders o order by o.id limit 200');
    const distinct = [...new Set(loaded.map((r) => r.customer_id))];
    const run = t.ran(await launch({
      file: 'copy-inlist.png',
      tabs: [{ title: 'orders', sql: 'select id, customer_id, total, status from shop.orders order by id;' }],
      prep: boot,
      js: `(async () => { ${HELP} ${PICK}
        const ok = await pick(0, 1, /Copy column as IN list/);
        return { ok, toasts: toasts() }; })()`,
    }));
    t.expect(run.result.ok === true, 'it is on the menu');
    t.expect(run.copied[0] === `(${distinct.join(', ')})`,
      `integers bare, each once, in the order they appear (got ${String(run.copied[0]).slice(0, 80)}…)`);
    const said = (run.result.toasts || []).find((x) => /Copied/.test(x)) || '';
    t.expect(new RegExp(`Copied ${distinct.length} values`).test(said), `it says how many (got ${JSON.stringify(said)})`);
    t.expect(/duplicates? dropped/.test(said), 'that duplicates were dropped');
    t.expect(/from the 200 rows loaded so far, not the whole result/.test(said),
      'and that the list stops where the loaded rows stop');
  }
  {
    // A block limits it to the block's rows.
    const run = t.ran(await launch({
      file: 'copy-inlist-block.png',
      tabs: [{ title: 'orders', sql: 'select id, customer_id, total, status from shop.orders order by id;' }],
      prep: boot,
      click: `${num(0)}|shift:${num(2)}`,
      js: `(async () => { ${HELP} ${PICK}
        const ok = await pick(1, 3, /Copy column as IN list/);
        return { ok, toasts: toasts() }; })()`,
    }));
    const want = `(${[...new Set(first.map((r) => `'${r.status}'`))].join(', ')})`;
    t.expect(run.copied[0] === want, `text is quoted, and only the block's rows count (got ${JSON.stringify(run.copied[0])})`);
    const said = (run.result.toasts || []).find((x) => /Copied/.test(x)) || '';
    t.expect(!/loaded so far/.test(said), 'with no warning about pages, since the block is all there is to it');
  }

  t.section('the staged changes, as the SQL that Commit would run');
  {
    await sql('drop table if exists shop.tmp_copy');
    await sql('create table shop.tmp_copy (id integer primary key, label text, amount numeric(8,2))');
    await sql("insert into shop.tmp_copy values (1, 'one', 1.50), (2, 'two', 2.50), (3, 'three', 3.50)");

    // A real click, real typing and a real Enter: the change is staged the
    // way a person stages one.
    const run = t.ran(await launch({
      file: 'copy-changes.png',
      tabs: [{ title: 'rows', sql: 'select id, label, amount from shop.tmp_copy order by id;' }],
      prep: boot,
      click: cell(1, 1),
      type: "it's new",
      keys: 'Return',
      js: `(async () => { ${HELP}
        // Leaving the row asks whether to write it. Not now.
        const no = await waitFor('.ask-layer [data-ask="no"]', 12);
        if (no) { no.click(); await w(250); }
        const btn = document.querySelector('#pending-bar [data-act="copysql"]');
        if (!btn) return { button: false };
        btn.click();
        await w(250);
        return {
          button: true,
          toasts: toasts(),
          stillStaged: document.querySelectorAll('.gc.edited').length,
        }; })()`,
    }));
    t.expect(run.result.button === true, 'the bar that says nothing is written offers it');
    t.expect(run.copied[run.copied.length - 1] === "UPDATE shop.tmp_copy SET label = 'it''s new' WHERE id = 2;",
      `the statement, by key, with the quote doubled (got ${JSON.stringify(run.copied)})`);
    t.expect(run.result.stillStaged === 1, 'copying it does not commit it or throw it away');
    t.expect((run.result.toasts || []).some((x) => /Nothing has been written/.test(x)),
      `and the message says as much (got ${JSON.stringify(run.result.toasts)})`);
    const now = await sql('select label from shop.tmp_copy where id = 2');
    t.expect(now[0].label === 'two', `the table is untouched (got ${JSON.stringify(now[0])})`);

    await sql('drop table if exists shop.tmp_copy');
  }

  t.done();
})();
