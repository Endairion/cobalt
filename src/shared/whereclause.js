'use strict';

/**
 * Validation for a hand-written filter expression.
 *
 * The expression goes into `where (...)` on a wrapper around the query, so the
 * one thing that must not happen is it ending the statement and starting
 * another. Writing SQL here is otherwise no different from writing it in the
 * editor — it is the same person and the same connection — so this checks the
 * shape rather than trying to judge intent.
 *
 * Rejected: semicolons, comments and dollar quoting outside string literals,
 * and unbalanced parentheses. All three are ways to escape the wrapper.
 */
function validateWhere(expr) {
  const text = String(expr == null ? '' : expr);
  if (!text.trim()) return { ok: true, empty: true };

  let depth = 0;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === "'") {                       // string literal, '' escapes a quote
      i++;
      let closed = false;
      while (i < n) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") { i += 2; continue; }
          i++; closed = true; break;
        }
        i++;
      }
      if (!closed) return { ok: false, error: 'Unclosed quote.' };
      continue;
    }

    if (ch === '"') {                       // quoted identifier
      i++;
      let closed = false;
      while (i < n) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { i += 2; continue; }
          i++; closed = true; break;
        }
        i++;
      }
      if (!closed) return { ok: false, error: 'Unclosed double quote.' };
      continue;
    }

    if (ch === '-' && next === '-') return { ok: false, error: 'A filter cannot contain a comment.' };
    if (ch === '/' && next === '*') return { ok: false, error: 'A filter cannot contain a comment.' };
    if (ch === ';') return { ok: false, error: 'A filter cannot contain a semicolon.' };
    if (ch === '$' && /^\$[A-Za-z_-￿]*\$/.test(text.slice(i, i + 40))) {
      return { ok: false, error: 'A filter cannot use dollar quoting.' };
    }

    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth < 0) return { ok: false, error: 'Unbalanced parentheses.' };
    }
    i++;
  }

  if (depth !== 0) return { ok: false, error: 'Unbalanced parentheses.' };
  return { ok: true, empty: false };
}

/** Join an existing expression with another condition. */
function andWith(expr, condition) {
  const a = String(expr || '').trim();
  const b = String(condition || '').trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} and ${b}`;
}

/**
 * A string literal. MySQL reads a backslash inside one as the start of an
 * escape, so `C:\new` would arrive with a newline in it; there the backslash
 * is doubled. Postgres takes it as written.
 */
const text = (v, mysql = false) => {
  const s = mysql ? String(v).replace(/\\/g, '\\\\') : String(v);
  return `'${s.replace(/'/g, "''")}'`;
};

/**
 * Quote a column for a filter, the way the rest of the filter bar does: bare
 * when the name is plainly an identifier, quoted when it is not. Bare names
 * keep a filter someone reads back looking like one they might have typed.
 */
function columnRef(name, engine = 'postgres') {
  const s = String(name);
  if (/^[a-z_][a-z0-9_]*$/.test(s)) return s;
  return String(engine).toLowerCase() === 'mysql'
    ? `\`${s.replace(/`/g, '``')}\``
    : `"${s.replace(/"/g, '""')}"`;
}

/**
 * One condition for the cell menu's filter verbs.
 *
 *   equals / differs   this value, or everything but
 *   null / notNull     the two questions `=` cannot ask
 *   contains           a fragment of the text, any case
 *
 * "Everything but this value" keeps the NULLs. `x <> 'a'` on its own drops
 * every row where x is NULL, because NULL is not unequal to anything — so
 * excluding one status from a list would silently also exclude every row with
 * no status, which is never what excluding one value meant.
 */
function conditionFor({ verb, column, value, engine = 'postgres' }) {
  const col = columnRef(column, engine);
  const mysql = String(engine).toLowerCase() === 'mysql';
  const isNull = value === null || value === undefined;

  switch (verb) {
    case 'null': return `${col} is null`;
    case 'notNull': return `${col} is not null`;
    case 'equals': return isNull ? `${col} is null` : `${col} = ${text(value, mysql)}`;
    case 'differs':
      return isNull ? `${col} is not null` : `(${col} <> ${text(value, mysql)} or ${col} is null)`;
    case 'contains': {
      // The fragment is matched as written, so the characters LIKE treats as
      // wildcards are escaped: looking for "50%" should find "50%", not
      // everything starting with 50.
      const needle = String(value == null ? '' : value).replace(/[\\%_]/g, (c) => `\\${c}`);
      return mysql
        ? `cast(${col} as char) like ${text(`%${needle}%`, true)}`
        : `${col}::text ilike ${text(`%${needle}%`)}`;
    }
    default: throw new Error(`Unknown filter verb "${verb}".`);
  }
}

module.exports = { validateWhere, andWith, conditionFor, columnRef };
