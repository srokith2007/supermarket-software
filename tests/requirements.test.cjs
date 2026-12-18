const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-requirements-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => dir } };
  }
  return load.call(this, request, ...rest);
};

const out = path.join(__dirname, '..', 'dist-electron');
const get = (moduleName) => require(path.join(out, 'electron', moduleName));
const { getDb } = get('db/connection');
const { closeDb } = get('db/connection');
const { runMigrations } = get('db/migrations');
const products = get('services/productService');
const batches = get('services/batchService');
const purchases = get('services/purchaseService');
const sales = get('services/salesService');
const suppliers = get('services/supplierService');
const supplierReturns = get('services/supplierReturnService');
const settings = get('services/settingsService');
const receipt = get('services/printService');
const auth = get('services/auth/authService');
const dashboard = get('services/dashboardService');
const payment = get('services/paymentService');
const purchasePricing = require(path.join(out, 'src', 'shared', 'purchasePricing'));

runMigrations(getDb());
settings.updateStoreSettings({
  storeName: 'Isolated Test Store',
  addressLine1: '1 Test Street',
  cityStatePin: 'Chennai, Tamil Nadu 600001',
  stateCode: '33',
});

after(() => {
  try {
    closeDb();
  } finally {
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

let nextProductId = 1;
const productInput = (overrides = {}) => ({
  sku: 'DRAFT-TEST-001',
  barcode: 'DRAFT-TEST-BARCODE',
  name: 'Draft Test Product',
  category: 'General',
  unit: 'PCS',
  gstRatePercent: 5,
  taxInclusive: true,
  hsnCode: '1905',
  reorderLevel: 10,
  ...overrides,
});

const createProduct = (overrides = {}) => {
  const suffix = String(nextProductId++).padStart(3, '0');
  return products.saveProduct(productInput({
    sku: `REGRESSION-${suffix}`,
    barcode: `REGRESSION-BAR-${suffix}`,
    name: `Regression Product ${suffix}`,
    ...overrides,
  }));
};

const createSaleInput = (items, overrides = {}) => ({
  items,
  paymentMode: 'CASH',
  cashAmountPaise: 0,
  ...overrides,
});

test('barcode drafts persist details, list for resumption, and stay out of product lookup', () => {
  const first = products.ensureBarcodeDraft('DRAFT-TEST-BARCODE');
  const repeated = products.ensureBarcodeDraft('draft-test-barcode');
  assert.equal(first.id, repeated.id);
  assert.equal(
    getDb().prepare(`
      SELECT COUNT(*) c FROM product_drafts
      WHERE LOWER(TRIM(barcode)) = LOWER(?)
    `).get('DRAFT-TEST-BARCODE').c,
    1
  );

  products.saveBarcodeDraftDetails(first.id, {
    sku: 'DRAFT-TEST-001',
    name: 'Partially Entered Product',
    openingBatch: { mrpRupees: '120.00', openingQty: '4' },
  });

  const drafts = products.ensureBarcodeDraft('');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].id, first.id);
  assert.equal(drafts[0].details.name, 'Partially Entered Product');
  assert.equal(
    products.lookupProductsByCode('DRAFT-TEST-BARCODE').length,
    0
  );
  assert.equal(products.listProducts().length, 0);
});

test('draft activation is atomic and then resolves as an existing product', () => {
  const draft = products.ensureBarcodeDraft('DRAFT-ACTIVATE-BARCODE');
  assert.ok('status' in draft);

  assert.throws(
    () => products.saveBarcodeDraft(draft.id, productInput({
      sku: '',
      name: '',
    })),
    /Product name is required/
  );
  assert.equal(
    getDb().prepare('SELECT status FROM product_drafts WHERE id = ?').get(draft.id).status,
    'INCOMPLETE'
  );
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM products').get().c, 0);

  const active = products.saveBarcodeDraft(draft.id, productInput());
  assert.equal(active.barcode, 'DRAFT-ACTIVATE-BARCODE');
  assert.equal(products.lookupProductsByCode(active.barcode).length, 1);
  assert.equal(products.ensureBarcodeDraft(active.barcode).id, active.id);
  assert.equal(
    getDb().prepare('SELECT COUNT(*) c FROM product_drafts WHERE barcode = ?')
      .get(active.barcode).c,
    1
  );
  assert.equal(
    products.ensureBarcodeDraft('')
      .some((savedDraft) => savedDraft.barcode === active.barcode),
    false
  );
});

test('barcode lookup is exact while manual product search remains available', () => {
  const product = createProduct({
    sku: 'EXACT-SCAN-001',
    barcode: '0123456789',
    name: 'Cereal Special Product',
  });
  assert.equal(products.lookupProductsByCode(product.barcode)[0].id, product.id);
  assert.equal(products.lookupProductsByCode('Cereal Special Product').length, 0);
  assert.ok(products.listProducts('Cereal Special Product').some((item) => item.id === product.id));
});

test('purchase warning requires acknowledgement only when purchase rate is higher', () => {
  assert.equal(purchasePricing.purchasePriceWarningRequired('', '20'), false);
  assert.equal(purchasePricing.purchasePriceWarningRequired('10', '10'), false);
  assert.equal(purchasePricing.purchasePriceWarningRequired('11', '10'), true);
  assert.equal(purchasePricing.canProceedWithPurchasePricing('11', '10', false), false);
  assert.equal(purchasePricing.canProceedWithPurchasePricing('11', '10', true), true);
  assert.equal(purchasePricing.canProceedWithPurchasePricing('10', '11', false), true);
});

test('existing product stock entry creates a new batch, not another product', () => {
  const product = products.saveProduct(productInput({
    sku: 'EXISTING-BATCH-001',
    barcode: 'EXISTING-BATCH-BAR',
    name: 'Existing Batch Product',
  }));
  const productsBefore = getDb().prepare('SELECT COUNT(*) c FROM products').get().c;

  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 8000,
    sellingPricePaise: 12000,
    openingQty: 6,
  });

  assert.equal(batch.batchCode, 'B-01');
  assert.equal(batch.stockQty, 6);
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM products').get().c, productsBefore);
  assert.equal(
    getDb().prepare('SELECT COUNT(*) c FROM product_batches WHERE product_id = ?')
      .get(product.id).c,
    1
  );
});

test('product with supplier mappings is archived without deleting the mapping or audit trail', () => {
  const db = getDb();
  const product = products.saveProduct(productInput({
    sku: 'MAPPED-DELETE-001',
    barcode: 'MAPPED-DELETE-BAR',
    name: 'Supplier-Mapped Product',
  }));
  const supplierId = Number(db.prepare(`
    INSERT INTO suppliers (name, state_code, is_active, created_at)
    VALUES ('Mapping history supplier', '33', 1, 'now')
  `).run().lastInsertRowid);
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplierId, product.id);

  const auditCountBefore = db.prepare(`
    SELECT COUNT(*) c FROM audit_logs WHERE entity = 'PRODUCT' AND entity_id = ?
  `).get(String(product.id)).c;
  const result = products.deleteProduct(product.id);

  assert.deepEqual(result, { deleted: true, archived: true });
  assert.equal(db.prepare('SELECT is_active FROM products WHERE id = ?').get(product.id).is_active, 0);
  assert.equal(
    db.prepare('SELECT COUNT(*) c FROM supplier_products WHERE product_id = ?')
      .get(product.id).c,
    1
  );
  assert.ok(
    db.prepare(`
      SELECT COUNT(*) c FROM audit_logs WHERE entity = 'PRODUCT' AND entity_id = ?
    `).get(String(product.id)).c > auditCountBefore
  );
});

test('batch number sequence does not reuse deactivated or deleted codes', () => {
  const product = createProduct();
  const first = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 0,
  });
  batches.saveBatch({
    id: first.id,
    productId: product.id,
    batchCode: first.batchCode,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    isActive: false,
  });
  const second = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 0,
  });
  getDb().prepare('DELETE FROM product_batches WHERE id = ?').run(second.id);
  const third = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 0,
  });

  assert.deepEqual([first.batchCode, second.batchCode, third.batchCode], ['B-01', 'B-02', 'B-03']);
});

test('editing batch prices preserves its current stock', () => {
  const product = createProduct();
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 12.5,
  });
  const updated = batches.saveBatch({
    id: batch.id,
    productId: product.id,
    batchCode: batch.batchCode,
    mrpPaise: 11000,
    purchaseRatePaise: 8000,
    sellingPricePaise: 13000,
  });

  assert.equal(updated.stockQty, 12.5);
  assert.equal(updated.sellingPricePaise, 13000);
});

test('repeated purchases preserve supplier batch number and bill only billed quantity', () => {
  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Repeated Purchase Supplier',
    stateCode: '33',
  });
  const product = createProduct();
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, product.id);

  const makePurchase = (invoiceNumber) => purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-16',
    supplierInvoiceNumber: invoiceNumber,
    lines: [{
      productId: product.id,
      batchCode: '',
      supplierBatchNumber: 'SUPPLIER-BATCH-77',
      mrpPaise: 10000,
      purchaseRatePaise: 8000,
      sellingPricePaise: 12000,
      billedQty: 10,
      freeQty: 2,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });
  const first = makePurchase('INV-REPEAT-1');
  const second = makePurchase('INV-REPEAT-2');

  assert.equal(first.lines[0].supplierBatchNumber, 'SUPPLIER-BATCH-77');
  assert.equal(second.lines[0].supplierBatchNumber, 'SUPPLIER-BATCH-77');
  assert.notEqual(first.lines[0].batchCode, second.lines[0].batchCode);
  assert.equal(first.totalPaise, 80000);
  assert.equal(second.totalPaise, 80000);
  assert.equal(batches.getBatchById(db, first.lines[0].batchId).stockQty, 12);
  assert.equal(batches.getBatchById(db, second.lines[0].batchId).stockQty, 12);
});

test('one purchase bill creates independent batches for multiple and repeated products atomically', () => {
  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Multi-line Purchase Supplier',
    stateCode: '33',
  });
  const rice = createProduct({ unit: 'KG', gstRatePercent: 5 });
  const wheat = createProduct({ unit: 'KG', gstRatePercent: 18 });
  const unrelated = createProduct({ unit: 'KG' });
  const linkSupplierProduct = db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `);
  linkSupplierProduct.run(supplier.id, rice.id);
  linkSupplierProduct.run(supplier.id, wheat.id);

  const purchase = purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-16',
    supplierInvoiceNumber: 'MULTI-LINE-01',
    lines: [
      {
        productId: rice.id,
        batchCode: '',
        supplierBatchNumber: 'SHARED-PRINTED-LOT',
        mrpPaise: 12000,
        purchaseRatePaise: 8000,
        sellingPricePaise: 10000,
        billedQty: 1.25,
        freeQty: 0.25,
        gstRatePercent: 5,
        taxInclusive: true,
        expiryDate: '2027-12-31',
      },
      {
        productId: wheat.id,
        batchCode: '',
        supplierBatchNumber: 'SHARED-PRINTED-LOT',
        mrpPaise: 8000,
        purchaseRatePaise: 5000,
        sellingPricePaise: 6500,
        billedQty: 2.5,
        freeQty: 0.5,
        gstRatePercent: 18,
        taxInclusive: false,
      },
      {
        productId: rice.id,
        batchCode: '',
        supplierBatchNumber: 'SHARED-PRINTED-LOT',
        mrpPaise: 12000,
        purchaseRatePaise: 9000,
        sellingPricePaise: 11000,
        billedQty: 0.5,
        freeQty: 0,
        gstRatePercent: 0,
        taxInclusive: false,
      },
    ],
  });

  assert.equal(purchase.lines.length, 3);
  assert.deepEqual(purchase.lines.map((line) => line.productId), [rice.id, wheat.id, rice.id]);
  assert.equal(purchase.subtotalPaise, 26524);
  assert.equal(purchase.cgstPaise + purchase.sgstPaise + purchase.igstPaise, 2726);
  assert.equal(purchase.totalPaise, 29250);
  assert.equal(purchase.lines[0].expiryDate, '2027-12-31');
  assert.equal(purchase.lines[0].supplierBatchNumber, 'SHARED-PRINTED-LOT');
  assert.notEqual(purchase.lines[0].batchId, purchase.lines[2].batchId);
  assert.notEqual(purchase.lines[0].batchCode, purchase.lines[2].batchCode);
  assert.equal(batches.getBatchById(db, purchase.lines[0].batchId).stockQty, 1.5);
  assert.equal(batches.getBatchById(db, purchase.lines[1].batchId).stockQty, 3);
  assert.equal(batches.getBatchById(db, purchase.lines[2].batchId).stockQty, 0.5);

  const before = {
    purchases: db.prepare('SELECT COUNT(*) c FROM purchases').get().c,
    batches: db.prepare('SELECT COUNT(*) c FROM product_batches').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
  };
  assert.throws(() => purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-16',
    lines: [
      {
        productId: rice.id,
        batchCode: '',
        mrpPaise: 10000,
        purchaseRatePaise: 5000,
        sellingPricePaise: 8000,
        billedQty: 1.234,
        freeQty: 0.001,
        gstRatePercent: 0,
        taxInclusive: false,
      },
      {
        productId: unrelated.id,
        batchCode: '',
        mrpPaise: 10000,
        purchaseRatePaise: 5000,
        sellingPricePaise: 8000,
        billedQty: 1,
        freeQty: 0,
        gstRatePercent: 0,
        taxInclusive: false,
      },
    ],
  }), /not linked to the selected supplier/);
  assert.deepEqual({
    purchases: db.prepare('SELECT COUNT(*) c FROM purchases').get().c,
    batches: db.prepare('SELECT COUNT(*) c FROM product_batches').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
  }, before);
});

test('GST calculations handle paise precision and split tax by transaction state', () => {
  const inclusive = createProduct({
    gstRatePercent: 5,
    taxInclusive: true,
  });
  const inclusiveBatch = batches.createBatchWithOpeningStock({
    productId: inclusive.id,
    mrpPaise: 9000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 10001,
    openingQty: 2,
  });
  const sameState = sales.previewSale({
    items: [{ productId: inclusive.id, batchId: inclusiveBatch.id, qty: 1 }],
    customerStateCode: '33',
  });
  assert.equal(sameState.lines[0].lineTotalPaise, 10001);
  assert.equal(sameState.grandTotalPaise - sameState.roundOffPaise, 10001);
  assert.equal(sameState.igstPaise, 0);
  assert.equal(sameState.cgstPaise + sameState.sgstPaise, 476);
  assert.equal(sameState.taxablePaise + sameState.cgstPaise + sameState.sgstPaise, 10001);

  const exclusive = createProduct({
    gstRatePercent: 5,
    taxInclusive: false,
  });
  const exclusiveBatch = batches.createBatchWithOpeningStock({
    productId: exclusive.id,
    mrpPaise: 15000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 10001,
    openingQty: 2,
  });
  const interState = sales.previewSale({
    items: [{ productId: exclusive.id, batchId: exclusiveBatch.id, qty: 1 }],
    customerStateCode: '29',
  });
  assert.equal(interState.taxablePaise, 10001);
  assert.equal(interState.igstPaise, 500);
  assert.equal(interState.cgstPaise, 0);
  assert.equal(interState.sgstPaise, 0);
  assert.equal(interState.grandTotalPaise - interState.roundOffPaise, 10501);
});

test('insufficient stock rejects a sale atomically without changing sale or movement history', () => {
  const db = getDb();
  const product = createProduct();
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 1,
  });
  const before = {
    sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  };

  assert.throws(
    () => sales.createSale(createSaleInput([
      { productId: product.id, batchId: batch.id, qty: 2 },
    ])),
    /Insufficient stock/
  );
  assert.deepEqual({
    sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  }, before);
});

test('sale cancellation restores stock to the exact sold batch and leaves receipt data available', () => {
  const product = createProduct();
  const olderBatch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 10000,
    openingQty: 2,
  });
  const newerBatch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 3,
  });
  const sale = sales.createSale(createSaleInput([
    { productId: product.id, batchId: newerBatch.id, qty: 1 },
  ], { customerName: 'Receipt Regression Customer' }));
  assert.equal(batches.getBatchById(getDb(), olderBatch.id).stockQty, 2);
  assert.equal(batches.getBatchById(getDb(), newerBatch.id).stockQty, 2);

  const receipt = sales.getSaleById(sale.id);
  assert.equal(receipt.invoiceNumber, sale.invoiceNumber);
  assert.equal(receipt.lines[0].batchId, newerBatch.id);
  assert.equal(receipt.customerName, 'Receipt Regression Customer');

  sales.cancelSale(sale.id, 'Regression cancellation');
  assert.equal(batches.getBatchById(getDb(), olderBatch.id).stockQty, 2);
  assert.equal(batches.getBatchById(getDb(), newerBatch.id).stockQty, 3);
  assert.equal(sales.getSaleById(sale.id).status, 'CANCELLED');
});

test('stock write-off and return movements are recorded against the selected batch', () => {
  const db = getDb();
  const product = createProduct();
  const first = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 6,
  });
  const second = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 4,
  });

  batches.adjustStock({
    productId: product.id,
    batchId: first.id,
    deltaQty: -2,
    reason: 'DAMAGE',
    notes: 'Batch-specific damage write-off',
  });
  batches.adjustStock({
    productId: product.id,
    batchId: second.id,
    deltaQty: -1,
    reason: 'RETURN',
    notes: 'Batch-specific supplier return',
  });

  assert.equal(batches.getBatchById(db, first.id).stockQty, 4);
  assert.equal(batches.getBatchById(db, second.id).stockQty, 3);
  const movements = db.prepare(`
    SELECT batch_id, reason, notes FROM stock_movements
    WHERE batch_id IN (?, ?) ORDER BY id DESC LIMIT 2
  `).all(first.id, second.id);
  assert.equal(movements[0].batch_id, second.id);
  assert.equal(movements[0].reason, 'RETURN');
  assert.match(movements[0].notes, /supplier return/i);
  assert.equal(movements[1].batch_id, first.id);
  assert.equal(movements[1].reason, 'DAMAGE');
});

test('report filters and receipt retrieval return the matching registered customer sale', () => {
  const product = createProduct({
    gstRatePercent: 0,
    taxInclusive: false,
  });
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 12000,
    openingQty: 3,
  });
  const target = sales.createSale(createSaleInput([
    { productId: product.id, batchId: batch.id, qty: 1 },
  ], {
    customerName: 'Report Search Customer',
    customerPhone: '9000000042',
  }));
  sales.createSale(createSaleInput([
    { productId: product.id, batchId: batch.id, qty: 1 },
  ]));

  const result = sales.listSalesForReport({
    search: 'Report Search Customer',
    customerType: 'REGISTERED',
    paymentMode: 'CASH',
    status: 'COMPLETED',
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, target.id);
  assert.equal(sales.getSaleById(target.id).customerPhone, '9000000042');
});

test('import preview uses shared GST and strict date validation', async () => {
  if (auth.needsOwnerSetup()) {
    await auth.createOwner({
      email: 'owner@shop.in',
      name: 'Owner',
      password: 'owner-pass-1',
    });
  }
  await auth.login('owner@shop.in', 'owner-pass-1');
  const csv = Buffer.from(
    'name,sku,gst,mrp,purchase rate,selling price,opening stock,expiry date\n' +
    'Invalid GST,IMPORT-GST-INVALID,45,10,5,8,2,2027-01-01\n' +
    'Invalid Date,IMPORT-DATE-INVALID,5,10,5,8,2,2027-02-30\n'
  );
  const preview = products.previewProductImport(csv, 'invalid.csv', 'CSV');
  assert.equal(preview.rejectedRows, 2);
  assert.match(preview.rows[0].errors.join(' '), /GST rate must be between 0% and 40%/);
  assert.match(preview.rows[1].errors.join(' '), /real calendar date/);
});

test('oversized product imports are rejected before file contents are read', () => {
  const oversizedPath = path.join(dir, 'oversized-products.csv');
  fs.writeFileSync(oversizedPath, Buffer.alloc(5 * 1024 * 1024 + 1));
  const originalReadFileSync = fs.readFileSync;
  let readCalls = 0;
  fs.readFileSync = function (...args) {
    readCalls += 1;
    return originalReadFileSync.apply(this, args);
  };
  try {
    assert.throws(
      () => products.readProductImportBuffer(oversizedPath),
      /Import file exceeds the 5 MB limit/
    );
  } finally {
    fs.readFileSync = originalReadFileSync;
  }
  assert.equal(readCalls, 0);
  fs.rmSync(oversizedPath, { force: true });
});

test('receipt PDF paths are contained and long receipts receive enough page height', () => {
  const receiptsDir = path.join(dir, 'receipts');
  const escapedAttempt = receipt.getSafeReceiptPdfPath(receiptsDir, '../../CON', 7);
  assert.equal(path.dirname(escapedAttempt), path.resolve(receiptsDir));
  assert.equal(path.basename(escapedAttempt), 'receipt_7.pdf');

  const reservedName = receipt.getSafeReceiptPdfPath(receiptsDir, 'NUL', 8);
  assert.equal(path.basename(reservedName), 'receipt_8.pdf');
  assert.equal(
    path.basename(receipt.getSafeReceiptPdfPath(receiptsDir, '../../shop-invoice', 9)),
    'shop-invoice.pdf'
  );
  const pageSize = receipt.getReceiptPdfPageSize(2400);
  assert.equal(pageSize.width, 80000);
  assert.ok(pageSize.height > 220000);
  assert.throws(() => receipt.getReceiptPdfPageSize(Number.NaN), /height is invalid/);
});

test('billing and receipt generation require configured store identity', async () => {
  const configuredSettings = settings.getStoreSettings();
  settings.updateStoreSettings({ storeName: '' });
  assert.throws(() => sales.previewSale({ items: [] }), /Configure the store name/);
  await assert.rejects(receipt.printReceipt80mm(1), /Configure the store name/);
  settings.updateStoreSettings({ storeName: configuredSettings.storeName });
});

test('stock inputs reject unsupported precision and unsafe magnitudes', () => {
  const product = createProduct({ sku: 'STOCK-PRECISION-001' });
  assert.throws(() => batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 9000,
    openingQty: 0.0001,
  }), /3 decimal places/);
  assert.throws(() => batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 9000,
    openingQty: Number.MAX_SAFE_INTEGER,
  }), /too large/);
});

test('stock reconciles with the movement ledger across opening, purchase, sale, return and adjustment', async () => {
  if (auth.needsOwnerSetup()) {
    await auth.createOwner({
      email: 'owner@shop.in',
      name: 'Owner',
      password: 'owner-pass-1',
    });
  }
  await auth.login('owner@shop.in', 'owner-pass-1');

  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Ledger Reconciliation Supplier',
    stateCode: '33',
  });
  const product = createProduct({
    sku: 'LEDGER-RECONCILIATION-001',
    gstRatePercent: 0,
    taxInclusive: false,
  });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, product.id);

  const opening = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 9000,
    openingQty: 10,
  });
  batches.adjustStock({
    productId: product.id,
    batchId: opening.id,
    deltaQty: -1,
    reason: 'DAMAGE',
  });

  const purchase = purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-18',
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
  const purchaseBatch = purchase.lines[0];
  sales.createSale(createSaleInput([
    { productId: product.id, batchId: purchaseBatch.batchId, qty: 2 },
  ]));
  supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [{
      productId: product.id,
      batchId: purchaseBatch.batchId,
      returnedQty: 1,
      purchaseItemId: purchaseBatch.id,
    }],
  });

  for (const batchId of [opening.id, purchaseBatch.batchId]) {
    const batch = batches.getBatchById(db, batchId);
    const ledger = db.prepare(`
      SELECT COALESCE(SUM(delta_qty), 0) AS quantity
      FROM stock_movements WHERE batch_id = ?
    `).get(batchId).quantity;
    assert.equal(
      Math.round(Number(batch.stockQty) * 1000) / 1000,
      Math.round(Number(ledger) * 1000) / 1000
    );
  }
  assert.equal(batches.getBatchById(db, opening.id).stockQty, 9);
  assert.equal(batches.getBatchById(db, purchaseBatch.batchId).stockQty, 2);
});

test('payment validation rejects mismatched collection before changing stock or sales', () => {
  const db = getDb();
  const product = createProduct({
    sku: 'PAYMENT-VALIDATION-001',
    gstRatePercent: 0,
    taxInclusive: false,
  });
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 9000,
    openingQty: 4,
  });
  const saleCount = db.prepare('SELECT COUNT(*) c FROM sales').get().c;

  assert.throws(() => sales.createSale(createSaleInput([
    { productId: product.id, batchId: batch.id, qty: 1 },
  ], {
    digitalAmountPaise: 1,
  })), /Cash payments cannot include a digital amount/);
  assert.throws(() => sales.createSale({
    items: [{ productId: product.id, batchId: batch.id, qty: 1 }],
    paymentMode: 'DIGITAL',
    cashAmountPaise: 1,
    digitalAmountPaise: 9000,
    digitalConfirmed: true,
    digitalPaymentMethod: 'UPI',
  }), /Digital payments cannot include a cash amount/);
  assert.throws(() => sales.createSale({
    items: [{ productId: product.id, batchId: batch.id, qty: 1 }],
    paymentMode: 'DIGITAL',
    cashAmountPaise: 0,
    digitalAmountPaise: 8999,
    digitalConfirmed: true,
    digitalPaymentMethod: 'UPI',
  }), /Digital payment amount must equal the bill total/);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sales').get().c, saleCount);
  assert.equal(batches.getBatchById(db, batch.id).stockQty, 4);
});

test('UPI QR rejects invalid paise and dashboard separates completed payment categories', async () => {
  await assert.rejects(payment.generateUpiQr(0, 'test'), /positive whole number of paise/);
  await assert.rejects(payment.generateUpiQr(Number.MAX_SAFE_INTEGER + 1, 'test'), /positive whole number of paise/);

  const db = getDb();
  const createdAt = new Date().toISOString();
  const addSale = db.prepare(`
    INSERT INTO sales (
      invoice_number, subtotal_paise, taxable_paise, grand_total_paise,
      payment_mode, cash_amount_paise, upi_amount_paise, digital_payment_method,
      upi_status, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'NONE', ?, ?)
  `);
  const beforeSummary = dashboard.getDashboardSummary();
  addSale.run('DASH-CASH', 1000, 1000, 1000, 'CASH', 1000, 0, null, 'COMPLETED', createdAt);
  addSale.run('DASH-UPI', 2000, 2000, 2000, 'DIGITAL', 0, 2000, 'UPI', 'COMPLETED', createdAt);
  addSale.run('DASH-CREDIT', 3000, 3000, 3000, 'SPLIT', 1000, 2000, 'CREDIT_CARD', 'COMPLETED', createdAt);
  addSale.run('DASH-DEBIT', 2000, 2000, 2000, 'SPLIT', 500, 1500, 'DEBIT_CARD', 'COMPLETED', createdAt);
  addSale.run('DASH-LEGACY', 500, 500, 500, 'DIGITAL', 0, 500, null, 'COMPLETED', createdAt);
  addSale.run('DASH-CANCELLED', 900, 900, 900, 'DIGITAL', 0, 900, 'UPI', 'CANCELLED', createdAt);

  const summary = dashboard.getDashboardSummary();
  assert.equal(summary.todaySalesPaise - beforeSummary.todaySalesPaise, 8500);
  assert.equal(summary.cashCollectedPaise - beforeSummary.cashCollectedPaise, 2500);
  assert.equal(summary.digitalCollectedPaise - beforeSummary.digitalCollectedPaise, 6000);
  assert.equal(summary.upiCollectedPaise - beforeSummary.upiCollectedPaise, 2000);
  assert.equal(summary.creditCardCollectedPaise - beforeSummary.creditCardCollectedPaise, 2000);
  assert.equal(summary.debitCardCollectedPaise - beforeSummary.debitCardCollectedPaise, 1500);
  assert.equal(summary.otherDigitalCollectedPaise - beforeSummary.otherDigitalCollectedPaise, 500);
});

test('sale creation and cancellation audit failures roll back sales, stock and movements completely', async () => {
  await auth.login('owner@shop.in', 'owner-pass-1');
  const db = getDb();
  const product = createProduct({
    sku: 'SALE-AUDIT-ROLLBACK-001',
    gstRatePercent: 0,
    taxInclusive: false,
  });
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 9000,
    openingQty: 5,
  });

  const beforeCreation = {
    sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
    items: db.prepare('SELECT COUNT(*) c FROM sale_items').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    audits: db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action = 'SALE_CREATED'").get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  };
  db.exec(`
    CREATE TRIGGER reject_sale_create_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'SALE_CREATED'
    BEGIN SELECT RAISE(ABORT, 'sale creation audit rejected'); END;
  `);
  assert.throws(() => sales.createSale(createSaleInput([
    { productId: product.id, batchId: batch.id, qty: 2 },
  ])), /sale creation audit rejected/);
  db.exec('DROP TRIGGER reject_sale_create_audit');
  assert.deepEqual({
    sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
    items: db.prepare('SELECT COUNT(*) c FROM sale_items').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    audits: db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action = 'SALE_CREATED'").get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  }, beforeCreation);

  const sale = sales.createSale(createSaleInput([
    { productId: product.id, batchId: batch.id, qty: 2 },
  ]));
  const beforeCancellation = {
    status: sales.getSaleById(sale.id).status,
    items: db.prepare('SELECT COUNT(*) c FROM sale_items WHERE sale_id = ?').get(sale.id).c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    audits: db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action = 'SALE_CANCELLED'").get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  };
  db.exec(`
    CREATE TRIGGER reject_sale_cancel_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'SALE_CANCELLED'
    BEGIN SELECT RAISE(ABORT, 'sale cancellation audit rejected'); END;
  `);
  assert.throws(
    () => sales.cancelSale(sale.id, 'Audit rollback test'),
    /sale cancellation audit rejected/
  );
  db.exec('DROP TRIGGER reject_sale_cancel_audit');
  assert.deepEqual({
    status: sales.getSaleById(sale.id).status,
    items: db.prepare('SELECT COUNT(*) c FROM sale_items WHERE sale_id = ?').get(sale.id).c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
    audits: db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action = 'SALE_CANCELLED'").get().c,
    stock: batches.getBatchById(db, batch.id).stockQty,
  }, beforeCancellation);
});

test('purchase, return and stock audit failures roll back their inventory mutations', async () => {
  await auth.login('owner@shop.in', 'owner-pass-1');
  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Atomic Audit Supplier',
    stateCode: '33',
  });
  const product = createProduct({ sku: 'AUDIT-ATOMIC-001' });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, product.id);

  const beforeFailedPurchase = {
    purchases: db.prepare('SELECT COUNT(*) c FROM purchases').get().c,
    batches: db.prepare('SELECT COUNT(*) c FROM product_batches').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
  };
  db.exec(`
    CREATE TRIGGER reject_purchase_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'PURCHASE_CREATED'
    BEGIN SELECT RAISE(ABORT, 'purchase audit rejected'); END;
  `);
  assert.throws(() => purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-18',
    lines: [{
      productId: product.id,
      batchCode: '',
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 9000,
      billedQty: 4,
      freeQty: 0,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  }), /purchase audit rejected/);
  db.exec('DROP TRIGGER reject_purchase_audit');
  assert.deepEqual({
    purchases: db.prepare('SELECT COUNT(*) c FROM purchases').get().c,
    batches: db.prepare('SELECT COUNT(*) c FROM product_batches').get().c,
    movements: db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c,
  }, beforeFailedPurchase);

  const purchase = purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-18',
    lines: [{
      productId: product.id,
      batchCode: '',
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 9000,
      billedQty: 4,
      freeQty: 0,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });
  const batchId = purchase.lines[0].batchId;
  const movementCount = db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c;
  const returnCount = db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c;

  db.exec(`
    CREATE TRIGGER reject_return_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'SUPPLIER_RETURN_CREATED'
    BEGIN SELECT RAISE(ABORT, 'return audit rejected'); END;
  `);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [{
      productId: product.id,
      batchId,
      returnedQty: 1,
      purchaseItemId: purchase.lines[0].id,
    }],
  }), /return audit rejected/);
  db.exec('DROP TRIGGER reject_return_audit');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c, returnCount);
  assert.equal(batches.getBatchById(db, batchId).stockQty, 4);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c, movementCount);

  db.exec(`
    CREATE TRIGGER reject_stock_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'STOCK_ADJUSTED'
    BEGIN SELECT RAISE(ABORT, 'stock audit rejected'); END;
  `);
  assert.throws(() => batches.adjustStock({
    productId: product.id,
    batchId,
    deltaQty: -1,
    reason: 'DAMAGE',
  }), /stock audit rejected/);
  db.exec('DROP TRIGGER reject_stock_audit');
  assert.equal(batches.getBatchById(db, batchId).stockQty, 4);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM stock_movements').get().c, movementCount);
});

test('product listing hydrates all batches in one batched query and POS results exclude unavailable stock', () => {
  const db = getDb();
  const fixtures = [];
  for (let index = 0; index < 5; index++) {
    const product = createProduct({ category: 'Performance Fixture' });
    const batch = batches.createBatchWithOpeningStock({
      productId: product.id,
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 12000,
      openingQty: index === 4 ? 0 : 2,
    });
    fixtures.push({ product, batch });
  }

  const originalPrepare = db.prepare;
  let batchQueryCount = 0;
  db.prepare = function (sql) {
    if (/FROM product_batches/i.test(sql)) batchQueryCount++;
    return originalPrepare.call(db, sql);
  };
  let allProducts;
  try {
    allProducts = products.listProducts();
  } finally {
    db.prepare = originalPrepare;
  }

  expectBatchesForFixtures(allProducts, fixtures);
  assert.equal(batchQueryCount, 1);
  const posProducts = products.listProducts('Regression Product', true);
  assert.ok(posProducts.length <= 60);
  assert.ok(posProducts.every((product) =>
    product.isActive && product.batches.every((batch) => batch.isActive && batch.stockQty > 0)
  ));
  assert.equal(posProducts.some((product) => product.id === fixtures[4].product.id), false);
});

test('POS can search and bill a stocked product outside the first 60 of a 100-plus catalog', () => {
  const catalog = [];
  for (let index = 0; index < 101; index++) {
    const suffix = String(index).padStart(3, '0');
    const product = createProduct({
      sku: `POS-CATALOG-${suffix}`,
      barcode: `POS-BAR-${suffix}`,
      name: index === 100 ? 'ZZZ Outside POS initial page' : `CATALOG ${suffix}`,
      category: 'Large Catalog',
      gstRatePercent: 0,
      taxInclusive: false,
    });
    const batch = batches.createBatchWithOpeningStock({
      productId: product.id,
      mrpPaise: 10000,
      purchaseRatePaise: 7000,
      sellingPricePaise: 9000,
      openingQty: 3,
    });
    catalog.push({ product, batch });
  }

  const initialPage = products.listProducts(undefined, true);
  const outsidePage = catalog[100];
  assert.equal(initialPage.length, 60);
  assert.equal(initialPage.some((product) => product.id === outsidePage.product.id), false);

  const foundBySearch = products.listProducts(outsidePage.product.sku, true);
  assert.equal(foundBySearch.length, 1);
  assert.equal(foundBySearch[0].id, outsidePage.product.id);
  assert.equal(products.lookupProductsByCode(outsidePage.product.barcode)[0].id, outsidePage.product.id);

  const sale = sales.createSale(createSaleInput([
    { productId: outsidePage.product.id, batchId: outsidePage.batch.id, qty: 1 },
  ]));
  assert.equal(sale.lines[0].productId, outsidePage.product.id);
  assert.equal(batches.getBatchById(getDb(), outsidePage.batch.id).stockQty, 2);
});

test('supplier returns link to source purchases, deduct exact batch stock and reject invalid quantities atomically', () => {
  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Return History Supplier',
    stateCode: '33',
  });
  const otherSupplier = suppliers.saveSupplier({
    name: 'Wrong Return Supplier',
    stateCode: '33',
  });
  const product = createProduct({
    gstRatePercent: 0,
    taxInclusive: false,
  });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, product.id);

  const purchase = purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-16',
    supplierInvoiceNumber: 'RETURN-SOURCE-INV',
    lines: [{
      productId: product.id,
      batchCode: '',
      supplierBatchNumber: 'SUP-RETURN-LOT',
      mrpPaise: 10000,
      purchaseRatePaise: 8000,
      sellingPricePaise: 12000,
      billedQty: 5,
      freeQty: 1,
      gstRatePercent: 0,
      taxInclusive: false,
    }],
  });
  const batchId = purchase.lines[0].batchId;
  const otherPurchase = (() => {
    db.prepare(`
      INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
      VALUES (?, ?, 'now', 'now')
    `).run(otherSupplier.id, product.id);
    return purchases.createPurchase({
      supplierId: otherSupplier.id,
      invoiceDate: '2026-12-16',
      supplierInvoiceNumber: 'OTHER-RETURN-SOURCE-INV',
      lines: [{
        productId: product.id,
        batchCode: '',
        supplierBatchNumber: 'OTHER-SUP-LOT',
        mrpPaise: 10000,
        purchaseRatePaise: 7000,
        sellingPricePaise: 12000,
        billedQty: 2,
        freeQty: 0,
        gstRatePercent: 0,
        taxInclusive: false,
      }],
    });
  })();
  const eligibleBefore = supplierReturns.listSupplierReturnableItems(supplier.id);
  assert.equal(eligibleBefore.length, 1);
  assert.equal(eligibleBefore[0].purchaseItemId, purchase.lines[0].id);
  assert.equal(eligibleBefore[0].purchasedQty, 6);
  assert.equal(eligibleBefore[0].previouslyReturnedQty, 0);
  assert.equal(eligibleBefore[0].availableQty, 6);

  const returnRecord = supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    supplierCreditNoteNumber: 'CN-RETURN-01',
    notes: 'Damaged sealed package',
    lines: [{
      productId: product.id,
      batchId,
      returnedQty: 2,
      purchaseItemId: purchase.lines[0].id,
    }],
  });

  assert.equal(returnRecord.supplierId, supplier.id);
  assert.equal(returnRecord.supplierCreditNoteNumber, 'CN-RETURN-01');
  assert.equal(returnRecord.lines[0].supplierBatchNumber, 'SUP-RETURN-LOT');
  assert.equal(returnRecord.lines[0].purchaseItemId, purchase.lines[0].id);
  assert.equal(returnRecord.lines[0].returnedQty, 2);
  assert.equal(returnRecord.totalPaise, 16000);
  assert.equal(batches.getBatchById(db, batchId).stockQty, 4);
  const eligibleAfter = supplierReturns.listSupplierReturnableItems(supplier.id);
  assert.equal(eligibleAfter[0].previouslyReturnedQty, 2);
  assert.equal(eligibleAfter[0].availableQty, 4);

  const beforeMultiLineRejection = {
    returns: db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c,
    movements: db.prepare("SELECT COUNT(*) c FROM stock_movements WHERE ref_type = 'SUPPLIER_RETURN'").get().c,
    sourceStock: batches.getBatchById(db, batchId).stockQty,
    otherStock: batches.getBatchById(db, otherPurchase.lines[0].batchId).stockQty,
  };
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [
      {
        productId: product.id,
        batchId,
        returnedQty: 1,
        purchaseItemId: purchase.lines[0].id,
      },
      {
        productId: product.id,
        batchId: otherPurchase.lines[0].batchId,
        returnedQty: 1,
        purchaseItemId: otherPurchase.lines[0].id,
      },
    ],
  }), /does not match this supplier, product and batch/);
  assert.deepEqual({
    returns: db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c,
    movements: db.prepare("SELECT COUNT(*) c FROM stock_movements WHERE ref_type = 'SUPPLIER_RETURN'").get().c,
    sourceStock: batches.getBatchById(db, batchId).stockQty,
    otherStock: batches.getBatchById(db, otherPurchase.lines[0].batchId).stockQty,
  }, beforeMultiLineRejection);

  const movement = db.prepare(`
    SELECT reason, ref_type, ref_id, delta_qty FROM stock_movements
    WHERE ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(returnRecord.id);
  assert.deepEqual(movement, {
    reason: 'RETURN',
    ref_type: 'SUPPLIER_RETURN',
    ref_id: returnRecord.id,
    delta_qty: -2,
  });
  assert.equal(supplierReturns.listSupplierReturns(10)[0].id, returnRecord.id);
  sales.createSale(createSaleInput([
    { productId: product.id, batchId, qty: 3 },
  ]));

  const before = {
    returns: db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c,
    movements: db.prepare("SELECT COUNT(*) c FROM stock_movements WHERE ref_type = 'SUPPLIER_RETURN'").get().c,
    stock: batches.getBatchById(db, batchId).stockQty,
  };
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: otherSupplier.id,
    lines: [{ productId: product.id, batchId, returnedQty: 1 }],
  }), /no purchase history from the selected supplier/);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [{ productId: product.id, batchId, returnedQty: 5 }],
  }), /exceeds the unreturned quantity/);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [{ productId: product.id, batchId, returnedQty: 4.0001 }],
  }), /no more than 3 decimal places/);
  assert.throws(() => supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    lines: [{ productId: product.id, batchId, returnedQty: 2 }],
  }), /cannot return 2/);
  assert.deepEqual({
    returns: db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c,
    movements: db.prepare("SELECT COUNT(*) c FROM stock_movements WHERE ref_type = 'SUPPLIER_RETURN'").get().c,
    stock: batches.getBatchById(db, batchId).stockQty,
  }, before);
});

test('one supplier return records multiple original purchase batches', () => {
  const db = getDb();
  const supplier = suppliers.saveSupplier({
    name: 'Multi-line Return Supplier',
    stateCode: '33',
  });
  const rice = createProduct({ gstRatePercent: 0, taxInclusive: false });
  const oil = createProduct({ gstRatePercent: 0, taxInclusive: false });
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, rice.id);
  db.prepare(`
    INSERT INTO supplier_products (supplier_id, product_id, created_at, updated_at)
    VALUES (?, ?, 'now', 'now')
  `).run(supplier.id, oil.id);

  const purchase = purchases.createPurchase({
    supplierId: supplier.id,
    invoiceDate: '2026-12-16',
    supplierInvoiceNumber: 'MULTI-RETURN-SOURCE',
    lines: [rice, oil].map((product, index) => ({
      productId: product.id,
      batchCode: '',
      supplierBatchNumber: `MULTI-RETURN-LOT-${index + 1}`,
      mrpPaise: 10000,
      purchaseRatePaise: 5000 + index * 1000,
      sellingPricePaise: 8000,
      billedQty: 4,
      freeQty: 1,
      gstRatePercent: 0,
      taxInclusive: false,
    })),
  });
  const returned = supplierReturns.createSupplierReturn({
    supplierId: supplier.id,
    supplierCreditNoteNumber: 'MULTI-RETURN-CN',
    lines: purchase.lines.map((line) => ({
      productId: line.productId,
      batchId: line.batchId,
      purchaseItemId: line.id,
      returnedQty: 2,
    })),
  });

  assert.equal(returned.lines.length, 2);
  assert.deepEqual(returned.lines.map((line) => line.purchaseItemId), purchase.lines.map((line) => line.id));
  assert.deepEqual(returned.lines.map((line) => line.returnedQty), [2, 2]);
  assert.deepEqual(returned.lines.map((line) => batches.getBatchById(db, line.batchId).stockQty), [3, 3]);
  assert.equal(returned.totalPaise, 22000);
  assert.equal(db.prepare(`
    SELECT COUNT(*) c FROM stock_movements
    WHERE ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
  `).get(returned.id).c, 2);
});

test('supplier-return migration is repeat-safe and preserves existing return records', () => {
  const db = getDb();
  const returnCount = db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c;
  runMigrations(db);
  assert.equal(db.prepare(
    'SELECT COUNT(*) c FROM schema_migrations WHERE version = 11 AND name = ?'
  ).get('supplier_returns').c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM supplier_returns').get().c, returnCount);
});

test('sales history loads line items in one bulk query instead of one query per sale', () => {
  const db = getDb();
  const product = createProduct({
    gstRatePercent: 0,
    taxInclusive: false,
  });
  const batch = batches.createBatchWithOpeningStock({
    productId: product.id,
    mrpPaise: 10000,
    purchaseRatePaise: 5000,
    sellingPricePaise: 8000,
    openingQty: 4,
  });
  for (let index = 0; index < 3; index += 1) {
    sales.createSale(createSaleInput([
      { productId: product.id, batchId: batch.id, qty: 1 },
    ]));
  }

  const preparedQueries = [];
  const originalPrepare = db.prepare;
  db.prepare = function (query, ...args) {
    preparedQueries.push(query);
    return originalPrepare.call(this, query, ...args);
  };
  let listed;
  try {
    listed = sales.listSales({ limit: 3 });
  } finally {
    db.prepare = originalPrepare;
  }

  assert.equal(listed.length, 3);
  assert.ok(listed.every((sale) => sale.lines.length === 1));
  const itemQueries = preparedQueries.filter((query) => /SELECT \* FROM sale_items/i.test(query));
  assert.equal(itemQueries.length, 1);
  assert.match(itemQueries[0], /sale_id IN \(\?\s*,\s*\?\s*,\s*\?\)/i);
});

function expectBatchesForFixtures(allProducts, fixtures) {
  for (const { product, batch } of fixtures) {
    const listed = allProducts.find((candidate) => candidate.id === product.id);
    assert.ok(listed);
    assert.equal(listed.batches[0].id, batch.id);
  }
}
