'use strict';
/* The saved query library: placeholders, naming, ordering, and the file on disk.
   Run: node test/saved.test.js */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  placeholders, fillPlaceholders, hasPlaceholders,
  suggestName, matchSaved, sortSaved, allTags, parseTags,
} = require('../src/shared/saved');
const { SavedQueries } = require('../src/main/saved');

let n = 0;
function check(name, fn) {
  n++;
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cobalt-saved-')), 'saved.json');

console.log('\nplaceholders');

check('a statement with none asks for nothing', () => {
  assert.deepStrictEqual(placeholders('select 1'), []);
  assert.strictEqual(hasPlaceholders('select 1'), false);
});

check('each name is listed once, in the order it first appears', () => {
  const found = placeholders('select * from o where a = {{b}} and c = {{a}} or d = {{b}}');
  assert.deepStrictEqual(found.map((p) => p.name), ['b', 'a']);
  assert.strictEqual(hasPlaceholders('{{b}}'), true);
});

check('a default is read off the token', () => {
  assert.deepStrictEqual(placeholders('limit {{limit=100}}'), [{ name: 'limit', fallback: '100' }]);
  assert.deepStrictEqual(placeholders('x {{a}}'), [{ name: 'a', fallback: '' }]);
});

check('a default may hold spaces, quotes and commas', () => {
  // Dates and lists are most of what a default is for, so the value runs to the
  // closing brace rather than stopping at the first space.
  const [p] = placeholders("where created_at > {{since='2026-01-01 00:00'}}");
  assert.strictEqual(p.fallback, "'2026-01-01 00:00'");
  const [q] = placeholders('in ({{ids=1, 2, 3}})');
  assert.strictEqual(q.fallback, '1, 2, 3');
});

check('spacing inside the braces does not change the name', () => {
  assert.deepStrictEqual(placeholders('{{  tenant  }}').map((p) => p.name), ['tenant']);
});

check('something that is not a name is left alone', () => {
  // A jsonb path or a templating leftover is not a placeholder, and treating it
  // as one would quietly rewrite the statement.
  assert.deepStrictEqual(placeholders('{{ }}'), []);
  assert.deepStrictEqual(placeholders('{{1}}'), []);
  assert.deepStrictEqual(placeholders('{}'), []);
});

console.log('\nfilling them in');

check('a value is substituted everywhere the name appears', () => {
  assert.strictEqual(
    fillPlaceholders('a = {{x}} and b = {{x}}', { x: '7' }),
    'a = 7 and b = 7'
  );
});

check('a name with no value falls back to its default', () => {
  assert.strictEqual(fillPlaceholders('limit {{limit=100}}', {}), 'limit 100');
  assert.strictEqual(fillPlaceholders('limit {{limit=100}}', { limit: '5' }), 'limit 5');
});

check('an empty answer takes the default rather than emptying the slot', () => {
  // The box opens with the default in it. Clearing it means "the usual", not
  // "nothing" - if it meant nothing, the statement would stop parsing.
  assert.strictEqual(fillPlaceholders('limit {{limit=100}}', { limit: '' }), 'limit 100');
});

check('a name with neither becomes empty rather than staying a token', () => {
  // Leaving {{x}} in place only hands the server something it cannot parse.
  // Empty is at least visible in the editor before it is run.
  assert.strictEqual(fillPlaceholders('where id = {{x}}', {}), 'where id = ');
});

check('the rest of the statement is untouched', () => {
  const sql = "select '{not a token}' from t where j->>'a' = {{v}}";
  assert.strictEqual(
    fillPlaceholders(sql, { v: "'x'" }),
    "select '{not a token}' from t where j->>'a' = 'x'"
  );
});

console.log('\nsuggesting a name');

check('it names the thing the query is about', () => {
  assert.strictEqual(suggestName('select * from shop.orders where id = 1'), 'Select from shop.orders');
  assert.strictEqual(suggestName('update users set a = 1'), 'Update users');
  assert.strictEqual(suggestName('delete from jobs where done'), 'Delete from jobs');
  assert.strictEqual(suggestName('insert into audit (a) values (1)'), 'Insert into audit');
});

check('a comment at the top is not the name', () => {
  assert.strictEqual(suggestName('-- stuck jobs\nselect * from jobs'), 'Select from jobs');
  assert.strictEqual(suggestName('/* a note */ select * from jobs'), 'Select from jobs');
});

check('a CTE is still a select', () => {
  assert.strictEqual(suggestName('with x as (select 1) select * from x'), 'Select from x');
});

check('something unrecognisable falls back to the text', () => {
  assert.strictEqual(suggestName('show tables'), 'show tables');
  assert.strictEqual(suggestName(''), '');
  assert.strictEqual(suggestName('   '), '');
});

console.log('\nsearching and ordering');

const rows = [
  { id: 'a', name: 'Stuck jobs', description: 'queue backlog', sql: 'select * from jobs', tags: ['ops'], uses: 9, lastUsedAt: '2026-01-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z' },
  { id: 'b', name: 'Audit trail', description: '', sql: 'select * from audit_logs', tags: ['ops', 'reporting'], uses: 1, lastUsedAt: '2026-06-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z' },
  { id: 'c', name: 'Monthly revenue', description: '', sql: 'select sum(total) from orders', tags: [], uses: 0, lastUsedAt: null, createdAt: '2026-09-01T00:00:00Z' },
];

check('an empty search matches everything', () => {
  assert.strictEqual(rows.filter((r) => matchSaved(r, '')).length, 3);
  assert.strictEqual(rows.filter((r) => matchSaved(r, '   ')).length, 3);
});

check('it searches the name, the note, the tags and the SQL', () => {
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'stuck')).map((r) => r.id), ['a']);
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'backlog')).map((r) => r.id), ['a']);
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'reporting')).map((r) => r.id), ['b']);
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'audit_logs')).map((r) => r.id), ['b']);
});

check('every term has to match, not just one', () => {
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'ops jobs')).map((r) => r.id), ['a']);
  assert.deepStrictEqual(rows.filter((r) => matchSaved(r, 'ops nothing')).map((r) => r.id), []);
});

check('by name, by last used, by most used', () => {
  assert.deepStrictEqual(sortSaved(rows, 'name').map((r) => r.id), ['b', 'c', 'a']);
  assert.deepStrictEqual(sortSaved(rows, 'recent').map((r) => r.id), ['b', 'a', 'c']);
  assert.deepStrictEqual(sortSaved(rows, 'used').map((r) => r.id), ['a', 'b', 'c']);
});

check('a query that has never been used is not "recently used"', () => {
  // `c` was created most recently of the three and has never been run. Putting
  // it above one used last week would make the ordering say something untrue.
  const order = sortSaved(rows, 'recent').map((r) => r.id);
  assert.strictEqual(order[order.length - 1], 'c', 'the never-used one is last');
});

check('among the never-used, the newest comes first', () => {
  const fresh = [
    { id: 'old', name: 'Old', sql: 's', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'new', name: 'New', sql: 's', createdAt: '2026-12-01T00:00:00Z' },
  ];
  assert.deepStrictEqual(sortSaved(fresh, 'recent').map((r) => r.id), ['new', 'old']);
});

check('sorting does not disturb the list it was given', () => {
  const before = rows.map((r) => r.id);
  sortSaved(rows, 'used');
  assert.deepStrictEqual(rows.map((r) => r.id), before);
});

check('tags are collected once each, alphabetically', () => {
  assert.deepStrictEqual(allTags(rows), ['ops', 'reporting']);
});

check('tags are read off a comma-separated line', () => {
  assert.deepStrictEqual(parseTags('ops, reporting'), ['ops', 'reporting']);
  assert.deepStrictEqual(parseTags(' ops ,, ops , slow queries '), ['ops', 'slow queries']);
  assert.deepStrictEqual(parseTags(''), []);
});

console.log('\nthe file on disk');

check('a library that has never been written reads as empty', () => {
  const lib = new SavedQueries(tmp());
  assert.deepStrictEqual(lib.all(), []);
  assert.deepStrictEqual(lib.stats(), { count: 0, bytes: 0 });
});

check('a saved query comes back', () => {
  const lib = new SavedQueries(tmp());
  const rec = lib.put({ name: 'Stuck jobs', sql: 'select * from jobs', tags: ['ops'] });
  assert.strictEqual(rec.name, 'Stuck jobs');
  assert.strictEqual(rec.uses, 0);
  assert.ok(rec.id, 'it has an id');
  assert.deepStrictEqual(lib.all().map((r) => r.name), ['Stuck jobs']);
  assert.strictEqual(lib.stats().count, 1);
});

check('two saved in the same millisecond get different ids', () => {
  const lib = new SavedQueries(tmp());
  const a = lib.put({ name: 'A', sql: 'select 1' });
  const b = lib.put({ name: 'B', sql: 'select 2' });
  assert.notStrictEqual(a.id, b.id);
  assert.strictEqual(lib.all().length, 2);
});

check('a statement with nothing in it is not saved', () => {
  const lib = new SavedQueries(tmp());
  assert.strictEqual(lib.put({ name: 'Empty', sql: '   ' }), null);
  assert.strictEqual(lib.all().length, 0);
});

check('an unnamed query still has a name', () => {
  const lib = new SavedQueries(tmp());
  assert.strictEqual(lib.put({ sql: 'select 1' }).name, 'Untitled');
});

check('editing replaces in place and keeps the history', () => {
  const lib = new SavedQueries(tmp());
  const a = lib.put({ name: 'A', sql: 'select 1' });
  lib.put({ name: 'B', sql: 'select 2' });
  lib.used(a.id);

  const edited = lib.put({ id: a.id, name: 'A2', sql: 'select 3' });
  assert.strictEqual(edited.id, a.id, 'same record');
  assert.strictEqual(edited.uses, 1, 'the usage count survives an edit');
  assert.strictEqual(edited.createdAt, a.createdAt, 'and so does when it was saved');
  assert.ok(edited.updatedAt >= a.updatedAt, 'but it is marked as edited');
  assert.deepStrictEqual(lib.all().map((r) => r.name), ['A2', 'B'], 'and it stays where it was');
});

check('using one bumps the count and the date', () => {
  const lib = new SavedQueries(tmp());
  const a = lib.put({ name: 'A', sql: 'select 1' });
  assert.strictEqual(a.lastUsedAt, null);
  const used = lib.used(a.id);
  assert.strictEqual(used.uses, 1);
  assert.ok(used.lastUsedAt, 'and records when');
  assert.strictEqual(lib.used(a.id).uses, 2);
  assert.strictEqual(lib.used('nope'), null, 'an id that is not there is not an error');
});

check('deleting takes one and leaves the rest', () => {
  const lib = new SavedQueries(tmp());
  const a = lib.put({ name: 'A', sql: 'select 1' });
  lib.put({ name: 'B', sql: 'select 2' });
  assert.strictEqual(lib.remove(a.id), true);
  assert.deepStrictEqual(lib.all().map((r) => r.name), ['B']);
  assert.strictEqual(lib.remove(a.id), false, 'and says so when there was nothing to take');
});

check('a file that is not JSON reads as empty rather than throwing', () => {
  // The whole library behind a syntax error would be worse than losing it: the
  // app would not start. An empty read leaves the file there to be fixed.
  const file = tmp();
  fs.writeFileSync(file, '{ not json', 'utf8');
  assert.deepStrictEqual(new SavedQueries(file).all(), []);
});

check('a byte order mark does not eat the library', () => {
  const file = tmp();
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ queries: [{ id: 'x', name: 'A', sql: 'select 1' }] }), 'utf8');
  assert.deepStrictEqual(new SavedQueries(file).all().map((r) => r.name), ['A']);
});

check('a bare array is read too, for a file written by hand', () => {
  const file = tmp();
  fs.writeFileSync(file, JSON.stringify([{ id: 'x', name: 'A', sql: 'select 1' }]), 'utf8');
  assert.deepStrictEqual(new SavedQueries(file).all().map((r) => r.name), ['A']);
});

check('a row with no statement is not a saved query', () => {
  const file = tmp();
  fs.writeFileSync(file, JSON.stringify({ queries: [{ id: 'x', name: 'A' }, { id: 'y', name: 'B', sql: 'select 1' }] }), 'utf8');
  assert.deepStrictEqual(new SavedQueries(file).all().map((r) => r.name), ['B']);
});

check('the file is readable, and survives a reopen', () => {
  const file = tmp();
  const lib = new SavedQueries(file);
  lib.put({ name: 'A', sql: 'select 1', tags: ['ops'] });
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(Array.isArray(onDisk.queries), 'it is a plain document a person can open');
  assert.deepStrictEqual(new SavedQueries(file).all().map((r) => r.name), ['A']);
});

console.log(`\n${process.exitCode ? 'failures above' : `all ${n} checks passed`}\n`);
