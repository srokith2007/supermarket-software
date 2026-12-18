const { test, after } = require('node:test');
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
const { closeDb } = get('db/connection');
const { runMigrations } = get('db/migrations');
const auth = get('services/auth/authService');
const { canAccess } = get('services/auth/permissions');
const { IPC } = require(path.join(out, 'src/shared/channels'));
const pin = get('services/security');
const settings = get('services/settingsService');
const products = get('services/productService');
const purchases = get('services/purchaseService');
const supplierReturns = get('services/supplierReturnService');
const sales = get('services/salesService');
const { guard } = get('services/auth/guard');

after(() => {
  try {
    closeDb();
  } finally {
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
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

test('purchase and supplier-return reversals preserve source records and movements', async () => {
  const db = getDb();
  await auth.login(owner.email, owner.password);

  const supplierId = Number(db.prepare(`
    INSERT INTO suppliers (name, state_code, is_active, created_at)
    VALUES ('Reversal Test Supplier', '33', 1, 'now')
  `).run().lastInsertRowid);
  const createMappedProduct = (sku) => {
    const product = products.saveProduct({
      sku,
      name: sku,
      category: 'General',
      unit: 'PCS',
      gstRatePercent: 0,
      taxInclusive: false,
      hsnCode: '1905',
      reorderLevel: 1,
    });
    db.prepare(`
      INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
      VALUES (?, ?, 'now', 'now')
    `).run(supplierId, product.id);
    return product;
  };
  const createPurchase = (product, invoice) => purchases.createPurchase({
    supplierId,
    invoiceDate: '2026-12-18',
    supplierInvoiceNumber: invoice,
    lines: [{
      productId: product.id,
      batchCode: '',
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 9000,
      billedQty: 5,
      freeQty: 1,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });

  const directProduct = createMappedProduct('REVERSAL-PURCHASE-001');
  const purchase = createPurchase(directProduct, 'REVERSAL-PURCHASE-INV');
  const purchaseBatchId = purchase.lines[0].batchId;
  const originalPurchaseMovementCount = db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE ref_type = 'PURCHASE' AND ref_id = ?
  `).get(purchase.id).c;
  assert.deepEqual(purchases.deletePurchase(purchase.id), { reversed: true });
  assert.equal(db.prepare('SELECT COUNT(*) c FROM purchases WHERE id = ?').get(purchase.id).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM purchase_items WHERE purchase_id = ?').get(purchase.id).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM product_batches WHERE id = ?').get(purchaseBatchId).c, 1);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(purchaseBatchId).stock_qty, 0);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements WHERE ref_type = 'PURCHASE' AND ref_id = ?
  `).get(purchase.id).c, originalPurchaseMovementCount);
  assert.equal(db.prepare(`
    SELECT delta_qty FROM stock_movements
    WHERE reason = 'PURCHASE_REVERSAL' AND ref_type = 'PURCHASE_REVERSAL' AND ref_id = ?
  `).get(purchase.id).delta_qty, -6);
  assert.equal(purchases.getPurchaseById(purchase.id).isReversed, true);
  assert.throws(() => purchases.deletePurchase(purchase.id), /already been reversed/);
  assert.equal(supplierReturns.listSupplierReturnableItems(supplierId)
    .some((item) => item.batchId === purchaseBatchId), false);

  const returnProduct = createMappedProduct('REVERSAL-RETURN-001');
  const returnPurchase = createPurchase(returnProduct, 'REVERSAL-RETURN-INV');
  const returnBatchId = returnPurchase.lines[0].batchId;
  const returned = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: returnProduct.id,
      batchId: returnBatchId,
      returnedQty: 2,
      purchaseItemId: returnPurchase.lines[0].id,
    }],
  });
  const originalReturnMovementCount = db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(returned.id).c;
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(returnBatchId).stock_qty, 4);
  assert.deepEqual(supplierReturns.deleteSupplierReturn(returned.id), { reversed: true });
  assert.equal(db.prepare('SELECT COUNT(*) c FROM supplier_returns WHERE id = ?').get(returned.id).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM supplier_return_items WHERE supplier_return_id = ?').get(returned.id).c, 1);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(returnBatchId).stock_qty, 6);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(returned.id).c, originalReturnMovementCount);
  assert.equal(db.prepare(`
    SELECT delta_qty FROM stock_movements
    WHERE reason = 'RETURN_REVERSAL'
      AND ref_type = 'SUPPLIER_RETURN_REVERSAL' AND ref_id = ?
  `).get(returned.id).delta_qty, 2);
  assert.equal(supplierReturns.getSupplierReturnById(returned.id).isReversed, true);
  assert.throws(() => supplierReturns.deleteSupplierReturn(returned.id), /already been reversed/);
  assert.equal(supplierReturns.listSupplierReturnableItems(supplierId)
    .find((item) => item.batchId === returnBatchId).previouslyReturnedQty, 0);

  const duplicateLinePurchase = createPurchase(returnProduct, 'REVERSAL-DUPLICATE-LINE-INV');
  const duplicateBatchId = duplicateLinePurchase.lines[0].batchId;
  const duplicateReturnId = Number(db.prepare(`
    INSERT INTO supplier_returns (return_number, supplier_id, total_paise, created_at)
    VALUES ('RET-DUPLICATE-BATCH-REV', ?, 14000, 'now')
  `).run(supplierId).lastInsertRowid);
  const addLegacyReturnLine = db.prepare(`
    INSERT INTO supplier_return_items (
      supplier_return_id, product_id, batch_id, product_name, batch_code,
      returned_qty, unit_cost_paise, line_total_paise, purchase_item_id
    ) VALUES (?, ?, ?, ?, ?, ?, 7000, ?, ?)
  `);
  addLegacyReturnLine.run(duplicateReturnId, returnProduct.id, duplicateBatchId, returnProduct.name,
    duplicateLinePurchase.lines[0].batchCode, 0.75, 5250, duplicateLinePurchase.lines[0].id);
  addLegacyReturnLine.run(duplicateReturnId, returnProduct.id, duplicateBatchId, returnProduct.name,
    duplicateLinePurchase.lines[0].batchCode, 1.25, 8750, duplicateLinePurchase.lines[0].id);
  db.prepare('UPDATE product_batches SET stock_qty = stock_qty - 2 WHERE id = ?').run(duplicateBatchId);
  for (const quantity of [-0.75, -1.25]) {
    db.prepare(`
      INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
      VALUES (?, ?, ?, 'RETURN', 'SUPPLIER_RETURN', ?, 'legacy multi-line return', 'now')
    `).run(returnProduct.id, duplicateBatchId, quantity, duplicateReturnId);
  }
  assert.deepEqual(supplierReturns.deleteSupplierReturn(duplicateReturnId), { reversed: true });
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(duplicateBatchId).stock_qty, 6);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM supplier_return_items WHERE supplier_return_id = ?
  `).get(duplicateReturnId).c, 2);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(duplicateReturnId).c, 2);
  assert.equal(db.prepare(`
    SELECT delta_qty FROM stock_movements
    WHERE reason = 'RETURN_REVERSAL' AND ref_type = 'SUPPLIER_RETURN_REVERSAL' AND ref_id = ?
  `).get(duplicateReturnId).delta_qty, 2);
});

test('purchase and supplier-return reversals reject later activity and preserve data on rollback', async () => {
  const db = getDb();
  await auth.login(owner.email, owner.password);
  const supplierId = Number(db.prepare(`
    INSERT INTO suppliers (name, state_code, is_active, created_at)
    VALUES ('Reversal Safety Supplier', '33', 1, 'now')
  `).run().lastInsertRowid);

  const product = products.saveProduct({
    sku: 'REVERSAL-SAFETY-001',
    name: 'Reversal Safety',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 0,
    taxInclusive: false,
    hsnCode: '1905',
    reorderLevel: 1,
  });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplierId, product.id);
  const createPurchase = (invoice) => purchases.createPurchase({
    supplierId,
    invoiceDate: '2026-12-18',
    supplierInvoiceNumber: invoice,
    lines: [{
      productId: product.id,
      batchCode: '',
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 9000,
      billedQty: 5,
      freeQty: 0,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });

  const laterPurchase = createPurchase('REVERSAL-LATER-INV');
  const laterBatch = laterPurchase.lines[0].batchId;
  db.prepare(`
    UPDATE product_batches SET stock_qty = stock_qty - 1 WHERE id = ?
  `).run(laterBatch);
  db.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
    VALUES (?, ?, -1, 'DAMAGE', 'TEST', NULL, 'test subsequent operation', 'now')
  `).run(product.id, laterBatch);
  const beforeUnsafe = db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(laterBatch).stock_qty;
  assert.throws(() => purchases.deletePurchase(laterPurchase.id), /stock changes|subsequent stock history/);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(laterBatch).stock_qty, beforeUnsafe);
  assert.equal(purchases.getPurchaseById(laterPurchase.id).isReversed, false);

  const missingMovementPurchase = createPurchase('REVERSAL-MISSING-INV');
  const missingBatch = missingMovementPurchase.lines[0].batchId;
  db.prepare(`
    DELETE FROM stock_movements
    WHERE reason = 'PURCHASE' AND ref_type = 'PURCHASE' AND ref_id = ?
  `).run(missingMovementPurchase.id);
  assert.throws(() => purchases.deletePurchase(missingMovementPurchase.id), /missing or inconsistent/i);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(missingBatch).stock_qty, 5);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM purchases WHERE id = ?').get(missingMovementPurchase.id).c, 1);

  const rollbackPurchase = createPurchase('REVERSAL-ROLLBACK-INV');
  const rollbackBatch = rollbackPurchase.lines[0].batchId;
  db.exec(`
    CREATE TRIGGER reject_purchase_reversal
    BEFORE INSERT ON stock_movements
    WHEN NEW.reason = 'PURCHASE_REVERSAL'
    BEGIN SELECT RAISE(ABORT, 'forced reversal failure'); END
  `);
  try {
    assert.throws(() => purchases.deletePurchase(rollbackPurchase.id), /forced reversal failure/);
  } finally {
    db.exec('DROP TRIGGER reject_purchase_reversal');
  }
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(rollbackBatch).stock_qty, 5);
  assert.equal(purchases.getPurchaseById(rollbackPurchase.id).isReversed, false);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements WHERE reason = 'PURCHASE' AND ref_id = ?
  `).get(rollbackPurchase.id).c, 1);

  const returnPurchase = createPurchase('REVERSAL-RETURN-SAFETY-INV');
  const returnBatchId = returnPurchase.lines[0].batchId;
  const returnRecord = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: returnBatchId,
      returnedQty: 1,
      purchaseItemId: returnPurchase.lines[0].id,
    }],
  });
  db.prepare('UPDATE product_batches SET stock_qty = stock_qty - 0.5 WHERE id = ?').run(returnBatchId);
  db.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
    VALUES (?, ?, -0.5, 'DAMAGE', 'TEST', NULL, 'test later movement', 'now')
  `).run(product.id, returnBatchId);
  const returnStockBefore = db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(returnBatchId).stock_qty;
  assert.throws(() => supplierReturns.deleteSupplierReturn(returnRecord.id), /subsequent stock activity/);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(returnBatchId).stock_qty, returnStockBefore);
  assert.equal(supplierReturns.getSupplierReturnById(returnRecord.id).isReversed, false);

  const missingReturnPurchase = createPurchase('REVERSAL-RETURN-MISSING-INV');
  const missingReturn = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: missingReturnPurchase.lines[0].batchId,
      returnedQty: 1,
      purchaseItemId: missingReturnPurchase.lines[0].id,
    }],
  });
  const missingReturnBatch = missingReturnPurchase.lines[0].batchId;
  db.prepare(`
    DELETE FROM stock_movements
    WHERE reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).run(missingReturn.id);
  const missingReturnStock = db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?')
    .get(missingReturnBatch).stock_qty;
  assert.throws(() => supplierReturns.deleteSupplierReturn(missingReturn.id), /missing or inconsistent/);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(missingReturnBatch).stock_qty, missingReturnStock);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM supplier_returns WHERE id = ?').get(missingReturn.id).c, 1);

  const rollbackReturnPurchase = createPurchase('REVERSAL-RETURN-ROLLBACK-INV');
  const rollbackReturn = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: rollbackReturnPurchase.lines[0].batchId,
      returnedQty: 1,
      purchaseItemId: rollbackReturnPurchase.lines[0].id,
    }],
  });
  const rollbackReturnBatch = rollbackReturnPurchase.lines[0].batchId;
  const rollbackReturnStock = db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?')
    .get(rollbackReturnBatch).stock_qty;
  db.exec(`
    CREATE TRIGGER reject_return_reversal
    BEFORE INSERT ON stock_movements
    WHEN NEW.reason = 'RETURN_REVERSAL'
    BEGIN SELECT RAISE(ABORT, 'forced return reversal failure'); END
  `);
  try {
    assert.throws(() => supplierReturns.deleteSupplierReturn(rollbackReturn.id), /forced return reversal failure/);
  } finally {
    db.exec('DROP TRIGGER reject_return_reversal');
  }
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?').get(rollbackReturnBatch).stock_qty, rollbackReturnStock);
  assert.equal(supplierReturns.getSupplierReturnById(rollbackReturn.id).isReversed, false);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(rollbackReturn.id).c, 1);
});

test('supplier returns stay linked to exact purchase items when purchases share a batch', async () => {
  const db = getDb();
  await auth.login(owner.email, owner.password);
  const supplierId = Number(db.prepare(`
    INSERT INTO suppliers (name, state_code, is_active, created_at)
    VALUES ('Shared Batch Source Supplier', '33', 1, 'now')
  `).run().lastInsertRowid);
  const product = products.saveProduct({
    sku: 'SHARED-BATCH-SOURCE-001',
    name: 'Shared Batch Source',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 0,
    taxInclusive: false,
    hsnCode: '1905',
    reorderLevel: 1,
  });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplierId, product.id);
  const makePurchase = (invoice, quantity, rate) => purchases.createPurchase({
    supplierId,
    invoiceDate: '2026-12-18',
    supplierInvoiceNumber: invoice,
    lines: [{
      productId: product.id,
      batchCode: '',
      mrpPaise: 10000,
      purchaseRatePaise: rate,
      sellingPricePaise: 9000,
      billedQty: quantity,
      freeQty: 0,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });
  const firstPurchase = makePurchase('SHARED-BATCH-INV-1', 5, 6000);
  const secondPurchase = makePurchase('SHARED-BATCH-INV-2', 4, 8000);
  const firstItem = firstPurchase.lines[0];
  const secondItem = secondPurchase.lines[0];
  const firstBatchId = firstItem.batchId;
  const secondBatchId = secondItem.batchId;
  const batchCode = db.prepare('SELECT batch_code FROM product_batches WHERE id = ?')
    .get(firstBatchId).batch_code;

  db.prepare(`
    UPDATE purchase_items SET batch_id = ?, batch_code = ? WHERE id = ?
  `).run(firstBatchId, batchCode, secondItem.id);
  db.prepare(`
    UPDATE stock_movements SET batch_id = ?
    WHERE reason = 'PURCHASE' AND ref_type = 'PURCHASE' AND ref_id = ?
  `).run(firstBatchId, secondPurchase.id);
  db.prepare(`
    UPDATE product_batches SET stock_qty = stock_qty + 4 WHERE id = ?
  `).run(firstBatchId);
  db.prepare('UPDATE product_batches SET stock_qty = 0 WHERE id = ?').run(secondBatchId);

  const eligible = supplierReturns.listSupplierReturnableItems(supplierId)
    .filter((item) => item.batchId === firstBatchId);
  assert.equal(eligible.length, 2);
  assert.deepEqual(eligible.map((item) => ({
    purchaseItemId: item.purchaseItemId,
    purchaseNumbers: item.purchaseNumbers,
    purchasedQty: item.purchasedQty,
    remainingQty: item.remainingQty,
  })), [
    {
      purchaseItemId: firstItem.id,
      purchaseNumbers: firstPurchase.purchaseNumber,
      purchasedQty: 5,
      remainingQty: 5,
    },
    {
      purchaseItemId: secondItem.id,
      purchaseNumbers: secondPurchase.purchaseNumber,
      purchasedQty: 4,
      remainingQty: 4,
    },
  ]);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{ productId: product.id, batchId: firstBatchId, returnedQty: 1 }],
  }), /multiple source purchases; select the original purchase item/);

  const firstReturn = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: firstBatchId,
      returnedQty: 3,
      purchaseItemId: firstItem.id,
    }],
  });
  assert.equal(firstReturn.lines[0].purchaseItemId, firstItem.id);
  assert.equal(firstReturn.lines[0].unitCostPaise, 6000);
  const afterFirstReturn = supplierReturns.listSupplierReturnableItems(supplierId)
    .filter((item) => item.batchId === firstBatchId);
  assert.equal(afterFirstReturn.find((item) => item.purchaseItemId === firstItem.id).remainingQty, 2);
  assert.equal(afterFirstReturn.find((item) => item.purchaseItemId === secondItem.id).remainingQty, 4);

  const secondReturn = supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: firstBatchId,
      returnedQty: 3,
      purchaseItemId: secondItem.id,
    }],
  });
  assert.equal(secondReturn.lines[0].purchaseItemId, secondItem.id);
  assert.equal(secondReturn.lines[0].unitCostPaise, 8000);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: firstBatchId,
      returnedQty: 3,
      purchaseItemId: firstItem.id,
    }],
  }), /exceeds the unreturned quantity of 2/);
  assert.equal(db.prepare('SELECT stock_qty FROM product_batches WHERE id = ?')
    .get(firstBatchId).stock_qty, 3);
  assert.throws(() => purchases.deletePurchase(firstPurchase.id), /linked to a supplier return/);
  assert.throws(() => purchases.deletePurchase(secondPurchase.id), /linked to a supplier return/);

  const legacyReturnId = Number(db.prepare(`
    INSERT INTO supplier_returns (return_number, supplier_id, total_paise, created_at)
    VALUES ('RET-SHARED-BATCH-LEGACY', ?, 6000, 'now')
  `).run(supplierId).lastInsertRowid);
  db.prepare(`
    INSERT INTO supplier_return_items (
      supplier_return_id, product_id, batch_id, product_name, batch_code,
      returned_qty, unit_cost_paise, line_total_paise
    ) VALUES (?, ?, ?, ?, ?, 1, 6000, 6000)
  `).run(legacyReturnId, product.id, firstBatchId, product.name, batchCode);
  db.prepare('UPDATE product_batches SET stock_qty = stock_qty - 1 WHERE id = ?')
    .run(firstBatchId);
  db.prepare(`
    INSERT INTO stock_movements (
      product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at
    ) VALUES (?, ?, -1, 'RETURN', 'SUPPLIER_RETURN', ?, 'unlinked legacy return', 'now')
  `).run(product.id, firstBatchId, legacyReturnId);
  const afterLegacyReturn = supplierReturns.listSupplierReturnableItems(supplierId)
    .filter((item) => item.batchId === firstBatchId);
  assert.equal(afterLegacyReturn.find((item) => item.purchaseItemId === firstItem.id).remainingQty, 1);
  assert.equal(afterLegacyReturn.find((item) => item.purchaseItemId === secondItem.id).remainingQty, 0);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId,
    lines: [{
      productId: product.id,
      batchId: firstBatchId,
      returnedQty: 0.5,
      purchaseItemId: secondItem.id,
    }],
  }), /exceeds the unreturned quantity of 0/);
});

test('employees cannot manage accounts or reach owner channels', async () => {
  await auth.login(owner.email, owner.password);
  await auth.createEmployee(staff);
  await auth.login(staff.email, staff.password);
  await assert.rejects(auth.createEmployee({ ...staff, email: 'y@shop.in' }), /Owner access/);
  for (const c of ['SALES_CREATE', 'PRINT_RECEIPT_80MM', 'HELD_BILLS_RESUME']) {
    assert.ok(canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  for (const c of [
    'BACKUP_RESTORE', 'SALES_LIST', 'SETTINGS_UPDATE', 'PRODUCTS_SAVE',
    'PURCHASES_DELETE', 'SUPPLIER_RETURNS_DELETE',
  ]) {
    assert.ok(!canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  assert.ok(!canAccess(IPC.SALES_CREATE, null));
  assert.throws(() => purchases.deletePurchase(1), /Owner access/);
  assert.throws(() => supplierReturns.deleteSupplierReturn(1), /Owner access/);
  assert.equal((await guard(IPC.PURCHASES_DELETE, () => assert.fail('purchase reversal ran'))).error.code, 'FORBIDDEN');
  assert.equal((await guard(IPC.SUPPLIER_RETURNS_DELETE, () => assert.fail('return reversal ran'))).error.code, 'FORBIDDEN');
});

test('deactivation ends the session', async () => {
  await auth.login(owner.email, owner.password);
  const [employee] = auth.listEmployees();
  await auth.updateEmployee(employee.id, { isActive: false });
  await assert.rejects(auth.login(staff.email, staff.password));
});

test('employee deletion archives the account while preserving its historical audit attribution', async () => {
  await auth.login(owner.email, owner.password);
  const employee = { ...staff, email: 'historical-staff@shop.in' };
  const created = await auth.createEmployee(employee);
  await auth.login(employee.email, employee.password);
  const priorHistoryCount = getDb().prepare(
    'SELECT COUNT(*) c FROM audit_logs WHERE user_id = ?'
  ).get(created.id).c;
  assert.ok(priorHistoryCount > 0);

  await auth.login(owner.email, owner.password);
  await auth.updateEmployee(created.id, { deleted: true });

  const archived = getDb().prepare(
    'SELECT id, is_active FROM users WHERE id = ?'
  ).get(created.id);
  assert.deepEqual(archived, { id: created.id, is_active: 0 });
  assert.ok(getDb().prepare(
    'SELECT 1 FROM audit_logs WHERE user_id = ? AND action = ?'
  ).get(created.id, 'LOGIN'));
  assert.ok(getDb().prepare(
    'SELECT 1 FROM audit_logs WHERE entity = ? AND entity_id = ? AND action = ?'
  ).get('USER', String(created.id), 'USER_DELETED'));
  assert.ok(!auth.listEmployees().some((item) => item.id === created.id));
  await assert.rejects(auth.login(employee.email, employee.password));
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM users WHERE id = ?').get(created.id).c, 1);
});

test('recovery code works once', async () => {
  await auth.resetWithRecoveryCode(owner.email, codes[0], 'new-owner-pass');
  await assert.rejects(auth.resetWithRecoveryCode(owner.email, codes[0], 'another-pass'));
  assert.ok(await auth.login(owner.email, 'new-owner-pass'));
});

test('password validation accepts 8 to 128 characters and rejects outside bounds', async () => {
  await auth.login(owner.email, 'new-owner-pass');
  await assert.rejects(
    auth.createEmployee({
      email: 'short-password@shop.in',
      name: 'Short Password',
      password: '1234567',
    }),
    /8 to 128/
  );
  await auth.login(owner.email, 'new-owner-pass');
  const created = await auth.createEmployee({
    email: 'valid-password@shop.in',
    name: 'Valid Password',
    password: '12345678',
  });
  assert.ok(created.id > 0);
  await assert.rejects(
    auth.updateEmployee(created.id, { password: 'x'.repeat(129) }),
    /8 to 128/
  );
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
  settings.updateStoreSettings({
    storeName: 'Isolated Test Store',
    addressLine1: '1 Test Street',
    cityStatePin: 'Chennai, Tamil Nadu 600001',
    stateCode: '33',
  });
  assert.throws(
    () => sales.previewSale({
      items: [{ productId: 1, batchId: 1, qty: 1.1234 }],
    }),
    /3 decimal places/
  );
});

test('FIFO allocation excludes expired and cancelled sale restores exact batch', () => {
  settings.updateStoreSettings({
    storeName: 'Isolated Test Store',
    addressLine1: '1 Test Street',
    cityStatePin: 'Chennai, Tamil Nadu 600001',
    stateCode: '33',
  });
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
