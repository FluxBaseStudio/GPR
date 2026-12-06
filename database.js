import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';

let database;
let databasePath = '';
let databaseMode = 'uninitialized';
let neonSql;
const requestDatabase = new AsyncLocalStorage();

export class DatabaseUnavailableError extends Error {
  constructor() {
    super('Trwała baza danych nie jest podłączona do wdrożenia.');
    this.name = 'DatabaseUnavailableError';
  }
}

export function hasPersistentDatabase() {
  return databaseMode === 'sqlite' || databaseMode === 'neon';
}

export async function initializeVercelDatabase() {
  databaseMode = 'unavailable';
  const connectionString = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
  if (!connectionString) return false;

  try {
    const { neon } = await import('@neondatabase/serverless');
    neonSql = neon(connectionString);
    await neonSql`
      CREATE TABLE IF NOT EXISTS rgp_records (
        collection TEXT NOT NULL,
        record_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (collection, record_id)
      )
    `;
    await neonSql`CREATE INDEX IF NOT EXISTS rgp_records_by_collection_date ON rgp_records (collection, created_at)`;
    await neonSql`
      CREATE TABLE IF NOT EXISTS rgp_app_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `;
    databaseMode = 'neon';
    return true;
  } catch {
    // Keep the storefront available and let the request layer return a clear 503
    // for transactional routes instead of failing function initialization.
    databaseMode = 'unavailable';
    neonSql = undefined;
    return false;
  }
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function databaseContext() {
  const context = requestDatabase.getStore();
  if (!context) throw new DatabaseUnavailableError();
  return context;
}

function recordsById(records) {
  return new Map(records.map((record, position) => {
    const id = typeof record?.id === 'string' ? record.id : `row-${position}`;
    return [id, record];
  }));
}

async function flushNeonContext(context) {
  const queries = [];
  const collections = new Set([...context.collections.keys(), ...context.originalCollections.keys()]);

  for (const collection of collections) {
    const before = recordsById(context.originalCollections.get(collection) || []);
    const after = recordsById(context.collections.get(collection) || []);
    for (const [recordId] of before) {
      if (!after.has(recordId)) {
        queries.push(neonSql`DELETE FROM rgp_records WHERE collection = ${collection} AND record_id = ${recordId}`);
      }
    }
    for (const [recordId, record] of after) {
      const previous = before.get(recordId);
      if (previous && JSON.stringify(previous) === JSON.stringify(record)) continue;
      const createdAt = typeof record?.createdAt === 'string' ? record.createdAt : '';
      const updatedAt = typeof record?.updatedAt === 'string' ? record.updatedAt : createdAt;
      queries.push(neonSql`
        INSERT INTO rgp_records (collection, record_id, payload, created_at, updated_at, position)
        VALUES (${collection}, ${recordId}, ${JSON.stringify(record)}, ${createdAt}, ${updatedAt}, 0)
        ON CONFLICT (collection, record_id) DO UPDATE SET
          payload = EXCLUDED.payload,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          position = EXCLUDED.position
      `);
    }
  }

  const settingKeys = new Set([...context.settings.keys(), ...context.originalSettings.keys()]);
  for (const key of settingKeys) {
    const before = context.originalSettings.get(key);
    const after = context.settings.get(key);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (after === undefined) {
      queries.push(neonSql`DELETE FROM rgp_records WHERE collection = 'settings' AND record_id = ${key}`);
    } else {
      queries.push(neonSql`
        INSERT INTO rgp_records (collection, record_id, payload, created_at, updated_at, position)
        VALUES ('settings', ${key}, ${JSON.stringify(after)}, '', ${new Date().toISOString()}, 0)
        ON CONFLICT (collection, record_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at
      `);
    }
  }

  const stateKeys = new Set([...context.appState.keys(), ...context.originalAppState.keys()]);
  for (const key of stateKeys) {
    const before = context.originalAppState.get(key);
    const after = context.appState.get(key);
    if (before === after) continue;
    if (after === undefined) {
      queries.push(neonSql`DELETE FROM rgp_app_state WHERE key = ${key}`);
    } else {
      queries.push(neonSql`
        INSERT INTO rgp_app_state (key, value) VALUES (${key}, ${String(after)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      `);
    }
  }

  if (queries.length) await neonSql.transaction(queries);
}

export async function withDatabaseRequest(operation) {
  if (databaseMode !== 'neon') return operation();

  try {
    const [rows, stateRows] = await Promise.all([
      neonSql`SELECT collection, record_id, payload FROM rgp_records ORDER BY collection, created_at DESC, record_id`,
      neonSql`SELECT key, value FROM rgp_app_state`,
    ]);
    const collections = new Map();
    const settings = new Map();
    for (const row of rows) {
      const value = JSON.parse(row.payload);
      if (row.collection === 'settings') settings.set(row.record_id, value);
      else {
        if (!collections.has(row.collection)) collections.set(row.collection, []);
        collections.get(row.collection).push(value);
      }
    }
    const context = {
      collections,
      originalCollections: new Map([...collections].map(([key, value]) => [key, clone(value)])),
      settings,
      originalSettings: new Map([...settings].map(([key, value]) => [key, clone(value)])),
      appState: new Map(stateRows.map((row) => [row.key, row.value])),
      originalAppState: new Map(stateRows.map((row) => [row.key, row.value])),
    };
    return await requestDatabase.run(context, async () => {
      const result = await operation();
      await flushNeonContext(context);
      return result;
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) throw error;
    throw new DatabaseUnavailableError();
  }
}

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
  databaseMode = 'sqlite';
  return database;
}

function requireDatabase() {
  if (!database) throw new Error('Database has not been initialized.');
  return database;
}

export function readCollection(collection) {
  if (databaseMode === 'neon') {
    const context = databaseContext();
    return clone(context.collections.get(collection) || []);
  }
  const db = requireDatabase();
  return db.prepare('SELECT payload FROM records WHERE collection = ? ORDER BY position ASC').all(collection)
    .map((row) => JSON.parse(row.payload));
}

export function writeCollection(collection, records) {
  if (!Array.isArray(records)) throw new TypeError('Collection value must be an array.');
  if (databaseMode === 'neon') {
    databaseContext().collections.set(collection, clone(records));
    return;
  }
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
  if (databaseMode === 'neon') return clone(databaseContext().settings.get(key) ?? null);
  if (databaseMode === 'unavailable') return null;
  const row = requireDatabase().prepare('SELECT payload FROM records WHERE collection = ? AND record_id = ?').get('settings', key);
  return row ? JSON.parse(row.payload) : null;
}

export function writeSetting(key, value) {
  if (databaseMode === 'neon') {
    databaseContext().settings.set(key, clone(value));
    return;
  }
  requireDatabase().prepare(`
    INSERT INTO records (collection, record_id, payload, created_at, updated_at, position)
    VALUES ('settings', ?, ?, '', ?, 0)
    ON CONFLICT(collection, record_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
  chmodSync(databasePath, 0o600);
}

export function readAppState(key) {
  if (databaseMode === 'neon') return databaseContext().appState.get(key) || '';
  if (databaseMode === 'unavailable') return '';
  return requireDatabase().prepare('SELECT value FROM app_state WHERE key = ?').get(key)?.value || '';
}

export function writeAppState(key, value) {
  if (databaseMode === 'neon') {
    databaseContext().appState.set(key, String(value));
    return;
  }
  requireDatabase().prepare(`
    INSERT INTO app_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value));
  chmodSync(databasePath, 0o600);
}

export function getDatabaseCounts() {
  if (databaseMode === 'neon') {
    return Object.fromEntries([...databaseContext().collections].map(([collection, records]) => [collection, records.length]));
  }
  return Object.fromEntries(requireDatabase().prepare('SELECT collection, COUNT(*) AS count FROM records GROUP BY collection').all()
    .map((row) => [row.collection, Number(row.count)]));
}
