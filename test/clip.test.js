'use strict';
/* What the grid puts on the clipboard: rows as INSERT / JSON / Markdown, a
   column as an IN list, and the staged changes as SQL.
   Run: node test/clip.test.js */

const assert = require('assert');
const { ROW_FORMATS, rowsAs, inList } = require('../src/shared/clip');
const { changesToSql } = require('../src/shared/changesql');

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

const cols = [
  { name: 'id', kind: 'int' },
  { name: 'label', kind: 'text' },
  { name: 'total', kind: 'decimal' },
  { name: 'active', kind: 'bool' },
];
const rows = [
  ['1', "it's", '10.50', 't'],
  ['2', null, '0.00', 'f'],
];

console.log('\nrows');

check('every format on offer can actually be produced', () => {
  for (const f of ROW_FORMATS) {
    const text = rowsAs(f.id, cols, rows, { source: { schema: 'shop', table: 'orders' } });
    assert.ok(text.length > 0, `${f.id} gives something`);
    assert.ok(!/\n$/.test(text), `${f.id} does not end on a blank line, which pastes as one`);
  }
});

check('an INSERT names the table the rows came from', () => {
  const text = rowsAs('sql', cols, rows, { source: { schema: 'shop', table: 'orders' } });
  assert.match(text, /^INSERT INTO shop\.orders \(id, label, total, active\) VALUES/);
  assert.match(text, /\(1, 'it''s', '10\.50', TRUE\)/, 'a quote in a value is doubled');
  assert.match(text, /\(2, NULL, '0\.00', FALSE\);$/, 'NULL is NULL, not an empty string');
});

check('a name that needs quoting is quoted the way its engine does it', () => {
  const src = { schema: 'shop', table: 'Order Items' };
  assert.match(rowsAs('sql', cols, rows, { source: src }), /^INSERT INTO shop\."Order Items" /);
  assert.match(rowsAs('sql', cols, rows, { engine: 'mysql', source: src }), /^INSERT INTO shop\.`Order Items` /);
});

check('with no single table behind it, the INSERT says so rather than guessing', () => {
  const text = rowsAs('sql', cols, rows, { source: null });
  assert.match(text, /^INSERT INTO table_name /);
});

check('JSON keeps a decimal as written and a NULL as null', () => {
  const data = JSON.parse(rowsAs('json', cols, rows));
  assert.strictEqual(data.length, 2);
  assert.strictEqual(data[0].label, "it's");
  assert.strictEqual(data[1].label, null);
  assert.strictEqual(data[0].active, true);
  // 10.50 is not a number JSON can hold without becoming 10.5, so it stays text.
  assert.strictEqual(data[0].total, '10.50', 'the trailing zero survives');
  assert.strictEqual(data[0].id, 1, 'while an integer is a number');
});

check('Markdown is a table, with a pipe in a value escaped', () => {
  const text = rowsAs('markdown', [{ name: 'a' }, { name: 'b' }], [['x|y', null]]);
  assert.deepStrictEqual(text.split('\n'), ['| a | b |', '| --- | --- |', '| x\\|y |  |']);
});

check('tab-separated carries the header row', () => {
  const text = rowsAs('tsv', cols, rows);
  assert.strictEqual(text.split(/\r?\n/)[0], 'id\tlabel\ttotal\tactive');
});

console.log('\na column as an IN list');

check('integers are written bare', () => {
  assert.deepStrictEqual(inList(['3', '1', '2'], { kind: 'int' }),
    { text: '(3, 1, 2)', count: 3, nulls: 0, duplicates: 0 });
});

check('text is quoted, and a quote inside it doubled', () => {
  assert.strictEqual(inList(['a', "o'b"], { kind: 'text' }).text, "('a', 'o''b')");
});

check('duplicates are dropped and counted, keeping the first of each', () => {
  const r = inList(['7', '7', '8', '7'], { kind: 'int' });
  assert.strictEqual(r.text, '(7, 8)');
  assert.strictEqual(r.duplicates, 2);
});

check('NULLs are left out and counted', () => {
  // `x in (1, NULL)` never matches the NULL, so writing it would only look
  // as though it did something.
  const r = inList(['1', null, undefined, '2'], { kind: 'int' });
  assert.strictEqual(r.text, '(1, 2)');
  assert.strictEqual(r.nulls, 2);
  assert.strictEqual(r.duplicates, 0, 'and a NULL is not a duplicate of another NULL');
});

check('a column of nothing but NULLs gives an empty list and says so', () => {
  const r = inList([null, null], { kind: 'int' });
  assert.strictEqual(r.count, 0);
  assert.strictEqual(r.text, '()');
});

check('a decimal is bare too; something that only looks numeric is not', () => {
  assert.strictEqual(inList(['1.50', '2'], { kind: 'decimal' }).text, '(1.50, 2)');
  // A text column of codes: "007" is not the number 7.
  assert.strictEqual(inList(['007', '12'], { kind: 'text' }).text, "('007', '12')");
  assert.strictEqual(inList(['12abc'], { kind: 'int' }).text, "('12abc')", 'not an integer after all');
});

check('with no column type to go on, values are quoted', () => {
  assert.strictEqual(inList(['1', '2']).text, "('1', '2')");
});

console.log('\nstaged changes as SQL');

const change = {
  source: { schema: 'shop', table: 'orders' },
  columns: [{ name: 'id', kind: 'int' }, { name: 'status', kind: 'text' }, { name: 'total', kind: 'decimal' }],
  key: [0],
  updates: [{ keyValues: ['5'], set: { 1: 'paid', 2: null } }],
  inserts: [{ values: { 1: "can't", 2: '9.99' } }],
  deletes: [{ keyValues: ['7'] }],
};

check('deletes, then updates, then inserts — the order Commit runs them in', () => {
  const lines = changesToSql(change).split('\n');
  assert.deepStrictEqual(lines, [
    'BEGIN;',
    'DELETE FROM shop.orders WHERE id = 7;',
    'UPDATE shop.orders SET status = \'paid\', total = NULL WHERE id = 5;',
    'INSERT INTO shop.orders (status, total) VALUES (\'can\'\'t\', \'9.99\');',
    'COMMIT;',
  ]);
});

check('one statement is not wrapped in a transaction it does not need', () => {
  const one = changesToSql({ ...change, inserts: [], deletes: [] });
  assert.strictEqual(one, 'UPDATE shop.orders SET status = \'paid\', total = NULL WHERE id = 5;');
});

check('a NULL in the key is IS NULL, since = NULL matches nothing', () => {
  const text = changesToSql({
    ...change, key: [0, 1], updates: [], inserts: [],
    deletes: [{ keyValues: ['7', null] }],
  });
  assert.strictEqual(text, 'DELETE FROM shop.orders WHERE id = 7 AND status IS NULL;');
});

check('a row with nothing typed into it takes every default', () => {
  const base = { ...change, updates: [], deletes: [], inserts: [{ values: {} }] };
  assert.strictEqual(changesToSql(base), 'INSERT INTO shop.orders DEFAULT VALUES;');
  assert.strictEqual(changesToSql(base, { engine: 'mysql' }), 'INSERT INTO shop.orders () VALUES ();');
});

check('the column the result aliased is written under its real name', () => {
  const text = changesToSql({
    source: { schema: 'shop', table: 'orders' },
    columns: [{ name: 'id', kind: 'int' }, { name: 'state', sourceColumn: 'status', kind: 'text' }],
    key: [0], updates: [{ keyValues: ['1'], set: { 1: 'x' } }], inserts: [], deletes: [],
  });
  assert.match(text, /SET status = 'x'/);
});

check('names that need quoting get the engine\'s own quotes', () => {
  const odd = {
    source: { schema: 'shop', table: 'Order Items' },
    columns: [{ name: 'Item Id', kind: 'int' }],
    key: [0], updates: [], inserts: [], deletes: [{ keyValues: ['7'] }],
  };
  assert.strictEqual(changesToSql(odd), 'DELETE FROM shop."Order Items" WHERE "Item Id" = 7;');
  assert.strictEqual(changesToSql(odd, { engine: 'mysql' }), 'DELETE FROM shop.`Order Items` WHERE `Item Id` = 7;');
});

check('nothing staged is nothing to copy', () => {
  assert.strictEqual(changesToSql(null), '');
  assert.strictEqual(changesToSql({ ...change, updates: [], inserts: [], deletes: [] }), '');
  assert.strictEqual(changesToSql({ ...change, updates: [{ keyValues: ['1'], set: {} }], inserts: [], deletes: [] }), '',
    'an update that sets nothing is not a statement');
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
