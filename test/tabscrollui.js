'use strict';
/* A tab strip with more tabs than room: the wheel moves it, the tab you are on
   stays visible, and there is a list of all of them.
   Run: node test/tabscrollui.js */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const outDir = path.join(__dirname, '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const MANY = ['uoms', 'audit_logs', 'quotation_details', 'permission_role', 'failed_queue_jobs']
  .concat(Array.from({ length: 16 }, (_, i) => `Query ${i + 1}`));

const seed = (titles) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-tabs-'));
  fs.writeFileSync(path.join(dir, 'cobalt-connections.json'), JSON.stringify({
    connections: [],
    workspace: { tabs: titles.map((t, i) => ({ title: t, sql: `select ${i};` })), activeIndex: 0 },
    seenVersion: require('../package.json').version,
  }, null, 2));
  return dir;
};

const run = (file, titles, js) => new Promise((resolve) => {
  const profile = seed(titles);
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

const HELP = `
  const w = (ms) => new Promise(r => setTimeout(r, ms));
  const strip = () => document.getElementById('tabstrip');
  const btn = () => document.getElementById('tab-overflow');
  const activeSeen = () => {
    const a = document.querySelector('.tab.active');
    if (!a) return null;
    const s = strip().getBoundingClientRect(), r = a.getBoundingClientRect();
    return r.left >= s.left - 1 && r.right <= s.right + 1;
  };
  const wheel = (dy) => strip().dispatchEvent(
    new WheelEvent('wheel', { deltaY: dy, bubbles: true, cancelable: true }));
`;

(async () => {
  console.log('\nwith more tabs than room');

  const over = await run('tabs-many.png', MANY, `(async () => {
    ${HELP}
    await w(1500);
    const s = strip();
    const start = {
      overflows: s.scrollWidth - s.clientWidth > 2,
      button: !btn().hidden,
      fadeRight: s.classList.contains('fade-right'),
      fadeLeft: s.classList.contains('fade-left'),
      scrollLeft: s.scrollLeft,
    };
    wheel(400);
    await w(200);
    const scrolled = { at: s.scrollLeft, fadeLeft: s.classList.contains('fade-left') };
    wheel(-4000);
    await w(200);
    const home = { at: s.scrollLeft, fadeLeft: s.classList.contains('fade-left') };
    return { start, scrolled, home };
  })()`);
  if (!over.ok) fails++;
  expect(over.start.overflows === true, 'the strip has more than it can show');
  expect(over.start.button === true, 'so the all-tabs button appears');
  expect(over.start.fadeRight === true && over.start.fadeLeft === false,
    'and the far end is faded, the near one is not');
  expect(over.scrolled.at > over.start.scrollLeft,
    `the wheel moves it sideways (${over.start.scrollLeft} -> ${over.scrolled.at})`);
  expect(over.scrolled.fadeLeft === true, 'and then the near end fades too');
  expect(over.home.at === 0 && over.home.fadeLeft === false,
    `wheeling back returns it (got ${over.home.at})`);

  console.log('\nthe tab you are on is kept in sight');

  const follow = await run('tabs-follow.png', MANY, `(async () => {
    ${HELP}
    await w(1500);
    const first = activeSeen();
    // Walk to the far end of the strip, where the tab cannot already be.
    for (let i = 0; i < 12; i++) { window.__cobaltMenu('tab:next'); await w(60); }
    await w(300);
    const far = { seen: activeSeen(), label: document.querySelector('.tab.active .t-label').textContent };
    window.__cobaltMenu('tab:prev');
    await w(300);
    return { first, far, back: activeSeen() };
  })()`);
  if (!follow.ok) fails++;
  expect(follow.first === true, 'it starts visible');
  expect(follow.far.seen === true, `and is still visible twelve tabs along (${follow.far.label})`);
  expect(follow.back === true, 'and coming back');

  console.log('\nand every tab can be reached from the list');

  const list = await run('tabs-list.png', MANY, `(async () => {
    ${HELP}
    await w(1500);
    btn().click();
    await w(400);
    const items = [...document.querySelectorAll('.ctx-menu .ctx-item')].map(n => ({
      label: n.querySelector('.ctx-label').textContent,
      tick: (n.querySelector('.ctx-sub') || {}).textContent || '',
      disabled: n.classList.contains('disabled'),
    }));
    const header = (document.querySelector('.ctx-menu .ctx-header') || {}).textContent || '';
    // Jump to one that is nowhere near the visible part of the strip.
    const target = [...document.querySelectorAll('.ctx-menu .ctx-item')]
      .find(n => n.querySelector('.ctx-label').textContent === 'Query 14');
    const r = target.getBoundingClientRect();
    const at = { bubbles: true, clientX: Math.round(r.left + 5), clientY: Math.round(r.top + 5) };
    target.dispatchEvent(new MouseEvent('mousedown', at));
    target.dispatchEvent(new MouseEvent('mouseup', at));
    target.dispatchEvent(new MouseEvent('click', at));
    await w(500);
    return {
      header, items,
      nowOn: document.querySelector('.tab.active .t-label').textContent,
      seen: activeSeen(),
    };
  })()`);
  if (!list.ok) fails++;
  expect((list.items || []).length === MANY.length,
    `all ${MANY.length} are listed (got ${(list.items || []).length})`);
  expect(/21 tabs/.test(list.header || ''), `with a count (got ${JSON.stringify(list.header)})`);
  const current = (list.items || []).find((i) => i.label === 'uoms');
  expect(current && current.tick === '\u2713' && current.disabled === true,
    'the one you are on is ticked and not clickable');
  expect(list.nowOn === 'Query 14', `picking one goes there (got ${JSON.stringify(list.nowOn)})`);
  expect(list.seen === true, 'and scrolls it into view');

  console.log('\nwith few tabs none of it appears');

  const few = await run('tabs-few.png', ['one', 'two'], `(async () => {
    ${HELP}
    await w(1500);
    const s = strip();
    return {
      button: !btn().hidden,
      faded: s.classList.contains('fade-left') || s.classList.contains('fade-right'),
    };
  })()`);
  if (!few.ok) fails++;
  expect(few.button === false, 'no all-tabs button');
  expect(few.faded === false, 'and no fade on either end');

  console.log(`\n${fails ? `${fails} failed` : 'all checks passed'}\n`);
  process.exit(fails ? 1 : 0);
})();
