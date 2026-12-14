import type Database from 'better-sqlite3';

export function runMigrations(db: Database.Database): void {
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
    db.exec(`
      ALTER TABLE purchases
      ADD COLUMN supplier_invoice_number TEXT;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_supplier_invoice
      ON purchases(supplier_id, supplier_invoice_number)
      WHERE supplier_invoice_number IS NOT NULL
        AND supplier_invoice_number != '';
    `);

    db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(3, 'supplier_invoice_number', new Date().toISOString());
  }
}


