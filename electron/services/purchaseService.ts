import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { consumeNextDocumentNumber, resolveBatchCode } from './sequences';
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
  requireNonNegativeQty,
  requirePositivePaise,
  validateGstRate,
  validateIsoDate,
} from './validation';
import type { PurchaseLineInput, PurchaseLineRecord, PurchaseRecord } from '../../src/shared/types';
import { requireOwner } from './auth/authService';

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
      const freeQty = requireNonNegativeQty(rawLine.freeQty ?? 0, 'Free quantity');
      const totalStockAdded = Math.round((billedQty + freeQty) * 1000) / 1000;

      const mrpPaise = requirePositivePaise(rawLine.mrpPaise, 'MRP');
      const purchaseRatePaise = requirePositivePaise(rawLine.purchaseRatePaise, 'Purchase rate');
      const sellingPricePaise = requirePositivePaise(rawLine.sellingPricePaise, 'Selling price');
      const gstRate = validateGstRate(rawLine.gstRatePercent);
      if (typeof rawLine.taxInclusive !== 'boolean') {
        throw new AppError('VALIDATION_ERROR', 'Tax treatment must be inclusive or exclusive.');
      }
      const supplierBatchNumber = rawLine.supplierBatchNumber == null
        ? null
        : requireNonEmptyString(rawLine.supplierBatchNumber, 'Supplier batch number');
      if (supplierBatchNumber && supplierBatchNumber.length > 100) {
        throw new AppError('VALIDATION_ERROR', 'Supplier batch number cannot exceed 100 characters.');
      }
      const expiryDate = rawLine.expiryDate == null || rawLine.expiryDate === ''
        ? null
        : validateIsoDate(rawLine.expiryDate, 'Expiry date');
      const batchCode = rawLine.batchCode?.trim() || '';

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

      // Purchases always create a brand-new internal batch. Supplier printed
      // batch numbers are preserved separately and never replace internal codes.
      const resolvedBatchCode = resolveBatchCode(
        db,
        productId,
        undefined
      );
      const bRes = db.prepare(`
        INSERT INTO product_batches (product_id, batch_code, mrp_paise, purchase_rate_paise, selling_price_paise, stock_qty, expiry_date, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?)
      `).run(
        productId,
        resolvedBatchCode,
        mrpPaise,
        purchaseRatePaise,
        sellingPricePaise,
        expiryDate,
        now
      );
      const batchId = Number(bRes.lastInsertRowid);

      computedLines.push({
        line: {
          ...rawLine,
          billedQty,
          freeQty,
          mrpPaise,
          purchaseRatePaise,
          sellingPricePaise,
          gstRatePercent: gstRate,
          batchCode: resolvedBatchCode,
          supplierBatchNumber,
          expiryDate,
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
        billed_qty, free_qty, gst_rate_percent, tax_inclusive, expiry_date, supplier_batch_number,
        line_subtotal_paise, cgst_paise, sgst_paise, igst_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        c.line.supplierBatchNumber,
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
    writeAuditLog('PURCHASE_CREATED', 'PURCHASE', purchaseId, { purchaseNumber, totalPaise });
  });

  tx();
  return getPurchaseById(purchaseId);
}

export function listPurchases(limit = 50): PurchaseRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT p.*, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code,
        EXISTS (
          SELECT 1 FROM stock_movements sm
          WHERE sm.reason = 'PURCHASE_REVERSAL'
            AND sm.ref_type = 'PURCHASE_REVERSAL' AND sm.ref_id = p.id
        ) AS is_reversed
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
    isReversed: Number(r.is_reversed) === 1,
  }));
}

export function getPurchaseById(id: number): PurchaseRecord {
  const pid = requirePositiveId(id, 'purchaseId');
  const db = getDb();
  const r = db
    .prepare(`
      SELECT p.*, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code,
        EXISTS (
          SELECT 1 FROM stock_movements sm
          WHERE sm.reason = 'PURCHASE_REVERSAL'
            AND sm.ref_type = 'PURCHASE_REVERSAL' AND sm.ref_id = p.id
        ) AS is_reversed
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
    supplierBatchNumber: ir.supplier_batch_number
      ? String(ir.supplier_batch_number)
      : null,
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
    isReversed: Number(r.is_reversed) === 1,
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

  const purchase = db.prepare(`
    SELECT p.id, p.supplier_id,
      EXISTS (
        SELECT 1 FROM stock_movements sm
        WHERE sm.reason = 'PURCHASE_REVERSAL'
          AND sm.ref_type = 'PURCHASE_REVERSAL' AND sm.ref_id = p.id
      ) AS is_reversed
    FROM purchases p WHERE p.id = ?
  `).get(id) as { id: number; supplier_id: number; is_reversed: number } | undefined;

  if (!purchase) {
    throw new AppError('NOT_FOUND', 'Purchase not found.');
  }
  if (purchase.is_reversed) {
    throw new AppError('CONFLICT', 'Supplier invoice number cannot be changed on a reversed purchase.');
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

export function deletePurchase(purchaseId: number): { reversed: boolean } {
  requireOwner();
  const id = requirePositiveId(purchaseId, 'purchaseId');
  const db = getDb();
  let purchaseNumber = '';
  const tx = db.transaction(() => {
    const purchase = db.prepare(`
      SELECT p.purchase_number,
        EXISTS (
          SELECT 1 FROM stock_movements sm
          WHERE sm.reason = 'PURCHASE_REVERSAL'
            AND sm.ref_type = 'PURCHASE_REVERSAL' AND sm.ref_id = p.id
        ) AS is_reversed
      FROM purchases p WHERE p.id = ?
    `).get(id) as { purchase_number: string; is_reversed: number } | undefined;
    if (!purchase) throw new AppError('NOT_FOUND', 'Purchase not found.');
    if (purchase.is_reversed) {
      throw new AppError('CONFLICT', 'Purchase has already been reversed.');
    }
    purchaseNumber = purchase.purchase_number;

    const lines = db.prepare(`
      SELECT id, product_id, batch_id, billed_qty, free_qty
      FROM purchase_items WHERE purchase_id = ?
      ORDER BY id ASC
    `).all(id) as Array<{
      id: number;
      product_id: number;
      batch_id: number;
      billed_qty: number;
      free_qty: number;
    }>;
    if (lines.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Purchase has no purchase lines and cannot be safely reversed.');
    }
    const purchaseMovementCount = db.prepare(`
      SELECT COUNT(*) AS count FROM stock_movements
      WHERE reason = 'PURCHASE' AND ref_type = 'PURCHASE' AND ref_id = ?
    `).get(id) as { count: number };
    if (Number(purchaseMovementCount.count) !== lines.length) {
      throw new AppError('CONFLICT', 'Purchase has missing or inconsistent stock movement history.');
    }

    const uniqueBatches = new Set<number>();
    for (const line of lines) {
      const receivedQty = Math.round((Number(line.billed_qty) + Number(line.free_qty)) * 1000) / 1000;
      if (!Number.isFinite(receivedQty) || receivedQty <= 0) {
        throw new AppError('CONFLICT', `Purchase line #${line.id} has an invalid quantity.`);
      }
      if (uniqueBatches.has(line.batch_id)) {
        throw new AppError('CONFLICT', `Purchase contains duplicate batch #${line.batch_id}; reversal was rejected.`);
      }
      uniqueBatches.add(line.batch_id);

      const batch = db.prepare(`
        SELECT id, product_id, stock_qty
        FROM product_batches WHERE id = ?
      `).get(line.batch_id) as { id: number; product_id: number; stock_qty: number } | undefined;
      if (!batch || batch.product_id !== line.product_id) {
        throw new AppError('CONFLICT', `Purchase line #${line.id} has a missing or mismatched batch.`);
      }

      if (db.prepare('SELECT 1 FROM sale_items WHERE batch_id = ? LIMIT 1').get(line.batch_id)) {
        throw new AppError('CONFLICT', `Purchase cannot be reversed: batch #${line.batch_id} has sales history.`);
      }
      if (db.prepare('SELECT 1 FROM supplier_return_items WHERE batch_id = ? LIMIT 1').get(line.batch_id)) {
        throw new AppError('CONFLICT', `Purchase cannot be reversed: batch #${line.batch_id} is linked to a supplier return.`);
      }

      if (Math.round(Number(batch.stock_qty) * 1000) / 1000 !== receivedQty) {
        throw new AppError(
          'CONFLICT',
          `Purchase cannot be reversed: batch #${line.batch_id} has stock changes or consumed stock.`
        );
      }

      const movements = db.prepare(`
        SELECT id, product_id, reason, ref_type, ref_id, delta_qty
        FROM stock_movements WHERE batch_id = ?
        ORDER BY id ASC
      `).all(line.batch_id) as Array<{
        id: number;
        product_id: number;
        reason: string;
        ref_type: string | null;
        ref_id: number | null;
        delta_qty: number;
      }>;
      if (
        movements.length !== 1 ||
        movements[0].product_id !== line.product_id ||
        movements[0].reason !== 'PURCHASE' ||
        movements[0].ref_type !== 'PURCHASE' ||
        movements[0].ref_id !== id ||
        Math.round(Number(movements[0].delta_qty) * 1000) / 1000 !== receivedQty
      ) {
        throw new AppError(
          'CONFLICT',
          `Purchase cannot be reversed: batch #${line.batch_id} has missing, inconsistent, or subsequent stock history.`
        );
      }
    }

    for (const line of lines) {
      const quantity = Math.round((Number(line.billed_qty) + Number(line.free_qty)) * 1000) / 1000;
      db.prepare('UPDATE product_batches SET stock_qty = 0 WHERE id = ?')
        .run(line.batch_id);
      db.prepare(`
        INSERT INTO stock_movements (
          product_id, batch_id, delta_qty, reason, ref_type, ref_id, notes, created_at
        ) VALUES (?, ?, ?, 'PURCHASE_REVERSAL', 'PURCHASE_REVERSAL', ?, ?, ?)
      `).run(
        line.product_id,
        line.batch_id,
        -quantity,
        id,
        `Reversal of purchase ${purchaseNumber}`,
        new Date().toISOString()
      );
    }
    writeAuditLog('PURCHASE_REVERSED', 'PURCHASE', id, {
      purchaseNumber,
      lineCount: lines.length,
    });
  });

  tx();
  return { reversed: true };
}