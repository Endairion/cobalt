'use strict';
/* What a block of selected cells adds up to.
   Run: node test/aggregate.test.js */

const assert = require('assert');
const { summarize, describe, pretty } = require('../src/shared/aggregate');

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

console.log('\ncounting');

check('cells, filled cells and NULLs are counted apart', () => {
  const s = summarize(['a', null, 'b', undefined, '']);
  assert.strictEqual(s.count, 5);
  assert.strictEqual(s.nulls, 2);
  assert.strictEqual(s.filled, 3, 'an empty string is a value, not a NULL');
  assert.strictEqual(s.numeric, 0);
  assert.strictEqual(s.sum, null, 'and nothing here is a number to add');
});

check('nothing selected is nothing', () => {
  assert.deepStrictEqual(summarize([]),
    { count: 0, filled: 0, nulls: 0, numeric: 0, sum: null, avg: null, min: null, max: null });
});

console.log('\nadding');

check('decimals add exactly', () => {
  // The whole reason this is not `reduce((a, b) => a + Number(b))`:
  // 0.1 + 0.2 in floating point is 0.30000000000000004.
  assert.strictEqual(summarize(['0.10', '0.20']).sum, '0.30');
  assert.strictEqual(summarize(['0.1', '0.2', '0.3']).sum, '0.6');
  assert.strictEqual(summarize(['1.005', '2.005']).sum, '3.010');
});

check('the total keeps the scale of the column', () => {
  assert.strictEqual(summarize(['10.50', '4.50']).sum, '15.00', 'two places in, two places out');
  assert.strictEqual(summarize(['10.50', '4.5', '1']).sum, '16.00', 'and the widest scale wins');
});

check('integers past what a float can hold still add up', () => {
  // 2^53 + 1 is where Number starts losing the last digit.
  assert.strictEqual(summarize(['9007199254740993', '1']).sum, '9007199254740994');
  assert.strictEqual(summarize(['99999999999999999999', '1']).sum, '100000000000000000000');
});

check('negatives', () => {
  const s = summarize(['-5', '3', '-0.5']);
  assert.strictEqual(s.sum, '-2.5');
  assert.strictEqual(s.min, '-5.0');
  assert.strictEqual(s.max, '3.0');
  assert.strictEqual(summarize(['-0.25', '0.25']).sum, '0.00');
});

check('min and max are compared as numbers, not as text', () => {
  const s = summarize(['9', '10', '100']);
  assert.strictEqual(s.min, '9', '"10" sorts before "9" as text');
  assert.strictEqual(s.max, '100');
});

check('the average is rounded to two places past the inputs, and trimmed', () => {
  assert.strictEqual(summarize(['1', '2', '2']).avg, '1.67');
  assert.strictEqual(summarize(['-1', '-2', '-2']).avg, '-1.67');
  assert.strictEqual(summarize(['0.01', '0.02', '0.02']).avg, '0.0167', 'two past a scale of two');
  assert.strictEqual(summarize(['10', '20']).avg, '15');
  assert.strictEqual(summarize(['0.10', '0.20']).avg, '0.15');
});

check('a single number is its own sum, min and max', () => {
  const s = summarize(['42']);
  assert.deepStrictEqual([s.sum, s.avg, s.min, s.max], ['42', '42', '42', '42']);
});

check('text among the numbers is left out of the arithmetic and counted', () => {
  const s = summarize(['5', 'n/a', '7', null]);
  assert.strictEqual(s.numeric, 2);
  assert.strictEqual(s.filled, 3);
  assert.strictEqual(s.sum, '12');
});

check('things that only resemble numbers are not numbers', () => {
  for (const v of ['1,000', '12abc', '0x10', '1.2.3', '', ' ', '--1', 'NaN', 'Infinity', '+']) {
    assert.strictEqual(summarize([v]).numeric, 0, `${JSON.stringify(v)} is not a number`);
  }
});

check('a value in exponent form falls back to floating point rather than failing', () => {
  const s = summarize(['1e3', '2.5']);
  assert.strictEqual(s.numeric, 2);
  assert.strictEqual(s.sum, '1002.5');
  assert.strictEqual(s.max, '1000');
});

console.log('\nthe status bar line');

check('one cell says nothing — there is nothing to add up', () => {
  assert.strictEqual(describe(['5']), '');
  assert.strictEqual(describe([]), '');
});

check('numbers get the full line', () => {
  assert.strictEqual(describe(['5', '7']), '2 cells · sum 12 · avg 6 · min 5 · max 7');
});

check('text gets a count and nothing invented', () => {
  assert.strictEqual(describe(['a', 'b', 'c']), '3 cells');
});

check('NULLs are mentioned, and so is a sum that skipped some cells', () => {
  assert.strictEqual(describe(['1200.50', '3', 'x', null, '-4.25']),
    '5 cells · 1 null · sum 1,199.25 · avg 399.75 · min -4.25 · max 1,200.50 · 3 numeric');
});

check('one number among text is a sum, without an average of one', () => {
  assert.strictEqual(describe(['a', '5']), '2 cells · sum 5 · 1 numeric');
});

check('thousands are grouped, decimals are left exactly alone', () => {
  assert.strictEqual(pretty('1234567.8900'), '1,234,567.8900');
  assert.strictEqual(pretty('-1000'), '-1,000');
  assert.strictEqual(pretty('999'), '999');
  assert.strictEqual(pretty('0.123456'), '0.123456', 'no grouping to the right of the point');
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
