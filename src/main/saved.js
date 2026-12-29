'use strict';

const fs = require('fs');
const path = require('path');

/**
 * The saved query library, as one JSON document on disk.
 *
 * Not JSON Lines like the history: that file is appended to on every run and
 * never edited, so rewriting it would be wasteful. This one is small, read
 * rarely and changed deliberately — a whole-file rewrite per edit costs
 * nothing and keeps the file something a person can open and fix by hand.
 *
 * The write is a temp file and a rename, so a crash mid-save leaves either the
 * old library or the new one and never half of each.
 */
class SavedQueries {
  constructor(file) {
    this.file = file;
    this.seq = 0;
  }

  /** Everything on disk. A broken file reads as empty rather than throwing. */
  all() {
    let raw;
    try { raw = fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''); }
    catch { return []; }
    try {
      const parsed = JSON.parse(raw);
      const rows = Array.isArray(parsed) ? parsed : parsed.queries;
      return Array.isArray(rows) ? rows.filter((r) => r && r.sql) : [];
    } catch { return []; }
  }

  write(rows) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ queries: rows }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    return rows;
  }

  newId() {
    return `q${Date.now().toString(36)}${(++this.seq).toString(36)}`;
  }

  /**
   * Insert or update. An `id` that is already there is replaced in place, so
   * editing a query keeps its position and its usage count.
   */
  put(entry) {
    const sql = String(entry.sql || '').trim();
    if (!sql) return null;
    const now = new Date().toISOString();
    const rows = this.all();
    const at = entry.id ? rows.findIndex((r) => r.id === entry.id) : -1;
    const prev = at >= 0 ? rows[at] : null;

    const record = {
      id: prev ? prev.id : this.newId(),
      name: String(entry.name || '').trim() || 'Untitled',
      sql,
      description: String(entry.description || '').trim(),
      tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
      // Which connection it was written against. Kept as a label as well as an
      // id: a connection can be deleted, and "written for OTL TMS" is still
      // worth knowing when it has been.
      connectionId: entry.connectionId || null,
      connectionName: entry.connectionName || null,
      createdAt: prev ? prev.createdAt : now,
      updatedAt: now,
      uses: prev ? (prev.uses || 0) : 0,
      lastUsedAt: prev ? (prev.lastUsedAt || null) : null,
    };

    if (at >= 0) rows[at] = record; else rows.push(record);
    this.write(rows);
    return record;
  }

  remove(id) {
    const rows = this.all();
    const kept = rows.filter((r) => r.id !== id);
    if (kept.length === rows.length) return false;
    this.write(kept);
    return true;
  }

  /**
   * Record that a query was used. This is what makes "recently used" and
   * "most used" ordering possible, which is the difference between a library
   * you can find things in and a list that grows.
   */
  used(id) {
    const rows = this.all();
    const rec = rows.find((r) => r.id === id);
    if (!rec) return null;
    rec.uses = (rec.uses || 0) + 1;
    rec.lastUsedAt = new Date().toISOString();
    this.write(rows);
    return rec;
  }

  stats() {
    const rows = this.all();
    return {
      count: rows.length,
      bytes: (() => { try { return fs.statSync(this.file).size; } catch { return 0; } })(),
    };
  }
}

module.exports = { SavedQueries };
