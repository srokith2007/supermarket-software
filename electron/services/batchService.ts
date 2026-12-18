import type Database from 'better-sqlite3';
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import {
  requireNonNegativePaise,
  requireNonNegativeQty,
  requirePositiveId,
  requireNonEmptyString,
  requireStockDeltaQty,
  validateStockReason,
} from './validation';
import type { ProductBatch, StockAdjustmentInput, StockReason } from '../../src/shared/types';
import { resolveBatchCode } from './sequences';


function mapBatchRow(r: Record<string, unknown>): ProductBatch {
  return {
    id: Number(r.id),
    productId: Number(r.product_id),
    batchCode: String(r.batch_code),
    mrpPaise: Number(r.mrp_paise),
    purchaseRatePaise: Number(r.purchase_rate_paise),
    sellingPricePaise: Number(r.selling_price_paise),
    stockQty: Number(r.stock_qty),
    expiryDate: r.expiry_date ? String(r.expiry_date) : null,
    isActive: Number(r.is_active) === 1,
    createdAt: String(r.created_at),
  };
}

export function getBatchById(db: Database.Database, batchId: number): ProductBatch {
  const row = db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batchId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    throw new AppError('NOT_FOUND', `Batch #${batchId} not found.`);
  }
  return mapBatchRow(row);
}

export function listBatchesForProduct(db: Database.Database, productId: number): ProductBatch[] {
  return listBatchesForProducts(db, [productId]).get(productId) ?? [];
}

export function listBatchesForProducts(
  db: Database.Database,
  productIds: number[],
  sellableOnly = false
): Map<number, ProductBatch[]> {
  const grouped = new Map<number, ProductBatch[]>();
  if (productIds.length === 0) return grouped;

  const sellableFilter = sellableOnly ? 'AND is_active = 1 AND stock_qty > 0' : '';
  for (let offset = 0; offset < productIds.length; offset += 900) {
    const chunk = productIds.slice(offset, offset + 900);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db.prepare(`
      SELECT * FROM product_batches
      WHERE product_id IN (${placeholders}) ${sellableFilter}
      ORDER BY is_active DESC, id ASC
    `).all(...chunk) as Array<Record<string, unknown>>;

    for (const row of rows) {
      const batch = mapBatchRow(row);
      const batches = grouped.get(batch.productId) ?? [];
      batches.push(batch);
      grouped.set(batch.productId, batches);
    }
  }
  return grouped;
}

export function saveBatch(input: {
  id?: number;
  productId: number;
  batchCode: string;
  mrpPaise: number;
  purchaseRatePaise: number;
  sellingPricePaise: number;
  expiryDate?: string | null;
  isActive?: boolean;
}): ProductBatch {
  const productId = requirePositiveId(input.productId, 'productId');
  const batchCode = requireNonEmptyString(input.batchCode, 'Batch code');
  const mrpPaise = requireNonNegativePaise(input.mrpPaise, 'MRP');
  const purchaseRatePaise = requireNonNegativePaise(input.purchaseRatePaise, 'Purchase rate');
  const sellingPricePaise = requireNonNegativePaise(input.sellingPricePaise, 'Selling price');
 

  const db = getDb();
  const prod = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
  if (!prod) {
    throw new AppError('NOT_FOUND', 'Product does not exist.');
  }

  const now = new Date().toISOString();
  const isActiveInt = input.isActive === false ? 0 : 1;

  if (input.id) {
    const id = requirePositiveId(input.id, 'batchId');
    db.prepare(`
      UPDATE product_batches
      SET batch_code = ?, mrp_paise = ?, purchase_rate_paise = ?, selling_price_paise = ?, expiry_date = ?, is_active = ?
      WHERE id = ? AND product_id = ?
    `).run(batchCode, mrpPaise, purchaseRatePaise, sellingPricePaise, input.expiryDate || null, isActiveInt, id, productId);
    writeAuditLog('BATCH_UPDATED', 'BATCH', id, { productId, batchCode });
    return getBatchById(db, id);
  }

  const res = db.prepare(`
    INSERT INTO product_batches (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(productId, batchCode, mrpPaise, purchaseRatePaise, sellingPricePaise, input.expiryDate || null, isActiveInt, now);

  const newId = Number(res.lastInsertRowid);
  writeAuditLog('BATCH_CREATED', 'BATCH', newId, { productId, batchCode });
  return getBatchById(db, newId);
}

export function createBatchWithOpeningStock(input: {
  productId: number;
  batchCode?: string;
  mrpPaise: number;
  purchaseRatePaise: number;
  sellingPricePaise: number;
  openingQty: number;
  expiryDate?: string | null;
}): ProductBatch {
  const productId = requirePositiveId(input.productId, 'productId');
  const mrpPaise = requireNonNegativePaise(input.mrpPaise, 'MRP');
  const purchaseRatePaise = requireNonNegativePaise(input.purchaseRatePaise, 'Purchase rate');
  const sellingPricePaise = requireNonNegativePaise(input.sellingPricePaise, 'Selling price');
  const openingQty = requireNonNegativeQty(input.openingQty, 'Opening stock');

  const db = getDb();
  let createdBatch!: ProductBatch;

  const tx = db.transaction(() => {
    const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!product) {
      throw new AppError('NOT_FOUND', 'Product does not exist.');
    }

    const batchCode = resolveBatchCode(db, productId, input.batchCode);
    const now = new Date().toISOString();

    const result = db.prepare(`
      INSERT INTO product_batches (
        product_id, batch_code, mrp_paise, purchase_rate_paise,
        selling_price_paise, stock_qty, expiry_date, is_active, created_at
      )
      VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?)
    `).run(
      productId,
      batchCode,
      mrpPaise,
      purchaseRatePaise,
      sellingPricePaise,
      input.expiryDate || null,
      now
    );

    const batchId = Number(result.lastInsertRowid);

    if (openingQty > 0) {
      applyStockDeltaInTx(db, {
        productId,
        batchId,
        deltaQty: openingQty,
        reason: 'OPENING',
        refType: 'OPENING_BATCH',
        notes: 'Opening stock for newly created batch',
      });
    }

    writeAuditLog('BATCH_CREATED', 'BATCH', batchId, {
      productId,
      batchCode,
      openingQty,
    });

    createdBatch = getBatchById(db, batchId);
  });

  tx();
  return createdBatch;
}

export function applyStockDeltaInTx(
  db: Database.Database,
  params: {
    productId: number;
    batchId: number;
    deltaQty: number;
    reason: StockReason;
    refType?: string | null;
    refId?: number | null;
    notes?: string | null;
    allowNegative?: boolean;
  }
): ProductBatch {
  const batch = getBatchById(db, params.batchId);
  if (batch.productId !== params.productId) {
    throw new AppError('VALIDATION_ERROR', 'Batch does not belong to selected product.');
  }
  const deltaQty = requireStockDeltaQty(params.deltaQty);
  const currentMilliUnits = Math.round(batch.stockQty * 1000);
  if (
    !Number.isSafeInteger(currentMilliUnits) ||
    Math.abs(batch.stockQty * 1000 - currentMilliUnits) > 0.000001
  ) {
    throw new AppError(
      'INVALID_STOCK',
      `Batch ${batch.batchCode} has a stock quantity outside the supported precision.`
    );
  }
  const nextMilliUnits = currentMilliUnits + Math.round(deltaQty * 1000);
  if (!Number.isSafeInteger(nextMilliUnits)) {
    throw new AppError('VALIDATION_ERROR', 'Stock quantity is outside the supported range.');
  }
  if (nextMilliUnits < 0 && !params.allowNegative) {
    throw new AppError(
      'INSUFFICIENT_STOCK',
      `Insufficient stock in batch ${batch.batchCode}. Available: ${batch.stockQty}, requested delta: ${deltaQty}.`
    );
  }
  const nextQty = nextMilliUnits / 1000;

  db.prepare('UPDATE product_batches SET stock_qty = ? WHERE id = ?').run(nextQty, batch.id);
  db.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.productId,
    params.batchId,
    deltaQty,
    params.reason,
    params.refType || null,
    params.refId ?? null,
    params.notes || null,
    new Date().toISOString()
  );

  return getBatchById(db, batch.id);
}

export function adjustStock(input: StockAdjustmentInput): { batch: ProductBatch; totalStock: number } {
  const productId = requirePositiveId(input.productId, 'productId');
  const batchId = requirePositiveId(input.batchId, 'batchId');
  const reason = validateStockReason(input.reason);
  const deltaQty = requireStockDeltaQty(input.deltaQty, 'Adjustment quantity');

  const db = getDb();
  let updatedBatch!: ProductBatch;
  const tx = db.transaction(() => {
    updatedBatch = applyStockDeltaInTx(db, {
      productId,
      batchId,
      deltaQty,
      reason,
      refType: 'MANUAL_ADJUSTMENT',
      notes: input.notes?.trim() || null,
    });
    writeAuditLog('STOCK_ADJUSTED', 'BATCH', batchId, { productId, deltaQty, reason });
  });
  tx();

  const sumRow = db
    .prepare('SELECT COALESCE(SUM(stock_qty), 0) AS total FROM product_batches WHERE product_id = ?')
    .get(productId) as { total: number };

  return { batch: updatedBatch, totalStock: Number(sumRow.total) };
}
