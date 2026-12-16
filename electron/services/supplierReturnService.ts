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
} from '../../src/shared/types';

type ReturnInput = {
  supplierId: number;
  supplierCreditNoteNumber?: string | null;
  notes?: string | null;
  lines: Array<{ productId: number; batchId: number; returnedQty: number }>;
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
    lines: groupedItems.get(Number(row.id)) ?? [],
  }));
}

const RETURN_HEADERS_SQL = `
  SELECT sr.*, s.name AS supplier_name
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

      const purchase = db.prepare(`
        SELECT
          COALESCE(SUM(pi.billed_qty + pi.free_qty), 0) AS received_qty,
          COALESCE(ROUND(SUM((pi.billed_qty + pi.free_qty) * pi.purchase_rate_paise)
            / NULLIF(SUM(pi.billed_qty + pi.free_qty), 0)), 0) AS unit_cost_paise,
          MAX(pi.supplier_batch_number) AS supplier_batch_number
        FROM purchase_items pi
        JOIN purchases p ON p.id = pi.purchase_id
        WHERE p.supplier_id = ? AND pi.product_id = ? AND pi.batch_id = ?
      `).get(supplierId, line.productId, line.batchId) as {
        received_qty: number;
        unit_cost_paise: number;
        supplier_batch_number: string | null;
      };
      if (purchase.received_qty <= 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Batch ${batch.batchCode} has no purchase history from the selected supplier.`
        );
      }

      const previouslyReturned = db.prepare(`
        SELECT COALESCE(SUM(sri.returned_qty), 0) AS returned_qty
        FROM supplier_return_items sri
        JOIN supplier_returns sr ON sr.id = sri.supplier_return_id
        WHERE sr.supplier_id = ? AND sri.batch_id = ?
      `).get(supplierId, line.batchId) as { returned_qty: number };
      const remainingReceived = Math.round(
        (purchase.received_qty - previouslyReturned.returned_qty) * 1000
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

      const unitCostPaise = Number(purchase.unit_cost_paise);
      const lineTotalPaise = Math.round(line.returnedQty * unitCostPaise);
      totalPaise += lineTotalPaise;
      return {
        ...line,
        productName: product.name,
        batchCode: batch.batchCode,
        supplierBatchNumber: purchase.supplier_batch_number,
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
        supplier_batch_number, returned_qty, unit_cost_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        line.lineTotalPaise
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
  });

  tx();
  writeAuditLog('SUPPLIER_RETURN_CREATED', 'SUPPLIER_RETURN', returnId, {
    returnNumber,
    supplierId,
    totalPaise,
  });
  return getSupplierReturnById(returnId);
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
