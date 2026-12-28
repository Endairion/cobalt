'use strict';

/**
 * The statement that takes a whole table with it.
 *
 * `delete from orders` is a valid, ordinary-looking statement that empties a
 * table, and the only thing between it and `delete from orders where id = 1`
 * is a clause you meant to type. Nothing warns you, the row count comes back,
 * and the damage is already done.
 *
 * So before anything runs, every statement is looked at for an UPDATE or
 * DELETE with no WHERE of its own, and for TRUNCATE, which never has one.
 *
 * "Of its own" is the whole difficulty, and why this tokenizes rather than
 * reaching for a regular expression:
 *
 *   update t set x = (select y from z where q)   -- that WHERE is not yours
 *   delete from t -- where id = 1                -- nor is that one
 *   delete from t where note = 'where'           -- that one is
 *
 * Depth is counted so a WHERE inside brackets does not count as the
 * statement's, and the tokenizer hands back strings and comments whole, so a
 * clause mentioned in either is never mistaken for a real one.
 */

const { tokenize, significant } = require('./sqlformat');

const VERBS = new Set(['update', 'delete', 'truncate']);

/** Only a bare word can be a keyword: "delete" in quotes is a column name. */
const word = (t) => (t && t.kind === 'word' ? t.text.toLowerCase() : null);

const code = (sql) => significant(tokenize(String(sql == null ? '' : sql)))
  .filter((t) => t.kind !== 'lineComment' && t.kind !== 'blockComment');

/**
 * A table name starting at `i`: `orders`, `public.orders`, `"My Table"`.
 * Returns { name, next }.
 */
function readName(toks, i) {
  const parts = [];
  let j = i;
  for (;;) {
    const t = toks[j];
    if (!t || (t.kind !== 'word' && t.kind !== 'ident')) break;
    parts.push(t.text);
    j += 1;
    const dot = toks[j];
    if (dot && dot.kind === 'punct' && dot.text === '.') { parts.push('.'); j += 1; } else break;
  }
  return { name: parts.join(''), next: j };
}

/**
 * Returns null when the statement is not one of these, or is bounded by a
 * WHERE or a LIMIT of its own. Otherwise { verb, table }.
 */
function unguardedWrite(sql) {
  const toks = code(sql);
  if (!toks.length) return null;

  // EXPLAIN on its own only plans the statement; EXPLAIN ANALYZE runs it.
  let start = 0;
  if (word(toks[0]) === 'explain') {
    let analyzed = false;
    let k = 1;
    for (; k < toks.length; k++) {
      const w = word(toks[k]);
      if (w === 'analyze') { analyzed = true; continue; }
      if (w && VERBS.has(w)) break;
      // Skip the option list of `explain (analyze, buffers) ...`.
      if (toks[k].kind === 'punct' && toks[k].text === '(') {
        let depth = 1;
        while (++k < toks.length && depth) {
          if (toks[k].kind !== 'punct') { if (word(toks[k]) === 'analyze') analyzed = true; continue; }
          if (toks[k].text === '(') depth += 1;
          else if (toks[k].text === ')') depth -= 1;
        }
      }
    }
    if (!analyzed) return null;
    start = 1;
  }

  let depth = 0;
  let verb = null;
  let verbAt = -1;
  for (let i = start; i < toks.length; i++) {
    const t = toks[i];
    if (t.kind === 'punct') {
      if (t.text === '(') depth += 1;
      else if (t.text === ')') depth -= 1;
      continue;
    }
    if (depth !== 0) continue;           // inside brackets is somebody else's
    const w = word(t);
    if (!verb && w && VERBS.has(w)) { verb = w; verbAt = i; continue; }
    if (!verb) continue;
    // A WHERE or a LIMIT at this level bounds the statement.
    if (w === 'where' || w === 'limit') return null;
  }
  if (!verb) return null;

  // Which table it is about. MySQL writes `delete t1 from t1 join t2`, so the
  // name after FROM wins when there is one.
  let table = '';
  let i = verbAt + 1;
  if (verb === 'truncate' && word(toks[i]) === 'table') i += 1;
  if (verb === 'update' && word(toks[i]) === 'only') i += 1;
  if (verb === 'delete') {
    let j = i;
    while (j < toks.length && word(toks[j]) !== 'from') j += 1;
    if (j < toks.length) i = j + 1;
  }
  if (word(toks[i]) === 'only') i += 1;
  table = readName(toks, i).name;

  return { verb, table };
}

/** Every statement in a script that would take a table with it. */
function unguardedWrites(statements) {
  const out = [];
  for (const s of statements) {
    const found = unguardedWrite(s);
    if (found) out.push(found);
  }
  return out;
}

const VERB_LABEL = {
  update: 'UPDATE',
  delete: 'DELETE',
  truncate: 'TRUNCATE',
};

/** What to call it, in the question. */
const describe = (found) => `${VERB_LABEL[found.verb]}${found.table ? ` ${found.table}` : ''}`;

module.exports = { unguardedWrite, unguardedWrites, describe, VERB_LABEL };
