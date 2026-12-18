const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('path');
const Module = require('module');
const Database = require('better-sqlite3');

const dir = require('fs').mkdtempSync(
  path.join(require('os').tmpdir(), 'pos-in-memory-support-')
);
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => dir } };
  }
  return load.call(this, request, ...rest);
};

const out = path.join(__dirname, '..', 'dist-electron');
const get = (m) => require(path.join(out, 'electron', m));
const { runMigrations } = get('db/migrations');
const validation = get('services/validation');

after(() => {
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('real migrations initialize draft, batch and FIFO support in isolated SQLite', () => {
  const db = new Database(':memory:');
  runMigrations(db);
  runMigrations(db);

  const draftTable = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_drafts'"
  ).get();
  assert.ok(draftTable);

  const purchaseColumns = db
    .prepare('PRAGMA table_info(purchase_items)')
    .all()
    .map((row) => row.name);
  assert.ok(purchaseColumns.includes('supplier_batch_number'));

  const fifoIndex = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_batches_fifo'"
  ).get();
  assert.ok(fifoIndex);
});

test('future schema versions are rejected and migration 7 preserves generic DIGITAL', () => {
  const futureDb = new Database(':memory:');
  runMigrations(futureDb);
  futureDb.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  ).run(999, 'future_test_schema', 'now');
  assert.throws(
    () => runMigrations(futureDb),
    /newer than the supported version/
  );
  futureDb.close();

  const paymentDb = new Database(':memory:');
  paymentDb.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      payment_mode TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      created_at TEXT NOT NULL
    );
  `);
  for (let version = 1; version <= 6; version += 1) {
    paymentDb.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(version, `pre_phase7_${version}`, 'now');
  }
  const insert = paymentDb.prepare(
    'INSERT INTO sales (invoice_number, payment_mode, status, created_at) VALUES (?, ?, ?, ?)'
  );
  insert.run('LEGACY-GENERIC-DIGITAL', 'DIGITAL', 'COMPLETED', 'now');
  insert.run('LEGACY-UPI', 'UPI', 'COMPLETED', 'now');
  insert.run('LEGACY-CASH', 'CASH', 'COMPLETED', 'now');
  insert.run('LEGACY-SPLIT', 'SPLIT', 'COMPLETED', 'now');
  insert.run('LEGACY-CREDIT', 'CREDIT_CARD', 'COMPLETED', 'now');
  insert.run('LEGACY-DEBIT', 'DEBIT_CARD', 'COMPLETED', 'now');

  runMigrations(paymentDb);

  const methods = paymentDb.prepare(`
    SELECT invoice_number, payment_mode,
      digital_payment_method
    FROM sales
    WHERE invoice_number LIKE 'LEGACY-%'
  `).all();
  assert.deepEqual(
    methods.map((row) => ({
      invoiceNumber: row.invoice_number,
      paymentMode: row.payment_mode,
      digitalMethod: row.digital_payment_method,
    })),
    [
      { invoiceNumber: 'LEGACY-GENERIC-DIGITAL', paymentMode: 'DIGITAL', digitalMethod: null },
      { invoiceNumber: 'LEGACY-UPI', paymentMode: 'UPI', digitalMethod: 'UPI' },
      { invoiceNumber: 'LEGACY-CASH', paymentMode: 'CASH', digitalMethod: null },
      { invoiceNumber: 'LEGACY-SPLIT', paymentMode: 'SPLIT', digitalMethod: null },
      { invoiceNumber: 'LEGACY-CREDIT', paymentMode: 'CREDIT_CARD', digitalMethod: null },
      { invoiceNumber: 'LEGACY-DEBIT', paymentMode: 'DEBIT_CARD', digitalMethod: null },
    ]
  );
  paymentDb.close();
});

test('decimal quantity validation accepts three places and rejects four', () => {
  assert.equal(validation.requirePositiveQty(1.125, 'Test quantity'), 1.125);
  assert.equal(validation.requireNonNegativeQty(0.125, 'Free quantity'), 0.125);
  assert.throws(
    () => validation.requirePositiveQty(1.1251, 'Test quantity'),
    /3 decimal places/
  );
});
