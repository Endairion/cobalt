'use strict';
/* The hand-written filter expression: what it accepts, what it refuses, and
   that it cannot escape the wrapper. Run: node test/where.test.js */

const assert = require('assert');
const { validateWhere, andWith, conditionFor, columnRef } = require('../src/shared/whereclause');
const { buildPagedQuery, Manager } = require('../src/main/db');

const CFG = { host: 'localhost', port: 15432, database: 'cobalt', user: 'cobalt', password: 'cobalt' };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

(async () => {
  console.log('\naccepted');

  await test('ordinary conditions pass', () => {
    for (const expr of [
      "balance > 500",
      "email ilike '%user1%' and is_active",
      "full_name is null or balance between 10 and 20",
      "id in (1, 2, 3)",
      "signed_up > now() - interval '7 days'",
      "prefs->>'tier' = 'gold'",
      `"weird Name" = 'x'`,
      "lower(email) like 'a%'",
      "(a = 1 and b = 2) or (c = 3)",
    ]) {
      const v = validateWhere(expr);
      assert.ok(v.ok, `${expr} -> ${v.error}`);
    }
  });

  await test('an empty expression is fine and means no filter', () => {
    assert.deepStrictEqual(validateWhere(''), { ok: true, empty: true });
    assert.deepStrictEqual(validateWhere('   '), { ok: true, empty: true });
  });

  await test('quotes containing awkward characters are respected', () => {
    assert.ok(validateWhere("note = 'a; b -- c'").ok, 'a semicolon inside a string is data');
    assert.ok(validateWhere("note = 'it''s fine'").ok, 'doubled quotes escape');
    assert.ok(validateWhere(`"col;name" = 1`).ok, 'and inside a quoted identifier');
  });

  console.log('\nrefused');

  await test('a second statement cannot be smuggled in', () => {
    assert.match(validateWhere('1=1; drop table t').error, /semicolon/i);
    assert.match(validateWhere("a = 1); delete from t; --").error, /parenthes|semicolon/i);
  });

  await test('comments cannot close the wrapper early', () => {
    assert.match(validateWhere('a = 1 -- rest').error, /comment/i);
    assert.match(validateWhere('a = 1 /* rest */').error, /comment/i);
  });

  await test('parentheses must balance', () => {
    assert.match(validateWhere('(a = 1').error, /parenthes/i);
    assert.match(validateWhere('a = 1)').error, /parenthes/i);
    assert.match(validateWhere('a = 1) or (1=1').error, /parenthes/i);
  });

  await test('unclosed quotes are caught rather than swallowing the rest', () => {
    assert.match(validateWhere("a = 'oops").error, /unclosed/i);
    assert.match(validateWhere('a = "oops').error, /unclosed/i);
  });

  await test('dollar quoting is refused', () => {
    assert.match(validateWhere('a = $$x$$').error, /dollar/i);
    assert.match(validateWhere('a = $tag$x$tag$').error, /dollar/i);
  });

  console.log('\nbuilding');

  await test('the expression is wrapped in its own parentheses', () => {
    const { text } = buildPagedQuery('select * from t', { where: 'a = 1 or b = 2', limit: 10 });
    assert.match(text, /where \(a = 1 or b = 2\)/);
  });

  await test('it composes with structured filters', () => {
    const { text, values } = buildPagedQuery('select * from t', {
      filters: [{ name: 'email', op: 'ilike', value: '%x%' }],
      where: 'balance > 100',
      limit: 10,
    });
    assert.match(text, /"email"::text ilike \$1/);
    assert.match(text, /and \(balance > 100\)/);
    assert.deepStrictEqual(values, ['%x%']);
  });

  await test('a refused expression throws rather than building', () => {
    assert.throws(() => buildPagedQuery('select * from t', { where: 'a = 1; drop table t' }), /semicolon/i);
  });

  await test('andWith joins conditions', () => {
    assert.strictEqual(andWith('', 'a = 1'), 'a = 1');
    assert.strictEqual(andWith('a = 1', ''), 'a = 1');
    assert.strictEqual(andWith('a = 1', 'b = 2'), 'a = 1 and b = 2');
  });

  console.log('\nagainst a live server');

  const m = new Manager();
  const { id } = await m.open(CFG);

  await test('filters across columns without naming them all', async () => {
    const r = await m.runPaged(id, 'w1', 'select * from shop.customers', {
      limit: 500,
      where: "balance > 500 and full_name is not null and email like '%1%'",
    });
    const rows = r.results[0].rows;
    const cols = r.results[0].columns.map((c) => c.name);
    assert.ok(rows.length > 0, 'some rows matched');
    const bal = cols.indexOf('balance');
    const name = cols.indexOf('full_name');
    assert.ok(rows.every((x) => Number(x[bal]) > 500 && x[name] !== null));
  });

  await test('an expression referencing a column works whatever its position', async () => {
    // The point of the change: no need to reach the column to filter on it.
    const r = await m.runPaged(id, 'w1', 'select * from shop.customers', {
      limit: 10, where: "notes is not null",
    });
    const cols = r.results[0].columns.map((c) => c.name);
    const notes = cols.indexOf('notes');
    assert.ok(notes > 3, 'notes is well to the right');
    assert.ok(r.results[0].rows.every((x) => x[notes] !== null));
  });

  await test('a filtered result is still editable', async () => {
    const r = await m.runPaged(id, 'w1', 'select * from shop.customers',
      { limit: 10, where: 'balance > 100' });
    assert.strictEqual(r.results[0].editable, true, r.results[0].notEditableReason || '');
  });

  await test('a bad expression comes back as a query error', async () => {
    const r = await m.runPaged(id, 'w1', 'select * from shop.customers',
      { limit: 10, where: 'no_such_column = 1' });
    assert.ok(r.results[0].error);
    assert.strictEqual(r.results[0].error.code, '42703');
  });

  await test('counting honours the expression', async () => {
    const where = 'balance > 500';
    const { count } = await m.countRows(id, 'w1', 'select * from shop.customers', [], where);
    const check = await m.run(id, 'w1', 'select count(*) from shop.customers where balance > 500');
    assert.strictEqual(count, Number(check.results[0].rows[0][0]));
  });

  await test('filtering by expression writes nothing', async () => {
    const fp = async () => (await m.run(id, 'w1',
      "select md5(string_agg(c::text, '|' order by id)) from shop.customers c")).results[0].rows[0][0];
    const before = await fp();
    await m.runPaged(id, 'w1', 'select * from shop.customers', { limit: 50, where: "email like '%2%'" });
    assert.strictEqual(await fp(), before);
  });

  console.log('\nthe cell menu\'s filter verbs');

  await test('a plain column name is left bare, an awkward one is quoted for its engine', () => {
    assert.strictEqual(columnRef('status'), 'status');
    assert.strictEqual(columnRef('Order Id'), '"Order Id"');
    assert.strictEqual(columnRef('Order Id', 'mysql'), '`Order Id`');
    assert.strictEqual(columnRef('we"ird'), '"we""ird"');
    assert.strictEqual(columnRef('select'), 'select', 'bare, as the filter bar has always written it');
  });

  await test('each verb reads the way someone would have typed it', () => {
    const c = (verb, value, engine) => conditionFor({ verb, column: 'status', value, engine });
    assert.strictEqual(c('equals', 'paid'), "status = 'paid'");
    assert.strictEqual(c('differs', 'paid'), "(status <> 'paid' or status is null)");
    assert.strictEqual(c('null'), 'status is null');
    assert.strictEqual(c('notNull'), 'status is not null');
    assert.strictEqual(c('contains', 'ai'), "status::text ilike '%ai%'");
    assert.strictEqual(c('contains', 'ai', 'mysql'), "cast(status as char) like '%ai%'");
    assert.throws(() => c('nonsense', 'x'), /Unknown filter verb/);
  });

  await test('a NULL value turns equals and differs into the questions = cannot ask', () => {
    assert.strictEqual(conditionFor({ verb: 'equals', column: 'status', value: null }), 'status is null');
    assert.strictEqual(conditionFor({ verb: 'differs', column: 'status', value: null }), 'status is not null');
  });

  await test('every verb produces something the filter bar accepts', () => {
    for (const verb of ['equals', 'differs', 'null', 'notNull', 'contains']) {
      for (const value of ['plain', "it's", 'a;b', 'x -- y', '/* z */', '$$q$$', '50%', 'a_b', 'back\\slash', '(', null]) {
        const cond = conditionFor({ verb, column: 'status', value });
        assert.ok(validateWhere(cond).ok, `${verb} of ${JSON.stringify(value)} -> ${cond}`);
      }
    }
  });

  // And against a real server, because the point of these is what they match.
  await m.ddl(id, 'drop table if exists shop.tmp_verbs');
  await m.ddl(id, 'create table shop.tmp_verbs (id int primary key, status text)');
  await m.ddl(id, `insert into shop.tmp_verbs values
    (1, 'paid'), (2, 'pending'), (3, null), (4, '50%'), (5, '50 percent'),
    (6, 'a_b'), (7, 'axb'), (8, 'it''s'), (9, 'C:\\new'), (10, 'PAID IN FULL')`);
  const ids = async (verb, value) => {
    const where = conditionFor({ verb, column: 'status', value });
    const r = await m.runPaged(id, 'w1', 'select * from shop.tmp_verbs order by id', { limit: 50, where });
    const res = r.results[0];
    if (res.error) throw new Error(`${where}: ${res.error.message}`);
    return res.rows.map((x) => Number(x[0]));
  };

  await test('equals finds the one value', async () => {
    assert.deepStrictEqual(await ids('equals', 'paid'), [1]);
    assert.deepStrictEqual(await ids('equals', "it's"), [8], 'with a quote in it');
    assert.deepStrictEqual(await ids('equals', 'C:\\new'), [9], 'and a backslash');
  });

  await test('excluding a value keeps the rows that have no value at all', async () => {
    // The bare `status <> 'paid'` drops row 3, because NULL is not unequal to
    // anything. Excluding one status must not also exclude "no status".
    const got = await ids('differs', 'paid');
    assert.ok(got.includes(3), 'the NULL row is still there');
    assert.ok(!got.includes(1), 'and the excluded one is not');
    assert.strictEqual(got.length, 9);
  });

  await test('is null and is not null split the table between them', async () => {
    assert.deepStrictEqual(await ids('null'), [3]);
    assert.strictEqual((await ids('notNull')).length, 9);
  });

  await test('contains ignores case', async () => {
    assert.deepStrictEqual(await ids('contains', 'paid'), [1, 10]);
  });

  await test('contains matches % and _ as the characters they are', async () => {
    // Unescaped, "50%" would be "starts with 50" and match both rows, and
    // "a_b" would match "axb" too.
    assert.deepStrictEqual(await ids('contains', '50%'), [4]);
    assert.deepStrictEqual(await ids('contains', 'a_b'), [6]);
    assert.deepStrictEqual(await ids('contains', '\\'), [9], 'and a backslash is a backslash');
  });

  await m.ddl(id, 'drop table shop.tmp_verbs');

  await m.close(id);
  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('harness error:', e); process.exit(1); });
