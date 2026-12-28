'use strict';
/* A statement that would empty a table asks first, and saying no means the
   rows are still there.
   Run: node test/guardui.js   (needs cobalt-test-pg on :15432) */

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

const seed = (statement) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-guard-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [{
      id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt',
      user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' },
    }],
    workspace: {
      tabs: [{ title: 'q', sql: statement, savedId: 's1' }],
      activeIndex: 0, pageSize: 200, openConnections: ['s1'], activeSavedId: 's1',
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const run = (file, statement, js) => new Promise((resolve) => {
  const profile = seed(statement);
  const p = spawn(electron, ['.', `--smoke=${path.join(outDir, file)}`,
    `--user-data-dir=${profile}`, `--smoke-js=${js}`], { cwd: path.join(__dirname, '..') });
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

/** Run the statement in the tab and report the question, answering it or not. */
const ASK = (answer) => `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  await w(2600);
  window.__cobaltMenu('query:run');
  await w(900);
  const m = document.querySelector('.ask-layer .ask-modal');
  const seen = m ? {
    title: m.querySelector('h2').textContent,
    message: m.querySelector('.ask-message').textContent,
    detail: (m.querySelector('.ask-detail') || {}).textContent || '',
    buttons: [...m.querySelectorAll('[data-ask]')].map(b => b.textContent),
    danger: m.classList.contains('danger'),
    focused: (document.activeElement && document.activeElement.dataset)
      ? document.activeElement.dataset.ask : null,
  } : null;
  ${answer ? `if (m) m.querySelector('[data-ask="${answer}"]').click();` : ''}
  await w(2500);
  return { seen, rows: window.__cobaltGridRows() };
})()`;

(async () => {
  const reset = async ({ analyze = true } = {}) => {
    await sql('drop table if exists shop.tmp_guard');
    await sql('create table shop.tmp_guard (id integer primary key, label text)');
    await sql("insert into shop.tmp_guard select g, 'row ' || g from generate_series(1, 25) g");
    // Without this Postgres reports reltuples as -1, meaning it has never
    // looked. The scenario below covers that case on purpose.
    if (analyze) await sql('analyze shop.tmp_guard');
  };
  const left = async () => Number((await sql('select count(*)::int as n from shop.tmp_guard'))[0].n);

  console.log('\na DELETE with no WHERE asks before it runs');

  await reset();
  const asked = await run('guard-delete.png', 'delete from shop.tmp_guard;', ASK(null));
  if (!asked.ok) fails++;
  const a = asked.seen || {};
  expect(!!asked.seen, 'it asks rather than just doing it');
  expect(/Delete every row/i.test(a.title || ''), `and says what it would do (got ${JSON.stringify(a.title)})`);
  expect(/no WHERE clause/i.test(a.message || ''), `naming the reason (got ${JSON.stringify(a.message)})`);
  expect(/shop\.tmp_guard/.test(a.message || ''), 'and the table');
  expect(/25/.test(a.message || ''), `with roughly how many rows (got ${JSON.stringify(a.message)})`);
  expect(a.danger === true && a.focused === 'no',
    'marked destructive, opening on Cancel so a stray Enter does nothing');
  expect(await left() === 25, 'and nothing has been deleted while it waits');

  console.log('\na table Postgres has never counted says nothing rather than nonsense');

  await reset({ analyze: false });
  const unknown = await run('guard-unknown.png', 'delete from shop.tmp_guard;', ASK('no'));
  if (!unknown.ok) fails++;
  const u = (unknown.seen || {}).message || '';
  expect(/no WHERE clause/.test(u), `it still asks (got ${JSON.stringify(u)})`);
  expect(!/-1/.test(u) && !/about/.test(u),
    `without inventing a row count (got ${JSON.stringify(u)})`);

  console.log('\nsaying no leaves the table alone');

  await reset();
  const declined = await run('guard-no.png', 'delete from shop.tmp_guard;', ASK('no'));
  if (!declined.ok) fails++;
  expect(await left() === 25, `all 25 rows are still there (got ${await left()})`);

  console.log('\nand saying yes runs it');

  await reset();
  const ran = await run('guard-yes.png', 'delete from shop.tmp_guard;', ASK('yes'));
  if (!ran.ok) fails++;
  expect(await left() === 0, `the table is empty (got ${await left()})`);

  console.log('\na statement with a WHERE is not interrupted');

  await reset();
  const fine = await run('guard-where.png', 'delete from shop.tmp_guard where id <= 5;', ASK(null));
  if (!fine.ok) fails++;
  expect(fine.seen === null, 'no question');
  expect(await left() === 20, `and it just ran (got ${await left()} rows left)`);

  console.log('\nnor is an ordinary read');

  await reset();
  const read = await run('guard-select.png', 'select * from shop.tmp_guard;', ASK(null));
  if (!read.ok) fails++;
  expect(read.seen === null, 'nothing is asked');
  expect(read.rows === 25, `the rows come back as usual (got ${read.rows})`);

  console.log('\na script says which of its statements are the problem');

  await reset();
  const script = await run('guard-script.png',
    'select 1;\ndelete from shop.tmp_guard;\ntruncate shop.tmp_guard;', `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    await w(2600);
    window.__cobaltMenu('query:runAll');
    await w(900);
    const m = document.querySelector('.ask-layer .ask-modal');
    const seen = m ? {
      title: m.querySelector('h2').textContent,
      message: m.querySelector('.ask-message').textContent,
      detail: (m.querySelector('.ask-detail') || {}).textContent || '',
    } : null;
    if (m) m.querySelector('[data-ask="no"]').click();
    await w(600);
    return { seen };
  })()`);
  if (!script.ok) fails++;
  const sc = script.seen || {};
  expect(/2 of these/.test(sc.message || ''), `it counts them (got ${JSON.stringify(sc.message)})`);
  expect(/DELETE shop\.tmp_guard/.test(sc.detail || '') && /TRUNCATE shop\.tmp_guard/.test(sc.detail || ''),
    `and lists them (got ${JSON.stringify(sc.detail)})`);
  expect(await left() === 25, 'saying no ran none of it');

  await sql('drop table if exists shop.tmp_guard');

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
