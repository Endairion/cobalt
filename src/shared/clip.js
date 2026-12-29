'use strict';

/**
 * Things the grid puts on the clipboard that are more than one cell's text.
 *
 * The exporters already know how to write a result as INSERTs, JSON and
 * Markdown; until now they only wrote to a file, through a save dialog, which
 * is three steps too many for "move this row to the other environment" or
 * "paste this into the ticket". This is the same text, without the file.
 */

const { render, sqlLiteral, kindOf } = require('./exporters.js');

/** The formats offered in the menu, in the order they are offered. */
const ROW_FORMATS = [
  { id: 'sql', label: 'INSERT statements' },
  { id: 'json', label: 'JSON' },
  { id: 'markdown', label: 'Markdown table' },
  { id: 'tsv', label: 'Tab-separated, with headers' },
];

/**
 * Rows as text in one of the formats above.
 *
 * `source` is the table the result came from, when it came from exactly one.
 * Without it an INSERT has nowhere to go, so it is written against a name that
 * says as much rather than a guess that might be a real table.
 */
function rowsAs(format, columns, rows, { engine = 'postgres', source = null } = {}) {
  return render(format, columns, rows, {
    engine,
    schema: source ? source.schema : '',
    table: source ? source.table : 'table_name',
  }).replace(/\n+$/, '');
}

/**
 * One column's values as the right-hand side of IN.
 *
 * NULLs are left out: `x in (1, NULL)` never matches the NULL, so including it
 * would look like it does something. Duplicates are left out too, since the
 * usual source is a foreign-key column and a list of ids is a set. Both are
 * counted, so the caller can say what was dropped rather than leaving it to be
 * discovered.
 */
function inList(values, column = {}) {
  const kind = kindOf(column);
  const seen = new Set();
  const out = [];
  let nulls = 0;
  for (const v of values) {
    if (v === null || v === undefined) { nulls++; continue; }
    const key = String(v);
    if (seen.has(key)) continue;
    seen.add(key);
    // A number is written bare when its text is plainly a number. sqlLiteral
    // quotes decimals so an INSERT keeps their scale; in a comparison the
    // quotes buy nothing and make the list harder to read.
    if ((kind === 'decimal' || kind === 'float') && /^-?\d+(\.\d+)?$/.test(key)) out.push(key);
    else out.push(sqlLiteral(v, column));
  }
  return {
    text: `(${out.join(', ')})`,
    count: out.length,
    nulls,
    duplicates: values.length - nulls - out.length,
  };
}

module.exports = { ROW_FORMATS, rowsAs, inList };
