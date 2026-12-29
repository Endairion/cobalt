'use strict';
/* The same small features, on MySQL — the parts that differ by engine:
   how a filter is written, how names are quoted, where comments come from,
   and what a "schema" is when resolving a table name.
   Run: node test/mysqlextrasui.js   (needs cobalt-test-mysql on :13306) */

const { launch, reporter, HELP } = require('./uikit');

const tabs = [{ title: 'orders', sql: 'select id, customer_id, total, status from orders order by id limit 20;' }];
const boot = `(async () => { ${HELP}
  for (let i = 0; i < 48 && !document.querySelectorAll('.tree-row.rel').length; i++) await w(250);
  document.querySelector('#btn-run').click();
  await waitFor('.grow[data-row="5"]');
  await w(500);
  return true; })()`;

const KIT = `
  const ids = () => [...document.querySelectorAll('.grow')].map(r => r.querySelector('.gc[data-col="0"]').textContent);
  const rel = (name) => [...document.querySelectorAll('.tree-row.rel')].find(n => n.dataset.rel === 'cobalt|' + name);
`;

const t = reporter();

(async () => {
  t.section('filter verbs are written the way MySQL reads them');
  {
    const r = t.ran(await launch({
      file: 'my-filter.png', tabs, prep: boot, engine: 'mysql',
      js: `(async () => { ${HELP} ${KIT}
        const statusOf = (d) => cellAt(d, 3).textContent;
        const value = statusOf(0);
        rightClick(cellAt(0, 3));
        await w(200);
        await openSub(/^Filter$/);
        menuItem(/Contains/).click();
        const box = await waitFor('.form-modal [data-key="text"]', 12);
        box.value = value.toUpperCase().slice(0, 4);
        document.querySelector('.form-modal [data-form="yes"]').click();
        for (let i = 0; i < 30; i++) { await w(150); if (document.querySelector('#fb-input').value) break; }
        await w(600);
        const err = document.querySelector('.error-box');
        const shown = [...document.querySelectorAll('.grow')].map(r => r.querySelector('.gc[data-col="3"]').textContent);
        return {
          value, filter: document.querySelector('#fb-input').value,
          error: err ? err.textContent : null,
          rows: shown.length,
          allMatch: shown.every(s => s.toLowerCase().includes(value.toLowerCase().slice(0, 4))),
        }; })()`,
    })).result;
    t.expect(/^cast\(status as char\) like '%.+%'$/.test(r.filter || ''), `contains is a cast and a LIKE here, not ::text ilike (got ${JSON.stringify(r.filter)})`);
    t.expect(r.error === null, `and the server accepts it (error: ${JSON.stringify(r.error)})`);
    t.expect(r.rows > 0 && r.allMatch === true, `returning only rows that match, whatever the case (${r.rows} rows)`);
  }

  t.section('rows copied as INSERT name the MySQL table');
  {
    const run = t.ran(await launch({
      file: 'my-copy.png', tabs, prep: boot, engine: 'mysql',
      js: `(async () => { ${HELP} ${KIT}
        rightClick(cellAt(0, 1));
        await w(200);
        await openSub(/Copy row as/);
        menuItem(/INSERT/).click();
        await w(300);
        return { toasts: toasts() }; })()`,
    }));
    t.expect(/^INSERT INTO cobalt\.orders \(id, customer_id, total, status\) VALUES\n {2}\(1, /.test(run.copied[0] || ''),
      `the database stands where the schema would (got ${JSON.stringify((run.copied[0] || '').slice(0, 90))})`);
  }

  t.section('comments, counts and pins in the sidebar');
  {
    const run = t.ran(await launch({
      file: 'my-tree.png', tabs, prep: boot, engine: 'mysql',
      js: `(async () => { ${HELP} ${KIT}
        const title = rel('orders').title;
        const heads = [...document.querySelectorAll('.gh[data-col]')];
        const status = heads.find(h => h.querySelector('.gh-name').textContent.trim() === 'status');
        const pickTree = async (label) => {
          rightClick(rel('orders'));
          await w(200);
          menuItem(label).click();
          await w(400);
        };
        await pickTree(/Count rows/);
        for (let i = 0; i < 20 && !rel('orders').querySelector('.meta.exact'); i++) await w(150);
        const exact = rel('orders').querySelector('.meta.exact');
        await pickTree(/Pin to top/);
        const pinned = [...document.querySelectorAll('.tree-row.rel.pinned .name')].map(n => n.firstChild.textContent.trim());
        await w(900);
        return {
          title, note: status ? status.title : null, mark: !!(status && status.querySelector('.gh-note')),
          exact: exact ? exact.textContent.trim() : null, pinned, toasts: toasts(),
        }; })()`,
    }));
    const r = run.result;
    t.expect(/One row per checkout/.test(r.title || ''), `the table's comment is on its row (got ${JSON.stringify(r.title)})`);
    t.expect(r.mark === true && /pending, paid, shipped or refunded/.test(r.note || ''),
      `the column's comment is on its header (got ${JSON.stringify(r.note)})`);
    t.expect(r.exact === '8,000', `Count rows gives the exact figure (got ${JSON.stringify(r.exact)})`);
    t.expect(JSON.stringify(r.pinned) === '["orders"]', `and the table pins (got ${JSON.stringify(r.pinned)})`);
    t.expect(JSON.stringify(((run.workspace || {}).pins || {}).s1) === '["cobalt|orders"]',
      `under the database as its schema (saved ${JSON.stringify((run.workspace || {}).pins)})`);
  }

  t.section('Ctrl+click finds a table with no schema to its name');
  {
    // MySQL has no "public": the default-schema guess must not stop a bare
    // name being found in the one database there is.
    const r = t.ran(await launch({
      file: 'my-ctrl.png', engine: 'mysql',
      tabs: [{ title: 'q', sql: 'select * from customers;' }],
      prep: `(async () => { ${HELP}
        for (let i = 0; i < 48 && !document.querySelectorAll('.tree-row.rel').length; i++) await w(250);
        await w(300);
        const walker = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const from = node.textContent.indexOf('customers');
          if (from === -1) continue;
          const range = document.createRange();
          range.setStart(node, from); range.setEnd(node, from + 9);
          const b = range.getBoundingClientRect();
          const m = document.createElement('div');
          m.id = 'm-table';
          m.style.cssText = 'position:fixed;pointer-events:none;left:' + b.left + 'px;top:' + b.top + 'px;width:' + b.width + 'px;height:' + b.height + 'px;';
          document.body.append(m);
          return true;
        }
        return false; })()`,
      click: 'control:#m-table',
      js: `(async () => { ${HELP} await waitFor('.grow[data-row="2"]'); await w(300);
        return {
          browsing: document.querySelector('#data-head').hidden ? null : document.querySelector('.dh-table').textContent,
          rows: document.querySelectorAll('.grow').length,
          error: document.querySelector('.error-box') ? document.querySelector('.error-box').textContent : null,
        }; })()`,
    })).result;
    t.expect(r.browsing === 'cobalt.customers', `it opens (got ${JSON.stringify(r.browsing)})`);
    t.expect(r.rows > 2 && r.error === null, `with rows rather than an error (${r.rows} rows, error ${JSON.stringify(r.error)})`);
  }

  t.done();
})();
