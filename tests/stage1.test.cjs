const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');

// Use a throwaway folder so the real database is never touched.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => dir } };
  return load.call(this, request, ...rest);
};
const out = path.join(__dirname, '..', 'dist-electron');
const get = (m) => require(path.join(out, 'electron', m));
const { getDb } = get('db/connection');
const { runMigrations } = get('db/migrations');
const auth = get('services/auth/authService');
const { canAccess } = get('services/auth/permissions');
const { IPC } = require(path.join(out, 'src/shared/channels'));
const pin = get('services/security');
const settings = get('services/settingsService');
const products = get('services/productService');
const purchases = get('services/purchaseService');
const sales = get('services/salesService');
const owner = { email: 'owner@shop.in', name: 'Owner', password: 'owner-pass-1' };
const staff = { email: 'staff@shop.in', name: 'Staff', password: 'staff-pass-1' };
let codes;

test('upgrade keeps data, backs up once and is repeat-safe', () => {
  const db = getDb();
  runMigrations(db);
  db.exec("DROP TABLE recovery_codes; DROP TABLE users; ALTER TABLE audit_logs DROP COLUMN user_id; DELETE FROM schema_migrations WHERE version >= 5");
  db.prepare("INSERT INTO suppliers (name, created_at) VALUES ('Keep Me', 'now')").run();
  runMigrations(db);
  runMigrations(db);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM suppliers').get().c, 1);
  assert.ok(fs.existsSync(path.join(dir, 'backups', 'pre-auth-upgrade.sqlite')));
});

test('owner setup requires the existing PIN and happens once', async () => {
  pin.setCounterPin(null, '4321');
  await assert.rejects(auth.createOwner({ ...owner, currentPin: '0000' }));
  ({ recoveryCodes: codes } = await auth.createOwner({ ...owner, currentPin: '4321' }));
  await assert.rejects(auth.createOwner({ ...owner, email: 'x@shop.in', currentPin: '4321' }));
  const stored = getDb().prepare('SELECT password_hash h FROM users').get().h;
  assert.match(stored, /^\$argon2id\$/);
});

test('product identifiers cannot be duplicated', async () => {
  await auth.login(owner.email, owner.password);

  const baseProduct = {
    sku: 'TEST-100',
    barcode: 'BAR-100',
    shortCode: 'SHORT-100',
    name: 'Test Product',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 5,
    taxInclusive: true,
    hsnCode: '1905',
    reorderLevel: 10,
  };

  products.saveProduct(baseProduct);

  assert.throws(
    () => products.saveProduct({ ...baseProduct, name: 'Another Product' }),
    /SKU.*already assigned/i
  );

  assert.throws(
    () => products.saveProduct({
      ...baseProduct,
      sku: 'TEST-101',
      barcode: 'bar-100',
    }),
    /Barcode.*already assigned/i
  );

  assert.throws(
    () => products.saveProduct({
      ...baseProduct,
      sku: 'TEST-102',
      barcode: 'BAR-102',
      shortCode: 'short-100',
    }),
    /Short code.*already assigned/i
  );
});

test('employees cannot manage accounts or reach owner channels', async () => {
  await auth.login(owner.email, owner.password);
  await auth.createEmployee(staff);
  await auth.login(staff.email, staff.password);
  await assert.rejects(auth.createEmployee({ ...staff, email: 'y@shop.in' }), /Owner access/);
  for (const c of ['SALES_CREATE', 'PRINT_RECEIPT_80MM', 'HELD_BILLS_RESUME']) {
    assert.ok(canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  for (const c of ['BACKUP_RESTORE', 'SALES_LIST', 'SETTINGS_UPDATE', 'PRODUCTS_SAVE']) {
    assert.ok(!canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  assert.ok(!canAccess(IPC.SALES_CREATE, null));
});

test('deactivation ends the session', async () => {
  await auth.login(owner.email, owner.password);
  const [employee] = auth.listEmployees();
  await auth.updateEmployee(employee.id, { isActive: false });
  await assert.rejects(auth.login(staff.email, staff.password));
});

test('recovery code works once', async () => {
  await auth.resetWithRecoveryCode(owner.email, codes[0], 'new-owner-pass');
  await assert.rejects(auth.resetWithRecoveryCode(owner.email, codes[0], 'another-pass'));
  assert.ok(await auth.login(owner.email, 'new-owner-pass'));
});

test('five wrong passwords lock the account', async () => {
  for (let i = 0; i < 5; i++) await assert.rejects(auth.login(owner.email, 'wrong-password'));
  await assert.rejects(auth.login(owner.email, 'new-owner-pass'), /locked/);
  assert.equal(auth.getCurrentUser(), null);
});

test('settings update cannot touch the PIN', () => {
  const before = getDb().prepare("SELECT value FROM settings WHERE key = 'pinHash'").get().value;
  settings.updateStoreSettings({ storeName: 'New Name', pinHash: 'x', pinEnabled: false });
  assert.equal(getDb().prepare("SELECT value FROM settings WHERE key = 'pinHash'").get().value, before);
  assert.equal(settings.getStoreSettings().pinEnabled, true);
});

test('IPC guard denies, redacts costs and records the user', async () => {
  const { guard } = get('services/auth/guard');
  const run = () => ({ ok: true, data: [{ batches: [{ id: 1, purchaseRatePaise: 5 }] }] });
  auth.logout();
  assert.equal((await guard(IPC.PRODUCTS_LIST, run)).error.code, 'AUTH_REQUIRED');
  getDb().prepare('UPDATE users SET locked_until = 0, is_active = 1').run();
  const user = await auth.login(staff.email, staff.password);
  assert.equal((await guard(IPC.BACKUP_RESTORE, () => assert.fail('ran'))).error.code, 'FORBIDDEN');
  assert.deepEqual((await guard(IPC.PRODUCTS_LIST, run)).data, [{ batches: [{ id: 1 }] }]);
  assert.equal(getDb().prepare("SELECT user_id u FROM audit_logs WHERE action = 'LOGIN' ORDER BY id DESC").get().u, user.id);
});

test('restoring an old backup keeps current accounts', async () => {
  const backup = get('services/backupService');
  const old = path.join(dir, 'backups', 'pre-auth-upgrade.sqlite');
  const before = getDb().prepare('SELECT * FROM users ORDER BY id').all();
  await backup.restoreBackupFile(old);
  assert.deepEqual(getDb().prepare('SELECT * FROM users ORDER BY id').all(), before);
  assert.ok(getDb().prepare('SELECT COUNT(*) c FROM recovery_codes').get().c > 0);
});

test('barcode drafts are isolated, deduplicated and activate once', () => {
  const first = products.ensureBarcodeDraft('NEW-BARCODE-001');
  const repeated = products.ensureBarcodeDraft('NEW-BARCODE-001');
  assert.equal(first.id, repeated.id);

  const db = getDb();
  assert.equal(db.prepare("SELECT COUNT(*) c FROM product_drafts WHERE barcode = 'NEW-BARCODE-001'").get().c, 1);
  assert.equal(products.lookupProductsByCode('NEW-BARCODE-001').length, 0);

  const draftInput = {
    sku: 'DRAFT-001',
    barcode: 'NEW-BARCODE-001',
    name: 'Draft Activated Product',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 5,
    taxInclusive: true,
    hsnCode: '1905',
    reorderLevel: 10,
  };
  const activated = products.saveBarcodeDraft(first.id, draftInput);
  assert.equal(activated.barcode, 'NEW-BARCODE-001');
  assert.equal(products.lookupProductsByCode('NEW-BARCODE-001').length, 1);
  assert.equal(db.prepare("SELECT status FROM product_drafts WHERE id = ?").get(first.id).status, 'ACTIVE');
  assert.throws(() => products.saveBarcodeDraft(first.id, draftInput), /already activated/i);
});

test('existing barcode resolves without creating a draft', () => {
  const result = products.ensureBarcodeDraft('NEW-BARCODE-001');
  assert.equal(result.name, 'Draft Activated Product');
  assert.equal(getDb().prepare("SELECT COUNT(*) c FROM product_drafts WHERE barcode = 'NEW-BARCODE-001'").get().c, 1);
});

test('purchase creates brand-new batch and uses billed quantity for cost', () => {
  const db = getDb();
  const supplierId = db.prepare(
    "INSERT INTO suppliers (name, state_code, is_active, created_at) VALUES ('Part6 Supplier', '33', 1, 'now')"
  ).run().lastInsertRowid;

  const product = products.saveProduct({
    sku: 'PURCHASE-TEST',
    barcode: 'PURCHASE-BAR',
    name: 'Purchase Test Product',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 5,
    taxInclusive: true,
    hsnCode: '1905',
    reorderLevel: 1,
  });

  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, purchase_rate_paise, created_at, updated_at)
    VALUES (?, ?, NULL, 'now', 'now')
  `).run(supplierId, product.id);

  const beforeBatches = db.prepare(
    'SELECT COUNT(*) c FROM product_batches WHERE product_id = ?'
  ).get(product.id).c;

  const purchase = purchases.createPurchase({
    supplierId: Number(supplierId),
    invoiceDate: '2026-12-16',
    supplierInvoiceNumber: 'SUP-INV-001',
    lines: [{
      productId: product.id,
      batchCode: '',
      supplierBatchNumber: 'SUPPLIED-X',
      mrpPaise: 10000,
      purchaseRatePaise: 8000,
      sellingPricePaise: 12000,
      billedQty: 10,
      freeQty: 2,
      gstRatePercent: 5,
      taxInclusive: true,
    }],
  });

  assert.equal(purchase.lines.length, 1);
  assert.equal(purchase.lines[0].supplierBatchNumber, 'SUPPLIED-X');
  assert.equal(purchase.lines[0].batchCode, 'B-01');
  assert.equal(purchase.lines[0].billedQty, 10);
  assert.equal(purchase.lines[0].freeQty, 2);
  assert.equal(purchase.totalPaise, 80000);

  const afterCount = db.prepare(
    'SELECT COUNT(*) c FROM product_batches WHERE product_id = ?'
  ).get(product.id).c;
  assert.equal(afterCount, beforeBatches + 1);

  const newBatch = db.prepare(
    'SELECT * FROM product_batches WHERE id = ?'
  ).get(purchase.lines[0].batchId);
  assert.equal(newBatch.stock_qty, 12);
  assert.equal(
    db.prepare('SELECT COALESCE(SUM(stock_qty), 0) s FROM product_batches WHERE product_id = ?')
      .get(product.id).s,
    12
  );
});

test('quantities reject more than three decimal places', () => {
  assert.throws(
    () => sales.previewSale({
      items: [{ productId: 1, batchId: 1, qty: 1.1234 }],
    }),
    /3 decimal places/
  );
});

test('FIFO allocation excludes expired and cancelled sale restores exact batch', () => {
  const db = getDb();
  const product = products.saveProduct({
    sku: 'FIFO-TEST',
    barcode: 'FIFO-BAR',
    name: 'FIFO Test Product',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 5,
    taxInclusive: true,
    hsnCode: '1905',
    reorderLevel: 1,
  });

  const now = new Date().toISOString();
  const first = db.prepare(`
    INSERT INTO product_batches
      (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
    VALUES (?, 'B-01', 10000, 7000, 9000, 1.5, NULL, 1, ?)
  `).run(product.id, '2026-01-01T00:00:00.000Z');
  const firstId = Number(first.lastInsertRowid);

  db.prepare(`
    INSERT INTO product_batches
      (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
    VALUES (?, 'B-02', 10000, 7000, 9000, 2, '2026-12-15', 1, ?)
  `).run(product.id, now);

  const second = db.prepare(`
    INSERT INTO product_batches
      (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
    VALUES (?, 'B-03', 10000, 7000, 9000, 5, NULL, 1, ?)
  `).run(product.id, '2026-12-16T00:00:00.000Z');
  const thirdId = Number(second.lastInsertRowid);

  const preview = sales.previewSale({
    items: [{ productId: product.id, batchId: 0, qty: 2.25 }],
  });
  assert.equal(preview.lines[0].batchId, firstId);
  assert.equal(preview.lines[0].qty, 1.5);
  assert.equal(preview.lines[1].batchId, thirdId);
  assert.equal(preview.lines[1].qty, 0.75);

  const sale = sales.createSale({
    items: [{ productId: product.id, batchId: 0, qty: 2.25 }],
    customerName: 'FIFO Customer',
    paymentMode: 'CASH',
    cashAmountPaise: preview.grandTotalPaise,
  });

  assert.equal(sale.lines[0].batchId, firstId);
  assert.equal(sale.lines[0].qty, 1.5);
  assert.equal(sale.lines[1].batchId, thirdId);
  assert.equal(sale.lines[1].qty, 0.75);
  const filtered = sales.listSales({
    search: 'FIFO Customer',
    customerType: 'REGISTERED',
    paymentMode: 'CASH',
    status: 'COMPLETED',
  });
  assert.ok(filtered.some((row) => row.id === sale.id));

  const cancelled = sales.cancelSale(sale.id, 'Test batch-accurate return');
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(firstId).stock_qty, 1.5);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(thirdId).stock_qty, 5);
});
