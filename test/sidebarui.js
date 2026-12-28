'use strict';
/* Folding the sidebar away: the panes take the space, it stays folded between
   runs, and Ctrl+B is the key.
   Run: node test/sidebarui.js   (needs cobalt-test-pg on :15432) */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const SETTINGS = 'cobalt-connections.json';

const makeProfile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-sb-'));
  fs.writeFileSync(path.join(dir, SETTINGS), JSON.stringify({
    connections: [{
      id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt',
      user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' },
    }],
    workspace: {
      tabs: [{ title: 'customers', sql: 'select id, email from shop.customers;', savedId: 's1' }],
      activeIndex: 0, pageSize: 200, openConnections: ['s1'], activeSavedId: 's1',
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const run = (file, profile, js, keys) => new Promise((resolve) => {
  const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
  if (keys) args.push(`--smoke-keys=${keys}`);
  args.push(`--smoke-js=${js}`);
  const p = spawn(electron, args, { cwd: path.join(__dirname, '..') });
  let buf = '';
  p.stdout.on('data', (d) => { buf += d; });
  p.stderr.on('data', (d) => { buf += d; });
  p.on('close', (code) => {
    const bad = /\[renderer ERROR\]|Uncaught|is not a function|is not defined/.test(buf);
    if (bad) console.log(buf.slice(0, 2000));
    const m = /\[smoke\] js (.*)/.exec(buf);
    resolve({ ok: code === 0 && !bad, ...(m ? JSON.parse(m[1]) : {}) });
  });
  setTimeout(() => p.kill(), 90000);
});

let fails = 0;
const expect = (cond, label) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
  if (!cond) fails++;
};

const MEASURE = `
  const px = (sel) => { const e = document.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().width) : null; };
  const look = () => ({
    app: px('.app'), main: px('.main'), grid: px('.grid'), sidebar: px('.sidebar'),
    folded: document.body.classList.contains('no-sidebar'),
  });
`;

(async () => {
  console.log('\nfolding it away gives the space to the panes');

  const toggled = await run('sb-toggle.png', makeProfile(), `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    window.__cobaltMenu('query:run');
    await w(2000);
    const before = look();
    window.__cobaltMenu('view:sidebar');
    await w(400);
    const hidden = look();
    window.__cobaltMenu('view:sidebar');
    await w(400);
    return { before, hidden, back: look() };
  })()`);
  if (!toggled.ok) fails++;
  const b = toggled.before || {};
  const h = toggled.hidden || {};
  expect(b.sidebar > 100 && b.folded === false, `it starts open (${b.sidebar}px)`);
  expect(h.sidebar === 0 && h.folded === true, `and folds to nothing (${h.sidebar}px)`);

  // The failure this guards: `display: none` takes the sidebar out of the grid,
  // the main pane re-flows into the zero-width first column, and the window
  // goes blank. Checking the class alone would not have caught it.
  expect(h.main === h.app,
    `the main pane takes the whole window (${h.main} of ${h.app})`);
  expect(h.grid > b.grid,
    `so the grid is wider than it was (${b.grid} -> ${h.grid})`);
  expect((toggled.back || {}).sidebar === b.sidebar && toggled.back.folded === false,
    `and pressing it again brings it back the same width (got ${(toggled.back || {}).sidebar})`);

  console.log('\nand it stays folded next time');

  const kept = makeProfile();
  const first = await run('sb-keep-1.png', kept, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    window.__cobaltMenu('view:sidebar');
    await w(1200);
    return look();
  })()`);
  if (!first.ok) fails++;
  expect(first.folded === true, 'folded on the first run');

  const second = await run('sb-keep-2.png', kept, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    return look();
  })()`);
  if (!second.ok) fails++;
  expect(second.folded === true && second.sidebar === 0,
    `still folded when it opens again (got ${JSON.stringify(second.sidebar)})`);

  const reopened = await run('sb-keep-3.png', kept, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    window.__cobaltMenu('view:sidebar');
    await w(1200);
    return look();
  })()`);
  if (!reopened.ok) fails++;
  expect(reopened.folded === false && reopened.sidebar > 100,
    `and opening it again is remembered too (got ${reopened.sidebar}px)`);

  const after = await run('sb-keep-4.png', kept, `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    return look();
  })()`);
  expect((after || {}).folded === false, 'it comes back open');
  fs.rmSync(kept, { recursive: true, force: true });

  console.log('\nand there is a button, so you can get it back without knowing the key');

  const button = await run('sb-button.png', makeProfile(), `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${MEASURE}
    await w(2600);
    const btn = document.getElementById('sidebar-toggle');
    const start = { shown: !!btn.offsetWidth, title: btn.title, pressed: btn.getAttribute('aria-pressed') };
    btn.click();
    await w(400);
    const folded = { ...look(), shown: !!btn.offsetWidth, title: btn.title, pressed: btn.getAttribute('aria-pressed') };
    btn.click();
    await w(400);
    return { start, folded, back: look() };
  })()`);
  if (!button.ok) fails++;
  const st = button.start || {};
  const fo = button.folded || {};
  expect(st.shown === true, 'the button is there to begin with');
  expect(/Hide sidebar/.test(st.title || '') && st.pressed === 'true',
    `saying what it would do (got ${JSON.stringify(st.title)})`);
  expect(fo.folded === true && fo.sidebar === 0, 'clicking it folds the sidebar');
  // The whole point: with the sidebar gone the button must not go with it.
  expect(fo.shown === true, 'and the button is still there when the sidebar is not');
  expect(/Show sidebar/.test(fo.title || '') && fo.pressed === 'false',
    `now saying the opposite (got ${JSON.stringify(fo.title)})`);
  expect((button.back || {}).sidebar > 100, 'and clicking it again brings it back');

  console.log('\nCtrl+B is the key');

  // A menu accelerator needs the foreground, which Windows does not hand to
  // every app launched in a row, so this gets a few goes.
  let pressed = null;
  for (let i = 0; i < 4; i++) {
    pressed = await run('sb-key.png', makeProfile(), `(async () => {
      const w = (ms) => new Promise(r => setTimeout(r, ms));
      ${MEASURE}
      await w(2000);
      return look();
    })()`, 'control+b');
    if (pressed.folded) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  expect(pressed.folded === true, `Ctrl+B folds it (got ${JSON.stringify(pressed.folded)})`);

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
