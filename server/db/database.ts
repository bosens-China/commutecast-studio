import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getCommuteCastHome } from '../appPaths.ts';
import { runLegacyJsonMigrationIfNeeded } from './migrateLegacyJson.ts';
import { applySchemaMigrations } from './schema.ts';

const dbRegistry = new Map<string, DatabaseSync>();
let exitHookRegistered = false;

function registerExitCleanup(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    for (const db of dbRegistry.values()) {
      try {
        db.close();
      } catch {
        // Ignore close errors during exit
      }
    }
    dbRegistry.clear();
  });
}

function getDbFilePath(homeDir: string): string {
  return path.join(homeDir, 'commutecast.db');
}

export function getDb(): DatabaseSync {
  const homeDir = path.resolve(getCommuteCastHome());
  const dbPath = getDbFilePath(homeDir);
  const existing = dbRegistry.get(homeDir);
  if (existing) {
    if (fs.existsSync(dbPath)) {
      return existing;
    }
    try {
      existing.close();
    } catch {
      // Ignore close error on deleted test dir
    }
    dbRegistry.delete(homeDir);
  }

  fs.mkdirSync(homeDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  applySchemaMigrations(db);
  runLegacyJsonMigrationIfNeeded(db, homeDir);
  dbRegistry.set(homeDir, db);
  registerExitCleanup();
  return db;
}

export function closeDb(homeDir?: string): void {
  if (homeDir) {
    const resolved = path.resolve(homeDir);
    const db = dbRegistry.get(resolved);
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
      dbRegistry.delete(resolved);
    }
    return;
  }

  for (const db of dbRegistry.values()) {
    try {
      db.close();
    } catch {
      // Ignore close error
    }
  }
  dbRegistry.clear();
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore if SQLite already rolled back automatically
    }
    throw err;
  }
}
