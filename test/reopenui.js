'use strict';
/* Ctrl+Shift+T brings back the tab that was just closed.
   Run: node test/reopenui.js   (needs cobalt-test-pg on :15432) */

const { launch, reporter, HELP } = require('./uikit');

const tabs = [
  { title: 'a', sql: 'select 1 as a;' },
  { title: 'b', sql: 'select 2 as b;' },
  { title: 'c', sql: 'select 3 as c;' },
];

const KIT = `
  const titles = () => [...document.querySelectorAll('.tab .t-label')].map(n => n.textContent);
  const active = () => { const n = document.querySelector('.tab.active .t-label'); return n ? n.textContent : null; };
  const closeTab = async (title) => {
    const tab = [...document.querySelectorAll('.tab')].find(n => n.querySelector('.t-label').textContent === title);
    tab.querySelector('.t-close').click();
    await w(250);
  };
  const reopen = async () => { window.__cobaltMenu('tab:reopen'); await w(350); };
  const doc = () => document.querySelector('.cm-content').textContent;
`;

const t = reporter();

(async () => {
  t.section('the tab that was closed comes back, where it was');
  {
    const r = t.ran(await launch({
      file: 'reopen-one.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        const start = titles();
        await closeTab('b');
        const closed = titles();
        await reopen();
        return { start, closed, back: titles(), active: active(), doc: doc() }; })()`,
    })).result;
    t.expect(JSON.stringify(r.closed) === '["a","c"]', `closing b leaves a and c (got ${JSON.stringify(r.closed)})`);
    t.expect(JSON.stringify(r.back) === '["a","b","c"]', `reopening puts b back between them (got ${JSON.stringify(r.back)})`);
    t.expect(r.active === 'b', 'and takes you to it');
    t.expect(r.doc === 'select 2 as b;', `with what was in it (got ${JSON.stringify(r.doc)})`);
  }

  t.section('the most recently closed comes back first');
  {
    const r = t.ran(await launch({
      file: 'reopen-order.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        await closeTab('b');
        await closeTab('c');
        await reopen();
        const first = active();
        await reopen();
        const second = active();
        const all = titles();
        await reopen();
        return { first, second, all, extra: toasts(), stillThree: titles().length }; })()`,
    })).result;
    t.expect(r.first === 'c' && r.second === 'b', `c, then b (got ${r.first}, then ${r.second})`);
    t.expect(JSON.stringify(r.all) === '["a","b","c"]', `and the strip is as it started (got ${JSON.stringify(r.all)})`);
    t.expect((r.extra || []).some((x) => /No closed tab to reopen/.test(x)) && r.stillThree === 3,
      `a third time says there is nothing left, and opens nothing (got ${JSON.stringify(r.extra)})`);
  }

  t.section('what you typed since the tab was last switched to is what comes back');
  {
    const r = t.ran(await launch({
      file: 'reopen-edited.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        // The tab on screen keeps its text in the editor, not in the tab; a
        // close that read the stale copy would bring back the old statement.
        window.__cobaltSetSql('select 99 as edited;');
        await w(150);
        await closeTab('a');
        await reopen();
        return { active: active(), doc: doc() }; })()`,
    })).result;
    t.expect(r.active === 'a' && r.doc === 'select 99 as edited;', `the edited text, not the saved one (got ${JSON.stringify(r.doc)})`);
  }

  t.section('an empty tab is not worth bringing back');
  {
    const r = t.ran(await launch({
      file: 'reopen-empty.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        document.querySelector('#tab-add').click();
        await w(250);
        const added = active();
        await closeTab(added);
        await reopen();
        return { added, titles: titles(), toasts: toasts() }; })()`,
    })).result;
    t.expect(JSON.stringify(r.titles) === '["a","b","c"]', `closing an empty scratch tab leaves nothing to reopen (got ${JSON.stringify(r.titles)})`);
    t.expect((r.toasts || []).some((x) => /No closed tab to reopen/.test(x)), 'and it says so');
  }

  t.section('Close All can be walked back, one tab at a time');
  {
    const r = t.ran(await launch({
      file: 'reopen-all.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        window.__cobaltMenu('tab:closeAll');
        await w(400);
        const afterClose = titles();
        await reopen(); await reopen(); await reopen();
        return { afterClose, back: titles() }; })()`,
    })).result;
    t.expect((r.afterClose || []).length === 1, `Close All leaves the one fresh tab (got ${JSON.stringify(r.afterClose)})`);
    const back = r.back || [];
    t.expect(['a', 'b', 'c'].every((x) => back.includes(x)), `all three are back (got ${JSON.stringify(back)})`);
    t.expect(back.indexOf('a') < back.indexOf('b') && back.indexOf('b') < back.indexOf('c'), 'in the order they were in');
  }

  t.section('a table being browsed comes back as a table, rows and all');
  {
    const r = t.ran(await launch({
      file: 'reopen-browse.png', tabs,
      js: `(async () => { ${HELP} ${KIT}
        [...document.querySelectorAll('.tree-row.rel')].find(n => n.dataset.rel === 'shop|orders').click();
        await waitFor('.grow[data-row="3"]');
        await w(300);
        const browsing = document.querySelector('.dh-table').textContent;
        await closeTab('orders');
        const gone = titles();
        await reopen();
        await waitFor('.grow[data-row="3"]');
        await w(300);
        const head = document.querySelector('.dh-table');
        return {
          browsing, gone, back: titles(), active: active(),
          head: head && !document.querySelector('#data-head').hidden ? head.textContent : null,
          rows: document.querySelectorAll('.grow').length,
          dataMode: document.querySelector('#workarea').classList.contains('data-mode'),
        }; })()`,
    })).result;
    t.expect(r.browsing === 'shop.orders' && !(r.gone || []).includes('orders'), 'it was open, then closed');
    t.expect(r.active === 'orders' && r.dataMode === true, `it comes back as a browse tab, not as a query (got ${JSON.stringify(r.back)})`);
    t.expect(r.head === 'shop.orders', `named for its table (got ${JSON.stringify(r.head)})`);
    t.expect(r.rows > 3, `with its rows fetched again (got ${r.rows})`);
  }

  t.section('and the key itself');
  {
    // A menu accelerator only fires for the window Windows considers in front,
    // and it does not always grant that to an app launched by another process
    // — so this one is given three goes, as the other accelerator tests are.
    let r = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      r = t.ran(await launch({
        file: 'reopen-key.png', tabs,
        prep: `(async () => { ${HELP} ${KIT}
          for (let i = 0; i < 48 && !document.querySelectorAll('.tree-row.rel').length; i++) await w(250);
          await closeTab('b');
          return true; })()`,
        keys: 'control+shift+T',
        js: `(async () => { ${HELP} ${KIT} await w(300); return { titles: titles(), active: active(), doc: doc() }; })()`,
      })).result;
      if ((r.titles || []).includes('b')) break;
      console.log(`    (attempt ${attempt}: the key did not reach the window; trying again)`);
    }
    t.expect(JSON.stringify(r.titles) === '["a","b","c"]' && r.active === 'b',
      `Ctrl+Shift+T reopens it (got ${JSON.stringify(r.titles)})`);
    t.expect(r.doc === 'select 2 as b;', `without typing a T into anything (got ${JSON.stringify(r.doc)})`);
  }

  t.done();
})();
