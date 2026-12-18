import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { app } from 'electron';

let dbInstance: Database.Database | null = null;

export function getDataDir(): string {
  const baseDir = app.isPackaged
    ? app.getPath('userData')
    : path.resolve(process.cwd(), 'data');
  fs.mkdirSync(baseDir, { recursive: true });
  return baseDir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), 'supermarket_pos.sqlite');
}

export function getBackupDir(): string {
  const dir = path.join(getDataDir(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  const db = dbInstance;
  if (!db) return;

  let checkpointError: unknown;
  try {
    const result = db.pragma('wal_checkpoint(TRUNCATE)') as
      | { busy?: number }
      | Array<{ busy?: number }>;
    const checkpoint = Array.isArray(result) ? result[0] : result;
    if (checkpoint?.busy) {
      throw new Error(`Database WAL checkpoint is busy (${checkpoint.busy}).`);
    }
  } catch (error) {
    checkpointError = error;
  }

  try {
    db.close();
  } catch (closeError) {
    if (!db.open) dbInstance = null;
    if (checkpointError) {
      throw new Error(
        `Database checkpoint failed (${String(checkpointError)}); database close also failed (${String(closeError)}).`
      );
    }
    throw closeError;
  }

  dbInstance = null;
  if (checkpointError) throw checkpointError;
}
