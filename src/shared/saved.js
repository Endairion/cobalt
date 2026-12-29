'use strict';

/**
 * Saved queries: the parts that are pure text handling.
 *
 * A saved query is a name, a statement, and some optional notes. The one idea
 * here that is not just storage is the placeholder: `{{tenant}}` in the text
 * means "ask me for this when you use it", so a statement that differs only by
 * an id or a date range is saved once rather than once per value.
 *
 *   select * from orders where tenant_id = {{tenant}} limit {{limit=100}}
 *
 * `=100` is a default, offered in the box so the common case is Enter.
 */

// A name, then optionally `=` and a default. The default runs to the closing
// brace, so it may contain spaces, quotes and commas — dates and lists are the
// whole point of having one.
const TOKEN = /\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*(?:=([^}]*))?\}\}/g;

/** The placeholders in a statement, in the order they first appear. */
function placeholders(sql) {
  const out = [];
  const seen = new Set();
  for (const m of String(sql || '').matchAll(TOKEN)) {
    const name = m[1];
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, fallback: m[2] == null ? '' : m[2].trim() });
  }
  return out;
}

/**
 * Substitute values into the placeholders.
 *
 * A name with no value falls back to its default, and a name with neither
 * becomes empty — leaving `{{tenant}}` in place would only hand the server
 * something it cannot parse, and an empty slot is at least visible in the
 * editor before it is run.
 */
function fillPlaceholders(sql, values = {}) {
  return String(sql || '').replace(TOKEN, (_all, name, fallback) => {
    const given = values[name];
    if (given != null && given !== '') return String(given);
    return fallback == null ? '' : String(fallback).trim();
  });
}

/** True when the statement has anything to ask about. */
const hasPlaceholders = (sql) => placeholders(sql).length > 0;

const VERBS = {
  select: 'Select from', insert: 'Insert into', update: 'Update', delete: 'Delete from',
  create: 'Create', alter: 'Alter', drop: 'Drop', truncate: 'Truncate', with: 'Select from',
  explain: 'Explain', analyze: 'Analyze', call: 'Call', grant: 'Grant', vacuum: 'Vacuum',
};

/**
 * A first guess at a name, so the save box is not an empty field.
 *
 * "select * from shop.orders where ..." suggests "Select from shop.orders" —
 * enough to recognise in a list, and short enough to read there.
 */
function suggestName(sql) {
  const text = String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';

  const verb = (text.match(/^([A-Za-z]+)/) || [])[1];
  const head = verb ? VERBS[verb.toLowerCase()] : null;
  // The first table named after from/join/into/update/table — the thing a
  // person would say the query is "about".
  const target = (text.match(/\b(?:from|into|update|join|table)\s+([A-Za-z_][\w$.]*)/i) || [])[1];

  if (head && target) return `${head} ${target}`;
  if (head) return head.replace(/ (from|into)$/i, '');
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}

/** Does this record match every search term? */
function matchSaved(rec, query) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = [
    rec.name, rec.description, rec.sql, rec.connectionName,
    ...(rec.tags || []),
  ].join(' ').toLowerCase();
  return terms.every((t) => hay.includes(t));
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' });

/**
 * Ordering for the list: by name, by when it was last used, or by how often.
 *
 * "Recently used" means used. A query saved this morning and never run is not
 * recently used, however new it is, and floating it above one you actually
 * reach for daily would make the ordering say something untrue — so the
 * never-used ones sit at the bottom, newest first among themselves.
 */
function sortSaved(rows, mode = 'name') {
  const out = [...rows];
  if (mode === 'recent') {
    const newest = (r) => r.updatedAt || r.createdAt || '';
    out.sort((a, b) => {
      if (!a.lastUsedAt !== !b.lastUsedAt) return a.lastUsedAt ? -1 : 1;
      const key = a.lastUsedAt ? 'lastUsedAt' : null;
      const av = key ? a[key] : newest(a);
      const bv = key ? b[key] : newest(b);
      return String(bv).localeCompare(String(av)) || byName(a, b);
    });
  } else if (mode === 'used') {
    out.sort((a, b) => (b.uses || 0) - (a.uses || 0) || byName(a, b));
  } else {
    out.sort(byName);
  }
  return out;
}

/** Every tag in use, each once, in alphabetical order. */
function allTags(rows) {
  const set = new Set();
  for (const r of rows) for (const t of r.tags || []) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** "ops, slow queries" -> ['ops', 'slow queries'], with the empties dropped. */
const parseTags = (text) => String(text || '')
  .split(',').map((t) => t.trim()).filter(Boolean)
  .filter((t, i, a) => a.indexOf(t) === i);

module.exports = {
  placeholders, fillPlaceholders, hasPlaceholders,
  suggestName, matchSaved, sortSaved, allTags, parseTags,
};
