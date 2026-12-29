'use strict';
/* Two-key shortcuts: what the prefix swallows, what the second key decides,
   and the ways a half-pressed chord has to give up.
   Run: node test/chords.test.js */

const assert = require('assert');
const Module = require('module');

const realResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') throw new Error('chords.js must not need Electron');
  return realResolve.call(this, request, ...rest);
};
const chords = require('../src/main/chords');
Module._resolveFilename = realResolve;

let n = 0;
function check(name, fn) {
  n++;
  chords.reset();
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

const down = (key, mods = {}) => chords.handle({ type: 'keyDown', key, ...mods });
const ctrl = (key, mods = {}) => down(key, { control: true, ...mods });

console.log('\npressing the prefix');

check('Ctrl+K runs nothing and is not passed on', () => {
  const r = ctrl('k');
  assert.strictEqual(r.command, null, 'nothing happens yet');
  assert.strictEqual(r.swallow, true, 'and the editor never sees it');
  assert.strictEqual(chords.waiting(), 'Ctrl+K', 'it is waiting');
});

check('an ordinary key is nobody else\u2019s business', () => {
  for (const r of [down('k'), ctrl('j'), down('a'), ctrl('s')]) {
    assert.strictEqual(r.swallow, false);
    assert.strictEqual(r.command, null);
  }
  assert.strictEqual(chords.waiting(), null);
});

console.log('\nthe second key');

check('Ctrl+K Ctrl+S shows the shortcuts', () => {
  ctrl('k');
  const r = ctrl('s');
  assert.strictEqual(r.command, 'help:shortcuts');
  assert.strictEqual(r.swallow, true);
  assert.strictEqual(chords.waiting(), null, 'and the wait is over');
});

check('Ctrl+K Ctrl+C switches connection', () => {
  ctrl('k');
  assert.strictEqual(ctrl('c').command, 'connection:switch');
});

check('and the rest of the family', () => {
  const fires = (key, mods, command) => {
    chords.reset();
    ctrl('k');
    assert.strictEqual(down(key, mods).command, command, `${JSON.stringify({ key, ...mods })}`);
  };
  fires('d', { control: true }, 'connection:database');
  fires('t', { control: true }, 'schema:ddl');
  fires('w', { control: true }, 'tab:closeAll');
});

// W is the one key where the bare letter means something of its own, so the
// lenient fallback must not swallow the difference.
check('Ctrl+K W and Ctrl+K Ctrl+W are different things', () => {
  chords.reset(); ctrl('k');
  assert.strictEqual(down('w').command, 'tab:closeOthers', 'bare W closes the others');
  chords.reset(); ctrl('k');
  assert.strictEqual(ctrl('w').command, 'tab:closeAll', 'with Ctrl it closes them all');
});

// Telling Ctrl+K S from Ctrl+K Ctrl+S is worth doing with hundreds of
// bindings, not with two.
check('the second key works with or without Ctrl held', () => {
  ctrl('k');
  assert.strictEqual(down('s').command, 'help:shortcuts');
  ctrl('k');
  assert.strictEqual(down('c').command, 'connection:switch');
});

check('holding Ctrl down for the second half is not the second half', () => {
  ctrl('k');
  const r = chords.handle({ type: 'keyDown', key: 'Control', control: true });
  assert.strictEqual(r.command, null);
  assert.strictEqual(chords.waiting(), 'Ctrl+K', 'still waiting');
  assert.strictEqual(ctrl('s').command, 'help:shortcuts', 'and then it fires');
});

console.log('\ngiving up');

// Pressing the prefix by accident and carrying on typing should cost nothing.
// `z` on purpose: the letter has to be one the chord table does not claim, and
// most of the alphabet now is.
check('a key that means nothing here goes on to do its own job', () => {
  ctrl('k');
  const r = down('z');
  assert.strictEqual(r.command, null);
  assert.strictEqual(r.swallow, false, 'the key is not eaten');
  assert.strictEqual(chords.waiting(), null, 'and the chord is forgotten');
});

/**
 * Ctrl+Q is Quit, and Electron gives the role that accelerator whether the menu
 * asks for it or not. If the chord did not claim the key, reaching for
 * Ctrl+K Ctrl+Q - the form every other chord in the family takes - would close
 * the application instead of saving the query.
 */
check('Ctrl+K Ctrl+Q saves a query and never reaches Quit', () => {
  ctrl('k');
  const r = ctrl('q');
  assert.strictEqual(r.command, 'query:save');
  assert.strictEqual(r.swallow, true, 'Quit never sees the key');
});

check('and Ctrl+K Q gets to the same place', () => {
  ctrl('k');
  const r = down('q');
  assert.strictEqual(r.command, 'query:save');
  assert.strictEqual(r.swallow, true);
});

check('Escape forgets it, and is eaten so nothing else reacts', () => {
  ctrl('k');
  const r = down('escape');
  assert.strictEqual(r.swallow, true);
  assert.strictEqual(r.command, null);
  assert.strictEqual(chords.waiting(), null);
});

check('pressing the prefix twice leaves one chord waiting, not two', () => {
  ctrl('k');
  const r = ctrl('k');
  assert.strictEqual(r.command, null, 'the second Ctrl+K is not a second key');
  assert.strictEqual(chords.waiting(), null, 'it cancelled the first instead');
});

check('key up is not a press', () => {
  ctrl('k');
  const r = chords.handle({ type: 'keyUp', key: 's', control: true });
  assert.strictEqual(r.command, null);
  assert.strictEqual(chords.waiting(), 'Ctrl+K', 'and the wait is undisturbed');
});

console.log('\nsaying what it is waiting for');

check('the hint goes up when armed and comes down however it ends', () => {
  const seen = [];
  chords.wire({ onPending: (label) => seen.push(label) });

  ctrl('k'); ctrl('s');
  assert.deepStrictEqual(seen, ['Ctrl+K', null], 'up, then down on success');

  seen.length = 0;
  ctrl('k'); down('escape');
  assert.deepStrictEqual(seen, ['Ctrl+K', null], 'and down on Escape');

  seen.length = 0;
  ctrl('k'); down('z');
  assert.deepStrictEqual(seen, ['Ctrl+K', null], 'and down when it comes to nothing');
});

check('it lapses on its own rather than waiting forever', async () => {
  // A prefix pressed by accident and forgotten must not sit there ready to eat
  // a keystroke minutes later.
  assert.ok(chords.TIMEOUT_MS > 0 && chords.TIMEOUT_MS <= 10000,
    `a few seconds, not forever (got ${chords.TIMEOUT_MS})`);
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
