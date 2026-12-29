'use strict';
/* Ctrl+click on a table name in the editor opens the table.
   Run: node test/ctrlclickui.js   (needs cobalt-test-pg on :15432)

   The clicks are real ones, with Ctrl really held: whether CodeMirror lets go
   of the click, and whether it also adds a second cursor as Ctrl+click does by
   default, is decided by how the event is handled and not by the handler's own
   logic. */

const { launch, reporter, HELP } = require('./uikit');

const SQL = "select * from shop.orders o join customers c on c.id = o.customer_id where o.status = 'orders';";
const tabs = [{ title: 'q', sql: SQL }];

/* Put an invisible marker over a piece of the editor's text, so the harness
   has something to aim a real click at. It ignores the pointer, so the click
   lands on the text underneath. */
const MARK = `
  const mark = (id, text, nth = 0) => {
    const walker = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let from = node.textContent.indexOf(text);
      while (from !== -1) {
        if (seen === nth) {
          const range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, from + text.length);
          const r = range.getBoundingClientRect();
          const m = document.createElement('div');
          m.id = id;
          m.style.cssText = 'position:fixed;pointer-events:none;left:' + r.left + 'px;top:' + r.top
            + 'px;width:' + r.width + 'px;height:' + r.height + 'px;';
          document.body.append(m);
          return true;
        }
        seen++;
        from = node.textContent.indexOf(text, from + 1);
      }
    }
    return false;
  };
`;

const prep = `(async () => { ${HELP} ${MARK}
  for (let i = 0; i < 48 && !document.querySelectorAll('.tree-row.rel').length; i++) await w(250);
  await w(300);
  // "orders" appears twice in the text: the table, then the string literal.
  return {
    table: mark('m-table', 'orders', 0),
    bare: mark('m-bare', 'customers'),
    alias: mark('m-alias', 'status'),
    text: mark('m-string', 'orders', 1),
  }; })()`;

const STATE = `({
  titles: [...document.querySelectorAll('.tab .t-label')].map(n => n.textContent),
  browsing: document.querySelector('#data-head').hidden ? null : document.querySelector('.dh-table').textContent,
  cursors: document.querySelectorAll('.cm-cursor').length,
})`;

const t = reporter();

(async () => {
  t.section('Ctrl+click on schema.table opens that table');
  {
    const r = t.ran(await launch({
      file: 'ctrl-table.png', tabs, prep,
      click: 'control:#m-table',
      js: `(async () => { ${HELP} await waitFor('.grow[data-row="2"]'); await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(r.browsing === 'shop.orders', `the table is on screen (got ${JSON.stringify(r.browsing)})`);
    t.expect(JSON.stringify(r.titles) === '["q","orders"]', `in a browse tab beside the query, which is still there (got ${JSON.stringify(r.titles)})`);
  }

  t.section('a bare name is found in whichever schema has it');
  {
    const r = t.ran(await launch({
      file: 'ctrl-bare.png', tabs, prep,
      click: 'control:#m-bare',
      js: `(async () => { ${HELP} await waitFor('.grow[data-row="2"]'); await w(300); return ${STATE}; })()`,
    })).result;
    t.expect(r.browsing === 'shop.customers', `"customers" on its own opens shop.customers (got ${JSON.stringify(r.browsing)})`);
  }

  t.section('anything that is not a table is left to the editor');
  {
    const r = t.ran(await launch({
      file: 'ctrl-string.png', tabs, prep,
      click: 'control:#m-string',
      js: `(async () => { ${HELP} await w(700); return ${STATE}; })()`,
    })).result;
    t.expect(r.browsing === null && (r.titles || []).length === 1,
      `'orders' inside a string is a value: nothing opens (got ${JSON.stringify(r.titles)})`);
    t.expect(r.cursors === 2, `and Ctrl+click does what it always did there — adds a cursor (got ${r.cursors})`);
  }
  {
    const r = t.ran(await launch({
      file: 'ctrl-alias.png', tabs, prep,
      click: 'control:#m-alias',
      js: `(async () => { ${HELP} await w(700); return ${STATE}; })()`,
    })).result;
    t.expect(r.browsing === null && (r.titles || []).length === 1, 'a column behind an alias opens nothing either');
  }

  t.section('without Ctrl, a click is a click');
  {
    const r = t.ran(await launch({
      file: 'ctrl-plain.png', tabs, prep,
      click: '#m-table',
      js: `(async () => { ${HELP} await w(700); return ${STATE}; })()`,
    })).result;
    t.expect(r.browsing === null && (r.titles || []).length === 1, `nothing opens (got ${JSON.stringify(r.titles)})`);
    t.expect(r.cursors === 1, 'and the caret simply goes where it was clicked');
  }

  t.section('holding Ctrl shows which names would open');
  {
    const r = t.ran(await launch({
      file: 'ctrl-hover.png', tabs, prep,
      js: `(async () => { ${HELP}
        const content = document.querySelector('.cm-content');
        const over = (id, ctrl) => {
          const b = document.querySelector(id).getBoundingClientRect();
          content.dispatchEvent(new MouseEvent('mousemove', {
            bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, ctrlKey: ctrl,
          }));
          return content.style.cursor;
        };
        return {
          tableCtrl: over('#m-table', true),
          tablePlain: over('#m-table', false),
          stringCtrl: over('#m-string', true),
        }; })()`,
    })).result;
    t.expect(r.tableCtrl === 'pointer', `over a table, with Ctrl down, the pointer says so (got ${JSON.stringify(r.tableCtrl)})`);
    t.expect(r.tablePlain === '', 'without Ctrl it is an ordinary text cursor');
    t.expect(r.stringCtrl === '', 'and over something that would not open, it does not pretend');
  }

  t.done();
})();
