'use strict';
/* Ctrl+click on a table name: finding the name under the pointer, and the
   table it means.
   Run: node test/sqlname.test.js */

const assert = require('assert');
const { identifierAt, resolveRelation } = require('../src/shared/sqlname');

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

/** The name found when clicking in the middle of `word` inside `text`. */
const at = (text, word, nth = 0) => {
  let from = -1;
  for (let i = 0; i <= nth; i++) from = text.indexOf(word, from + 1);
  assert.ok(from >= 0, `"${word}" is in the text`);
  return identifierAt(text, from + Math.floor(word.length / 2));
};
const parts = (hit) => (hit ? hit.parts : null);

console.log('\nthe name under the pointer');

check('a bare name', () => {
  assert.deepStrictEqual(parts(at('select * from orders where id = 1', 'orders')), ['orders']);
});

check('either half of a dotted name gives the whole of it', () => {
  const text = 'select * from shop.orders';
  assert.deepStrictEqual(parts(at(text, 'shop')), ['shop', 'orders']);
  assert.deepStrictEqual(parts(at(text, 'orders')), ['shop', 'orders']);
  assert.strictEqual(at(text, 'shop').index, 0, 'and says which half was clicked');
  assert.strictEqual(at(text, 'orders').index, 1);
});

check('the span covers the whole name, for anything that wants to mark it', () => {
  const text = 'from shop.orders o';
  const hit = at(text, 'orders');
  assert.strictEqual(text.slice(hit.from, hit.to), 'shop.orders');
});

check('the very edges of a word still count as the word', () => {
  const text = 'from orders';
  assert.deepStrictEqual(parts(identifierAt(text, 5)), ['orders'], 'just before the first letter');
  assert.deepStrictEqual(parts(identifierAt(text, 11)), ['orders'], 'just after the last');
});

check('quoted names, with spaces and dots inside them', () => {
  assert.deepStrictEqual(parts(at('from "Order Items" i', 'Order Items')), ['Order Items']);
  assert.deepStrictEqual(parts(at('from shop."Order Items"', 'Items')), ['shop', 'Order Items']);
  assert.deepStrictEqual(parts(at('from `my db`.`my.table`', 'my.table')), ['my db', 'my.table']);
});

check('a doubled quote inside a quoted name is the quote itself', () => {
  assert.deepStrictEqual(parts(at('from "we""ird"', 'ird')), ['we"ird']);
});

check('three parts, for a column written out in full', () => {
  assert.deepStrictEqual(parts(at('select shop.orders.status from shop.orders', 'status')),
    ['shop', 'orders', 'status']);
});

check('punctuation and whitespace are nothing', () => {
  const text = 'select *  from orders';
  assert.strictEqual(identifierAt(text, text.indexOf('*')), null);
  assert.strictEqual(identifierAt(text, 9), null, 'the gap between two spaces');
  assert.strictEqual(identifierAt('', 0), null);
});

check('a table name inside a string is a value, not a table', () => {
  assert.strictEqual(at("select * from t where name = 'orders'", 'orders'), null);
  assert.strictEqual(at("select 'it''s orders' from t", 'orders'), null, 'past an escaped quote, too');
});

check('nor is one in a comment', () => {
  assert.strictEqual(at('-- see orders\nselect 1', 'orders'), null);
  assert.strictEqual(at('/* from orders */ select 1', 'orders'), null);
});

check('but the code after a string or comment is code again', () => {
  assert.deepStrictEqual(parts(at("select 'x' from orders", 'orders')), ['orders']);
  assert.deepStrictEqual(parts(at('-- note\nselect * from orders', 'orders')), ['orders']);
  assert.deepStrictEqual(parts(at('/* a */ select * from orders', 'orders')), ['orders']);
});

check('a position past the end is clamped, not an error', () => {
  assert.deepStrictEqual(parts(identifierAt('orders', 999)), ['orders']);
  assert.deepStrictEqual(parts(identifierAt('orders', -5)), ['orders']);
});

console.log('\nthe table it means');

const tree = {
  schemas: [
    { name: 'public', relations: [{ name: 'users', kind: 'r' }, { name: 'Mixed', kind: 'r' }] },
    { name: 'shop', relations: [{ name: 'orders', kind: 'r' }, { name: 'users', kind: 'r' }, { name: 'order_totals', kind: 'v' }] },
    { name: 'audit', relations: [{ name: 'events', kind: 'r' }, { name: 'orders', kind: 'r' }] },
  ],
};

check('schema.table is taken as written', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['shop', 'orders']), { schema: 'shop', name: 'orders', kind: 'r' });
  assert.deepStrictEqual(resolveRelation(tree, ['audit', 'orders']), { schema: 'audit', name: 'orders', kind: 'r' });
});

check('a bare name in the default schema is that one, whatever else shares the name', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['users']), { schema: 'public', name: 'users', kind: 'r' });
});

check('a bare name found in exactly one schema is that one', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['events']), { schema: 'audit', name: 'events', kind: 'r' });
  assert.strictEqual(resolveRelation(tree, ['order_totals']).kind, 'v', 'views count');
});

check('a bare name in two schemas, neither the default, is not guessed at', () => {
  // Opening the wrong `orders` would be worse than opening nothing.
  assert.strictEqual(resolveRelation(tree, ['orders']), null);
});

check('the default schema can be said, for an engine where it is not public', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['orders'], { defaultSchema: 'shop' }),
    { schema: 'shop', name: 'orders', kind: 'r' });
});

check('table.column and schema.table.column open the table', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['events', 'at']), { schema: 'audit', name: 'events', kind: 'r' });
  assert.deepStrictEqual(resolveRelation(tree, ['shop', 'orders', 'status']), { schema: 'shop', name: 'orders', kind: 'r' });
});

check('an alias is not a table', () => {
  assert.strictEqual(resolveRelation(tree, ['o', 'status']), null);
  assert.strictEqual(resolveRelation(tree, ['o']), null);
});

check('case is forgiven, the way an unquoted name is on the server', () => {
  assert.deepStrictEqual(resolveRelation(tree, ['EVENTS']), { schema: 'audit', name: 'events', kind: 'r' });
  assert.deepStrictEqual(resolveRelation(tree, ['SHOP', 'Orders']), { schema: 'shop', name: 'orders', kind: 'r' });
  assert.deepStrictEqual(resolveRelation(tree, ['mixed']), { schema: 'public', name: 'Mixed', kind: 'r' });
});

check('no schema loaded, or no name, is no table', () => {
  assert.strictEqual(resolveRelation(null, ['orders']), null);
  assert.strictEqual(resolveRelation({}, ['orders']), null);
  assert.strictEqual(resolveRelation(tree, []), null);
  assert.strictEqual(resolveRelation(tree, null), null);
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
