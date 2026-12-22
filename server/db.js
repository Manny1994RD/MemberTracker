'use strict';
// SQLite storage, using Node's built-in driver (no native packages to compile).
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS access_sessions (
      token_hash TEXT PRIMARY KEY,
      main INTEGER NOT NULL DEFAULT 0,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs (
      col TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (col, id)
    );
  `);

  // Databases from version 1 also hold a team_codes table and session columns for team and group codes.
  // They're no longer used, and are left alone so going back to version 1 still works.

  // Which leaders' code a session was opened with (added in version 2).
  try { db.exec("ALTER TABLE access_sessions ADD COLUMN code TEXT NOT NULL DEFAULT ''"); } catch (e) { /* already there */ }

  const q = {
    getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
    putSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
    insertSession: db.prepare('INSERT INTO access_sessions (token_hash, main, code, expires) VALUES (?, ?, ?, ?)'),
    extendSession: db.prepare('UPDATE access_sessions SET expires = ? WHERE token_hash = ?'),
    session: db.prepare('SELECT * FROM access_sessions WHERE token_hash = ?'),
    deleteSession: db.prepare('DELETE FROM access_sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM access_sessions WHERE expires < ?'),
    docsByCol: db.prepare('SELECT id, data FROM docs WHERE col = ?'),
    doc: db.prepare('SELECT data FROM docs WHERE col = ? AND id = ?'),
    putDoc: db.prepare('INSERT INTO docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'),
    deleteDoc: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
    deleteCol: db.prepare('DELETE FROM docs WHERE col = ?'),
    countDocs: db.prepare('SELECT COUNT(*) AS n FROM docs'),
  };

  const parseSession = row => row && { tokenHash: row.token_hash, main: !!row.main, code: row.code, expires: row.expires };

  return {
    getSetting: key => q.getSetting.get(key)?.value ?? null,
    putSetting: (key, value) => q.putSetting.run(key, value),
    insertSession: (hash, s, expires) => q.insertSession.run(hash, s.main ? 1 : 0, s.code || '', expires),
    extendSession: (hash, expires) => q.extendSession.run(expires, hash),
    session: hash => parseSession(q.session.get(hash)),
    deleteSession: hash => q.deleteSession.run(hash),
    purgeSessions: () => q.purgeSessions.run(Date.now()),
    docs(col) {
      const out = {};
      for (const row of q.docsByCol.all(col)) out[row.id] = JSON.parse(row.data);
      return out;
    },
    doc(col, id) {
      const row = q.doc.get(col, id);
      return row ? JSON.parse(row.data) : null;
    },
    putDoc: (col, id, data) => q.putDoc.run(col, id, JSON.stringify(data), Date.now()),
    deleteDoc: (col, id) => q.deleteDoc.run(col, id),
    deleteCol: col => q.deleteCol.run(col),
    isEmpty: () => q.countDocs.get().n === 0,
    transaction(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
}

module.exports = { openDatabase };
