const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-retention-'));
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => dir } };
  }
  return originalLoad.call(this, request, ...rest);
};

const out = path.join(__dirname, '..', 'dist-electron');
const get = (name) => require(path.join(out, 'electron', name));
const Database = require(path.join(__dirname, '..', 'node_modules', 'better-sqlite3'));
const { getDb, getDbPath, getBackupDir, closeDb } = get('db/connection');
const { runMigrations } = get('db/migrations');
const backups = get('services/backupService');

after(() => {
  try {
    closeDb();
  } finally {
    Module._load = originalLoad;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function insertProduct(sku, name) {
  getDb().prepare(`
    INSERT INTO products (
      sku, name, category, unit, gst_rate_percent, tax_inclusive,
      hsn_code, reorder_level, created_at, updated_at
    ) VALUES (?, ?, 'General', 'PCS', 0, 1, '1905', 0, ?, ?)
  `).run(sku, name, new Date().toISOString(), new Date().toISOString());
}

function hasProduct(filePath, sku) {
  const db = new Database(filePath, { readonly: true });
  try {
    return Boolean(db.prepare('SELECT 1 FROM products WHERE sku = ?').get(sku));
  } finally {
    db.close();
  }
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

test('automatic backup keeps one validated snapshot and preserves independent downloads and safe restores', async () => {
  runMigrations(getDb());
  assert.throws(() => backups.getAutomaticBackupSnapshot(), /No automatic backup snapshot exists/);

  insertProduct('SNAPSHOT-A', 'Snapshot before export');
  const first = await backups.createBackupSnapshot();
  assert.equal(first.fileName, 'supermarket-pos-backup-latest.sqlite');
  assert.equal(backups.listBackupSnapshots().length, 1);
  assert.ok(hasProduct(first.fullPath, 'SNAPSHOT-A'));

  const downloadedDir = path.join(dir, 'downloads');
  fs.mkdirSync(downloadedDir);
  const downloadedPath = path.join(downloadedDir, 'saved-copy.sqlite');
  backups.exportAutomaticBackupSnapshot(downloadedPath);
  assert.ok(hasProduct(downloadedPath, 'SNAPSHOT-A'));

  insertProduct('SNAPSHOT-B', 'Snapshot after first export');
  const second = await backups.createBackupSnapshot();
  assert.equal(second.fileName, first.fileName);
  assert.ok(hasProduct(second.fullPath, 'SNAPSHOT-B'));
  assert.ok(!hasProduct(downloadedPath, 'SNAPSHOT-B'));

  insertProduct('SNAPSHOT-C', 'Latest state');
  await backups.createBackupSnapshot();
  const current = backups.getAutomaticBackupSnapshot();
  assert.ok(hasProduct(current.fullPath, 'SNAPSHOT-C'));
  const automaticFiles = fs.readdirSync(getBackupDir()).filter((name) =>
    name === 'supermarket-pos-backup-latest.sqlite' ||
    /^supermarket-pos-backup-\d{8}-\d{6}\.sqlite$/.test(name)
  );
  assert.deepEqual(automaticFiles, ['supermarket-pos-backup-latest.sqlite']);
  assert.equal(backups.listBackupSnapshots().length, 1);
  assert.ok(fs.existsSync(downloadedPath));

  const snapshotHash = hashFile(current.fullPath);
  const db = getDb();
  const originalBackup = db.backup;
  db.backup = async () => {
    throw new Error('simulated snapshot failure');
  };
  await assert.rejects(backups.createBackupSnapshot(), /simulated snapshot failure/);
  db.backup = originalBackup;
  assert.equal(hashFile(current.fullPath), snapshotHash);
  assert.equal(backups.listBackupSnapshots().length, 1);

  insertProduct('AFTER-AUTO-SNAPSHOT', 'Must be removed by automatic restore');
  await backups.restoreBackupSnapshot(current.fileName);
  assert.ok(!getDb().prepare(
    'SELECT 1 FROM products WHERE sku = ?'
  ).get('AFTER-AUTO-SNAPSHOT'));
  const safetyPath = path.join(getBackupDir(), 'pre-restore-safety-latest.sqlite');
  assert.ok(hasProduct(safetyPath, 'AFTER-AUTO-SNAPSHOT'));

  insertProduct('BEFORE-FILE-RESTORE', 'Must be removed by file restore');
  await backups.restoreBackupFile(downloadedPath);
  assert.ok(hasProduct(getDbPath(), 'SNAPSHOT-A'));
  assert.ok(!getDb().prepare('SELECT 1 FROM products WHERE sku = ?').get('SNAPSHOT-B'));
  assert.ok(!getDb().prepare('SELECT 1 FROM products WHERE sku = ?').get('BEFORE-FILE-RESTORE'));
  assert.ok(hasProduct(safetyPath, 'BEFORE-FILE-RESTORE'));
  assert.ok(fs.existsSync(downloadedPath));

  const invalidPath = path.join(downloadedDir, 'corrupted.sqlite');
  fs.writeFileSync(invalidPath, 'not a sqlite database');
  const countBeforeInvalidRestore = getDb().prepare('SELECT COUNT(*) c FROM products').get().c;
  await assert.rejects(backups.restoreBackupFile(invalidPath));
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM products').get().c, countBeforeInvalidRestore);

  const foreignKeyPath = path.join(downloadedDir, 'broken-foreign-key.sqlite');
  fs.copyFileSync(downloadedPath, foreignKeyPath);
  const brokenDb = new Database(foreignKeyPath);
  brokenDb.pragma('foreign_keys = OFF');
  brokenDb.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, created_at)
    VALUES (999999, 999999, 1, 'ADJUSTMENT', 'now')
  `).run();
  brokenDb.close();
  await assert.rejects(backups.restoreBackupFile(foreignKeyPath), /broken foreign-key relationships/);
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM products').get().c, countBeforeInvalidRestore);

  insertProduct('RESTORE-ROLLBACK-KEEP', 'Must survive failed restore');
  const originalCopy = fs.copyFileSync;
  fs.copyFileSync = function (source, destination, ...args) {
    if (
      path.basename(source) === 'restore-import-staged.sqlite' &&
      path.resolve(destination) === path.resolve(getDbPath())
    ) {
      throw new Error('simulated restore copy failure');
    }
    return originalCopy.call(this, source, destination, ...args);
  };
  try {
    await assert.rejects(backups.restoreBackupFile(downloadedPath), /simulated restore copy failure/);
  } finally {
    fs.copyFileSync = originalCopy;
  }
  assert.ok(getDb().prepare('SELECT 1 FROM products WHERE sku = ?').get('RESTORE-ROLLBACK-KEEP'));

  const dbBeforeCloseFault = getDb();
  const originalPragma = dbBeforeCloseFault.pragma;
  dbBeforeCloseFault.pragma = function (source) {
    if (source === 'wal_checkpoint(TRUNCATE)') {
      throw new Error('simulated WAL checkpoint failure');
    }
    return originalPragma.call(this, source);
  };
  assert.throws(() => closeDb(), /simulated WAL checkpoint failure/);
  dbBeforeCloseFault.pragma = originalPragma;
  getDb();
  assert.ok(getDb().prepare('SELECT 1 FROM products WHERE sku = ?').get('RESTORE-ROLLBACK-KEEP'));

  const liveRecoveryBefore = getDb();
  const recoverySnapshotHash = hashFile(current.fullPath);
  fs.copyFileSync = function (source, destination, ...args) {
    if (
      path.resolve(destination) === path.resolve(getDbPath()) &&
      (
        path.basename(source) === 'restore-import-staged.sqlite' ||
        path.basename(source) === 'pre-restore-safety-latest.sqlite'
      )
    ) {
      throw new Error('simulated live and safety recovery copy failure');
    }
    return originalCopy.call(this, source, destination, ...args);
  };
  try {
    await assert.rejects(
      backups.restoreBackupFile(downloadedPath),
      /recovery from the preserved safety backup also failed/
    );
  } finally {
    fs.copyFileSync = originalCopy;
  }
  assert.equal(hashFile(current.fullPath), recoverySnapshotHash);
  assert.ok(fs.existsSync(path.join(getBackupDir(), 'pre-restore-safety-latest.sqlite')));
  assert.ok(getDb().prepare('SELECT 1 FROM products WHERE sku = ?').get('RESTORE-ROLLBACK-KEEP'));
});
