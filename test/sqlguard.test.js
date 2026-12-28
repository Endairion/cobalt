'use strict';
/* Which statements would take a whole table with them, and -- just as
   important -- which only look as though they would.
   Run: node test/sqlguard.test.js */

const assert = require('assert');
const { unguardedWrite, unguardedWrites, describe } = require('../src/shared/sqlguard');

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

const guards = (sql) => {
  const r = unguardedWrite(sql);
  assert.ok(r, `expected a warning for: ${sql}`);
  return r;
};
const allows = (sql) => assert.strictEqual(unguardedWrite(sql), null, `expected no warning for: ${sql}`);

console.log('\nthe statements that take the whole table');

check('an UPDATE or DELETE with no WHERE', () => {
  assert.deepStrictEqual(guards('delete from orders'), { verb: 'delete', table: 'orders' });
  assert.deepStrictEqual(guards('update orders set status = 1'), { verb: 'update', table: 'orders' });
});

check('TRUNCATE, which never has one', () => {
  assert.deepStrictEqual(guards('truncate shop.audit_log'), { verb: 'truncate', table: 'shop.audit_log' });
  assert.deepStrictEqual(guards('truncate table shop.audit_log'), { verb: 'truncate', table: 'shop.audit_log' });
});

check('the schema is kept, so the question names the right table', () => {
  assert.strictEqual(guards('delete from public.orders').table, 'public.orders');
  assert.strictEqual(describe(guards('delete from public.orders')), 'DELETE public.orders');
});

check('a quoted name survives', () => {
  assert.strictEqual(guards('delete from "My Table"').table, '"My Table"');
  assert.strictEqual(guards('delete from `order`').table, '`order`');
});

check('ONLY, and MySQL\u2019s DELETE t FROM t', () => {
  assert.strictEqual(guards('delete from only t').table, 't');
  assert.strictEqual(guards('update only t set x = 1').table, 't');
  assert.strictEqual(guards('delete t1 from t1 join t2 on t2.id = t1.id').table, 't1');
});

console.log('\nand the ones that only look like it');

check('a WHERE of its own is the whole point', () => {
  allows('delete from orders where id = 1');
  allows('update orders set status = 1 where id = 1');
});

// The difficult one: that WHERE belongs to the subquery, not the UPDATE, so
// the UPDATE still touches every row.
check('a WHERE inside brackets is not the statement\u2019s', () => {
  guards('update t set x = (select y from z where z.id = t.id)');
  guards('delete from t using (select id from q where q.ok) s');
  allows('update t set x = (select y from z where z.id = t.id) where t.live');
});

check('a WHERE in a comment is not a WHERE', () => {
  guards('delete from t -- where id = 1');
  guards('delete from t /* where id = 1 */');
  guards('-- delete everything\ndelete from t');
});

check('but a string containing the word does not hide a real one', () => {
  allows("delete from t where note = 'where'");
  allows("update t set note = 'no where here' where id = 1");
});

check('a quoted identifier is a name, not a keyword', () => {
  allows('select "delete" from t where id = 1');
  assert.strictEqual(unguardedWrite('select delete_at from t'), null);
});

check('reads are never flagged', () => {
  for (const sql of [
    'select * from t',
    'select * from orders o join items i on i.order_id = o.id',
    'insert into a select * from b',
    'create table t (id int)',
    'with x as (select 1) select * from x',
  ]) allows(sql);
});

// EXPLAIN alone plans the statement; EXPLAIN ANALYZE runs it.
check('EXPLAIN only asks when it would actually run', () => {
  allows('explain delete from t');
  allows('explain (costs, verbose) delete from t');
  guards('explain analyze delete from t');
  guards('explain (analyze, buffers) delete from t');
});

check('a CTE in front does not hide the verb', () => {
  assert.strictEqual(guards('with x as (select 1) delete from t').table, 't');
  allows('with x as (select 1 where true) select * from x');
});

// A bounded statement is not the catastrophe this is for.
check('a LIMIT bounds it too', () => {
  allows('delete from t limit 10');
  allows('update t set x = 1 limit 5');
});

check('nothing, and nonsense, are quietly not warnings', () => {
  for (const sql of ['', '   ', ';', '-- just a note', null, undefined]) {
    assert.strictEqual(unguardedWrite(sql), null, JSON.stringify(sql));
  }
});

console.log('\na whole script at once');

check('every offending statement is reported, in order', () => {
  const found = unguardedWrites([
    'select * from a',
    'delete from orders',
    'update items set n = 1 where id = 2',
    'truncate log',
  ]);
  assert.deepStrictEqual(found.map(describe), ['DELETE orders', 'TRUNCATE log']);
});

check('a clean script reports nothing', () => {
  assert.deepStrictEqual(unguardedWrites(['select 1', 'update t set x = 1 where id = 2']), []);
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
