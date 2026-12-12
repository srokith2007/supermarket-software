import type Database from 'better-sqlite3';

export function runSeed(db: Database.Database): void {
  const now = new Date().toISOString();

  const defaultSettings: Record<string, string> = {
    storeName: 'Annai Super Mart',
    addressLine1: 'No. 42, Arcot Road, Kodambakkam',
    addressLine2: 'Near Meenakshi College Signal',
    cityStatePin: 'Chennai, Tamil Nadu - 600024',
    gstin: '33AABCA1234F1Z5',
    stateCode: '33',
    phone: '+91 44 2480 1122',
    upiId: 'annaisupermart@okicici',
    upiPayeeName: 'Annai Super Mart',
    invoicePrefix: 'INV-',
    purchasePrefix: 'PUR-',
    lowStockThreshold: '10',
    pinEnabled: 'false',
  };

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }

  db.prepare('INSERT OR IGNORE INTO sequences (doc_type, prefix, next_number) VALUES (?, ?, ?)').run(
    'SALE',
    'INV-',
    1
  );
  db.prepare('INSERT OR IGNORE INTO sequences (doc_type, prefix, next_number) VALUES (?, ?, ?)').run(
    'PURCHASE',
    'PUR-',
    1
  );

  const countProducts = db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number };
  if (countProducts.c > 0) return;

  const insertSupplier = db.prepare(`
    INSERT INTO suppliers (name, phone, gstin, state_code, address, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);
  insertSupplier.run(
    'Kaveri Wholesale FMCG Distributors',
    '9840112233',
    '33AAACK8899R1Z2',
    '33',
    'Padi Industrial Estate, Chennai - 600050',
    now
  );
  insertSupplier.run(
    'Deccan Dry Fruits & Grains',
    '9840998877',
    '33AABFD4411M1Z9',
    '33',
    'Mannady Street, George Town, Chennai - 600001',
    now
  );

  const products = [
    {
      sku: 'RICE-PONNI-5KG',
      barcode: '8901001000015',
      shortCode: '101',
      name: 'Ponni Boiled Rice 5kg',
      category: 'Staples & Grains',
      unit: 'BAG',
      gstRate: 5,
      taxInclusive: 1,
      hsn: '1006',
      reorder: 8,
      batches: [
        { code: 'B-JAN26', mrp: 34000, pur: 28500, sell: 31500, qty: 24, exp: '2027-06-30' },
        { code: 'B-FEB26', mrp: 35000, pur: 29200, sell: 32500, qty: 12, exp: '2027-08-31' },
      ],
    },
    {
      sku: 'OIL-SUNF-1L',
      barcode: '8901001000022',
      shortCode: '102',
      name: 'Gold Winner Sunflower Oil 1L Pouch',
      category: 'Edible Oils',
      unit: 'PCH',
      gstRate: 5,
      taxInclusive: 1,
      hsn: '1512',
      reorder: 15,
      batches: [
        { code: 'OIL-09A', mrp: 14500, pur: 11800, sell: 13200, qty: 40, exp: '2027-05-15' },
      ],
    },
    {
      sku: 'BISK-MARIE-250G',
      barcode: '8901001000039',
      shortCode: '103',
      name: 'Britannia Marie Gold Biscuits 250g',
      category: 'Snacks & Biscuits',
      unit: 'PKT',
      gstRate: 18,
      taxInclusive: 1,
      hsn: '1905',
      reorder: 20,
      batches: [
        { code: 'MG-22', mrp: 3500, pur: 2700, sell: 3200, qty: 35, exp: '2027-02-28' },
      ],
    },
    {
      sku: 'TEA-DUST-500G',
      barcode: '8901001000046',
      shortCode: '104',
      name: '3 Roses Natural Care Tea Dust 500g',
      category: 'Beverages',
      unit: 'PKT',
      gstRate: 5,
      taxInclusive: 1,
      hsn: '0902',
      reorder: 10,
      batches: [
        { code: 'TR-88', mrp: 24000, pur: 19500, sell: 22200, qty: 6, exp: '2027-10-31' },
      ],
    },
    {
      sku: 'SOAP-SANDAL-75G',
      barcode: '8901001000053',
      shortCode: '105',
      name: 'Mysore Sandal Soap 75g',
      category: 'Personal Care',
      unit: 'PCS',
      gstRate: 18,
      taxInclusive: 1,
      hsn: '3401',
      reorder: 18,
      batches: [
        { code: 'MS-11', mrp: 4500, pur: 3500, sell: 4200, qty: 28, exp: '2028-01-15' },
      ],
    },
  ];

  const insertProd = db.prepare(`
    INSERT INTO products (sku, barcode, short_code, name, category, unit, gst_rate_percent, tax_inclusive, hsn_code, reorder_level, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const insertBatch = db.prepare(`
    INSERT INTO product_batches (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  const insertMove = db.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
    VALUES (?, ?, ?, 'OPENING', 'SEED', NULL, 'Initial opening stock', ?)
  `);

  for (const p of products) {
    const res = insertProd.run(
      p.sku,
      p.barcode,
      p.shortCode,
      p.name,
      p.category,
      p.unit,
      p.gstRate,
      p.taxInclusive,
      p.hsn,
      p.reorder,
      now,
      now
    );
    const pid = Number(res.lastInsertRowid);
    for (const b of p.batches) {
      const bRes = insertBatch.run(pid, b.code, b.mrp, b.pur, b.sell, b.qty, b.exp, now);
      insertMove.run(pid, Number(bRes.lastInsertRowid), b.qty, now);
    }
  }
}
