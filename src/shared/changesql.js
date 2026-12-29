'use strict';

/**
 * The staged grid changes, written out as the SQL that would make them.
 *
 * Committing runs these as parameterised statements inside a transaction (see
 * applyChanges in src/main/db.js). This is the same change set as text: the
 * thing to paste into a migration, a change request, or a message that says
 * "this is what I am about to do to production — look right to you?".
 *
 * It mirrors applyChanges on purpose — deletes, then updates, then inserts,
 * each row addressed by its whole key — so that what is copied is what Commit
 * would have run, not an approximation of it.
 */

const { quoterFor } = require('./ddl.js');
const { sqlLiteral } = require('./exporters.js');

function changesToSql(change, { engine = 'postgres', transaction = true } = {}) {
  if (!change) return '';
  const q = quoterFor(engine);
  const { source, columns, key } = change;
  const rel = source && source.schema ? `${q(source.schema)}.${q(source.table)}` : q(source.table);
  const nameOf = (idx) => q(columns[idx].sourceColumn || columns[idx].name);

  // A key value can be NULL, and `= NULL` matches nothing, so it has to be
  // spelled IS NULL here — the parameterised form uses a null-safe comparison
  // for the same reason.
  const where = (keyValues) => key
    .map((col, i) => (keyValues[i] === null || keyValues[i] === undefined
      ? `${nameOf(col)} IS NULL`
      : `${nameOf(col)} = ${sqlLiteral(keyValues[i], columns[col])}`))
    .join(' AND ');

  const out = [];

  for (const del of change.deletes || []) {
    out.push(`DELETE FROM ${rel} WHERE ${where(del.keyValues)};`);
  }

  for (const up of change.updates || []) {
    const entries = Object.entries(up.set);
    if (!entries.length) continue;
    const sets = entries.map(([idx, v]) => `${nameOf(idx)} = ${sqlLiteral(v, columns[idx])}`);
    out.push(`UPDATE ${rel} SET ${sets.join(', ')} WHERE ${where(up.keyValues)};`);
  }

  for (const ins of change.inserts || []) {
    const entries = Object.entries(ins.values);
    if (!entries.length) {
      // A row with nothing typed into it: every column takes its default.
      out.push(String(engine).toLowerCase() === 'mysql'
        ? `INSERT INTO ${rel} () VALUES ();`
        : `INSERT INTO ${rel} DEFAULT VALUES;`);
      continue;
    }
    const cols = entries.map(([idx]) => nameOf(idx));
    const vals = entries.map(([idx, v]) => sqlLiteral(v, columns[idx]));
    out.push(`INSERT INTO ${rel} (${cols.join(', ')}) VALUES (${vals.join(', ')});`);
  }

  if (!out.length) return '';
  // Commit runs the batch as one transaction, so the copy says so too: pasted
  // somewhere else, half of it applying would not be the same change.
  return transaction && out.length > 1
    ? `BEGIN;\n${out.join('\n')}\nCOMMIT;`
    : out.join('\n');
}

module.exports = { changesToSql };
