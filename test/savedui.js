'use strict';
/* Saved queries: saving one, finding it again, and being asked for the values
   a placeholder stands for.
   Run: node test/savedui.js   (needs cobalt-test-pg on :15432) */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

/**
 * A profile with one connection and one tab. `library` seeds the saved query
 * file, so a case can start from a library that already has things in it.
 */
const seed = (sql, library) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-sq-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [{
      id: 's1', name: 'Test DB', host: 'localhost', port: 15432, database: 'cobalt',
      user: 'cobalt', ssl: 'disable', order: 0, password: { plain: 'cobalt' },
    }],
    workspace: {
      tabs: [{ title: 'q', sql, savedId: 's1' }],
      activeIndex: 0, pageSize: 200, openConnections: ['s1'], activeSavedId: 's1',
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  if (library) {
    fs.writeFileSync(path.join(dir, 'cobalt-saved.json'),
      JSON.stringify({ queries: library }, null, 2));
  }
  return dir;
};

const READY = `(async () => {
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    if (document.querySelectorAll('.tree-row.rel').length) return true;
    await w(250);
  }
  return false;
})()`;

const run = ({ file, js, keys, sql = 'select * from shop.orders where id = 1;', library = null }) =>
  new Promise((resolve) => {
    const profile = seed(sql, library);
    const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
    args.push(`--smoke-prep=${READY}`);
    if (keys) args.push(`--smoke-keys=${keys}`);
    args.push(`--smoke-js=${js}`);
    const p = spawn(electron, args, { cwd: path.join(__dirname, '..') });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; });
    p.stderr.on('data', (d) => { buf += d; });
    p.on('close', (code) => {
      // Read the library off disk before the profile goes, so a case can check
      // what was actually written rather than only what the window said.
      let onDisk = [];
      try {
        onDisk = JSON.parse(fs.readFileSync(path.join(profile, 'cobalt-saved.json'), 'utf8')).queries;
      } catch { /* nothing was saved */ }
      fs.rmSync(profile, { recursive: true, force: true });
      const bad = /\[renderer ERROR\]|Uncaught|is not a function|is not defined/.test(buf);
      if (bad) console.log(buf.slice(0, 2000));
      const m = /\[smoke\] js (.*)/.exec(buf);
      resolve({ ok: code === 0 && !bad, onDisk, ...(m ? JSON.parse(m[1]) : {}) });
    });
    setTimeout(() => p.kill(), 90000);
  });

let fails = 0;
const expect = (cond, label) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
  if (!cond) fails++;
};

/* Helpers injected into the page. */
const HELP = `
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  const waitFor = async (sel, tries = 24) => {
    for (let i = 0; i < tries; i++) {
      const n = document.querySelector(sel);
      if (n) return n;
      await w(250);
    }
    return null;
  };
  const setField = (key, value) => {
    const n = document.querySelector('[data-key="' + key + '"]');
    if (!n) return false;
    n.value = value;
    n.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  const press = (sel) => {
    const n = document.querySelector(sel);
    if (!n) return false;
    n.click();
    return true;
  };
`;

(async () => {
  console.log('\nCtrl+K Ctrl+Q saves what is in the editor, under a name');

  const saveIt = await run({
    file: 'sq-save.png',
    keys: 'control+k,control+q',
    js: `(async () => {
      ${HELP}
      const box = await waitFor('.form-modal');
      if (!box) return { opened: false };
      const suggested = document.querySelector('[data-key="name"]').value;
      const prefilled = document.querySelector('[data-key="sql"]').value;
      setField('name', 'Order by id');
      setField('tags', 'ops, lookup');
      press('[data-form="yes"]');
      await w(600);
      return {
        opened: true,
        suggested,
        prefilled,
        stillOpen: !!document.querySelector('.form-modal'),
        toasts: [...document.querySelectorAll('.toast')].map(n => n.textContent),
      };
    })()`,
  });
  if (!saveIt.ok) fails++;
  expect(saveIt.opened === true, 'the chord opens the save box rather than quitting the app');
  expect(saveIt.suggested === 'Select from shop.orders',
    `with a name already guessed from the statement (got ${JSON.stringify(saveIt.suggested)})`);
  expect(/select \* from shop\.orders/.test(saveIt.prefilled || ''),
    'and the statement in it, editable');
  expect(saveIt.stillOpen === false, 'saving closes it');
  expect((saveIt.toasts || []).some((t) => /Order by id/.test(t)),
    `and says what it saved (got ${JSON.stringify(saveIt.toasts)})`);
  const rec = (saveIt.onDisk || [])[0];
  expect(!!rec && rec.name === 'Order by id', 'the library on disk has it');
  expect(!!rec && rec.tags.join(',') === 'ops,lookup', 'with the tags that were typed');
  expect(!!rec && rec.connectionName === 'Test DB',
    'and a note of the connection it was written for');

  console.log('\nCtrl+Shift+Q opens the library and lists what is in it');

  const lib = [
    { id: 'q1', name: 'Stuck jobs', sql: 'select * from shop.orders', tags: ['ops'], description: 'queue backlog', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', uses: 0, lastUsedAt: null },
    { id: 'q2', name: 'One customer', sql: 'select * from shop.customers where id = {{customer}}', tags: [], createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', uses: 0, lastUsedAt: null },
  ];

  const open = await run({
    file: 'sq-library.png',
    keys: 'control+shift+Q',
    library: lib,
    js: `(async () => {
      ${HELP}
      const modal = await waitFor('.saved-modal');
      if (!modal) return { opened: false };
      const names = [...document.querySelectorAll('.saved-row-name')].map(n => n.textContent.trim());
      // Which rows are flagged as asking for values, by name rather than by
      // position: the list is ordered by name, not by the order it was seeded.
      const badges = {};
      for (const n of document.querySelectorAll('.saved-row')) {
        badges[n.querySelector('.saved-row-name').firstChild.textContent.trim()] =
          !!n.querySelector('.saved-badge');
      }
      // Search narrows it.
      setField('search', '');
      const s = document.querySelector('#q-search');
      s.value = 'backlog';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await w(500);
      const after = [...document.querySelectorAll('.saved-row-name')].map(n => n.textContent.trim());
      return { opened: true, names, badges, after };
    })()`,
  });
  if (!open.ok) fails++;
  expect(open.opened === true, 'the window opens');
  expect(JSON.stringify(open.names || []).includes('Stuck jobs')
    && JSON.stringify(open.names || []).includes('One customer'),
  `both saved queries are listed (got ${JSON.stringify(open.names)})`);
  expect(open.badges && open.badges['One customer'] === true
    && open.badges['Stuck jobs'] === false,
  `only the one with a placeholder is flagged as asking (got ${JSON.stringify(open.badges)})`);
  expect((open.after || []).length === 1 && /Stuck jobs/.test(open.after[0]),
    `searching the note narrows the list (got ${JSON.stringify(open.after)})`);

  console.log('\nusing one puts it in the editor and counts the use');

  const use = await run({
    file: 'sq-use.png',
    keys: 'control+shift+Q',
    library: lib,
    js: `(async () => {
      ${HELP}
      if (!await waitFor('.saved-modal')) return { opened: false };
      // Pick "Stuck jobs" - the one that asks for nothing.
      const row = [...document.querySelectorAll('.saved-row')].find(
        n => /Stuck jobs/.test(n.textContent));
      row.click();
      await w(200);
      press('#q-use');
      await w(800);
      return {
        opened: true,
        closed: !document.querySelector('.saved-modal'),
        editor: window.__cobaltGetSql ? window.__cobaltGetSql() : document.querySelector('.cm-content').textContent,
        toasts: [...document.querySelectorAll('.toast')].map(n => n.textContent),
      };
    })()`,
  });
  if (!use.ok) fails++;
  expect(use.opened === true, 'the window opens');
  expect(/select \* from shop\.orders/.test(use.editor || ''),
    `the statement is in the editor (got ${JSON.stringify((use.editor || '').slice(0, 60))})`);
  expect(use.closed === true, 'and the window has got out of the way');
  const used = (use.onDisk || []).find((r) => r.id === 'q1');
  expect(!!used && used.uses === 1, `the use is counted (got ${used && used.uses})`);
  expect(!!used && !!used.lastUsedAt, 'with the date, so "recently used" means something');

  console.log('\na placeholder is asked about before anything reaches the editor');

  const fill = await run({
    file: 'sq-fill.png',
    keys: 'control+shift+Q',
    library: lib,
    js: `(async () => {
      ${HELP}
      if (!await waitFor('.saved-modal')) return { opened: false };
      const row = [...document.querySelectorAll('.saved-row')].find(
        n => /One customer/.test(n.textContent));
      row.click();
      await w(200);
      press('#q-use');
      const box = await waitFor('.form-modal');
      if (!box) return { opened: true, asked: false };
      const asked = [...box.querySelectorAll('[data-key]')].map(n => n.dataset.key);
      // The library has to still be there underneath: the question stacks over
      // it rather than replacing it.
      const libraryStillThere = !!document.querySelector('.saved-modal');
      setField('customer', '4242');
      press('[data-form="yes"]');
      await w(800);
      return {
        opened: true, asked, libraryStillThere,
        editor: document.querySelector('.cm-content').textContent,
      };
    })()`,
  });
  if (!fill.ok) fails++;
  expect(JSON.stringify(fill.asked) === '["customer"]',
    `it asks for the value by name (got ${JSON.stringify(fill.asked)})`);
  expect(fill.libraryStillThere === true, 'over the library, not instead of it');
  expect(/id = 4242/.test(fill.editor || ''),
    `and the value is substituted in (got ${JSON.stringify((fill.editor || '').slice(0, 80))})`);
  expect(!/\{\{/.test(fill.editor || ''), 'leaving no placeholder behind');

  console.log('\nand dismissing the question leaves the editor alone');

  const bail = await run({
    file: 'sq-bail.png',
    keys: 'control+shift+Q',
    library: lib,
    sql: 'select 1 as untouched;',
    js: `(async () => {
      ${HELP}
      if (!await waitFor('.saved-modal')) return { opened: false };
      const row = [...document.querySelectorAll('.saved-row')].find(
        n => /One customer/.test(n.textContent));
      row.click();
      await w(200);
      press('#q-use');
      if (!await waitFor('.form-modal')) return { opened: true, asked: false };
      press('[data-form="no"]');
      await w(600);
      return { opened: true, asked: true, editor: document.querySelector('.cm-content').textContent };
    })()`,
  });
  if (!bail.ok) fails++;
  expect(/untouched/.test(bail.editor || ''),
    `the editor still holds what it held (got ${JSON.stringify((bail.editor || '').slice(0, 60))})`);
  const notUsed = (bail.onDisk || []).find((r) => r.id === 'q2');
  expect(!!notUsed && !notUsed.uses, 'and a query that was not used is not counted as used');

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
