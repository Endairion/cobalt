'use strict';
/* The sidebar: pinning tables to the top, counting one exactly, and showing
   the comments the schema carries.
   Run: node test/pinui.js   (needs cobalt-test-pg on :15432) */

const { launch, sql, reporter, HELP } = require('./uikit');

const KIT = `
  const rel = (schema, name, pinned) => [...document.querySelectorAll('.tree-row.rel')]
    .find(n => n.dataset.rel === schema + '|' + name && n.classList.contains('pinned') === !!pinned);
  const pinnedNames = () => [...document.querySelectorAll('.tree-row.rel.pinned .name')]
    .map(n => n.firstChild.textContent.trim());
  const treeMenu = async (node, label) => {
    rightClick(node);
    await w(200);
    const item = menuItem(label);
    if (!item) return false;
    item.click();
    await w(300);
    return true;
  };
  const metaOf = (node) => node.querySelector('.meta').textContent.trim();
`;

const t = reporter();

(async () => {
  await sql('drop table if exists shop.tmp_cnt_empty');
  await sql('drop table if exists shop.tmp_cnt_three');
  await sql('create table shop.tmp_cnt_empty (id int)');
  await sql('create table shop.tmp_cnt_three (id int)');
  // Autovacuum off, so the estimate stays "never measured" for as long as the
  // test needs it to.
  await sql('alter table shop.tmp_cnt_three set (autovacuum_enabled = false)');
  await sql('insert into shop.tmp_cnt_three values (1), (2), (3)');

  t.section('pinning a table puts it at the top');
  {
    const run = t.ran(await launch({
      file: 'pin-add.png',
      js: `(async () => { ${HELP} ${KIT}
        const before = { head: !!document.querySelector('.pin-head'), rels: document.querySelectorAll('.tree-row.rel').length };
        const ok = await treeMenu(rel('shop', 'orders'), /Pin to top/);
        const rows = [...document.querySelectorAll('.tree-row')];
        const head = rows.findIndex(n => n.classList.contains('pin-head'));
        const firstSchema = rows.findIndex(n => n.classList.contains('schema'));
        // Offered the other way round now.
        rightClick(rel('shop', 'orders'));
        await w(200);
        const labels = menuLabels();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await w(900);            // long enough for the workspace to be written
        return {
          before, ok, pinned: pinnedNames(),
          aboveSchemas: head !== -1 && head < firstSchema,
          original: !!rel('shop', 'orders'),
          labels,
        }; })()`,
    }));
    const r = run.result;
    t.expect(r.before && r.before.head === false, 'with nothing pinned there is no Pinned heading taking up a line');
    t.expect(r.ok === true, 'the table menu offers it');
    t.expect(JSON.stringify(r.pinned) === '["orders"]', `the table appears under Pinned (got ${JSON.stringify(r.pinned)})`);
    t.expect(r.aboveSchemas === true, 'above the schemas');
    t.expect(r.original === true, 'and stays where it was in its schema as well');
    t.expect((r.labels || []).includes('Unpin') && !(r.labels || []).includes('Pin to top'),
      `the menu now offers to undo it (got ${JSON.stringify(r.labels)})`);
    t.expect(JSON.stringify((run.workspace || {}).pins) === '{"s1":["shop|orders"]}',
      `and it is remembered (saved ${JSON.stringify((run.workspace || {}).pins)})`);
  }

  t.section('pins come back with the app');
  {
    const run = t.ran(await launch({
      file: 'pin-restore.png',
      workspace: { pins: { s1: ['shop|orders', 'shop|not_here_any_more', 'shop|customers'] } },
      js: `(async () => { ${HELP} ${KIT}
        const start = pinnedNames();
        const count = document.querySelector('.pin-head .meta').textContent.trim();
        // Clicking a pinned table browses it, as clicking the real row does.
        rel('shop', 'customers', true).click();
        await waitFor('.grow[data-row="0"]');
        const browsing = document.querySelector('.dh-table') ? document.querySelector('.dh-table').textContent : null;
        // The filter box narrows the pins along with everything else.
        const f = document.querySelector('#schema-filter');
        f.value = 'cust';
        f.dispatchEvent(new Event('input', { bubbles: true }));
        await w(250);
        const filtered = pinnedNames();
        f.value = '';
        f.dispatchEvent(new Event('input', { bubbles: true }));
        await w(250);
        // Unpin from the pinned row itself.
        await treeMenu(rel('shop', 'orders', true), /Unpin/);
        const after = pinnedNames();
        await w(900);
        return { start, count, browsing, filtered, after }; })()`,
    }));
    const r = run.result;
    t.expect(JSON.stringify(r.start) === '["orders","customers"]',
      `in the order they were pinned, without the one that no longer exists (got ${JSON.stringify(r.start)})`);
    t.expect(r.count === '2', `the heading counts what is shown (got ${JSON.stringify(r.count)})`);
    t.expect(r.browsing === 'shop.customers', `a click on a pin opens the table (got ${JSON.stringify(r.browsing)})`);
    t.expect(JSON.stringify(r.filtered) === '["customers"]', `the tree filter applies to pins (got ${JSON.stringify(r.filtered)})`);
    t.expect(JSON.stringify(r.after) === '["customers"]', `unpinning takes one away (got ${JSON.stringify(r.after)})`);
    const saved = ((run.workspace || {}).pins || {}).s1 || [];
    t.expect(!saved.includes('shop|orders') && saved.includes('shop|customers'), `and that is what is saved (got ${JSON.stringify(saved)})`);
    // The connection may just be pointed at another database for now.
    t.expect(saved.includes('shop|not_here_any_more'), 'a pin for a table that is not here is kept, not thrown away');
  }

  t.section('counting a table exactly');
  {
    const run = t.ran(await launch({
      file: 'pin-count.png',
      js: `(async () => { ${HELP} ${KIT}
        const count = async (name) => {
          await treeMenu(rel('shop', name), /Count rows/);
          for (let i = 0; i < 20; i++) {
            if (rel('shop', name).querySelector('.meta.exact')) break;
            await w(150);
          }
          const m = rel('shop', name).querySelector('.meta');
          return { text: m.textContent.trim(), exact: m.classList.contains('exact'), title: m.title };
        };
        const before = {
          orders: metaOf(rel('shop', 'orders')),
          three: metaOf(rel('shop', 'tmp_cnt_three')),
          empty: metaOf(rel('shop', 'tmp_cnt_empty')),
        };
        const orders = await count('orders');
        const three = await count('tmp_cnt_three');
        const empty = await count('tmp_cnt_empty');
        const said = toasts();
        // A refresh is "show me how things are now", so the old counts go.
        window.__cobaltMenu('schema:refresh');
        await w(1500);
        const afterRefresh = !!document.querySelector('.tree-row.rel .meta.exact');
        return { before, orders, three, empty, said, afterRefresh }; })()`,
    }));
    const r = run.result;
    t.expect(r.before && r.before.orders === '8.0k', `an estimate is rounded (got ${JSON.stringify(r.before && r.before.orders)})`);
    t.expect(r.orders && r.orders.text === '8,000' && r.orders.exact,
      `a count is every digit (got ${JSON.stringify(r.orders)})`);
    t.expect(/counted at/.test((r.orders || {}).title || ''), 'and its tooltip says when it was taken');
    t.expect(r.before && r.before.three === '', 'a table the server has never measured shows nothing');
    t.expect(r.three && r.three.text === '3', `until it is counted (got ${JSON.stringify(r.three)})`);
    t.expect(r.before && r.before.empty === '', 'an empty table shows nothing either, which looks the same');
    t.expect(r.empty && r.empty.text === '0' && r.empty.exact,
      `but counted, it says 0 — an answer rather than an absence (got ${JSON.stringify(r.empty)})`);
    t.expect((r.said || []).some((x) => /shop\.orders holds 8,000 rows/.test(x)),
      `the count is announced as well (got ${JSON.stringify(r.said)})`);
    t.expect((r.said || []).some((x) => /tmp_cnt_three holds 3 rows/.test(x))
      && (r.said || []).some((x) => /tmp_cnt_empty holds 0 rows/.test(x)), 'each of them');
    t.expect(r.afterRefresh === false, 'and a refresh clears them, rather than leaving old figures looking current');
  }

  t.section('comments from the schema');
  {
    const r = t.ran(await launch({
      file: 'pin-comments.png',
      js: `(async () => { ${HELP} ${KIT}
        const table = rel('shop', 'orders').title;
        const plain = rel('shop', 'docs').title;
        // Fold the table open to see its columns.
        rel('shop', 'orders').querySelector('.twisty').click();
        await w(300);
        const col = (name) => [...document.querySelectorAll('.tree-row.column')]
          .find(n => n.dataset.column === 'shop|orders|' + name);
        return { table, plain, status: col('status').title, id: col('id').title }; })()`,
    })).result;
    t.expect(/One row per checkout/.test(r.table || ''), `a table's comment is on its row (got ${JSON.stringify(r.table)})`);
    t.expect(!/—\s+—/.test(r.plain || '') && /^shop\.docs — click/.test(r.plain || ''),
      `a table without one reads as it always did (got ${JSON.stringify(r.plain)})`);
    t.expect(/pending, paid, shipped or refunded/.test(r.status || ''), `a column's comment is on its row (got ${JSON.stringify(r.status)})`);
    t.expect(/^id bigint — right-click/.test(r.id || ''), `and a column without one is unchanged (got ${JSON.stringify(r.id)})`);
  }

  await sql('drop table if exists shop.tmp_cnt_empty');
  await sql('drop table if exists shop.tmp_cnt_three');
  t.done();
})();
