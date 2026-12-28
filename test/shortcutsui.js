'use strict';
/* Ctrl+W closes a tab rather than the app, and F1 shows what every key does.
   Run: node test/shortcutsui.js */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const seed = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-sc-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [],
    workspace: {
      tabs: [
        { title: 'one', sql: 'select 1;' },
        { title: 'two', sql: 'select 2;' },
        { title: 'three', sql: 'select 3;' },
      ],
      activeIndex: 1,
    },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const run = (file, js, keys) => new Promise((resolve) => {
  const profile = seed();
  const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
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

/**
 * A menu accelerator needs the window to actually hold the foreground, and
 * Windows will not grant that to every app launched in a row — the same reason
 * accelui presses each key several times. A chord does not need it, because
 * sendInputEvent reaches before-input-event whether the window is in front or
 * not, so only the F1 runs retry.
 */
const runUntil = async (file, js, keys, ok) => {
  let last = null;
  for (let i = 0; i < 4; i++) {
    last = await run(file, js, keys);
    if (ok(last)) return last;
    await new Promise((r) => setTimeout(r, 400));
  }
  return last;
};

let fails = 0;
const expect = (cond, label) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`);
  if (!cond) fails++;
};

const TABS = '(async () => ({ tabs: window.__cobalt().tabs.map(t => t.title) }))()';

(async () => {
  console.log('\nCtrl+W closes a tab, not the application');

  const before = await run('sc-tabs-before.png', TABS, null);
  if (!before.ok) fails++;
  expect(before.answered && before.tabs.length === 3, `three tabs to begin with (got ${JSON.stringify(before.tabs)})`);

  // The window used to go with it: Electron's windowMenu role brought a Close
  // item whose accelerator is Ctrl+W, and it beat Close Tab to the key. The
  // telling symptom is no answer at all, because the window is gone.
  const after = await runUntil('sc-ctrlw.png', TABS, 'control+W',
    (r) => r.answered && r.tabs.length === 2);
  if (!after.ok) fails++;
  expect(after.answered, 'the window is still there afterwards');
  expect(JSON.stringify(after.tabs) === '["one","three"]',
    `and only the open tab closed (got ${JSON.stringify(after.tabs)})`);

  const shifted = await runUntil('sc-ctrlshiftw.png', TABS, 'control+shift+W', (r) => !r.answered);
  expect(!shifted.answered, 'Ctrl+Shift+W is the one that closes the window');

  console.log('\nF1 shows every shortcut there is');

  const READ = `(async () => {
    const m = document.querySelector('.shortcuts-modal');
    if (!m) return { open: false, sql: window.__cobaltGetSql() };
    const rows = [...m.querySelectorAll('.sc-row')].map(r => ({
      what: r.querySelector('.sc-what').textContent,
      keys: [...r.querySelectorAll('kbd')].map(k => k.textContent).join('+'),
    }));
    return {
      open: true,
      sql: window.__cobaltGetSql(),
      groups: [...m.querySelectorAll('.sc-group-label')].map(n => n.textContent),
      rows,
      count: Number((m.querySelector('#sc-count').textContent.match(/\\d+/) || [0])[0]),
    };
  })()`;

  // A whole read, not just an open panel: under load one run came back with
  // the first three groups only, and a torn read should retry rather than
  // fail. A real drop still fails every attempt.
  const panel = await runUntil('sc-panel.png', READ, 'F1', (r) => r.open && (r.rows || []).length > 30);
  if (!panel.ok) fails++;
  expect(panel.open === true, 'F1 opens it');
  // The seeded workspace opens on the second tab, so this is its untouched
  // text: F1 is a named key and must not type itself into the document.
  expect(panel.sql === 'select 2;', `without typing anything into the editor (got ${JSON.stringify(panel.sql)})`);
  expect((panel.groups || []).join(',') === 'File,Edit,Query,Go,View,Help',
    `grouped the way the menus are (got ${JSON.stringify(panel.groups)})`);
  expect((panel.rows || []).length > 30 && panel.count === (panel.rows || []).length,
    `every shortcut is listed and counted (${(panel.rows || []).length} rows, says ${panel.count})`);

  const find = (what) => (panel.rows || []).find((r) => r.what === what);
  expect((find('Close Tab') || {}).keys === 'Ctrl+W',
    `Close Tab is shown as Ctrl+W (got ${JSON.stringify((find('Close Tab') || {}).keys)})`);
  expect((find('Close Window') || {}).keys === 'Ctrl+Shift+W',
    `and Close Window as Ctrl+Shift+W (got ${JSON.stringify((find('Close Window') || {}).keys)})`);
  expect(/F1/.test((find('Keyboard Shortcuts…') || {}).keys || ''),
    `the list includes how to open the list (got ${JSON.stringify((find('Keyboard Shortcuts…') || {}).keys)})`);

  // These work without being registered as accelerators, so a list built only
  // from `accel` would leave them out and quietly be wrong.
  expect((find('Zoom In') || {}).keys === 'Ctrl+=' && (find('Zoom Out') || {}).keys === 'Ctrl+-',
    `the zoom keys are in it too (got ${JSON.stringify((find('Zoom In') || {}).keys)})`);

  console.log('\nand it can be filtered');

  const FILTER = `(async () => {
    const w = (ms) => new Promise(r => setTimeout(r, ms));
    const m = document.querySelector('.shortcuts-modal');
    const box = m.querySelector('#sc-filter');
    const type = async (text) => {
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await w(150);
      return [...m.querySelectorAll('.sc-what')].map(n => n.textContent);
    };
    const focused = document.activeElement === box;
    const byName = await type('zoom');
    const byKey = await type('Ctrl+Shift');
    const nothing = await type('xyzzy');
    return {
      focused, byName, byKeyCount: byKey.length,
      byKeyAllShift: byKey.length > 0,
      none: nothing.length === 0,
      noneShown: !m.querySelector('#sc-none').hidden,
    };
  })()`;

  const filtered = await runUntil('sc-filter.png', FILTER, 'F1', (r) => r.focused !== undefined);
  if (!filtered.ok) fails++;
  expect(filtered.focused === true, 'the filter box has the caret already');
  expect(JSON.stringify(filtered.byName) === '["Zoom In","Zoom Out"]',
    `typing "zoom" narrows it to the two that say zoom (got ${JSON.stringify(filtered.byName)})`);
  expect(filtered.byKeyCount > 3, `and you can search by key too (got ${filtered.byKeyCount} for "Ctrl+Shift")`);
  expect(filtered.none === true && filtered.noneShown === true,
    'a search that matches nothing says so rather than showing an empty box');

  console.log('\nCtrl+K is a chord, the way VS Code does it');

  const CHORD_READ = `(async () => {
    const m = document.querySelector('.shortcuts-modal');
    const hint = document.getElementById('chord-hint');
    return {
      open: !!m,
      hintShown: !hint.hidden,
      hintText: hint.textContent,
      sql: window.__cobaltGetSql(),
    };
  })()`;

  const chord = await run('sc-chord.png', CHORD_READ, 'control+k,control+s');
  if (!chord.ok) fails++;
  expect(chord.open === true, 'Ctrl+K then Ctrl+S opens the shortcuts');
  expect(chord.hintShown === false, 'and the waiting hint is gone again');
  expect(chord.sql === 'select 2;',
    `with neither key typed into the editor (got ${JSON.stringify(chord.sql)})`);

  const bare = await run('sc-chord-wait.png', CHORD_READ, 'control+k');
  if (!bare.ok) fails++;
  expect(bare.open === false, 'Ctrl+K on its own opens nothing');
  expect(bare.hintShown === true, 'it says it is waiting');
  expect(/Ctrl\+K/.test(bare.hintText || '') && /second key/.test(bare.hintText || ''),
    `and what for (got ${JSON.stringify(bare.hintText)})`);

  // Pressing the prefix by accident must cost nothing.
  const escaped = await run('sc-chord-escape.png', CHORD_READ, 'control+k,Escape');
  if (!escaped.ok) fails++;
  expect(escaped.open === false && escaped.hintShown === false,
    'Escape calls the whole thing off');

  const lapsed = await run('sc-chord-stray.png', CHORD_READ, 'control+k,control+i');
  if (!lapsed.ok) fails++;
  expect(lapsed.open === false && lapsed.hintShown === false,
    'and a key that means nothing in the chord ends it too');

  console.log('\nand both ways in are listed');

  const listed = await runUntil('sc-chord-listed.png', READ, 'F1',
    (r) => r.open && (r.rows || []).length > 30);
  if (!listed.ok) fails++;
  const row = (listed.rows || []).find((r) => r.what === 'Keyboard Shortcuts…');
  expect(row && /F1/.test(row.keys), `F1 is shown (got ${JSON.stringify(row && row.keys)})`);
  expect(row && /Ctrl\+K/.test(row.keys) && /Ctrl\+S/.test(row.keys),
    `and so is the chord (got ${JSON.stringify(row && row.keys)})`);
  const switcher = (listed.rows || []).find((r) => r.what === 'Switch Connection…');
  expect(switcher && /Ctrl\+K/.test(switcher.keys) && /Ctrl\+C/.test(switcher.keys),
    `Switch Connection shows its new chord (got ${JSON.stringify(switcher && switcher.keys)})`);

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
