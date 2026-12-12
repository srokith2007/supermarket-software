import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { closeDb, getBackupDir, getDb, getDbPath } from '../db/connection';
import { runMigrations } from '../db/migrations';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import type { BackupInfo } from '../../src/shared/types';

function formatStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export async function createBackupSnapshot(): Promise<BackupInfo> {
  const db = getDb();
  db.pragma('wal_checkpoint(TRUNCATE)');

  const backupDir = getBackupDir();
  const fileName = `supermarket-pos-backup-${formatStamp()}.sqlite`;
  const fullPath = path.join(backupDir, fileName);

  await db.backup(fullPath);
  const stat = fs.statSync(fullPath);

  writeAuditLog('BACKUP_CREATED', 'BACKUP', fileName, { sizeBytes: stat.size });
  return {
    fileName,
    fullPath,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

export function listBackupSnapshots(): BackupInfo[] {
  const backupDir = getBackupDir();
  const entries = fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((fileName) => {
      const fullPath = path.join(backupDir, fileName);
      const stat = fs.statSync(fullPath);
      return {
        fileName,
        fullPath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return entries;
}

export async function restoreBackupSnapshot(
  fileName: string
): Promise<{ restored: boolean; safetyBackup: string }> {
  const safeName = path.basename(fileName);
  const backupDir = getBackupDir();
  const sourcePath = path.join(backupDir, safeName);

  if (!fs.existsSync(sourcePath)) {
    throw new AppError('NOT_FOUND', `Backup file "${safeName}" not found.`);
  }

  // Validate snapshot integrity before replacing live DB
  const probe = new Database(sourcePath, { readonly: true });
  try {
    const check = probe.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (!check[0] || check[0].integrity_check !== 'ok') {
      throw new AppError('CORRUPT_BACKUP', 'Selected backup failed SQLite integrity_check.');
    }
  } finally {
    probe.close();
  }

  // Take pre-restore safety backup
  const safetyName = `pre-restore-safety-${formatStamp()}.sqlite`;
  const safetyPath = path.join(backupDir, safetyName);
  const currentDb = getDb();
  currentDb.pragma('wal_checkpoint(TRUNCATE)');
  await currentDb.backup(safetyPath);

  closeDb();

  const livePath = getDbPath();
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(`${livePath}${suffix}`)) {
      fs.unlinkSync(`${livePath}${suffix}`);
    }
  }
  fs.copyFileSync(sourcePath, livePath);

  const reopened = getDb();
  runMigrations(reopened);
  writeAuditLog('BACKUP_RESTORED', 'BACKUP', safeName, { safetyBackup: safetyName });

  return { restored: true, safetyBackup: safetyName };
}
