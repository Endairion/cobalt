'use strict';
/* Shared plumbing for the UI tests: seed a throwaway profile, launch the app
   in smoke mode, drive it, and hand back what it said.

   The older UI tests each carry their own copy of this. New ones use this one,
   so a change to how the app is launched is made in one place. */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'shots');
fs.mkdirSync(outDir, { recursive: true });

const PG = { host: 'localhost', port: 15432, database: 'cobalt', user: 'cobalt', password: 'cobalt' };

/** Run SQL against the Postgres fixture, outside the app. */
async function sql(text, params) {
  const { Client } = require('pg');
  const c = new Client(PG);
  await c.connect();
  try { return (await c.query(text, params)).rows; }
  finally { await c.end(); }
}

/** Resolves once the tree has tables in it, so what follows lands on a connected app. */
const READY = `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 48; i++) {
    if (document.querySelectorAll('.tree-row.rel').length) return true;
    await w(250);
  }
  return false;
})()`;

/** Resolves once the grid has drawn rows. Chained after READY for result tests. */
const GRID_READY = `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 48; i++) {
    if (document.querySelectorAll('.tree-row.rel').length) break;
    await w(250);
  }
  for (let i = 0; i < 48; i++) {
    if (document.querySelectorAll('.grow').length) return true;
    await w(250);
  }
  return false;
})()`;

/** Helpers every injected script wants. */
const HELP = `
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  const waitFor = async (sel, tries = 32) => {
    for (let i = 0; i < tries; i++) {
      const n = document.querySelector(sel);
      if (n) return n;
      await w(200);
    }
    return null;
  };
  const cellAt = (row, col) => document.querySelector('.grow[data-row="' + row + '"] .gc[data-col="' + col + '"]');
  const rightClick = (node) => {
    const r = node.getBoundingClientRect();
    node.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, button: 2,
    }));
  };
  const menuItems = () => [...document.querySelectorAll('.ctx-menu .ctx-item')];
  const menuLabels = () => menuItems().map(n => n.querySelector('.ctx-label').textContent.trim());
  const menuItem = (re) => menuItems().find(n => re.test(n.querySelector('.ctx-label').textContent));
  /* A submenu opens when the pointer moves over its row. */
  const openSub = async (re) => {
    const row = menuItem(re);
    if (!row) return false;
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await w(150);
    return true;
  };
  const toasts = () => [...document.querySelectorAll('.toast')].map(n => n.textContent);
  const statusRight = () => document.querySelector('#status-right').textContent;
`;

/**
 * Launch the app once.
 *
 *   tabs       workspace tabs: [{ title, sql }]            (default: one browse of shop.orders)
 *   workspace  extra workspace fields, such as pins
 *   readOnly   mark the connection read-only
 *   prep       script run first (default: wait for the tree)
 *   click      --smoke-click steps, a real mouse
 *   type       --smoke-type text, real characters
 *   keys       --smoke-keys combos, real key presses
 *   js         script whose return value comes back as `result`
 */
function launch({
  file, js, keys, click, type, prep = READY, readOnly = false, engine = 'postgres',
  tabs = [{ title: 'q', sql: 'select 1;' }], workspace = {},
} = {}) {
  return new Promise((resolve) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-ui-'));
    const conn = engine === 'mysql'
      ? { id: 's1', name: 'Test DB', engine: 'mysql', host: '127.0.0.1', port: 13306, database: 'cobalt', user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' }, readOnly }
      : { id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt', user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' }, readOnly };
    fs.writeFileSync(path.join(profile, 'cobalt-connections.json'), JSON.stringify({
      connections: [conn],
      workspace: {
        tabs: tabs.map((t) => ({ ...t, savedId: 's1' })),
        activeIndex: 0, pageSize: 200, openConnections: ['s1'], activeSavedId: 's1',
        ...workspace,
      },
      seenVersion: require('../package.json').version,
    }, null, 2));

    const args = ['.', `--smoke=${path.join(outDir, file || 'ui.png')}`, `--user-data-dir=${profile}`];
    if (prep) args.push(`--smoke-prep=${prep}`);
    if (click) args.push(`--smoke-click=${click}`);
    if (type) args.push(`--smoke-type=${type}`);
    if (keys) args.push(`--smoke-keys=${keys}`);
    if (js) args.push(`--smoke-js=${js}`);

    const p = spawn(electron, args, { cwd: root });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; });
    p.stderr.on('data', (d) => { buf += d; });
    const timer = setTimeout(() => p.kill(), 90000);
    p.on('close', (code) => {
      clearTimeout(timer);
      let saved = null;
      try {
        saved = JSON.parse(fs.readFileSync(path.join(profile, 'cobalt-connections.json'), 'utf8')).workspace;
      } catch { /* the app did not get as far as writing one */ }
      fs.rmSync(profile, { recursive: true, force: true });
      const bad = /\[renderer ERROR\]|Uncaught|is not a function|is not defined|Cannot read properties/.test(buf);
      if (bad || code !== 0) console.log(buf.slice(0, 2500));
      const m = /\[smoke\] js (.*)/.exec(buf);
      let result = {};
      try { if (m) result = JSON.parse(m[1]); } catch { /* not JSON */ }
      // Everything the app put on the clipboard, in order.
      const copied = [...buf.matchAll(/\[smoke\] copied (.*)/g)].map((x) => {
        try { return JSON.parse(x[1]); } catch { return null; }
      });
      resolve({ ok: code === 0 && !bad, result: result || {}, copied, out: buf, workspace: saved });
    });
  });
}

/** A tiny reporter, so every file prints and exits the same way. */
function reporter() {
  let fails = 0;
  return {
    section: (title) => console.log(`\n${title}`),
    expect: (cond, label) => {
      console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
      if (!cond) fails++;
      return !!cond;
    },
    ran: (r) => { if (!r.ok) { fails++; console.log('  FAIL the app ran cleanly'); } return r; },
    done: () => {
      console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
      process.exit(fails ? 1 : 0);
    },
  };
}

module.exports = { launch, sql, reporter, READY, GRID_READY, HELP, outDir };
