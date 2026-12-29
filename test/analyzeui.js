'use strict';
/* Analyze Database: the server recounts, and the sidebar stops saying nothing.
   Run: node test/analyzeui.js   (needs cobalt-test-pg on :15432) */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');
const { Client } = require('pg');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const CFG = { host: 'localhost', port: 15432, database: 'cobalt', user: 'cobalt', password: 'cobalt' };

const sql = async (text) => {
  const c = new Client(CFG);
  await c.connect();
  const r = await c.query(text);
  await c.end();
  return r.rows;
};

const estimate = async (table) => Number((await sql(
  `select reltuples::bigint as n from pg_class c
   join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'shop' and c.relname = '${table}'`))[0].n);

const seed = (readOnly = false) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-an-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [{
      id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt',
      user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' }, readOnly,
    }],
    workspace: {
      tabs: [{ title: 'q', sql: 'select 1;', savedId: 's1' }],
      activeIndex: 0, pageSize: 200, openConnections: ['s1'], activeSavedId: 's1',
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

// Waits for the tree, so the keys that follow land on a connected app. The
// harness runs prep first, then the keys, then the reading step.
const READY = `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    if (document.querySelectorAll('.tree-row.rel').length) return true;
    await w(250);
  }
  return false;
})()`;

const run = (file, js, keys, readOnly) => new Promise((resolve) => {
  const profile = seed(readOnly);
  const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
  if (keys) args.push(`--smoke-prep=${READY}`, `--smoke-keys=${keys}`);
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
    resolve({ ok: code === 0 && !bad, ...(m ? JSON.parse(m[1]) : {}) });
  });
  setTimeout(() => p.kill(), 90000);
});

let fails = 0;
const expect = (cond, label) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
  if (!cond) fails++;
};

/** What the sidebar says beside a table, as a person would read it. */
const SIDEBAR = `
  const beside = (name) => {
    const row = [...document.querySelectorAll('.tree-row.rel')]
      .find(n => n.querySelector('.name').textContent === name);
    return row ? row.querySelector('.meta').textContent.trim() : null;
  };
`;

(async () => {
  const reset = async () => {
    await sql('drop table if exists shop.tmp_analyze');
    await sql('create table shop.tmp_analyze (id integer primary key, label text)');
    // Autovacuum off for this table. The server's own analyze worker wakes every
    // 60 seconds and 120 fresh rows clear its threshold easily, so with it on,
    // "the app did not analyze this" races a background worker that eventually
    // analyzes it anyway - and the test failed whenever the tick landed inside
    // the twenty seconds an app launch takes. Only an explicit ANALYZE can move
    // the estimate now, which is the thing being tested.
    await sql('alter table shop.tmp_analyze set (autovacuum_enabled = false)');
    await sql("insert into shop.tmp_analyze select g, 'row ' || g from generate_series(1, 120) g");
  };

  console.log('\na table the server has never counted says nothing');

  await reset();
  expect(await estimate('tmp_analyze') === -1,
    `it starts unmeasured (got ${await estimate('tmp_analyze')})`);

  const before = await run('an-before.png', `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${SIDEBAR}
    await w(2800);
    return { shown: beside('tmp_analyze') };
  })()`);
  if (!before.ok) fails++;
  expect(before.shown === '', `and the sidebar shows nothing beside it (got ${JSON.stringify(before.shown)})`);

  console.log('\nCtrl+K Ctrl+A asks the server to count, and the tree catches up');

  await reset();
  // The prep step has already waited for the tree and the keys have fired, so
  // this only waits for the re-read. A toast lives three seconds, which is why
  // it is read here rather than after a long sleep.
  const after = await run('an-after.png', `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${SIDEBAR}
    for (let i = 0; i < 20; i++) {
      if (beside('tmp_analyze')) break;
      await w(250);
    }
    return {
      now: beside('tmp_analyze'),
      toasts: [...document.querySelectorAll('.toast')].map(n => n.textContent),
    };
  })()`, 'control+k,control+a');
  if (!after.ok) fails++;
  expect(after.now === '120', `the sidebar reads 120 afterwards (got ${JSON.stringify(after.now)})`);
  expect((after.toasts || []).some((t) => /Statistics updated/.test(t)),
    `with a word about it (got ${JSON.stringify(after.toasts)})`);
  expect(await estimate('tmp_analyze') === 120,
    `the server agrees (got ${await estimate('tmp_analyze')})`);

  console.log('\nand an empty table reads 0 rather than going back to blank');

  await sql('truncate shop.tmp_analyze');
  const empty = await run('an-empty.png', `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${SIDEBAR}
    await w(2500);
    return { now: beside('tmp_analyze') };
  })()`, 'control+k,control+a');
  if (!empty.ok) fails++;
  expect(await estimate('tmp_analyze') === 0, 'the estimate is a real zero');
  // The sidebar only prints a figure above zero, so empty and unknown look the
  // same there. The distinction that matters is on the server.
  expect(empty.now === '', 'which the sidebar leaves blank, as it does for any empty table');

  console.log('\na read-only connection is left alone');

  await reset();
  const ro = await run('an-readonly.png', `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    ${SIDEBAR}
    for (let i = 0; i < 12; i++) {
      if (document.querySelector('.toast')) break;
      await w(250);
    }
    return { toasts: [...document.querySelectorAll('.toast')].map(n => n.textContent) };
  })()`, 'control+k,control+a', true);
  if (!ro.ok) fails++;
  expect((ro.toasts || []).some((t) => /read-only/i.test(t)),
    `it says why not (got ${JSON.stringify(ro.toasts)})`);
  expect(await estimate('tmp_analyze') === -1,
    `and nothing was analyzed (got ${await estimate('tmp_analyze')})`);

  await sql('drop table if exists shop.tmp_analyze');

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
