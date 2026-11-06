'use strict';
/* The zoom key table and its limits, without starting a window.
   Run: node test/zoom.test.js */

const assert = require('assert');
const Module = require('module');

// zoom.js pulls in nothing from Electron, but main.js's requires do; keep this
// honest by failing loudly if that ever changes.
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') throw new Error('zoom.js must not need Electron');
  return realResolve.call(this, request, ...rest);
};
const zoom = require('../src/main/zoom');
Module._resolveFilename = realResolve;

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

/** A window that only remembers what it was told. */
const fakeWin = () => {
  const w = {
    level: 0,
    isDestroyed: () => false,
    webContents: {
      setZoomLevel: (l) => { w.level = l; },
      getZoomLevel: () => w.level,
    },
  };
  return w;
};

const press = (win, input) => zoom.handleKey(win, { type: 'keyDown', control: true, ...input });

console.log('\nwhich keys mean what');

check('= and + are the same key, shifted or not, and both mean bigger', () => {
  for (const input of [{ key: '=' }, { key: '=', shift: true }, { key: '+' }, { key: '+', shift: true }]) {
    const w = fakeWin();
    assert.strictEqual(press(w, input), true, JSON.stringify(input));
    assert.strictEqual(w.level, zoom.STEP, `${JSON.stringify(input)} zooms in`);
  }
});

check('- and _ likewise mean smaller', () => {
  for (const input of [{ key: '-' }, { key: '_', shift: true }]) {
    const w = fakeWin();
    assert.strictEqual(press(w, input), true, JSON.stringify(input));
    assert.strictEqual(w.level, -zoom.STEP);
  }
});

check('the numpad has its own pair, and its own zero', () => {
  const inc = fakeWin();
  press(inc, { key: '+', code: 'NumpadAdd' });
  assert.strictEqual(inc.level, zoom.STEP);

  const dec = fakeWin();
  press(dec, { key: '-', code: 'NumpadSubtract' });
  assert.strictEqual(dec.level, -zoom.STEP);

  const zero = fakeWin();
  press(zero, { key: '=' }); press(zero, { key: '=' });
  press(zero, { key: '0', code: 'Numpad0' });
  assert.strictEqual(zero.level, 0);
});

check('0 is actual size however far you went', () => {
  const w = fakeWin();
  for (let i = 0; i < 5; i++) press(w, { key: '=' });
  assert.ok(w.level > 0);
  press(w, { key: '0' });
  assert.strictEqual(w.level, 0);
});

check('without Ctrl it is just typing', () => {
  const w = fakeWin();
  assert.strictEqual(zoom.handleKey(w, { type: 'keyDown', key: '=' }), false);
  assert.strictEqual(zoom.handleKey(w, { type: 'keyDown', key: '-' }), false);
  assert.strictEqual(w.level, 0, 'and nothing happened');
});

// Ctrl+Alt+- is a dash on several European layouts, so claiming it would stop
// people typing one.
check('Alt held means it is a character, not a shortcut', () => {
  const w = fakeWin();
  assert.strictEqual(press(w, { key: '-', alt: true }), false);
  assert.strictEqual(press(w, { key: '=', alt: true }), false);
});

check('key up is not a second press', () => {
  const w = fakeWin();
  assert.strictEqual(zoom.handleKey(w, { type: 'keyUp', control: true, key: '=' }), false);
  assert.strictEqual(w.level, 0);
});

check('anything else is left alone', () => {
  const w = fakeWin();
  for (const key of ['a', 'Enter', '1', 'ArrowUp', 's']) {
    assert.strictEqual(press(w, { key }), false, key);
  }
});

console.log('\nhow far it goes');

check('it stops rather than running away', () => {
  const up = fakeWin();
  for (let i = 0; i < 100; i++) press(up, { key: '=' });
  assert.strictEqual(up.level, zoom.MAX);

  const down = fakeWin();
  for (let i = 0; i < 100; i++) press(down, { key: '-' });
  assert.strictEqual(down.level, zoom.MIN);
});

check('the size it reports is the one Chromium draws', () => {
  assert.strictEqual(zoom.factorFor(0), 1);
  assert.ok(Math.abs(zoom.factorFor(1) - 1.2) < 1e-9);
  assert.ok(Math.abs(zoom.factorFor(-1) - 1 / 1.2) < 1e-9);
  const w = fakeWin();
  press(w, { key: '=' }); press(w, { key: '=' });
  assert.strictEqual(zoom.percent(w), 120, 'two presses is 120%');
});

console.log('\nthe wheel');

check('Ctrl with the wheel does the same as the keys', () => {
  const w = fakeWin();
  zoom.handleWheel(w, 'in');
  assert.strictEqual(w.level, zoom.STEP);
  zoom.handleWheel(w, 'out');
  assert.strictEqual(w.level, 0);
});

console.log('\nremembering');

check('the level is put back, and not written down again on the way in', () => {
  let wrote = 0;
  const store = { getZoom: () => 1.5, setZoom: () => { wrote++; } };
  const w = fakeWin();
  assert.strictEqual(zoom.restore(w, store), 1.5);
  assert.strictEqual(w.level, 1.5, 'the window is set to it');
  assert.strictEqual(wrote, 0, 'restoring is not a change');
});

check('but changing it afterwards is', () => {
  const saved = [];
  const store = { getZoom: () => 0, setZoom: (v) => saved.push(v) };
  const w = fakeWin();
  zoom.restore(w, store);
  press(w, { key: '=' });
  press(w, { key: '0' });
  assert.deepStrictEqual(saved, [zoom.STEP, 0]);
});

check('a settings file that cannot be written does not take the app with it', () => {
  const store = { getZoom: () => 0, setZoom: () => { throw new Error('read-only disk'); } };
  const w = fakeWin();
  zoom.restore(w, store);
  assert.doesNotThrow(() => press(w, { key: '=' }));
  assert.strictEqual(w.level, zoom.STEP, 'and the zoom still happens');
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
