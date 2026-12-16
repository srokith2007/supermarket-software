const test = require('node:test');
const assert = require('node:assert');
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

test('decimal quantity validation accepts three places and rejects four', () => {
  assert.equal(validation.requirePositiveQty(1.125, 'Test quantity'), 1.125);
  assert.equal(validation.requireNonNegativeQty(0.125, 'Free quantity'), 0.125);
  assert.throws(
    () => validation.requirePositiveQty(1.1251, 'Test quantity'),
    /3 decimal places/
  );
});
