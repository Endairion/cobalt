'use strict';

/**
 * Finding the name under the pointer, and the table it means.
 *
 * Ctrl+click on a table name in the editor opens that table, the way
 * Ctrl+click on a function in a code editor goes to it. That takes two
 * questions answered here without a database: what is the whole dotted name
 * around this position, and which relation in the loaded schema is it.
 */

const WORD = /[A-Za-z0-9_$\u0080-\uFFFF]/;

/** One part of a dotted name ending at or containing `pos`, scanning one way. */
function partAt(text, pos) {
  // Inside or beside a quoted part: find the quotes that enclose the position.
  for (const quote of ['"', '`']) {
    let open = -1;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== quote) continue;
      if (open === -1) { open = i; continue; }
      if (text[i + 1] === quote) { i++; continue; }      // a doubled quote is the character itself
      if (pos >= open && pos <= i + 1) {
        return { from: open, to: i + 1, name: text.slice(open + 1, i).split(quote + quote).join(quote) };
      }
      open = -1;
      if (i > pos) break;
    }
  }
  let from = pos;
  let to = pos;
  while (from > 0 && WORD.test(text[from - 1])) from--;
  while (to < text.length && WORD.test(text[to])) to++;
  if (from === to) return null;
  return { from, to, name: text.slice(from, to) };
}

/**
 * The dotted name at `pos`: { parts: ['shop', 'orders'], from, to }, or null.
 *
 * A name is taken whole, so clicking either half of `shop.orders` gives both.
 * Positions inside a string literal or a comment give nothing — `'orders'` in
 * a WHERE clause is a value that happens to be spelled like a table.
 */
function identifierAt(text, pos) {
  const src = String(text || '');
  const at = Math.max(0, Math.min(Number(pos) || 0, src.length));
  if (insideLiteralOrComment(src, at)) return null;

  const first = partAt(src, at);
  if (!first) return null;
  const parts = [first];

  // Grow leftwards across dots, then rightwards.
  for (;;) {
    const head = parts[0];
    if (src[head.from - 1] !== '.') break;
    const prev = partAt(src, head.from - 1);
    if (!prev || prev.to !== head.from - 1) break;
    parts.unshift(prev);
  }
  for (;;) {
    const tail = parts[parts.length - 1];
    if (src[tail.to] !== '.') break;
    const next = partAt(src, tail.to + 1);
    if (!next || next.from !== tail.to + 1) break;
    parts.push(next);
  }

  return {
    parts: parts.map((p) => p.name),
    from: parts[0].from,
    to: parts[parts.length - 1].to,
    // Which part the position itself was in, so `orders.id` clicked on `id`
    // can be told from the same text clicked on `orders`.
    index: parts.indexOf(first),
  };
}

/** True when `pos` falls in a '…' string, a -- comment or a block comment. */
function insideLiteralOrComment(src, pos) {
  let i = 0;
  while (i < pos) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "'") {
      i++;
      for (;;) {
        if (i >= src.length) return true;
        if (src[i] === "'") {
          if (src[i + 1] === "'") { i += 2; continue; }
          i++; break;
        }
        i++;
      }
      if (i > pos) return true;
      continue;
    }
    if (ch === '-' && next === '-') {
      const end = src.indexOf('\n', i);
      if (end === -1 || end >= pos) return true;
      i = end + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1 || end + 2 > pos) return true;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === '`') {            // quoted identifier: skip it whole
      const close = src.indexOf(ch, i + 1);
      if (close === -1) return false;
      i = close + 1;
      continue;
    }
    i++;
  }
  return false;
}

/**
 * Which relation a dotted name means, in a loaded schema tree.
 *
 * `schema.table` is looked up as written. A bare name is tried in the default
 * schema first and then anywhere it is unambiguous: a table that exists in
 * exactly one schema is that table. `table.column` and `schema.table.column`
 * resolve to the table, since that is the thing there is to open.
 *
 * Matching is exact first and then without regard to case, which is how an
 * unquoted name behaves on the server.
 */
function resolveRelation(tree, parts, { defaultSchema = 'public' } = {}) {
  if (!tree || !Array.isArray(tree.schemas) || !parts || !parts.length) return null;
  const same = (a, b) => a === b;
  const loose = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  const lookup = (schemaName, relName) => {
    for (const eq of [same, loose]) {
      for (const sch of tree.schemas) {
        if (schemaName != null && !eq(sch.name, schemaName)) continue;
        const rel = (sch.relations || []).find((r) => eq(r.name, relName));
        if (rel && schemaName != null) return { schema: sch.name, name: rel.name, kind: rel.kind };
      }
    }
    return null;
  };

  const bare = (relName) => {
    for (const eq of [same, loose]) {
      const hits = [];
      for (const sch of tree.schemas) {
        const rel = (sch.relations || []).find((r) => eq(r.name, relName));
        if (rel) hits.push({ schema: sch.name, name: rel.name, kind: rel.kind });
      }
      const preferred = hits.find((h) => h.schema === defaultSchema);
      if (preferred) return preferred;
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) return null;          // ambiguous: do not guess
    }
    return null;
  };

  if (parts.length >= 3) return lookup(parts[0], parts[1]);
  if (parts.length === 2) return lookup(parts[0], parts[1]) || bare(parts[0]);
  return bare(parts[0]);
}

module.exports = { identifierAt, resolveRelation };
