'use strict';
/* Close All / Close Others, Open Database and Show Table DDL — each from its
   chord, in a running app.
   Run: node test/tabcmdsui.js   (needs cobalt-test-pg on :15432) */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const conn = {
  id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt',
  user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' },
};

const seed = ({ titles, connected }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-tc-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [conn],
    workspace: {
      tabs: titles.map((t, i) => ({ title: t, sql: `select ${i};`, ...(connected ? { savedId: 's1' } : {}) })),
      activeIndex: 1,
      pageSize: 200,
      ...(connected ? { openConnections: ['s1'], activeSavedId: 's1' } : {}),
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const run = (file, opts, js, keys) => new Promise((resolve) => {
  const profile = seed(opts);
  const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
  if (opts.prep) args.push(`--smoke-prep=${opts.prep}`);
  if (keys) args.push(`--smoke-keys=${keys}`);
  args.push(`--smoke-js=${js}`);
  const p = spawn(electron, args, { cwd: path.join(__dirname, '..') });
  let buf = '';
  p.stdout.on('data', (d) => { buf += d; });
  p.stderr.on('data', (d) => { buf += d; });
  p.on('close', (code) => {
    fs.rmSync(profile, { recursive: true, force: true });
    const bad = /\[renderer ERROR\]|Uncaught|is not a function|is not defined/.test(buf);
    if (bad) console.log(buf.slice(0, 2000));
    const m = /\[smoke\] js (.*)/.exec(buf);
    resolve({ ok: code === 0 && !bad, answered: !!m, ...(m ? JSON.parse(m[1]) : {}) });
  });
  setTimeout(() => p.kill(), 90000);
});

let fails = 0;
const expect = (cond, label) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
  if (!cond) fails++;
};

// A chord goes through before-input-event, which does not need the window to
// hold the foreground, so these do not have to retry the way accelerators do.
const FIVE = ['one', 'two', 'three', 'four', 'five'];
const TABS = `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  await w(600);
  const st = window.__cobalt();
  return { tabs: st.tabs.map(t => t.title), active: (st.tabs.find(t => t.id === st.activeTabId) || {}).title };
})()`;

(async () => {
  console.log('\nCtrl+K W closes the others');

  const others = await run('tc-others.png', { titles: FIVE }, TABS, 'control+k,w');
  if (!others.ok) fails++;
  expect(JSON.stringify(others.tabs) === '["two"]',
    `only the one you were on is left (got ${JSON.stringify(others.tabs)})`);
  expect(others.active === 'two', 'and it is still the active one');

  console.log('\nCtrl+K Ctrl+W closes them all');

  const all = await run('tc-all.png', { titles: FIVE }, TABS, 'control+k,control+w');
  if (!all.ok) fails++;
  expect((all.tabs || []).length === 1 && /^Query /.test(all.tabs[0]),
    `which leaves one empty tab rather than no window (got ${JSON.stringify(all.tabs)})`);

  console.log('\nand a tab with staged edits is named before anything goes');

  const STAGE = `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(2600);
    // Browse a table on the second tab and change a value in it.
    const row = [...document.querySelectorAll('.tree-row.rel')]
      .find(n => n.querySelector('.name').textContent === 'docs');
    row.click();
    await w(2600);
    const cell = document.querySelector('.grow[data-row="0"] .gc[data-col="1"]');
    cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await w(300);
    const ed = document.querySelector('.cell-editor');
    ed.value = 'EDITED';
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.grow[data-row="0"] .gc[data-col="2"]')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await w(400);
    return true;
  })()`;

  const dirty = await run('tc-dirty.png', { titles: FIVE, connected: true, prep: STAGE }, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(700);
    const m = document.querySelector('.ask-layer .ask-modal');
    const seen = m ? {
      title: m.querySelector('h2').textContent,
      message: m.querySelector('.ask-message').textContent,
      detail: (m.querySelector('.ask-detail') || {}).textContent || '',
      buttons: [...m.querySelectorAll('[data-ask]')].map(b => b.textContent),
    } : null;
    if (m) m.querySelector('[data-ask="no"]').click();
    await w(400);
    return { seen, tabs: window.__cobalt().tabs.map(t => t.title), staged: window.__cobaltDirty() };
  })()`, 'control+k,control+w');
  if (!dirty.ok) fails++;
  const d = dirty.seen || {};
  expect(!!dirty.seen, 'it asks before throwing staged work away');
  expect(/Uncommitted changes/.test(d.title || ''), `and says what it is about (got ${JSON.stringify(d.title)})`);
  expect(/1 update/.test(d.message || '') || /1 update/.test(d.detail || ''),
    `naming what is staged (got ${JSON.stringify(d.message)})`);
  // Browsing a table in the setup opened a sixth tab for it.
  expect(/Discard and close 6/.test((d.buttons || []).join('|')),
    `and how many would go (got ${JSON.stringify(d.buttons)})`);
  expect((dirty.tabs || []).length === 6 && dirty.staged === 1,
    `saying no keeps every tab and the edit (got ${(dirty.tabs || []).length} tabs, ${dirty.staged} staged)`);

  console.log('\nCtrl+K Ctrl+D opens the database list');

  const dbs = await run('tc-db.png', { titles: ['q'], connected: true }, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(900);
    const items = [...document.querySelectorAll('.ctx-menu .ctx-item')].map(n => ({
      label: n.querySelector('.ctx-label').textContent,
      tick: (n.querySelector('.ctx-sub') || {}).textContent || '',
    }));
    const header = (document.querySelector('.ctx-menu .ctx-header') || {}).textContent || '';
    return { items, header };
  })()`, 'control+k,control+d');
  if (!dbs.ok) fails++;
  expect((dbs.items || []).some((i) => i.label === 'cobalt'),
    `the databases on the server are listed (got ${JSON.stringify((dbs.items || []).map((i) => i.label))})`);
  expect(/database/i.test(dbs.header || ''), `under a heading saying so (got ${JSON.stringify(dbs.header)})`);
  const here = (dbs.items || []).find((i) => i.label === 'cobalt');
  expect(here && here.tick === '\u2713', 'with the one you are in ticked');

  console.log('\nCtrl+K Ctrl+T shows the table it is looking at');

  const BROWSE = `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(2600);
    [...document.querySelectorAll('.tree-row.rel')]
      .find(n => n.querySelector('.name').textContent === 'docs').click();
    await w(2600);
    return true;
  })()`;

  const ddl = await run('tc-ddl.png', { titles: ['q'], connected: true, prep: BROWSE }, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(1800);
    const st = window.__cobalt();
    return {
      titles: st.tabs.map(t => t.title),
      sql: window.__cobaltGetSql(),
    };
  })()`, 'control+k,control+t');
  if (!ddl.ok) fails++;
  expect((ddl.titles || []).includes('docs DDL'),
    `it opens a tab for it (got ${JSON.stringify(ddl.titles)})`);
  expect(/CREATE TABLE/i.test(ddl.sql || '') && /docs/.test(ddl.sql || ''),
    `holding the table's definition (got ${JSON.stringify((ddl.sql || '').slice(0, 60))})`);

  console.log('\nand says so when there is no table to show');

  const none = await run('tc-noddl.png', { titles: ['q'], connected: true }, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(900);
    return {
      toasts: [...document.querySelectorAll('.toast')].map(n => n.textContent),
      titles: window.__cobalt().tabs.map(t => t.title),
    };
  })()`, 'control+k,control+t');
  if (!none.ok) fails++;
  expect((none.toasts || []).some((t) => /No table here/i.test(t)),
    `it explains rather than doing nothing (got ${JSON.stringify(none.toasts)})`);
  expect((none.titles || []).length === 1, 'and opens no tab');

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
