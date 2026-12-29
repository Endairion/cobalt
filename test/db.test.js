'use strict';
/* Headless checks for the query/introspection/edit layer (no Electron needed).
   Run: node test/db.test.js  — expects the cobalt-test-pg container on :15432 */

const assert = require('assert');
const { Manager } = require('../src/main/db');
const { splitStatements } = require('../src/main/sqlsplit');

const CFG = { host: 'localhost', port: 15432, database: 'cobalt', user: 'cobalt', password: 'cobalt' };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

(async () => {
  console.log('\nsqlsplit');
  await test('splits on semicolons outside literals', () => {
    const s = splitStatements("select 1; select ';' as x; select 2");
    assert.strictEqual(s.length, 3);
    assert.strictEqual(s[1].sql.trim(), "select ';' as x;");
  });
  await test('keeps dollar-quoted bodies intact', () => {
    const src = "create function f() returns int as $$ begin return 1; end $$ language plpgsql; select 9;";
    const s = splitStatements(src);
    assert.strictEqual(s.length, 2);
    assert.ok(s[0].sql.includes('end $$'));
  });
  await test('ignores semicolons in comments', () => {
    assert.strictEqual(splitStatements('-- a; b\nselect 1;').length, 1);
    assert.strictEqual(splitStatements('/* a; /* nested; */ b */ select 1;').length, 1);
  });
  await test('handles quoted identifiers and E-strings', () => {
    assert.strictEqual(splitStatements(`select "we;ird", E'x\\';y' from t;`).length, 1);
  });

  const m = new Manager();
  const { id } = await m.open(CFG);
  console.log('\nqueries');

  await test('runs multiple statements and reports each', async () => {
    const { results } = await m.run(id, 'tab1', 'select 1 as a; select 2 as b, 3 as c;');
    assert.strictEqual(results.length, 2);
    assert.deepStrictEqual(results[0].rows, [[1]]);   // int4 stays a JS number; wide types come back as text
    assert.strictEqual(results[1].columns.length, 2);
  });

  await test('stops at the first error and reports position', async () => {
    const { results } = await m.run(id, 'tab1', 'select 1; select * from nope_missing; select 3;');
    assert.strictEqual(results.length, 2);
    assert.ok(results[1].error, 'second statement should carry an error');
    assert.strictEqual(results[1].error.code, '42P01');
    assert.ok(results[1].error.position > 0);
  });

  await test('DDL/DML statements report command and rowCount', async () => {
    const { results } = await m.run(id, 'tab1', "update shop.orders set status = status where id = 1;");
    assert.strictEqual(results[0].command, 'UPDATE');
    assert.strictEqual(results[0].rowCount, 1);
  });

  await test('numeric and timestamp values arrive as exact text', async () => {
    const { results } = await m.run(id, 'tab1',
      "select 1234567890123456789::bigint as big, 9.99::numeric(12,2) as money, '2024-03-01 10:11:12+00'::timestamptz as ts");
    const [big, money] = results[0].rows[0];
    assert.strictEqual(big, '1234567890123456789');
    assert.strictEqual(money, '9.99');
  });

  await test('caps rows at maxRows and flags truncation', async () => {
    const { results } = await m.run(id, 'tab1', 'select * from shop.orders', { maxRows: 100 });
    assert.strictEqual(results[0].rows.length, 100);
    assert.strictEqual(results[0].truncated, true);
  });

  console.log('\neditability detection');

  await test('plain table select with PK is editable', async () => {
    const { results } = await m.run(id, 'tab1', 'select * from shop.customers limit 5');
    const r = results[0];
    assert.strictEqual(r.editable, true, r.notEditableReason || '');
    assert.strictEqual(r.source.table, 'customers');
    assert.deepStrictEqual(r.key, [0]);
    assert.strictEqual(r.columns[1].dataType, 'text');
  });

  await test('select with no key column at all is not editable', async () => {
    const { results } = await m.run(id, 'tab1', 'select full_name, balance from shop.customers limit 5');
    assert.strictEqual(results[0].editable, false);
    assert.match(results[0].notEditableReason, /key/i);
  });

  await test('unique key stands in for a missing PK', async () => {
    const { results } = await m.run(id, 'tab1', 'select email, balance from shop.customers limit 5');
    assert.strictEqual(results[0].editable, true, results[0].notEditableReason || '');
    assert.deepStrictEqual(results[0].key, [0]);
  });

  await test('joins are not editable', async () => {
    const { results } = await m.run(id, 'tab1',
      'select c.id, o.id from shop.customers c join shop.orders o on o.customer_id = c.id limit 5');
    assert.strictEqual(results[0].editable, false);
    assert.match(results[0].notEditableReason, /more than one table/i);
  });

  await test('views are not editable', async () => {
    const { results } = await m.run(id, 'tab1', 'select * from shop.order_totals limit 5');
    assert.strictEqual(results[0].editable, false);
    assert.match(results[0].notEditableReason, /view/i);
  });

  await test('keyless table is not editable', async () => {
    const { results } = await m.run(id, 'tab1', 'select * from shop.audit_log limit 5');
    assert.strictEqual(results[0].editable, false);
  });

  await test('expressions get no source column but rows still return', async () => {
    const { results } = await m.run(id, 'tab1', 'select id, upper(email) as e from shop.customers limit 3');
    assert.strictEqual(results[0].rows.length, 3);
    assert.strictEqual(results[0].columns[1].sourceColumn, null);
  });

  console.log('\ngrid commits');

  await test('update / insert / delete apply in one transaction', async () => {
    const { results } = await m.run(id, 'tab1',
      "select * from shop.customers where email = 'user1@example.com'");
    const r = results[0];
    const col = (name) => r.columns.findIndex((c) => c.name === name);
    const keyValues = r.key.map((k) => r.rows[0][k]);

    const applied = await m.applyChanges(id, {
      source: r.source, columns: r.columns, key: r.key,
      updates: [{ keyValues, set: { [col('full_name')]: 'Renamed Person', [col('balance')]: '42.50' } }],
      inserts: [{ values: { [col('email')]: 'inserted@example.com', [col('full_name')]: null } }],
      deletes: [],
    });
    assert.strictEqual(applied.updated, 1);
    assert.strictEqual(applied.inserted, 1);

    const check = await m.run(id, 'tab1',
      "select full_name, balance from shop.customers where email = 'user1@example.com'");
    assert.strictEqual(check.results[0].rows[0][0], 'Renamed Person');
    assert.strictEqual(check.results[0].rows[0][1], '42.50');

    const ins = await m.run(id, 'tab1', "select id from shop.customers where email = 'inserted@example.com'");
    assert.strictEqual(ins.results[0].rows.length, 1);

    const del = await m.applyChanges(id, {
      source: r.source, columns: r.columns, key: r.key,
      deletes: [{ keyValues: [ins.results[0].rows[0][0]] }],
    });
    assert.strictEqual(del.deleted, 1);
  });

  await test('setting a value to NULL works', async () => {
    const { results } = await m.run(id, 'tab1', "select * from shop.customers where email = 'user2@example.com'");
    const r = results[0];
    const notesIdx = r.columns.findIndex((c) => c.name === 'notes');
    await m.applyChanges(id, {
      source: r.source, columns: r.columns, key: r.key,
      updates: [{ keyValues: r.key.map((k) => r.rows[0][k]), set: { [notesIdx]: null } }],
    });
    const after = await m.run(id, 'tab1', "select notes from shop.customers where email = 'user2@example.com'");
    assert.strictEqual(after.results[0].rows[0][0], null);
  });

  await test('a failing batch rolls everything back', async () => {
    const { results } = await m.run(id, 'tab1', 'select * from shop.customers order by id limit 2');
    const r = results[0];
    const nameIdx = r.columns.findIndex((c) => c.name === 'full_name');
    const emailIdx = r.columns.findIndex((c) => c.name === 'email');
    const before = r.rows[0][nameIdx];
    let threw = false;
    try {
      await m.applyChanges(id, {
        source: r.source, columns: r.columns, key: r.key,
        updates: [
          { keyValues: [r.rows[0][0]], set: { [nameIdx]: 'Should Not Stick' } },
          // duplicate email violates the unique constraint -> whole batch rolls back
          { keyValues: [r.rows[1][0]], set: { [emailIdx]: r.rows[0][emailIdx] } },
        ],
      });
    } catch (e) { threw = true; assert.strictEqual(e.pgError.code, '23505'); }
    assert.ok(threw, 'expected the batch to fail');
    const after = await m.run(id, 'tab1', `select full_name from shop.customers where id = ${r.rows[0][0]}`);
    assert.strictEqual(after.results[0].rows[0][0], before);
  });

  await test('identifiers with quotes/dots are escaped, not interpolated', async () => {
    await m.run(id, 'tab1', 'create table if not exists "we ird.name" ("id" int primary key, "va""lue" text)');
    await m.run(id, 'tab1', 'truncate table "we ird.name"');
    const { results } = await m.run(id, 'tab1', 'select * from "we ird.name"');
    const r = results[0];
    assert.strictEqual(r.editable, true, r.notEditableReason || '');
    await m.applyChanges(id, {
      source: r.source, columns: r.columns, key: r.key,
      inserts: [{ values: { 0: '1', 1: 'ok' } }],
    });
    const back = await m.run(id, 'tab1', 'select * from "we ird.name"');
    assert.deepStrictEqual(back.results[0].rows, [[1, 'ok']]);
    await m.run(id, 'tab1', 'drop table "we ird.name"');
  });

  await test('a read-only connection refuses writes in the main process', async () => {
    const ro = new Manager();
    const conn = await ro.open({ ...CFG, name: 'RO', readOnly: true });
    const { results } = await ro.run(conn.id, 'tab1', 'select * from shop.customers order by id limit 1');
    const r = results[0];
    assert.strictEqual(r.editable, true, 'the result itself is editable');
    const nameIdx = r.columns.findIndex((c) => c.name === 'full_name');
    const before = r.rows[0][nameIdx];
    await assert.rejects(
      () => ro.applyChanges(conn.id, {
        source: r.source, columns: r.columns, key: r.key,
        updates: [{ keyValues: [r.rows[0][0]], set: { [nameIdx]: 'should not stick' } }],
      }),
      /read-only/i
    );
    const after = await ro.run(conn.id, 'tab1', `select full_name from shop.customers where id = ${r.rows[0][0]}`);
    assert.strictEqual(after.results[0].rows[0][0], before, 'row must be untouched');
    await ro.close(conn.id);
  });

  await test('a read-only connection refuses schema changes too', async () => {
    const ro = new Manager();
    const conn = await ro.open({ ...CFG, name: 'RO', readOnly: true });
    await assert.rejects(
      () => ro.ddl(conn.id, 'create table shop.should_not_exist (x int)'),
      /read-only/i
    );
    await ro.close(conn.id);
    // And nothing was created behind the refusal.
    const { results } = await m.run(id, 'tab1',
      "select count(*)::text from pg_class where relname = 'should_not_exist'");
    assert.strictEqual(results[0].rows[0][0], '0');
  });

  await test('a schema change runs off the pool, not a tab session', async () => {
    // A tab sitting in an open transaction must not swallow the DDL.
    await m.run(id, 'tabTx', 'begin');
    await m.ddl(id, 'create table shop.ddl_probe (x int)');
    await m.run(id, 'tabTx', 'rollback');
    const { results } = await m.run(id, 'tab1',
      "select count(*)::text from pg_class where relname = 'ddl_probe'");
    assert.strictEqual(results[0].rows[0][0], '1', 'the table survives the rollback next door');
    await m.ddl(id, 'drop table shop.ddl_probe');
  });

  await test('an empty statement is refused rather than sent', async () => {
    await assert.rejects(() => m.ddl(id, '   '), /No statement/i);
  });

  await test('the process list shows this connection and what it is doing', async () => {
    const slow = m.run(id, 'tabBusy', 'select pg_sleep(3)');
    await new Promise((r) => setTimeout(r, 600));
    const rows = await m.processList(id);
    assert.ok(rows.length >= 1, 'expected at least our own connection');
    assert.ok(rows.some((r) => r.is_self), 'one row should be us');
    const busy = rows.find((r) => /pg_sleep/.test(r.query || ''));
    assert.ok(busy, `the sleeping query should be listed: ${JSON.stringify(rows.map((r) => r.query))}`);
    assert.strictEqual(busy.state, 'active');
    assert.ok(busy.seconds >= 0);
    await m.cancel(id, 'tabBusy');
    await slow;
  });

  await test('a query can be cancelled from the process list', async () => {
    const slow = m.run(id, 'tabKill', 'select pg_sleep(20)');
    await new Promise((r) => setTimeout(r, 600));
    const rows = await m.processList(id);
    const target = rows.find((r) => /pg_sleep\(20\)/.test(r.query || ''));
    assert.ok(target, 'should have found it');
    assert.strictEqual(await m.killQuery(id, target.id), true);
    const { results } = await slow;
    assert.ok(results[0].error, 'the query should have stopped');
  });

  await test('a read-only connection will not kill anything', async () => {
    const ro = new Manager();
    const conn = await ro.open({ ...CFG, name: 'RO', readOnly: true });
    await assert.rejects(() => ro.killQuery(conn.id, 1), /read-only/i);
    await ro.closeAll();
  });

  console.log('\nsessions & introspection');

  await test('each tab gets its own backend session', async () => {
    await m.run(id, 'tabA', 'create temp table t_a (x int); insert into t_a values (1);');
    const a = await m.run(id, 'tabA', 'select count(*) from t_a');
    assert.strictEqual(a.results[0].rows[0][0], '1');
    const b = await m.run(id, 'tabB', 'select count(*) from t_a');
    assert.ok(b.results[0].error, 'other tab should not see the temp table');
  });

  await test('cancel stops a long-running query', async () => {
    const started = Date.now();
    const run = m.run(id, 'tabSlow', 'select pg_sleep(30)');
    await new Promise((r) => setTimeout(r, 600));
    await m.cancel(id, 'tabSlow');
    const { results } = await run;
    assert.ok(results[0].error, 'expected a cancellation error');
    assert.strictEqual(results[0].error.code, '57014');
    assert.ok(Date.now() - started < 10000, 'should return promptly');
  });

  await test('schema tree lists relations, columns and PK flags', async () => {
    const tree = await m.schemaTree(id);
    const shop = tree.schemas.find((s) => s.name === 'shop');
    assert.ok(shop, 'shop schema present');
    const customers = shop.relations.find((r) => r.name === 'customers');
    assert.strictEqual(customers.kind, 'r');
    assert.ok(customers.columns.find((c) => c.name === 'id').isPk);
    assert.ok(shop.relations.find((r) => r.name === 'order_totals').kind === 'v');
    assert.ok(!tree.schemas.some((s) => s.name === 'pg_catalog'), 'system schemas hidden');
  });

  await test('DDL round-trips for a table and a view', async () => {
    const ddl = await m.tableDdl(id, 'shop', 'customers');
    assert.match(ddl, /CREATE TABLE shop\.customers/);
    assert.match(ddl, /^ {2}email text NOT NULL,$/m);
    assert.match(ddl, /PRIMARY KEY/);
    // constraint-backed indexes must not be repeated as CREATE INDEX
    assert.ok(!/CREATE UNIQUE INDEX customers_pkey/.test(ddl), 'pkey index should not be duplicated');
    const vdef = await m.tableDdl(id, 'shop', 'order_totals');
    assert.match(vdef, /CREATE OR REPLACE VIEW/);
  });

  console.log('\ncomments and counts');

  await test('a column carries its comment from the schema, and one without has none', async () => {
    const tree = await m.schemaTree(id);
    const orders = tree.schemas.find((s) => s.name === 'shop').relations.find((r) => r.name === 'orders');
    assert.strictEqual(orders.comment, 'One row per checkout');
    assert.strictEqual(orders.columns.find((c) => c.name === 'status').comment,
      'pending, paid, shipped or refunded');
    assert.strictEqual(orders.columns.find((c) => c.name === 'id').comment, null,
      'no comment is null, not an empty string');
    // The join that fetches comments must not multiply or drop columns.
    assert.strictEqual(orders.columns.length, 5);
    assert.ok(orders.columns.find((c) => c.name === 'id').isPk, 'and the key is still the key');
  });

  await test('a table is counted exactly, by the server', async () => {
    const r = await m.countTable(id, 'shop', 'orders');
    assert.strictEqual(r.count, 8000);
    assert.ok(r.elapsedMs >= 0);
  });

  await test('a table whose name needs quoting is counted as itself', async () => {
    await m.ddl(id, 'drop table if exists shop."Order Items"');
    await m.ddl(id, 'create table shop."Order Items" (id int)');
    await m.ddl(id, 'insert into shop."Order Items" values (1), (2), (3)');
    try {
      assert.strictEqual((await m.countTable(id, 'shop', 'Order Items')).count, 3);
    } finally {
      await m.ddl(id, 'drop table shop."Order Items"');
    }
  });

  await test('an empty table counts as zero, not as nothing', async () => {
    await m.ddl(id, 'drop table if exists shop.tmp_empty');
    await m.ddl(id, 'create table shop.tmp_empty (id int)');
    try {
      assert.strictEqual((await m.countTable(id, 'shop', 'tmp_empty')).count, 0);
    } finally {
      await m.ddl(id, 'drop table shop.tmp_empty');
    }
  });

  await test('counting a table that is not there says so', async () => {
    await assert.rejects(() => m.countTable(id, 'shop', 'no_such_table'), /does not exist/);
  });

  console.log('\nstaged changes, copied as SQL');

  // The copied text has to do what Commit does, or it is a description of the
  // change rather than the change. Two identical tables: one committed through
  // the app, one given the copied SQL. They must end up the same.
  await test('running the copied SQL leaves the table exactly as Commit would', async () => {
    const { changesToSql } = require('../src/shared/changesql');
    const make = async (name) => {
      await m.ddl(id, `drop table if exists shop.${name}`);
      await m.ddl(id, `create table shop.${name} (
        id int primary key, label text, amount numeric(10,2), flag boolean, note text)`);
      await m.ddl(id, `insert into shop.${name} values
        (1, 'one', 1.50, true, null), (2, 'two', 2.50, false, 'keep'), (3, 'three', 3.50, true, 'gone')`);
    };
    await make('tmp_commit');
    await make('tmp_copied');

    const columns = [
      { name: 'id', kind: 'int' }, { name: 'label', kind: 'text' },
      { name: 'amount', kind: 'decimal' }, { name: 'flag', kind: 'bool' }, { name: 'note', kind: 'text' },
    ];
    const change = (table) => ({
      source: { schema: 'shop', table },
      columns,
      key: [0],
      updates: [
        { keyValues: ['1'], set: { 1: "it's \\ one", 2: '10.05', 4: 'now set' } },
        { keyValues: ['2'], set: { 3: 't', 4: null } },
      ],
      inserts: [{ values: { 0: '4', 1: 'four', 2: '0.00', 3: 'f' } }],
      deletes: [{ keyValues: ['3'] }],
    });

    try {
      await m.applyChanges(id, change('tmp_commit'));
      await m.ddl(id, changesToSql(change('tmp_copied')));

      const dump = async (name) => (await m.run(id, 'cs',
        `select id::text, label, amount::text, flag::text, note from shop.${name} order by id`)).results[0].rows;
      const committed = await dump('tmp_commit');
      const copied = await dump('tmp_copied');
      assert.deepStrictEqual(copied, committed);
      // And that the comparison is of something: the change really happened.
      assert.strictEqual(committed.length, 3);
      assert.deepStrictEqual(committed[0], ['1', "it's \\ one", '10.05', 'true', 'now set']);
      assert.deepStrictEqual(committed[1], ['2', 'two', '2.50', 'true', null]);
      assert.deepStrictEqual(committed[2], ['4', 'four', '0.00', 'false', null]);
    } finally {
      await m.ddl(id, 'drop table if exists shop.tmp_commit');
      await m.ddl(id, 'drop table if exists shop.tmp_copied');
    }
  });

  await m.close(id);
  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('harness error:', e); process.exit(1); });
