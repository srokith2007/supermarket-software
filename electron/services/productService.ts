
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import {
  listBatchesForProduct,
  listBatchesForProducts,
  applyStockDeltaInTx,
} from './batchService';
import { resolveBatchCode } from './sequences';
import {
  requireNonEmptyString,
  requireNonNegativePaise,
  requireNonNegativeQty,
  requirePositiveId,
  validateGstRate,
  validateReorderLevel,
  validateUnit,
} from './validation';
import type {
  Product,
  ProductBarcodeDraft,
  ProductInput,
} from '../../src/shared/types';

function hydrateProduct(
  db: ReturnType<typeof getDb>,
  row: Record<string, unknown>
): Product {
  const id = Number(row.id);
  const batches = listBatchesForProduct(db, id);
  return mapProductWithBatches(row, batches);
}

function mapProductWithBatches(
  row: Record<string, unknown>,
  batches: Product['batches']
): Product {
  const id = Number(row.id);
  const totalStock = Math.round(
    batches.reduce((s, b) => s + b.stockQty, 0) * 1000
  ) / 1000;

  const activeBatch =
    batches.find((b) => b.isActive && b.stockQty > 0) ||
    batches.find((b) => b.isActive) ||
    batches[0];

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

function hydrateProducts(
  db: ReturnType<typeof getDb>,
  rows: Array<Record<string, unknown>>,
  sellableOnly = false
): Product[] {
  const batchesByProduct = listBatchesForProducts(
    db,
    rows.map((row) => Number(row.id)),
    sellableOnly
  );
  return rows.map((row) =>
    mapProductWithBatches(
      row,
      batchesByProduct.get(Number(row.id)) ?? []
    )
  );
}

export function listProducts(search?: string, forPos = false): Product[] {
  const db = getDb();
  const q = (search || '').trim();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (forPos) {
    clauses.push(`is_active = 1 AND EXISTS (
      SELECT 1 FROM product_batches pb
      WHERE pb.product_id = products.id AND pb.is_active = 1 AND pb.stock_qty > 0
    )`);
  }

  if (q) {
    const like = `%${q}%`;
    clauses.push(`(
      name LIKE ?
      OR sku LIKE ?
      OR COALESCE(barcode, '') LIKE ?
      OR COALESCE(short_code, '') LIKE ?
      OR category LIKE ?
    )`);
    params.push(like, like, like, like, like);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT * FROM products
      ${whereSql}
      ORDER BY is_active DESC, name ASC
      ${forPos ? 'LIMIT 60' : ''}
    `)
    .all(...params) as Array<Record<string, unknown>>;

  return hydrateProducts(db, rows, forPos);
}

export function lookupProductsByCode(code: string): Product[] {
  const clean = code.trim();

  if (!clean) return [];

  const db = getDb();

  const exactRows = db
    .prepare(`
      SELECT * FROM products
      WHERE is_active = 1
        AND (
          barcode = ?
          OR short_code = ?
          OR LOWER(sku) = LOWER(?)
        )
    `)
    .all(clean, clean, clean) as Array<Record<string, unknown>>;

  if (exactRows.length > 0) {
    return hydrateProducts(db, exactRows);
  }

  return listProducts(clean).filter((p) => p.isActive);
}

function assertProductIdentifierAvailable(
  db: ReturnType<typeof getDb>,
  column: 'sku' | 'barcode' | 'short_code',
  value: string,
  currentProductId?: number
): void {
  const labels = {
    sku: 'SKU',
    barcode: 'Barcode',
    short_code: 'Short code',
  };

  const existing = db
    .prepare(`
      SELECT id FROM products
      WHERE LOWER(TRIM(${column})) = LOWER(?)
        AND (? IS NULL OR id != ?)
      LIMIT 1
    `)
    .get(
      value,
      currentProductId ?? null,
      currentProductId ?? null
    ) as { id: number } | undefined;

  if (existing) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${labels[column]} "${value}" is already assigned to another product.`
    );
  }
}

function generateUniqueSku(db: ReturnType<typeof getDb>): string {
  for (let attempts = 0; attempts < 10; attempts++) {
    const sku = `SKU-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;

    const existing = db
      .prepare(
        'SELECT id FROM products WHERE LOWER(TRIM(sku)) = LOWER(?)'
      )
      .get(sku);

    if (!existing) {
      return sku;
    }
  }

  throw new AppError(
    'VALIDATION_ERROR',
    'Could not generate a unique SKU.'
  );
}

export function ensureBarcodeDraft(
      barcode: unknown
    ): Product | ProductBarcodeDraft | ProductBarcodeDraft[] {
      const clean = String(barcode ?? '').trim();
      if (!clean) {
        const rows = getDb().prepare(`
          SELECT * FROM product_drafts
          WHERE status = 'INCOMPLETE'
          ORDER BY updated_at DESC, id DESC
        `).all() as Array<Record<string, unknown>>;
        return rows.map(mapBarcodeDraftRow);
      }

      const db = getDb();
      const existing = db.prepare(`
        SELECT * FROM products
        WHERE LOWER(TRIM(barcode)) = LOWER(?)
        LIMIT 1
      `).get(clean) as Record<string, unknown> | undefined;

      if (existing) return hydrateProduct(db, existing);

      const now = new Date().toISOString();
      const existingDraft = db.prepare(`
        SELECT id FROM product_drafts
        WHERE LOWER(TRIM(barcode)) = LOWER(?)
        LIMIT 1
      `).get(clean) as { id: number } | undefined;
      let draftId: number;
      if (existingDraft) {
        db.prepare('UPDATE product_drafts SET updated_at = ? WHERE id = ?')
          .run(now, existingDraft.id);
        draftId = existingDraft.id;
      } else {
        const inserted = db.prepare(`
          INSERT INTO product_drafts
            (barcode, status, details_json, product_id, created_at, updated_at)
          VALUES (?, 'INCOMPLETE', NULL, NULL, ?, ?)
        `).run(clean, now, now);
        draftId = Number(inserted.lastInsertRowid);
      }

      const row = db.prepare(
        'SELECT * FROM product_drafts WHERE id = ?'
      ).get(draftId) as Record<string, unknown>;

      return mapBarcodeDraftRow(row);
    }

function mapBarcodeDraftRow(row: Record<string, unknown>): ProductBarcodeDraft {
  return {
    id: Number(row.id),
    barcode: String(row.barcode),
    status: row.status as 'INCOMPLETE' | 'ACTIVE',
    productId: row.product_id == null ? null : Number(row.product_id),
    details: row.details_json ? JSON.parse(String(row.details_json)) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function saveBarcodeDraftDetails(
  draftId: unknown,
  details: Record<string, unknown>
): ProductBarcodeDraft {
  const db = getDb();
  const id = requirePositiveId(draftId, 'Draft id');
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw new AppError('VALIDATION_ERROR', 'Draft details must be an object.');
  }

  const draft = db.prepare(
    'SELECT * FROM product_drafts WHERE id = ?'
  ).get(id) as Record<string, unknown> | undefined;
  if (!draft) {
    throw new AppError('NOT_FOUND', 'Barcode draft not found.');
  }
  if (draft.status !== 'INCOMPLETE') {
    throw new AppError('INVALID_STATE', 'Only incomplete barcode drafts can be edited.');
  }

  const existingDetails = draft.details_json
    ? JSON.parse(String(draft.details_json)) as Record<string, unknown>
    : {};
  const savedDetails = { ...existingDetails, ...details };

  db.prepare(`
    UPDATE product_drafts
    SET details_json = ?, updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(savedDetails), new Date().toISOString(), id);

  const updated = db.prepare(
    'SELECT * FROM product_drafts WHERE id = ?'
  ).get(id) as Record<string, unknown>;
  return mapBarcodeDraftRow(updated);
}

export function saveBarcodeDraft(
  draftId: unknown,
  input: ProductInput
): Product {
      const db = getDb();
      const id = requirePositiveId(draftId, 'Draft id');
      const draft = db.prepare(
        'SELECT * FROM product_drafts WHERE id = ?'
      ).get(id) as Record<string, unknown> | undefined;

      if (!draft) {
        throw new AppError('NOT_FOUND', 'Barcode draft not found.');
      }

      if (draft.status === 'ACTIVE') {
        throw new AppError('INVALID_STATE', 'Barcode draft is already activated.');
      }

      const barcode = String(draft.barcode);
      let product!: Product;
      db.transaction(() => {
        product = saveProduct({
          ...input,
          barcode,
        });

        db.prepare(`
          UPDATE product_drafts
          SET status = 'ACTIVE', product_id = ?, details_json = ?, updated_at = ?
          WHERE id = ?
        `).run(
          product.id,
          JSON.stringify(input),
          new Date().toISOString(),
          id
        );

        writeAuditLog('BARCODE_DRAFT_ACTIVATED', 'PRODUCT_DRAFT', id, {
          barcode,
          productId: product.id,
        });
      })();
      return product;
}


export function saveProduct(input: ProductInput): Product {
  const db = getDb();

  const name = requireNonEmptyString(input.name, 'Product name');
  const category = requireNonEmptyString(
    input.category || 'General',
    'Category'
  );
  const unit = validateUnit(input.unit);
  const gstRate = validateGstRate(input.gstRatePercent);
  const hsnCode = requireNonEmptyString(input.hsnCode || '1905', 'HSN code');

  const reorderLevel = validateReorderLevel(
    input.reorderLevel ?? 10
  );

  const barcode = input.barcode?.trim()
    ? input.barcode.trim()
    : null;

  const shortCode = input.shortCode?.trim()
    ? input.shortCode.trim()
    : null;

  if ((input.batchUpdates?.length || input.newBatches?.length) && !input.id) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Batch updates and additional batches require an existing product.'
    );
  }

  let sku = input.sku?.trim().toUpperCase() || '';

  if (!sku && input.id) {
    const existing = db
      .prepare('SELECT sku FROM products WHERE id = ?')
      .get(input.id) as { sku: string } | undefined;

    if (!existing) {
      throw new AppError('NOT_FOUND', 'Product not found.');
    }

    sku = existing.sku;
  }

  if (!sku) {
    sku = generateUniqueSku(db);
  }

  assertProductIdentifierAvailable(db, 'sku', sku, input.id);

  if (barcode) {
    assertProductIdentifierAvailable(db, 'barcode', barcode, input.id);
  }

  if (shortCode) {
    assertProductIdentifierAvailable(db, 'short_code', shortCode, input.id);
  }

  const now = new Date().toISOString();
  let productId: number;

  const tx = db.transaction(() => {
    if (input.id) {
      productId = requirePositiveId(input.id, 'productId');

      const existing = db
        .prepare('SELECT id FROM products WHERE id = ?')
        .get(productId);

      if (!existing) {
        throw new AppError('NOT_FOUND', 'Product not found.');
      }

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

      writeAuditLog('PRODUCT_UPDATED', 'PRODUCT', productId, {
        sku,
        name,
      });

      const updatedBatchIds = new Set<number>();

      for (const batch of input.batchUpdates || []) {
        const batchId = requirePositiveId(batch.id, 'batchId');

        if (updatedBatchIds.has(batchId)) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Duplicate batch update received.'
          );
        }

        updatedBatchIds.add(batchId);

        const batchCode = requireNonEmptyString(
          batch.batchCode,
          'Batch code'
        );

        const mrpPaise = requireNonNegativePaise(batch.mrpPaise, 'MRP');
        const purchaseRatePaise = requireNonNegativePaise(
          batch.purchaseRatePaise,
          'Purchase rate'
        );
        const sellingPricePaise = requireNonNegativePaise(
          batch.sellingPricePaise,
          'Selling price'
        );

      
        const existingBatch = db
          .prepare(
            'SELECT id FROM product_batches WHERE id = ? AND product_id = ?'
          )
          .get(batchId, productId);

        if (!existingBatch) {
          throw new AppError(
            'NOT_FOUND',
            `Batch ${batchCode} does not belong to this product.`
          );
        }

        db.prepare(`
          UPDATE product_batches
          SET batch_code = ?, mrp_paise = ?, purchase_rate_paise = ?,
              selling_price_paise = ?, expiry_date = ?, is_active = ?
          WHERE id = ? AND product_id = ?
        `).run(
          batchCode,
          mrpPaise,
          purchaseRatePaise,
          sellingPricePaise,
          batch.expiryDate || null,
          batch.isActive ? 1 : 0,
          batchId,
          productId
        );

        writeAuditLog('BATCH_UPDATED', 'BATCH', batchId, {
          productId,
          batchCode,
        });
      }

      // Create additional batches inside the same transaction.
      for (const batch of input.newBatches || []) {
        const mrpPaise = requireNonNegativePaise(batch.mrpPaise, 'MRP');
        const purchaseRatePaise = requireNonNegativePaise(
          batch.purchaseRatePaise,
          'Purchase rate'
        );
        const sellingPricePaise = requireNonNegativePaise(
          batch.sellingPricePaise,
          'Selling price'
        );


        const openingQty = requireNonNegativeQty(
          batch.openingQty,
          'Opening quantity'
        );

        const batchCode = resolveBatchCode(
          db,
          productId,
          batch.batchCode
        );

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
          batch.expiryDate || null,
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
      }
    } else {
      const res = db.prepare(`
        INSERT INTO products (
          sku, barcode, short_code, name, category, unit,
          gst_rate_percent, tax_inclusive, hsn_code, reorder_level,
          is_active, created_at, updated_at
        )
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

      // Preserve existing opening-batch behavior for new products.
      if (input.openingBatch) {
        const mrpPaise = requireNonNegativePaise(
          input.openingBatch.mrpPaise,
          'Opening MRP'
        );

        const purPaise = requireNonNegativePaise(
          input.openingBatch.purchaseRatePaise,
          'Opening purchase rate'
        );

        const sellPaise = requireNonNegativePaise(
          input.openingBatch.sellingPricePaise,
          'Opening selling price'
        );

       

        const qty = requireNonNegativeQty(
          input.openingBatch.openingQty ?? 0,
          'Opening quantity'
        );

        const bCode = resolveBatchCode(
          db,
          productId,
          input.openingBatch.batchCode
        );

        const bRes = db.prepare(`
          INSERT INTO product_batches (
            product_id, batch_code, mrp_paise, purchase_rate_paise,
            selling_price_paise, stock_qty, expiry_date, is_active, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(
          productId,
          bCode,
          mrpPaise,
          purPaise,
          sellPaise,
          qty,
          input.openingBatch.expiryDate || null,
          now
        );

        if (qty > 0) {
          db.prepare(`
            INSERT INTO stock_movements (
              product_id, batch_id, delta_qty, reason, ref_type,
              ref_id, notes, created_at
            )
            VALUES (?, ?, ?, 'OPENING', 'PRODUCT', ?, 'Opening stock on product creation', ?)
          `).run(
            productId,
            Number(bRes.lastInsertRowid),
            qty,
            productId,
            now
          );
        }
      }

      writeAuditLog('PRODUCT_CREATED', 'PRODUCT', productId, {
        sku,
        name,
      });
    }
  });

  tx();

  const row = db
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(productId!) as Record<string, unknown>;

  return hydrateProduct(db, row);
}


export function toggleProductActive(
  id: number,
  isActive: boolean
): { updated: boolean } {
  const db = getDb();
  const pid = requirePositiveId(id, 'productId');

  const info = db
    .prepare(
      'UPDATE products SET is_active = ?, updated_at = ? WHERE id = ?'
    )
    .run(isActive ? 1 : 0, new Date().toISOString(), pid);

  if (info.changes === 0) {
    throw new AppError('NOT_FOUND', 'Product not found.');
  }

  writeAuditLog(
    isActive ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED',
    'PRODUCT',
    pid
  );

  return { updated: true };
}

export function deleteProduct(
  id: number
): { deleted: boolean; archived: boolean } {
  const db = getDb();
  const pid = requirePositiveId(id, 'productId');

  const product = db
    .prepare(
      'SELECT id, name, is_active FROM products WHERE id = ?'
    )
    .get(pid) as
    | { id: number; name: string; is_active: number }
    | undefined;

  if (!product) {
    throw new AppError('NOT_FOUND', 'Product not found.');
  }

  const result = db.transaction(() => {
    const history = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM purchase_items WHERE product_id = ?) AS purchases,
        (SELECT COUNT(*) FROM sale_items WHERE product_id = ?) AS sales,
        (SELECT COUNT(*) FROM stock_movements WHERE product_id = ?) AS movements,
        (SELECT COALESCE(SUM(stock_qty), 0) FROM product_batches WHERE product_id = ?) AS stock,
        (SELECT COUNT(*) FROM supplier_products WHERE product_id = ?) AS supplierMappings,
        (SELECT COUNT(*) FROM product_drafts WHERE product_id = ?) AS barcodeDrafts,
        (SELECT COUNT(*) FROM audit_logs
          WHERE (entity = 'PRODUCT' AND entity_id = CAST(? AS TEXT))
            OR (entity = 'BATCH' AND entity_id IN (
              SELECT CAST(id AS TEXT) FROM product_batches WHERE product_id = ?
            ))
        ) AS auditRecords
    `).get(pid, pid, pid, pid, pid, pid, pid, pid) as {
      purchases: number;
      sales: number;
      movements: number;
      stock: number;
      supplierMappings: number;
      barcodeDrafts: number;
      auditRecords: number;
    };

    const hasHistory =
      history.purchases > 0 ||
      history.sales > 0 ||
      history.movements > 0 ||
      Number(history.stock) > 0 ||
      history.supplierMappings > 0 ||
      history.barcodeDrafts > 0 ||
      history.auditRecords > 0;

    if (hasHistory) {
      db.prepare(`
        UPDATE products
        SET is_active = 0, updated_at = ?
        WHERE id = ?
      `).run(new Date().toISOString(), pid);

      writeAuditLog('PRODUCT_DELETED_ARCHIVED', 'PRODUCT', pid, {
        name: product.name,
        supplierMappings: history.supplierMappings,
      });

      return { deleted: true, archived: true };
    }

    // No transaction history or stock: safe to permanently delete.
    db.prepare(
      'DELETE FROM product_batches WHERE product_id = ?'
    ).run(pid);

    db.prepare(
      'DELETE FROM products WHERE id = ?'
    ).run(pid);

    writeAuditLog('PRODUCT_DELETED_PERMANENTLY', 'PRODUCT', pid, {
      name: product.name,
    });

    return { deleted: true, archived: false };
  });

  return result();
}
