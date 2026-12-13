import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { consumeNextDocumentNumber } from './sequences';
import { getStoreSettings } from './settingsService';
import { applyStockDeltaInTx } from './batchService';
import {
  extractTaxFromInclusiveGross,
  splitTaxAmounts,
} from './money';
import {
  requireNonEmptyString,
  requireNonNegativePaise,
  requirePositiveId,
  requirePositiveQty,
  validateGstRate,
  validateIsoDate,
} from './validation';
import type { PurchaseLineInput, PurchaseLineRecord, PurchaseRecord } from '../../src/shared/types';

export function createPurchase(input: {
  supplierId: number;
  invoiceDate: string;
  supplierInvoiceNumber?: string | null;
  notes?: string | null;
  lines: PurchaseLineInput[];
}): PurchaseRecord {
  const supplierId = requirePositiveId(input.supplierId, 'supplierId');
  const invoiceDate = validateIsoDate(input.invoiceDate, 'Invoice date');
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Purchase must include at least one item line.');
  }
  const supplierInvoiceNumber = input.supplierInvoiceNumber?.trim() || null;

  if (supplierInvoiceNumber && supplierInvoiceNumber.length > 100) {
    throw new AppError('VALIDATION_ERROR', 'Supplier invoice number cannot exceed 100 characters.');
  }

  const db = getDb();
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) as
    | { id: number; name: string; gstin: string | null; state_code: string }
    | undefined;
  if (!supplier) {
    throw new AppError('NOT_FOUND', 'Supplier not found.');
  }

  const settings = getStoreSettings();
  const isSameState = supplier.state_code === settings.stateCode;
  const now = new Date().toISOString();

  let purchaseId!: number;
  let purchaseNumber!: string;
  let subtotalPaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  let totalPaise = 0;

  const computedLines: Array<{
    line: PurchaseLineInput;
    productId: number;
    batchId: number;
    productName: string;
    unit: string;
    lineSubtotalPaise: number;
    lineCgstPaise: number;
    lineSgstPaise: number;
    lineIgstPaise: number;
    lineTotalPaise: number;
  }> = [];

  const tx = db.transaction(() => {
    purchaseNumber = consumeNextDocumentNumber(db, 'PURCHASE', settings.purchasePrefix);

    for (const rawLine of input.lines) {
      const productId = requirePositiveId(rawLine.productId, 'productId');
            const supplierProduct = db.prepare(
        'SELECT 1 FROM supplier_products WHERE supplier_id = ? AND product_id = ?'
      ).get(supplierId, productId);

      if (!supplierProduct) {
        throw new AppError(
          'VALIDATION_ERROR',
          'This product is not linked to the selected supplier.'
        );
      }
      const prod = db.prepare('SELECT id, name, unit FROM products WHERE id = ?').get(productId) as
        | { id: number; name: string; unit: string }
        | undefined;
      if (!prod) throw new AppError('NOT_FOUND', `Product #${productId} not found.`);

      const billedQty = requirePositiveQty(rawLine.billedQty, 'Billed quantity');
      const freeQty = rawLine.freeQty > 0 ? requirePositiveQty(rawLine.freeQty, 'Free quantity') : 0;
      const totalStockAdded = Math.round((billedQty + freeQty) * 1000) / 1000;

      const mrpPaise = requireNonNegativePaise(rawLine.mrpPaise, 'MRP');
      const purchaseRatePaise = requireNonNegativePaise(rawLine.purchaseRatePaise, 'Purchase rate');
      const sellingPricePaise = requireNonNegativePaise(rawLine.sellingPricePaise, 'Selling price');
      const gstRate = validateGstRate(rawLine.gstRatePercent);
      const batchCode = requireNonEmptyString(rawLine.batchCode, 'Batch code');

      const grossLinePaise = Math.round(billedQty * purchaseRatePaise);
      let lineSub = 0;
      let lCgst = 0;
      let lSgst = 0;
      let lIgst = 0;
      let lTotal = 0;

      if (rawLine.taxInclusive) {
        const ex = extractTaxFromInclusiveGross(grossLinePaise, gstRate, isSameState);
        lineSub = ex.taxablePaise;
        lCgst = ex.cgstPaise;
        lSgst = ex.sgstPaise;
        lIgst = ex.igstPaise;
        lTotal = grossLinePaise;
      } else {
        lineSub = grossLinePaise;
        const sp = splitTaxAmounts(lineSub, gstRate, isSameState);
        lCgst = sp.cgstPaise;
        lSgst = sp.sgstPaise;
        lIgst = sp.igstPaise;
        lTotal = lineSub + sp.totalTaxPaise;
      }

      subtotalPaise += lineSub;
      cgstPaise += lCgst;
      sgstPaise += lSgst;
      igstPaise += lIgst;
      totalPaise += lTotal;

      // Find or create batch
      let batchId: number;
      const existingBatch = db
        .prepare('SELECT id FROM product_batches WHERE product_id = ? AND batch_code = ?')
        .get(productId, batchCode) as { id: number } | undefined;

      if (existingBatch) {
        batchId = existingBatch.id;
        db.prepare(`
          UPDATE product_batches
          SET mrp_paise = ?, purchase_rate_paise = ?, selling_price_paise = ?, expiry_date = COALESCE(?, expiry_date), is_active = 1
          WHERE id = ?
        `).run(mrpPaise, purchaseRatePaise, sellingPricePaise, rawLine.expiryDate || null, batchId);
      } else {
        const bRes = db.prepare(`
          INSERT INTO product_batches (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?)
        `).run(productId, batchCode, mrpPaise, purchaseRatePaise, sellingPricePaise, rawLine.expiryDate || null, now);
        batchId = Number(bRes.lastInsertRowid);
      }

      computedLines.push({
        line: {
          ...rawLine,
          billedQty,
          freeQty,
          mrpPaise,
          purchaseRatePaise,
          sellingPricePaise,
          gstRatePercent: gstRate,
          batchCode,
        },
        productId,
        batchId,
        productName: prod.name,
        unit: prod.unit,
        lineSubtotalPaise: lineSub,
        lineCgstPaise: lCgst,
        lineSgstPaise: lSgst,
        lineIgstPaise: lIgst,
        lineTotalPaise: lTotal,
      });
    }

        const pRes = db.prepare(`
      INSERT INTO purchases (
        purchase_number, supplier_id, invoice_date, supplier_invoice_number,
        subtotal_paise, cgst_paise, sgst_paise, igst_paise,
        total_paise, notes, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      purchaseNumber,
      supplierId,
      invoiceDate,
      supplierInvoiceNumber,
      subtotalPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalPaise,
      input.notes?.trim() || null,
      now
    );
    purchaseId = Number(pRes.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO purchase_items (
        purchase_id, product_id, batch_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise,
        billed_qty, free_qty, gst_rate_percent, tax_inclusive, expiry_date,
        line_subtotal_paise, cgst_paise, sgst_paise, igst_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const c of computedLines) {
      insertItem.run(
        purchaseId,
        c.productId,
        c.batchId,
        c.line.batchCode,
        c.line.mrpPaise,
        c.line.purchaseRatePaise,
        c.line.sellingPricePaise,
        c.line.billedQty,
        c.line.freeQty,
        c.line.gstRatePercent,
        c.line.taxInclusive ? 1 : 0,
        c.line.expiryDate || null,
        c.lineSubtotalPaise,
        c.lineCgstPaise,
        c.lineSgstPaise,
        c.lineIgstPaise,
        c.lineTotalPaise
      );

      const totalQty = Math.round((c.line.billedQty + c.line.freeQty) * 1000) / 1000;
      applyStockDeltaInTx(db, {
        productId: c.productId,
        batchId: c.batchId,
        deltaQty: totalQty,
        reason: 'PURCHASE',
        refType: 'PURCHASE',
        refId: purchaseId,
        notes: `Purchase ${purchaseNumber} (Billed ${c.line.billedQty} + Free ${c.line.freeQty})`,
      });
    }
  });

  tx();
  writeAuditLog('PURCHASE_CREATED', 'PURCHASE', purchaseId, { purchaseNumber, totalPaise });
  return getPurchaseById(purchaseId);
}

export function listPurchases(limit = 50): PurchaseRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT p.*, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code
      FROM purchases p
      JOIN suppliers s ON s.id = p.supplier_id
      ORDER BY p.id DESC
      LIMIT ?
    `)
    .all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    purchaseNumber: String(r.purchase_number),
    supplierId: Number(r.supplier_id),
    supplierName: String(r.supplier_name),
    supplierGstin: r.supplier_gstin ? String(r.supplier_gstin) : null,
    supplierStateCode: String(r.supplier_state_code || '33'),
    invoiceDate: String(r.invoice_date),
    supplierInvoiceNumber: r.supplier_invoice_number == null
      ? null
      : String(r.supplier_invoice_number),
    subtotalPaise: Number(r.subtotal_paise),
    cgstPaise: Number(r.cgst_paise),
    sgstPaise: Number(r.sgst_paise),
    igstPaise: Number(r.igst_paise),
    totalPaise: Number(r.total_paise),
    notes: r.notes ? String(r.notes) : null,
    createdAt: String(r.created_at),
  }));
}

export function getPurchaseById(id: number): PurchaseRecord {
  const pid = requirePositiveId(id, 'purchaseId');
  const db = getDb();
  const r = db
    .prepare(`
      SELECT p.*, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code
      FROM purchases p
      JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.id = ?
    `)
    .get(pid) as Record<string, unknown> | undefined;
  if (!r) throw new AppError('NOT_FOUND', `Purchase #${pid} not found.`);

  const itemRows = db
    .prepare(`
      SELECT pi.*, pr.name AS product_name, pr.unit
      FROM purchase_items pi
      JOIN products pr ON pr.id = pi.product_id
      WHERE pi.purchase_id = ?
      ORDER BY pi.id ASC
    `)
    .all(pid) as Array<Record<string, unknown>>;

  const lines: PurchaseLineRecord[] = itemRows.map((ir) => ({
    id: Number(ir.id),
    purchaseId: Number(ir.purchase_id),
    productId: Number(ir.product_id),
    batchId: Number(ir.batch_id),
    productName: String(ir.product_name),
    unit: String(ir.unit),
    batchCode: String(ir.batch_code),
    mrpPaise: Number(ir.mrp_paise),
    purchaseRatePaise: Number(ir.purchase_rate_paise),
    sellingPricePaise: Number(ir.selling_price_paise),
    billedQty: Number(ir.billed_qty),
    freeQty: Number(ir.free_qty),
    gstRatePercent: Number(ir.gst_rate_percent),
    taxInclusive: Number(ir.tax_inclusive) === 1,
    expiryDate: ir.expiry_date ? String(ir.expiry_date) : null,
    lineSubtotalPaise: Number(ir.line_subtotal_paise),
    cgstPaise: Number(ir.cgst_paise),
    sgstPaise: Number(ir.sgst_paise),
    igstPaise: Number(ir.igst_paise),
    lineTotalPaise: Number(ir.line_total_paise),
  }));

  return {
    id: Number(r.id),
    purchaseNumber: String(r.purchase_number),
    supplierId: Number(r.supplier_id),
    supplierName: String(r.supplier_name),
    supplierGstin: r.supplier_gstin ? String(r.supplier_gstin) : null,
    supplierStateCode: String(r.supplier_state_code || '33'),
    invoiceDate: String(r.invoice_date),
    supplierInvoiceNumber: r.supplier_invoice_number == null
      ? null
      : String(r.supplier_invoice_number),
    subtotalPaise: Number(r.subtotal_paise),
    cgstPaise: Number(r.cgst_paise),
    sgstPaise: Number(r.sgst_paise),
    igstPaise: Number(r.igst_paise),
    totalPaise: Number(r.total_paise),
    notes: r.notes ? String(r.notes) : null,
    createdAt: String(r.created_at),
    lines,
  };
}

export function updatePurchaseSupplierInvoiceNumber(
  purchaseId: number,
  invoiceNumber: string | null
): PurchaseRecord {
  const id = requirePositiveId(purchaseId, 'purchaseId');
  const value = invoiceNumber?.trim() || null;

  if (value && value.length > 100) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Supplier invoice number cannot exceed 100 characters.'
    );
  }

  const db = getDb();

  const purchase = db.prepare(
    'SELECT id, supplier_id FROM purchases WHERE id = ?'
  ).get(id) as { id: number; supplier_id: number } | undefined;

  if (!purchase) {
    throw new AppError('NOT_FOUND', 'Purchase not found.');
  }

  try {
    db.prepare(`
      UPDATE purchases
      SET supplier_invoice_number = ?
      WHERE id = ?
    `).run(value, id);
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) {
      throw new AppError(
        'VALIDATION_ERROR',
        'This supplier invoice number is already used for this supplier.'
      );
    }
    throw error;
  }

  writeAuditLog(
    'PURCHASE_SUPPLIER_INVOICE_UPDATED',
    'PURCHASE',
    id,
    { supplierInvoiceNumber: value }
  );

  return getPurchaseById(id);
}