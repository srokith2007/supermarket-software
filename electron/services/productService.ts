import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { listBatchesForProduct } from './batchService';
import {
  requireNonEmptyString,
  requireNonNegativePaise,
  requirePositiveId,
  validateGstRate,
  validateUnit,
} from './validation';
import type { Product, ProductInput } from '../../src/shared/types';

function hydrateProduct(db: ReturnType<typeof getDb>, row: Record<string, unknown>): Product {
  const id = Number(row.id);
  const batches = listBatchesForProduct(db, id);
  const totalStock = Math.round(batches.reduce((s, b) => s + b.stockQty, 0) * 1000) / 1000;
  const activeBatch = batches.find((b) => b.isActive && b.stockQty > 0) || batches.find((b) => b.isActive) || batches[0];

  return {
    id,
    sku: String(row.sku),
    barcode: row.barcode ? String(row.barcode) : null,
    shortCode: row.short_code ? String(row.short_code) : null,
    name: String(row.name),
    category: String(row.category),
    unit: String(row.unit),
    gstRatePercent: Number(row.gst_rate_percent),
    taxInclusive: Number(row.tax_inclusive) === 1,
    hsnCode: String(row.hsn_code),
    reorderLevel: Number(row.reorder_level),
    isActive: Number(row.is_active) === 1,
    batches,
    totalStock,
    defaultPricePaise: activeBatch ? activeBatch.sellingPricePaise : 0,
    defaultMrpPaise: activeBatch ? activeBatch.mrpPaise : 0,
  };
}

export function listProducts(search?: string): Product[] {
  const db = getDb();
  const q = (search || '').trim();
  if (!q) {
    const rows = db.prepare('SELECT * FROM products ORDER BY is_active DESC, name ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => hydrateProduct(db, r));
  }
  const like = `%${q}%`;
  const rows = db
    .prepare(`
      SELECT * FROM products
      WHERE name LIKE ? OR sku LIKE ? OR COALESCE(barcode, '') LIKE ? OR COALESCE(short_code, '') LIKE ? OR category LIKE ?
      ORDER BY is_active DESC, name ASC
    `)
    .all(like, like, like, like, like) as Array<Record<string, unknown>>;
  return rows.map((r) => hydrateProduct(db, r));
}

export function lookupProductsByCode(code: string): Product[] {
  const clean = code.trim();
  if (!clean) return [];
  const db = getDb();
  const exactRows = db
    .prepare('SELECT * FROM products WHERE is_active = 1 AND (barcode = ? OR short_code = ? OR LOWER(sku) = LOWER(?))')
    .all(clean, clean, clean) as Array<Record<string, unknown>>;
  if (exactRows.length > 0) {
    return exactRows.map((r) => hydrateProduct(db, r));
  }
  return listProducts(clean).filter((p) => p.isActive);
}

export function saveProduct(input: ProductInput): Product {
  const sku = requireNonEmptyString(input.sku, 'SKU').toUpperCase();
  const name = requireNonEmptyString(input.name, 'Product name');
  const category = requireNonEmptyString(input.category || 'General', 'Category');
  const unit = validateUnit(input.unit);
  const gstRate = validateGstRate(input.gstRatePercent);
  const hsnCode = requireNonEmptyString(input.hsnCode || '1905', 'HSN code');
  const reorderLevel = Math.max(0, Number(input.reorderLevel ?? 10));
  const barcode = input.barcode?.trim() ? input.barcode.trim() : null;
  const shortCode = input.shortCode?.trim() ? input.shortCode.trim() : null;

  const db = getDb();
  const now = new Date().toISOString();

  let productId: number;
  const tx = db.transaction(() => {
    if (input.id) {
      productId = requirePositiveId(input.id, 'productId');
      const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
      if (!existing) throw new AppError('NOT_FOUND', 'Product not found.');

      db.prepare(`
        UPDATE products
        SET sku = ?, barcode = ?, short_code = ?, name = ?, category = ?, unit = ?,
            gst_rate_percent = ?, tax_inclusive = ?, hsn_code = ?, reorder_level = ?, updated_at = ?
        WHERE id = ?
      `).run(
        sku,
        barcode,
        shortCode,
        name,
        category,
        unit,
        gstRate,
        input.taxInclusive ? 1 : 0,
        hsnCode,
        reorderLevel,
        now,
        productId
      );
      writeAuditLog('PRODUCT_UPDATED', 'PRODUCT', productId, { sku, name });
    } else {
      const res = db.prepare(`
        INSERT INTO products (sku, barcode, short_code, name, category, unit, gst_rate_percent, tax_inclusive, hsn_code, reorder_level, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        sku,
        barcode,
        shortCode,
        name,
        category,
        unit,
        gstRate,
        input.taxInclusive ? 1 : 0,
        hsnCode,
        reorderLevel,
        now,
        now
      );
      productId = Number(res.lastInsertRowid);

      if (input.openingBatch) {
        const mrpPaise = requireNonNegativePaise(input.openingBatch.mrpPaise, 'Opening MRP');
        const purPaise = requireNonNegativePaise(input.openingBatch.purchaseRatePaise, 'Opening purchase rate');
        const sellPaise = requireNonNegativePaise(input.openingBatch.sellingPricePaise, 'Opening selling price');
        const qty = Math.max(0, Number(input.openingBatch.openingQty || 0));
        const bCode = requireNonEmptyString(input.openingBatch.batchCode || 'BATCH-01', 'Batch code');

        const bRes = db.prepare(`
          INSERT INTO product_batches (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(productId, bCode, mrpPaise, purPaise, sellPaise, qty, input.openingBatch.expiryDate || null, now);

        if (qty > 0) {
          db.prepare(`
            INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
            VALUES (?, ?, ?, 'OPENING', 'PRODUCT', ?, 'Opening stock on product creation', ?)
          `).run(productId, Number(bRes.lastInsertRowid), qty, productId, now);
        }
      }
      writeAuditLog('PRODUCT_CREATED', 'PRODUCT', productId, { sku, name });
    }
  });

  tx();
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(productId!) as Record<string, unknown>;
  return hydrateProduct(db, row);
}

export function toggleProductActive(id: number, isActive: boolean): { updated: boolean } {
  const pid = requirePositiveId(id, 'productId');
  const db = getDb();
  const info = db
    .prepare('UPDATE products SET is_active = ?, updated_at = ? WHERE id = ?')
    .run(isActive ? 1 : 0, new Date().toISOString(), pid);
  if (info.changes === 0) throw new AppError('NOT_FOUND', 'Product not found.');
  writeAuditLog(isActive ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED', 'PRODUCT', pid);
  return { updated: true };
}
