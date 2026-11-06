'use strict';
/* Making everything bigger and smaller: the keys people actually press, the
   ones Electron registers itself, and that the size is still there next time
   you open the app.
   Run: node test/zoomui.js */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const SETTINGS = 'cobalt-connections.json';

/** One profile, so a run can be followed by another that inherits it. */
const makeProfile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-zoom-'));
  fs.writeFileSync(path.join(dir, SETTINGS), JSON.stringify({
    connections: [],
    workspace: { tabs: [{ title: 'q', sql: 'select 1;' }], activeIndex: 0 },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const storedZoom = (profile) => {
  try { return JSON.parse(fs.readFileSync(path.join(profile, SETTINGS), 'utf8')).zoom; }
  catch { return undefined; }
};

const READ = '(async () => ({ dpr: window.devicePixelRatio, width: window.innerWidth }))()';

const run = (file, profile, keys) => new Promise((resolve) => {
  const args = ['.', `--smoke=${path.join(outDir, file)}`, `--user-data-dir=${profile}`];
  if (keys) args.push(`--smoke-keys=${keys}`);
  args.push(`--smoke-js=${READ}`);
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

// Chromium's own formula. One press is half a level, so 1.2 ** 0.5.
const factor = (level) => 1.2 ** level;
const near = (a, b) => Math.abs(a - b) < 0.005;

(async () => {
  console.log('\nthe keys');

  // Every one of these is a fresh profile, so each starts at actual size.
  const base = await run('zoom-base.png', makeProfile(), null);
  if (!base.ok) fails++;
  expect(near(base.dpr, 1), `nothing pressed, nothing changed (got ${base.dpr})`);

  const cases = [
    ['control+=', 0.5, 'Ctrl+= zooms in — the key you actually press for it'],
    ['control+shift+=', 0.5, 'Ctrl+Plus does too, and only once'],
    ['control+-', -0.5, 'Ctrl+- zooms out'],
    ['control+=,control+=', 1, 'and they add up'],
    ['control+-,control+-,control+-', -1.5, 'in both directions'],
  ];

  for (const [keys, level, label] of cases) {
    const r = await run(`zoom-${keys.replace(/[^a-z]/gi, '')}.png`, makeProfile(), keys);
    if (!r.ok) fails++;
    expect(near(r.dpr, factor(level)),
      `${label} (expected ${factor(level).toFixed(3)}, got ${r.dpr})`);
  }

  const reset = await run('zoom-reset.png', makeProfile(), 'control+=,control+=,control+0');
  if (!reset.ok) fails++;
  expect(near(reset.dpr, 1), `Ctrl+0 puts it back to actual size (got ${reset.dpr})`);

  console.log('\nand it is still that size next time');

  // Someone who makes the text bigger did not mean "until I close it".
  const kept = makeProfile();
  const first = await run('zoom-keep-1.png', kept, 'control+=,control+=');
  if (!first.ok) fails++;
  expect(near(first.dpr, factor(1)), `zoomed in on the first run (got ${first.dpr})`);
  expect(storedZoom(kept) === 1, `and written down (got ${JSON.stringify(storedZoom(kept))})`);

  const second = await run('zoom-keep-2.png', kept, null);
  if (!second.ok) fails++;
  expect(near(second.dpr, factor(1)),
    `the next run opens at the same size without being asked (got ${second.dpr})`);

  const back = await run('zoom-keep-3.png', kept, 'control+0');
  if (!back.ok) fails++;
  expect(near(back.dpr, 1), `and Ctrl+0 there puts it back (got ${back.dpr})`);
  expect(storedZoom(kept) === 0, `which is remembered too (got ${JSON.stringify(storedZoom(kept))})`);

  fs.rmSync(kept, { recursive: true, force: true });

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
