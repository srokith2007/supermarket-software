
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { closeDb, getBackupDir, getDb, getDbPath } from '../db/connection';
import { runMigrations } from '../db/migrations';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import type { BackupInfo } from '../../src/shared/types';

const SNAPSHOT_NAME = 'supermarket-pos-backup-latest.sqlite';
const SAFETY_NAME = 'pre-restore-safety-latest.sqlite';

function tempName(name: string): string {
  return path.join(getBackupDir(), `${name}.tmp`);
}

function replaceFile(tempPath: string, targetPath: string): void {
  const previousPath = `${targetPath}.previous`;

  if (fs.existsSync(previousPath)) fs.unlinkSync(previousPath);

  if (fs.existsSync(targetPath)) {
    fs.renameSync(targetPath, previousPath);
  }

  try {
    fs.renameSync(tempPath, targetPath);
    if (fs.existsSync(previousPath)) fs.unlinkSync(previousPath);
  } catch (error) {
    if (fs.existsSync(previousPath) && !fs.existsSync(targetPath)) {
      fs.renameSync(previousPath, targetPath);
    }
    throw error;
  }
}

function removeOldSnapshots(): void {
  const dir = getBackupDir();

  for (const name of fs.readdirSync(dir)) {
    if (
      /^supermarket-pos-backup-\d{8}-\d{6}\.sqlite$/.test(name)
    ) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function removeOldSafetyBackups(): void {
  const dir = getBackupDir();

  for (const name of fs.readdirSync(dir)) {
    if (
      /^pre-restore-safety-\d{8}-\d{6}\.sqlite$/.test(name)
    ) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function validateDatabase(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new AppError('NOT_FOUND', 'The selected backup file was not found.');
  }

  const probe = new Database(filePath, { readonly: true });

  try {
    const result = probe.pragma('integrity_check') as Array<{
      integrity_check: string;
    }>;

    if (!result[0] || result[0].integrity_check !== 'ok') {
      throw new AppError(
        'CORRUPT_BACKUP',
        'This backup is damaged or is not a valid SQLite database.'
      );
    }
    const tables = probe.prepare(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name IN ('products', 'sales', 'settings')"
    ).get() as { c: number };
    if (tables.c !== 3) {
      throw new AppError('INVALID_BACKUP', 'This file is not a supermarket POS backup.');
    }
  } finally {
    probe.close();
  }
}

export async function createBackupSnapshot(): Promise<BackupInfo> {
  const db = getDb();
  db.pragma('wal_checkpoint(TRUNCATE)');

  const dir = getBackupDir();
  const fullPath = path.join(dir, SNAPSHOT_NAME);
  const tempPath = tempName(SNAPSHOT_NAME);

  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  try {
    await db.backup(tempPath);
    validateDatabase(tempPath);
    replaceFile(tempPath, fullPath);

    // Remove old timestamped snapshots only after the new one is safe.
    removeOldSnapshots();

    const stat = fs.statSync(fullPath);

    writeAuditLog('BACKUP_CREATED', 'BACKUP', SNAPSHOT_NAME, {
      sizeBytes: stat.size,
    });

    return {
      fileName: SNAPSHOT_NAME,
      fullPath,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    };
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    throw error;
  }
}

export function listBackupSnapshots(): BackupInfo[] {
  const dir = getBackupDir();

  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite'))
    .map((fileName) => {
      const fullPath = path.join(dir, fileName);
      const stat = fs.statSync(fullPath);

      return {
        fileName,
        fullPath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function createSafetyBackup(): Promise<string> {
  const dir = getBackupDir();
  const fullPath = path.join(dir, SAFETY_NAME);
  const tempPath = tempName(SAFETY_NAME);

  const db = getDb();
  db.pragma('wal_checkpoint(TRUNCATE)');

  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  try {
    await db.backup(tempPath);
    validateDatabase(tempPath);
    replaceFile(tempPath, fullPath);

    // Remove old timestamped safety copies after the new one succeeds.
    removeOldSafetyBackups();

    const stat = fs.statSync(fullPath);

    writeAuditLog('BACKUP_CREATED', 'BACKUP', SAFETY_NAME, {
      sizeBytes: stat.size,
      purpose: 'PRE_RESTORE_SAFETY',
    });

    return SAFETY_NAME;
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    throw error;
  }
}

export async function restoreBackupSnapshot(
  fileName: string
): Promise<{ restored: boolean; safetyBackup: string }> {
  const safeName = path.basename(fileName);
  const sourcePath = path.join(getBackupDir(), safeName);

  if (!fs.existsSync(sourcePath)) {
    throw new AppError('NOT_FOUND', `Backup file "${safeName}" not found.`);
  }

  return restoreBackupFile(sourcePath);
}

export async function restoreBackupFile(
  selectedPath: string
): Promise<{ restored: boolean; safetyBackup: string }> {
  const sourcePath = path.resolve(selectedPath);
  const livePath = getDbPath();

  if (sourcePath === path.resolve(livePath)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'You cannot restore the currently open database file.'
    );
  }

  validateDatabase(sourcePath);

  const dir = getBackupDir();
  const stagedPath = path.join(dir, 'restore-import-staged.sqlite');

  if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
  fs.copyFileSync(sourcePath, stagedPath);

  let safetyName: string;
  let restoreStarted = false;

  try {
    // Create the safety copy before touching the current database.
    safetyName = await createSafetyBackup();
// Accounts stay as they are now; a backup must not bring back old passwords or remove users.
const users = getDb().prepare('SELECT * FROM users').all() as Array<Record<string, unknown>>;
const codes = getDb().prepare('SELECT * FROM recovery_codes').all() as Array<Record<string, unknown>>;
restoreStarted = true;

closeDb();

    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${livePath}${suffix}`;
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    }

    fs.copyFileSync(stagedPath, livePath);

    const reopened = getDb();
    runMigrations(reopened);
    reopened.transaction(() => {
      reopened.exec('DELETE FROM recovery_codes; DELETE FROM users');
      for (const [table, rows] of [['users', users], ['recovery_codes', codes]] as const) {
        for (const row of rows) {
          const cols = Object.keys(row);
          reopened.prepare(
            `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
          ).run(...Object.values(row));
        }
      }
    })();

    writeAuditLog('BACKUP_RESTORED', 'BACKUP', path.basename(sourcePath), {
      safetyBackup: safetyName,
    });

    return { restored: true, safetyBackup: safetyName };
   } catch (error) {
    // Roll back only if the actual restore operation had started.
    if (restoreStarted) {
      try {
        closeDb();

        for (const suffix of ['-wal', '-shm']) {
          const sidecar = `${livePath}${suffix}`;
          if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
        }

        const safetyPath = path.join(dir, SAFETY_NAME);

        if (fs.existsSync(safetyPath)) {
          fs.copyFileSync(safetyPath, livePath);
          runMigrations(getDb());
        }
      } catch {
        // Preserve the original restore error.
      }
    }

    throw error;
  } finally {
    if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
  }
}
