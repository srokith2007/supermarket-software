
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { closeDb, getBackupDir, getDb, getDbPath } from '../db/connection';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../db/migrations';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import type { BackupInfo } from '../../src/shared/types';

const SNAPSHOT_NAME = 'supermarket-pos-backup-latest.sqlite';
const SAFETY_NAME = 'pre-restore-safety-latest.sqlite';
let tempSequence = 0;
let snapshotCreation: Promise<BackupInfo> | null = null;

function tempName(name: string): string {
  tempSequence += 1;
  return path.join(getBackupDir(), `${name}.${process.pid}.${tempSequence}.tmp`);
}

function replaceFile(tempPath: string, targetPath: string): void {
  tempSequence += 1;
  const previousPath = `${targetPath}.${process.pid}.${tempSequence}.previous`;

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
    const integrityResults = probe.pragma('integrity_check') as Array<{
      integrity_check: string;
    }>;
    if (
      integrityResults.length === 0 ||
      integrityResults.some((row) => row.integrity_check !== 'ok')
    ) {
      throw new AppError(
        'CORRUPT_BACKUP',
        'This backup is damaged or is not a valid SQLite database.'
      );
    }
    probe.pragma('foreign_keys = ON');
    const foreignKeyProblems = probe.pragma('foreign_key_check') as Array<Record<string, unknown>>;
    if (foreignKeyProblems.length > 0) {
      throw new AppError(
        'INVALID_BACKUP',
        'This backup contains broken foreign-key relationships.'
      );
    }

    const requiredTables = [
      'products',
      'sales',
      'settings',
      'sequences',
      'stock_movements',
      'purchases',
      'purchase_items',
      'sale_items',
      'suppliers',
      'audit_logs',
      'schema_migrations',
    ];
    const tables = probe.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${requiredTables.map(() => '?').join(', ')})`
    ).all(...requiredTables) as Array<{ name: string }>;
    if (tables.length !== requiredTables.length) {
      throw new AppError('INVALID_BACKUP', 'This file is not a supermarket POS backup.');
    }
    const versions = probe.prepare(
      'SELECT version FROM schema_migrations ORDER BY version'
    ).all() as Array<{ version: number }>;
    if (
      versions.length === 0 ||
      versions.some((entry, index) => entry.version !== index + 1)
    ) {
      throw new AppError('INVALID_BACKUP', 'This backup has an invalid migration history.');
    }
    const currentVersion = versions[versions.length - 1].version;
    if (currentVersion > LATEST_SCHEMA_VERSION) {
      throw new AppError(
        'INCOMPATIBLE_BACKUP',
        'This backup was created by a newer version of the POS and cannot be restored by this installation.'
      );
    }
  } finally {
    probe.close();
  }
}

function getSnapshotInfo(): BackupInfo | null {
  const fullPath = path.join(getBackupDir(), SNAPSHOT_NAME);
  if (!fs.existsSync(fullPath)) return null;
  const stat = fs.statSync(fullPath);
  return {
    fileName: SNAPSHOT_NAME,
    fullPath,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

async function createBackupSnapshotOnce(): Promise<BackupInfo> {
  const db = getDb();
  const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)') as
    | { busy?: number }
    | Array<{ busy?: number }>;
  const checkpointResult = Array.isArray(checkpoint) ? checkpoint[0] : checkpoint;
  if (checkpointResult?.busy) {
    throw new AppError('BACKUP_FAILED', 'The database is busy and could not be checkpointed for backup.');
  }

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

export function createBackupSnapshot(): Promise<BackupInfo> {
  if (!snapshotCreation) {
    snapshotCreation = createBackupSnapshotOnce().finally(() => {
      snapshotCreation = null;
    });
  }
  return snapshotCreation;
}

export function listBackupSnapshots(): BackupInfo[] {
  const snapshot = getSnapshotInfo();
  return snapshot ? [snapshot] : [];
}

export function getAutomaticBackupSnapshot(): BackupInfo {
  const snapshot = getSnapshotInfo();
  if (!snapshot) {
    throw new AppError(
      'NOT_FOUND',
      'No automatic backup snapshot exists. Create a backup before downloading or restoring.'
    );
  }
  validateDatabase(snapshot.fullPath);
  return snapshot;
}

export function exportAutomaticBackupSnapshot(destinationPath: string): BackupInfo {
  const snapshot = getAutomaticBackupSnapshot();
  const destination = path.resolve(destinationPath);
  if (destination === path.resolve(snapshot.fullPath)) {
    throw new AppError('VALIDATION_ERROR', 'Choose a different location for the downloaded backup.');
  }

  tempSequence += 1;
  const tempPath = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${process.pid}.${tempSequence}.tmp`
  );
  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  try {
    fs.copyFileSync(snapshot.fullPath, tempPath);
    validateDatabase(tempPath);
    replaceFile(tempPath, destination);
    const stat = fs.statSync(destination);
    return {
      fileName: path.basename(destination),
      fullPath: destination,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    };
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    throw error;
  }
}

async function createSafetyBackup(): Promise<string> {
  const dir = getBackupDir();
  const fullPath = path.join(dir, SAFETY_NAME);
  const tempPath = tempName(SAFETY_NAME);

  const db = getDb();
  const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)') as
    | { busy?: number }
    | Array<{ busy?: number }>;
  const checkpointResult = Array.isArray(checkpoint) ? checkpoint[0] : checkpoint;
  if (checkpointResult?.busy) {
    throw new AppError('BACKUP_FAILED', 'The database is busy and could not be checkpointed for a safety backup.');
  }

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
  if (safeName !== SNAPSHOT_NAME) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Only the current automatic backup snapshot can be restored from this list.'
    );
  }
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

  let safetyName: string;
  let restoreStarted = false;

  try {
    fs.copyFileSync(sourcePath, stagedPath);
    validateDatabase(stagedPath);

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
    validateDatabase(livePath);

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

        if (!fs.existsSync(safetyPath)) {
          throw new Error('The pre-restore safety backup is missing.');
        }
        validateDatabase(safetyPath);
        fs.copyFileSync(safetyPath, livePath);
        runMigrations(getDb());
        validateDatabase(livePath);
      } catch (recoveryError) {
        throw new AppError(
          'RESTORE_RECOVERY_FAILED',
          `Restore failed (${String(error)}), and recovery from the preserved safety backup also failed (${String(recoveryError)}). The safety backup was retained at "${path.join(dir, SAFETY_NAME)}".`
        );
      }
    }

    throw error;
  } finally {
    if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
  }
}
