import type Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { getBackupDir } from './connection';

export const LATEST_SCHEMA_VERSION = 12;

function applyMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sequences (
      doc_type TEXT PRIMARY KEY,
      prefix TEXT NOT NULL,
      next_number INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      barcode TEXT UNIQUE,
      short_code TEXT UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      unit TEXT NOT NULL DEFAULT 'PCS',
      gst_rate_percent REAL NOT NULL DEFAULT 0,
      tax_inclusive INTEGER NOT NULL DEFAULT 1,
      hsn_code TEXT NOT NULL DEFAULT '1905',
      reorder_level REAL NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      batch_code TEXT NOT NULL,
      mrp_paise INTEGER NOT NULL,
      purchase_rate_paise INTEGER NOT NULL,
      selling_price_paise INTEGER NOT NULL,
      stock_qty REAL NOT NULL DEFAULT 0,
      expiry_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(product_id, batch_code)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_id INTEGER NOT NULL REFERENCES product_batches(id),
      delta_qty REAL NOT NULL,
      reason TEXT NOT NULL,
      ref_type TEXT,
      ref_id INTEGER,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      gstin TEXT,
      state_code TEXT NOT NULL DEFAULT '33',
      address TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      invoice_date TEXT NOT NULL,
      subtotal_paise INTEGER NOT NULL,
      cgst_paise INTEGER NOT NULL,
      sgst_paise INTEGER NOT NULL,
      igst_paise INTEGER NOT NULL,
      total_paise INTEGER NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_id INTEGER NOT NULL REFERENCES product_batches(id),
      batch_code TEXT NOT NULL,
      mrp_paise INTEGER NOT NULL,
      purchase_rate_paise INTEGER NOT NULL,
      selling_price_paise INTEGER NOT NULL,
      billed_qty REAL NOT NULL,
      free_qty REAL NOT NULL DEFAULT 0,
      gst_rate_percent REAL NOT NULL,
      tax_inclusive INTEGER NOT NULL,
      expiry_date TEXT,
      line_subtotal_paise INTEGER NOT NULL,
      cgst_paise INTEGER NOT NULL,
      sgst_paise INTEGER NOT NULL,
      igst_paise INTEGER NOT NULL,
      line_total_paise INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      customer_name TEXT,
      customer_phone TEXT,
      subtotal_paise INTEGER NOT NULL,
      item_discount_paise INTEGER NOT NULL DEFAULT 0,
      bill_discount_paise INTEGER NOT NULL DEFAULT 0,
      total_discount_paise INTEGER NOT NULL DEFAULT 0,
      taxable_paise INTEGER NOT NULL,
      cgst_paise INTEGER NOT NULL DEFAULT 0,
      sgst_paise INTEGER NOT NULL DEFAULT 0,
      igst_paise INTEGER NOT NULL DEFAULT 0,
      round_off_paise INTEGER NOT NULL DEFAULT 0,
      grand_total_paise INTEGER NOT NULL,
      payment_mode TEXT NOT NULL,
      cash_amount_paise INTEGER NOT NULL DEFAULT 0,
      upi_amount_paise INTEGER NOT NULL DEFAULT 0,
      upi_txn_ref TEXT,
      upi_status TEXT NOT NULL DEFAULT 'NONE',
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      cancelled_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_id INTEGER NOT NULL REFERENCES product_batches(id),
      product_name TEXT NOT NULL,
      batch_code TEXT NOT NULL,
      hsn_code TEXT NOT NULL,
      unit TEXT NOT NULL,
      qty REAL NOT NULL,
      mrp_paise INTEGER NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      gross_amount_paise INTEGER NOT NULL,
      discount_paise INTEGER NOT NULL DEFAULT 0,
      taxable_amount_paise INTEGER NOT NULL,
      gst_rate_percent REAL NOT NULL,
      cgst_paise INTEGER NOT NULL DEFAULT 0,
      sgst_paise INTEGER NOT NULL DEFAULT 0,
      igst_paise INTEGER NOT NULL DEFAULT 0,
      line_total_paise INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      meta_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_search ON products(name, sku, barcode, short_code);
    CREATE INDEX IF NOT EXISTS idx_batches_product ON product_batches(product_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at, status);
    CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(invoice_date);
  `);

    const heldBillsMigration = db.prepare(
    'SELECT version FROM schema_migrations WHERE version = 4'
  ).get();

  if (!heldBillsMigration) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS held_bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bill_data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_held_bills_created
      ON held_bills(created_at);
    `);

    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(4, 'held_bills', new Date().toISOString());
  }

  
  const existing = db.prepare('SELECT version FROM schema_migrations WHERE version = 1').get();
  if (!existing) {
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      'initial_schema',
      new Date().toISOString()
    );
  }

  const supplierProductsMigration = db.prepare(
    'SELECT version FROM schema_migrations WHERE version = 2'
  ).get();

  if (!supplierProductsMigration) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS supplier_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        purchase_rate_paise INTEGER,
        supplier_product_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(supplier_id, product_id)
      );

      CREATE INDEX IF NOT EXISTS idx_supplier_products_supplier
      ON supplier_products(supplier_id);

      CREATE INDEX IF NOT EXISTS idx_supplier_products_product
      ON supplier_products(product_id);
    `);

    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(2, 'supplier_products', new Date().toISOString());
  }
    const supplierInvoiceMigration = db.prepare(
    'SELECT version FROM schema_migrations WHERE version = 3'
  ).get();

  if (!supplierInvoiceMigration) {
    const columns = db.prepare('PRAGMA table_info(purchases)').all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'supplier_invoice_number')) {
      db.exec('ALTER TABLE purchases ADD COLUMN supplier_invoice_number TEXT');
    }

    db.exec(`

      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_supplier_invoice
      ON purchases(supplier_id, supplier_invoice_number)
      WHERE supplier_invoice_number IS NOT NULL
        AND supplier_invoice_number != '';
    `);

    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(3, 'supplier_invoice_number', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 5').get()) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('OWNER', 'EMPLOYEE')),
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_owner
      ON users(role) WHERE role = 'OWNER';

      CREATE TABLE IF NOT EXISTS recovery_codes (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        PRIMARY KEY (user_id, code_hash)
      );
    `);
    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(5, 'users_and_recovery_codes', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 6').get()) {
    db.exec('ALTER TABLE audit_logs ADD COLUMN user_id INTEGER');
    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(6, 'audit_user_id', new Date().toISOString());
  }
  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 7').get()) {
  const salesColumns = db.prepare('PRAGMA table_info(sales)').all() as Array<{
    name: string;
  }>;

  if (!salesColumns.some((column) => column.name === 'digital_payment_method')) {
    db.exec(`
      ALTER TABLE sales
      ADD COLUMN digital_payment_method TEXT
      CHECK (
        digital_payment_method IS NULL OR
        digital_payment_method IN ('UPI', 'CREDIT_CARD', 'DEBIT_CARD')
      )
    `);
  }

  // Preserve generic DIGITAL records without inventing a UPI method.
  // Only existing historical rows explicitly tagged UPI are assigned UPI.
  // Sales amounts and all other payment methods remain unchanged.
  db.exec(`
    UPDATE sales
    SET digital_payment_method = 'UPI'
    WHERE payment_mode = 'UPI'
      AND digital_payment_method IS NULL
  `);

  db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  ).run(7, 'digital_payment_method', new Date().toISOString());
}

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 8').get()) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS product_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        barcode TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'INCOMPLETE'
          CHECK (status IN ('INCOMPLETE', 'ACTIVE')),
        details_json TEXT,
        product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(barcode)
      );

      CREATE INDEX IF NOT EXISTS idx_product_drafts_status
      ON product_drafts(status, barcode);
    `);
    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(8, 'barcode_product_drafts', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 9').get()) {
    const purchaseItemColumns = db
      .prepare('PRAGMA table_info(purchase_items)')
      .all() as Array<{ name: string }>;

    if (!purchaseItemColumns.some((column) => column.name === 'supplier_batch_number')) {
      db.exec(
        'ALTER TABLE purchase_items ADD COLUMN supplier_batch_number TEXT'
      );
    }

    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(9, 'supplier_printed_batch_number', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 10').get()) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_batches_fifo
      ON product_batches(product_id, is_active, expiry_date, created_at, id);

      CREATE INDEX IF NOT EXISTS idx_stock_movements_batch
      ON stock_movements(batch_id, product_id, ref_type, ref_id);

      CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase
      ON purchase_items(purchase_id, product_id, batch_id);

      CREATE INDEX IF NOT EXISTS idx_sale_items_sale_batch
      ON sale_items(sale_id, product_id, batch_id);

      CREATE INDEX IF NOT EXISTS idx_products_lookup
      ON products(is_active, barcode, short_code, sku);
    `);
    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(10, 'inventory_fifo_and_lookup_indexes', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 11').get()) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS supplier_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_number TEXT NOT NULL UNIQUE,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
        supplier_credit_note_number TEXT,
        notes TEXT,
        total_paise INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS supplier_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_return_id INTEGER NOT NULL REFERENCES supplier_returns(id) ON DELETE RESTRICT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        batch_id INTEGER NOT NULL REFERENCES product_batches(id) ON DELETE RESTRICT,
        product_name TEXT NOT NULL,
        batch_code TEXT NOT NULL,
        supplier_batch_number TEXT,
        returned_qty REAL NOT NULL,
        unit_cost_paise INTEGER NOT NULL,
        line_total_paise INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_supplier_returns_supplier_date
      ON supplier_returns(supplier_id, created_at, id);

      CREATE INDEX IF NOT EXISTS idx_supplier_return_items_batch
      ON supplier_return_items(batch_id, supplier_return_id);

      INSERT OR IGNORE INTO sequences (doc_type, prefix, next_number)
      VALUES ('SUPPLIER_RETURN', 'RET-', 1);
    `);
    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(11, 'supplier_returns', new Date().toISOString());
  }

  if (!db.prepare('SELECT version FROM schema_migrations WHERE version = 12').get()) {
    const returnItemColumns = db
    .prepare('PRAGMA table_info(supplier_return_items)')
    .all() as Array<{ name: string }>;
    if (!returnItemColumns.some((column) => column.name === 'purchase_item_id')) {
    db.exec(`
      ALTER TABLE supplier_return_items
      ADD COLUMN purchase_item_id INTEGER
      REFERENCES purchase_items(id) ON DELETE RESTRICT
    `);
    }
    db.exec(`
    CREATE INDEX IF NOT EXISTS idx_supplier_return_items_purchase_item
    ON supplier_return_items(purchase_item_id);
    `);
    db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(12, 'supplier_return_purchase_item_link', new Date().toISOString());
  }
}

/** Copies an existing installation once, before the account tables are added. */
function backupBeforeUpgrade(db: Database.Database): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'schema_migrations'").get();
  if (!exists || db.prepare('SELECT 1 FROM schema_migrations WHERE version = 5').get()) return;

  const target = path.join(getBackupDir(), 'pre-auth-upgrade.sqlite');
  if (fs.existsSync(target)) return;
  // Write to a temporary name so an interrupted copy is never mistaken for a good one.
  const temp = `${target}.tmp`;
  fs.rmSync(temp, { force: true });
  db.prepare('VACUUM INTO ?').run(temp);
  fs.renameSync(temp, target);
}

export function runMigrations(db: Database.Database): void {
  const hasMigrations = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
  ).get();
  if (hasMigrations) {
    const currentVersion = db.prepare(
      'SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations'
    ).get() as { version: number };
    if (currentVersion.version > LATEST_SCHEMA_VERSION) {
      throw new Error(
        `Database schema version ${currentVersion.version} is newer than the supported version ${LATEST_SCHEMA_VERSION}.`
      );
    }
  }
  backupBeforeUpgrade(db);
  // All or nothing: a failure leaves the database as it was.
  db.transaction(() => applyMigrations(db))();
}
