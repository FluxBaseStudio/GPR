import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let database;
let databasePath = '';

function parseLegacyFile(path, mapValue) {
  if (!existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  return mapValue(parsed);
}

function putCollection(db, collection, records) {
  db.prepare('DELETE FROM records WHERE collection = ?').run(collection);
  const insert = db.prepare(`
    INSERT INTO records (collection, record_id, payload, created_at, updated_at, position)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  records.forEach((record, position) => {
    const id = typeof record?.id === 'string' ? record.id : `row-${position}`;
    const createdAt = typeof record?.createdAt === 'string' ? record.createdAt : '';
    const updatedAt = typeof record?.updatedAt === 'string' ? record.updatedAt : createdAt;
    insert.run(collection, id, JSON.stringify(record), createdAt, updatedAt, position);
  });
}

function migrateLegacyJson(db, legacyPaths) {
  if (db.prepare("SELECT value FROM app_state WHERE key = 'legacy_json_migrated'").get()) return;

  const orders = parseLegacyFile(legacyPaths.orders, (value) => {
    if (!Array.isArray(value)) throw new Error('Legacy order file has an invalid format.');
    return value;
  });
  const support = parseLegacyFile(legacyPaths.supportRequests, (value) => {
    if (!Array.isArray(value?.requests)) throw new Error('Legacy support file has an invalid format.');
    return value.requests;
  });
  const outbox = parseLegacyFile(legacyPaths.emailOutbox, (value) => {
    if (!Array.isArray(value?.messages)) throw new Error('Legacy email queue has an invalid format.');
    return value.messages;
  });
  const homepage = parseLegacyFile(legacyPaths.homepageContent, (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Legacy homepage file has an invalid format.');
    return value;
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (orders) putCollection(db, 'orders', orders);
    if (support) putCollection(db, 'support_requests', support);
    if (outbox) putCollection(db, 'email_outbox', outbox);
    if (homepage) {
      db.prepare(`
        INSERT INTO records (collection, record_id, payload, created_at, updated_at, position)
        VALUES ('settings', 'homepage_content', ?, '', '', 0)
        ON CONFLICT(collection, record_id) DO UPDATE SET payload = excluded.payload
      `).run(JSON.stringify(homepage));
    }
    db.prepare("INSERT INTO app_state (key, value) VALUES ('legacy_json_migrated', ?)").run(new Date().toISOString());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  for (const path of Object.values(legacyPaths)) {
    if (path && existsSync(path)) unlinkSync(path);
  }
}

export function initializeDatabase({ dataDir, legacyPaths }) {
  if (database) return database;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  databasePath = join(dataDir, 'store.sqlite');
  database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL,
      record_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (collection, record_id)
    );
    CREATE INDEX IF NOT EXISTS records_by_collection_date ON records (collection, created_at);
    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  chmodSync(databasePath, 0o600);
  migrateLegacyJson(database, legacyPaths);
  chmodSync(databasePath, 0o600);
  return database;
}

function requireDatabase() {
  if (!database) throw new Error('Database has not been initialized.');
  return database;
}

export function readCollection(collection) {
  const db = requireDatabase();
  return db.prepare('SELECT payload FROM records WHERE collection = ? ORDER BY position ASC').all(collection)
    .map((row) => JSON.parse(row.payload));
}

export function writeCollection(collection, records) {
  if (!Array.isArray(records)) throw new TypeError('Collection value must be an array.');
  const db = requireDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    putCollection(db, collection, records);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  chmodSync(databasePath, 0o600);
}

export function readSetting(key) {
  const row = requireDatabase().prepare('SELECT payload FROM records WHERE collection = ? AND record_id = ?').get('settings', key);
  return row ? JSON.parse(row.payload) : null;
}

export function writeSetting(key, value) {
  requireDatabase().prepare(`
    INSERT INTO records (collection, record_id, payload, created_at, updated_at, position)
    VALUES ('settings', ?, ?, '', ?, 0)
    ON CONFLICT(collection, record_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
  chmodSync(databasePath, 0o600);
}

export function readAppState(key) {
  return requireDatabase().prepare('SELECT value FROM app_state WHERE key = ?').get(key)?.value || '';
}

export function writeAppState(key, value) {
  requireDatabase().prepare(`
    INSERT INTO app_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value));
  chmodSync(databasePath, 0o600);
}

export function getDatabaseCounts() {
  return Object.fromEntries(requireDatabase().prepare('SELECT collection, COUNT(*) AS count FROM records GROUP BY collection').all()
    .map((row) => [row.collection, Number(row.count)]));
}
