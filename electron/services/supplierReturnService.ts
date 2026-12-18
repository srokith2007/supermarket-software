import type Database from 'better-sqlite3';
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { applyStockDeltaInTx, getBatchById } from './batchService';
import { consumeNextDocumentNumber } from './sequences';
import { requirePositiveId, requirePositiveQty } from './validation';
import type {
  SupplierReturnLineRecord,
  SupplierReturnRecord,
  SupplierReturnableItem,
} from '../../src/shared/types';
import { requireOwner } from './auth/authService';

type ReturnInput = {
  supplierId: number;
  supplierCreditNoteNumber?: string | null;
  notes?: string | null;
  lines: Array<{
    productId: number;
    batchId: number;
    returnedQty: number;
    purchaseItemId?: number;
  }>;
};

function optionalText(value: unknown, label: string, maximumLength: number): string | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (text.length > maximumLength) {
    throw new AppError('VALIDATION_ERROR', `${label} cannot exceed ${maximumLength} characters.`);
  }
  return text;
}

function mapReturnRows(
  db: Database.Database,
  headerRows: Array<Record<string, unknown>>
): SupplierReturnRecord[] {
  if (headerRows.length === 0) return [];

  const groupedItems = new Map<number, SupplierReturnLineRecord[]>();
  const ids = headerRows.map((row) => Number(row.id));
  for (let offset = 0; offset < ids.length; offset += 900) {
    const chunk = ids.slice(offset, offset + 900);
    const placeholders = chunk.map(() => '?').join(', ');
    const items = db.prepare(`
      SELECT * FROM supplier_return_items
      WHERE supplier_return_id IN (${placeholders})
      ORDER BY id ASC
    `).all(...chunk) as Array<Record<string, unknown>>;

    for (const row of items) {
      const returnId = Number(row.supplier_return_id);
      const lines = groupedItems.get(returnId) ?? [];
      lines.push({
        id: Number(row.id),
        purchaseItemId: row.purchase_item_id == null
          ? null
          : Number(row.purchase_item_id),
        productId: Number(row.product_id),
        batchId: Number(row.batch_id),
        returnedQty: Number(row.returned_qty),
        productName: String(row.product_name),
        batchCode: String(row.batch_code),
        supplierBatchNumber: row.supplier_batch_number == null
          ? null
          : String(row.supplier_batch_number),
        unitCostPaise: Number(row.unit_cost_paise),
        lineTotalPaise: Number(row.line_total_paise),
      });
      groupedItems.set(returnId, lines);
    }
  }

  return headerRows.map((row) => ({
    id: Number(row.id),
    returnNumber: String(row.return_number),
    supplierId: Number(row.supplier_id),
    supplierName: String(row.supplier_name),
    supplierCreditNoteNumber: row.supplier_credit_note_number == null
      ? null
      : String(row.supplier_credit_note_number),
    notes: row.notes == null ? null : String(row.notes),
    totalPaise: Number(row.total_paise),
    createdAt: String(row.created_at),
    isReversed: Number(row.is_reversed) === 1,
    lines: groupedItems.get(Number(row.id)) ?? [],
  }));
}

const RETURN_HEADERS_SQL = `
  SELECT sr.*, s.name AS supplier_name,
    EXISTS (
      SELECT 1 FROM stock_movements sm
      WHERE sm.reason = 'RETURN_REVERSAL'
        AND sm.ref_type = 'SUPPLIER_RETURN_REVERSAL' AND sm.ref_id = sr.id
    ) AS is_reversed
  FROM supplier_returns sr
  JOIN suppliers s ON s.id = sr.supplier_id
`;

export function createSupplierReturn(input: ReturnInput): SupplierReturnRecord {
  const supplierId = requirePositiveId(input.supplierId, 'supplierId');
  const supplierCreditNoteNumber = optionalText(
    input.supplierCreditNoteNumber,
    'Supplier credit note number',
    100
  );
  const notes = optionalText(input.notes, 'Supplier return notes', 500);

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'A supplier return must contain at least one line.');
  }

  const lines = input.lines.map((line) => ({
    productId: requirePositiveId(line.productId, 'productId'),
    batchId: requirePositiveId(line.batchId, 'batchId'),
    returnedQty: requirePositiveQty(line.returnedQty, 'Returned quantity'),
    purchaseItemId: line.purchaseItemId == null
      ? null
      : requirePositiveId(line.purchaseItemId, 'purchaseItemId'),
  }));
  const batchIds = new Set<number>();
  for (const line of lines) {
    if (batchIds.has(line.batchId)) {
      throw new AppError('VALIDATION_ERROR', 'Select each batch only once per supplier return.');
    }
    batchIds.add(line.batchId);
  }

  const db = getDb();
  let returnId = 0;
  let returnNumber = '';
  let totalPaise = 0;

  const tx = db.transaction(() => {
    const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId);
    if (!supplier) throw new AppError('NOT_FOUND', 'Supplier not found.');

    const validatedLines = lines.map((line) => {
      const product = db.prepare('SELECT name FROM products WHERE id = ?').get(line.productId) as
        | { name: string }
        | undefined;
      if (!product) throw new AppError('NOT_FOUND', `Product #${line.productId} not found.`);

      const batch = getBatchById(db, line.batchId);
      if (batch.productId !== line.productId) {
        throw new AppError('VALIDATION_ERROR', 'Batch does not belong to selected product.');
      }
      const sourceItems = db.prepare(`
        SELECT
          pi.id, pi.billed_qty, pi.free_qty, pi.purchase_rate_paise,
          pi.supplier_batch_number
        FROM purchase_items pi
        JOIN purchases p ON p.id = pi.purchase_id
        WHERE p.supplier_id = ? AND pi.product_id = ? AND pi.batch_id = ?
          AND (? IS NULL OR pi.id = ?)
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements reversal
            WHERE reversal.reason = 'PURCHASE_REVERSAL'
              AND reversal.ref_type = 'PURCHASE_REVERSAL'
              AND reversal.ref_id = p.id
          )
        ORDER BY p.id ASC, pi.id ASC
      `).all(
        supplierId,
        line.productId,
        line.batchId,
        line.purchaseItemId,
        line.purchaseItemId
      ) as Array<{
        id: number;
        billed_qty: number;
        free_qty: number;
        purchase_rate_paise: number;
        supplier_batch_number: string | null;
      }>;
      if (sourceItems.length === 0) {
        if (line.purchaseItemId !== null) {
          throw new AppError(
            'VALIDATION_ERROR',
            'The selected original purchase does not match this supplier, product and batch.'
          );
        }
        throw new AppError(
          'VALIDATION_ERROR',
          `Batch ${batch.batchCode} has no purchase history from the selected supplier.`
        );
      }
      if (sourceItems.length > 1) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Batch ${batch.batchCode} has multiple source purchases; select the original purchase item.`
        );
      }
      const sourceItem = sourceItems[0];
      const receivedQty = Math.round(
        (Number(sourceItem.billed_qty) + Number(sourceItem.free_qty)) * 1000
      ) / 1000;

      const linkedReturns = db.prepare(`
        SELECT COALESCE(SUM(sri.returned_qty), 0) AS returned_qty
        FROM supplier_return_items sri
        JOIN supplier_returns sr ON sr.id = sri.supplier_return_id
        WHERE sri.purchase_item_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements reversal
            WHERE reversal.reason = 'RETURN_REVERSAL'
              AND reversal.ref_type = 'SUPPLIER_RETURN_REVERSAL'
              AND reversal.ref_id = sr.id
          )
      `).get(sourceItem.id) as { returned_qty: number };
      const unattributedReturns = db.prepare(`
        SELECT COALESCE(SUM(sri.returned_qty), 0) AS returned_qty
        FROM supplier_return_items sri
        JOIN supplier_returns sr ON sr.id = sri.supplier_return_id
        WHERE sri.batch_id = ? AND sri.purchase_item_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements reversal
            WHERE reversal.reason = 'RETURN_REVERSAL'
              AND reversal.ref_type = 'SUPPLIER_RETURN_REVERSAL'
              AND reversal.ref_id = sr.id
          )
      `).get(line.batchId) as { returned_qty: number };
      const previouslyReturnedQty = Math.round(
        (Number(linkedReturns.returned_qty) + Number(unattributedReturns.returned_qty)) * 1000
      ) / 1000;
      const remainingReceived = Math.round(
        (receivedQty - previouslyReturnedQty) * 1000
      ) / 1000;
      if (line.returnedQty > remainingReceived) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Return quantity for ${batch.batchCode} exceeds the unreturned quantity of ${remainingReceived}.`
        );
      }
      if (line.returnedQty > batch.stockQty) {
        throw new AppError(
          'INSUFFICIENT_STOCK',
          `Batch ${batch.batchCode} has ${batch.stockQty} available; cannot return ${line.returnedQty}.`
        );
      }

      const unitCostPaise = Number(sourceItem.purchase_rate_paise);
      const lineTotalPaise = Math.round(line.returnedQty * unitCostPaise);
      totalPaise += lineTotalPaise;
      return {
        ...line,
        purchaseItemId: sourceItem.id,
        productName: product.name,
        batchCode: batch.batchCode,
        supplierBatchNumber: sourceItem.supplier_batch_number,
        unitCostPaise,
        lineTotalPaise,
      };
    });

    returnNumber = consumeNextDocumentNumber(db, 'SUPPLIER_RETURN', 'RET-');
    const now = new Date().toISOString();
    const header = db.prepare(`
      INSERT INTO supplier_returns (
        return_number, supplier_id, supplier_credit_note_number, notes, total_paise, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(returnNumber, supplierId, supplierCreditNoteNumber, notes, totalPaise, now);
    returnId = Number(header.lastInsertRowid);

    const insertLine = db.prepare(`
      INSERT INTO supplier_return_items (
        supplier_return_id, product_id, batch_id, product_name, batch_code,
        supplier_batch_number, returned_qty, unit_cost_paise, line_total_paise,
        purchase_item_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of validatedLines) {
      insertLine.run(
        returnId,
        line.productId,
        line.batchId,
        line.productName,
        line.batchCode,
        line.supplierBatchNumber,
        line.returnedQty,
        line.unitCostPaise,
        line.lineTotalPaise,
        line.purchaseItemId
      );
      applyStockDeltaInTx(db, {
        productId: line.productId,
        batchId: line.batchId,
        deltaQty: -line.returnedQty,
        reason: 'RETURN',
        refType: 'SUPPLIER_RETURN',
        refId: returnId,
        notes: `Supplier return ${returnNumber}${supplierCreditNoteNumber ? ` (${supplierCreditNoteNumber})` : ''}`,
      });
    }
    writeAuditLog('SUPPLIER_RETURN_CREATED', 'SUPPLIER_RETURN', returnId, {
      returnNumber,
      supplierId,
      totalPaise,
    });
  });

  tx();
  return getSupplierReturnById(returnId);
}

export function listSupplierReturnableItems(supplierIdInput: number): SupplierReturnableItem[] {
  const supplierId = requirePositiveId(supplierIdInput, 'supplierId');
  const rows = getDb().prepare(`
    SELECT
      pi.id AS purchase_item_id,
      p.supplier_id,
      pi.product_id,
      pi.batch_id,
      pi.billed_qty + pi.free_qty AS purchased_qty,
      pi.purchase_rate_paise,
      pi.supplier_batch_number,
      p.purchase_number AS purchase_numbers,
      p.invoice_date AS purchase_dates,
      products.name AS product_name,
      products.sku,
      products.unit,
      batches.batch_code,
      batches.stock_qty AS available_qty,
      COALESCE((
        SELECT SUM(sri.returned_qty)
        FROM supplier_return_items sri
        JOIN supplier_returns sr ON sr.id = sri.supplier_return_id
        WHERE sri.purchase_item_id = pi.id
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements reversal
            WHERE reversal.reason = 'RETURN_REVERSAL'
              AND reversal.ref_type = 'SUPPLIER_RETURN_REVERSAL'
              AND reversal.ref_id = sr.id
          )
      ), 0) AS previously_returned_qty,
      COALESCE((
        SELECT SUM(sri.returned_qty)
        FROM supplier_return_items sri
        JOIN supplier_returns sr ON sr.id = sri.supplier_return_id
        WHERE sri.batch_id = pi.batch_id
          AND sri.purchase_item_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements reversal
            WHERE reversal.reason = 'RETURN_REVERSAL'
              AND reversal.ref_type = 'SUPPLIER_RETURN_REVERSAL'
              AND reversal.ref_id = sr.id
          )
      ), 0) AS unattributed_returned_qty
    FROM purchase_items pi
    JOIN purchases p ON p.id = pi.purchase_id
    JOIN supplier_products sp
      ON sp.supplier_id = p.supplier_id AND sp.product_id = pi.product_id
    JOIN products ON products.id = pi.product_id
    JOIN product_batches batches ON batches.id = pi.batch_id
    WHERE p.supplier_id = ?
      AND NOT EXISTS (
        SELECT 1 FROM stock_movements reversal
        WHERE reversal.reason = 'PURCHASE_REVERSAL'
          AND reversal.ref_type = 'PURCHASE_REVERSAL'
          AND reversal.ref_id = p.id
      )
    ORDER BY products.name COLLATE NOCASE, batches.created_at, batches.id, pi.id
  `).all(supplierId) as Array<Record<string, unknown>>;

  return rows.map((row) => {
    const purchasedQty = Number(row.purchased_qty);
    const previouslyReturnedQty = Number(row.previously_returned_qty);
    const unattributedReturnedQty = Number(row.unattributed_returned_qty);
    return {
      purchaseItemId: Number(row.purchase_item_id),
      supplierId: Number(row.supplier_id),
      productId: Number(row.product_id),
      productName: String(row.product_name),
      sku: String(row.sku),
      unit: String(row.unit),
      batchId: Number(row.batch_id),
      batchCode: String(row.batch_code),
      supplierBatchNumber: row.supplier_batch_number == null
        ? null
        : String(row.supplier_batch_number),
      purchaseNumbers: String(row.purchase_numbers ?? ''),
      purchaseDates: String(row.purchase_dates ?? ''),
      purchasedQty,
      previouslyReturnedQty,
      remainingQty: Math.max(0, Math.round(
        (purchasedQty - previouslyReturnedQty - unattributedReturnedQty) * 1000
      ) / 1000),
      unattributedReturnedQty,
      availableQty: Number(row.available_qty),
      purchaseRatePaise: Number(row.purchase_rate_paise),
    };
  });
}

export function getSupplierReturnById(id: number): SupplierReturnRecord {
  const returnId = requirePositiveId(id, 'supplierReturnId');
  const db = getDb();
  const header = db.prepare(`${RETURN_HEADERS_SQL} WHERE sr.id = ?`).get(returnId) as
    | Record<string, unknown>
    | undefined;
  if (!header) throw new AppError('NOT_FOUND', `Supplier return #${returnId} not found.`);
  return mapReturnRows(db, [header])[0];
}

export function listSupplierReturns(limit = 50): SupplierReturnRecord[] {
  const db = getDb();
  const rows = db.prepare(`
    ${RETURN_HEADERS_SQL}
    ORDER BY sr.id DESC
    LIMIT ?
  `).all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
  return mapReturnRows(db, rows);
}

export function deleteSupplierReturn(supplierReturnId: number): { reversed: boolean } {
  requireOwner();
  const id = requirePositiveId(supplierReturnId, 'supplierReturnId');
  const db = getDb();
  let returnNumber = '';
  const tx = db.transaction(() => {
    const header = db.prepare(`
      SELECT sr.return_number,
        EXISTS (
          SELECT 1 FROM stock_movements sm
          WHERE sm.reason = 'RETURN_REVERSAL'
            AND sm.ref_type = 'SUPPLIER_RETURN_REVERSAL' AND sm.ref_id = sr.id
        ) AS is_reversed
      FROM supplier_returns sr WHERE sr.id = ?
    `).get(id) as { return_number: string; is_reversed: number } | undefined;
    if (!header) throw new AppError('NOT_FOUND', 'Supplier return not found.');
    if (header.is_reversed) {
      throw new AppError('CONFLICT', 'Supplier return has already been reversed.');
    }
    returnNumber = header.return_number;

    const lines = db.prepare(`
      SELECT id, product_id, batch_id, returned_qty
      FROM supplier_return_items
      WHERE supplier_return_id = ?
      ORDER BY id ASC
    `).all(id) as Array<{
      id: number;
      product_id: number;
      batch_id: number;
      returned_qty: number;
    }>;
    if (lines.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Supplier return has no lines and cannot be safely reversed.');
    }
    if (lines.some((line) => {
      const quantity = Number(line.returned_qty);
      return !Number.isFinite(quantity) || quantity <= 0
        || Math.round(quantity * 1000) / 1000 !== quantity;
    })) {
      throw new AppError('CONFLICT', 'Supplier return has an invalid line quantity and cannot be reversed.');
    }

    const byBatch = new Map<number, {
      productId: number;
      quantity: number;
      lineCount: number;
    }>();
    for (const line of lines) {
      const current = byBatch.get(line.batch_id);
      if (current && current.productId !== line.product_id) {
        throw new AppError('CONFLICT', `Supplier return has inconsistent product references for batch #${line.batch_id}.`);
      }
      byBatch.set(line.batch_id, {
        productId: line.product_id,
        quantity: Math.round(((current?.quantity ?? 0) + Number(line.returned_qty)) * 1000) / 1000,
        lineCount: (current?.lineCount ?? 0) + 1,
      });
    }

    const validatedBatches: Array<{
      batchId: number;
      productId: number;
      quantity: number;
    }> = [];
    for (const [batchId, summary] of byBatch) {
      const batch = db.prepare(`
        SELECT id, product_id, stock_qty
        FROM product_batches WHERE id = ?
      `).get(batchId) as { id: number; product_id: number; stock_qty: number } | undefined;
      if (!batch || batch.product_id !== summary.productId) {
        throw new AppError('CONFLICT', `Supplier return has a missing or mismatched batch #${batchId}.`);
      }
      if (db.prepare('SELECT 1 FROM sale_items WHERE batch_id = ? LIMIT 1').get(batchId)) {
        throw new AppError('CONFLICT', `Supplier return cannot be reversed: batch #${batchId} has sales history.`);
      }

      const movements = db.prepare(`
        SELECT id, product_id, delta_qty
        FROM stock_movements
        WHERE batch_id = ? AND reason = 'RETURN' AND ref_type = 'SUPPLIER_RETURN' AND ref_id = ?
        ORDER BY id ASC
      `).all(batchId, id) as Array<{ id: number; product_id: number; delta_qty: number }>;
      const originalQuantity = Math.round(
        movements.reduce((sum, movement) => sum + Number(movement.delta_qty), 0) * 1000
      ) / 1000;
      if (
        movements.length !== summary.lineCount ||
        movements.some((movement) => movement.product_id !== summary.productId) ||
        originalQuantity !== -summary.quantity
      ) {
        throw new AppError(
          'CONFLICT',
          `Supplier return cannot be reversed: batch #${batchId} has missing or inconsistent stock movements.`
        );
      }

      const maxMovementId = movements[movements.length - 1].id;
      if (db.prepare(`
        SELECT 1 FROM stock_movements WHERE batch_id = ? AND id > ? LIMIT 1
      `).get(batchId, maxMovementId)) {
        throw new AppError(
          'CONFLICT',
          `Supplier return cannot be reversed: batch #${batchId} has subsequent stock activity.`
        );
      }

      const ledgerQty = db.prepare(`
        SELECT COALESCE(SUM(delta_qty), 0) AS quantity
        FROM stock_movements WHERE batch_id = ?
      `).get(batchId) as { quantity: number };
      if (
        !Number.isFinite(Number(batch.stock_qty)) ||
        Math.round(Number(ledgerQty.quantity) * 1000) / 1000
          !== Math.round(Number(batch.stock_qty) * 1000) / 1000
      ) {
        throw new AppError('CONFLICT', `Supplier return cannot be reversed: batch #${batchId} stock does not match its movement history.`);
      }

      validatedBatches.push({
        batchId,
        productId: summary.productId,
        quantity: summary.quantity,
      });
    }

    const now = new Date().toISOString();
    for (const batch of validatedBatches) {
      db.prepare('UPDATE product_batches SET stock_qty = stock_qty + ? WHERE id = ?')
        .run(batch.quantity, batch.batchId);
      db.prepare(`
        INSERT INTO stock_movements (
          product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at
        ) VALUES (?, ?, ?, 'RETURN_REVERSAL', 'SUPPLIER_RETURN_REVERSAL', ?, ?, ?)
      `).run(
        batch.productId,
        batch.batchId,
        batch.quantity,
        id,
        `Reversal of supplier return ${returnNumber}`,
        now
      );
    }

    writeAuditLog('SUPPLIER_RETURN_REVERSED', 'SUPPLIER_RETURN', id, {
      returnNumber,
      lineCount: lines.length,
      batchCount: validatedBatches.length,
    });
  });

  tx();
  return { reversed: true };
}
