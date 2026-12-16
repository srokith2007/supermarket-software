
import type Database from 'better-sqlite3';
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { consumeNextDocumentNumber } from './sequences';
import { getStoreSettings } from './settingsService';
import { applyStockDeltaInTx, getBatchById } from './batchService';
import {
  allocateBillDiscountProportionally,
  extractTaxFromInclusiveGross,
  splitTaxAmounts,
} from './money';
import {
  requireNonEmptyString,
  requireNonNegativePaise,
  requirePositiveId,
  requirePositiveQty,
} from './validation';
import type {
  CartLineInput,
  ComputedSaleLine,
  CreateSaleInput,
  DigitalPaymentMethod,
  SalePreview,
  SaleRecord,
  SalesListFilter,
  UpiStatus,
} from '../../src/shared/types';

function computeSalePreviewInternal(
  db: Database.Database,
  input: {
    items: CartLineInput[];
    billDiscountPaise?: number;
    customerStateCode?: string;
  }
): SalePreview {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      lines: [],
      subtotalPaise: 0,
      itemDiscountPaise: 0,
      billDiscountPaise: 0,
      totalDiscountPaise: 0,
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 0,
    };
  }

  const settings = getStoreSettings();
  const custState = (input.customerStateCode || settings.stateCode).trim();
  const isSameState = custState === settings.stateCode;
  const billDiscountRequested = requireNonNegativePaise(
    input.billDiscountPaise ?? 0,
    'Bill discount'
  );

  interface DraftLine {
    productId: number;
    batchId: number;
    productName: string;
    batchCode: string;
    hsnCode: string;
    unit: string;
    qty: number;
    mrpPaise: number;
    unitPricePaise: number;
    gstRatePercent: number;
    taxInclusive: boolean;
    grossPaise: number;
    itemDiscountPaise: number;
    afterItemDiscountPaise: number;
  }

  const drafts: DraftLine[] = [];
  let itemDiscountSum = 0;

  for (const item of input.items) {
    const productId = requirePositiveId(item.productId, 'productId');
    const qty = requirePositiveQty(item.qty, 'Item quantity');
    const itemDisc = requireNonNegativePaise(
      item.discountPaise ?? 0,
      'Item discount'
    );

    const prod = db
      .prepare(
        'SELECT id, name, unit, gst_rate_percent, tax_inclusive, hsn_code FROM products WHERE id = ?'
      )
      .get(productId) as
      | {
          id: number;
          name: string;
          unit: string;
          gst_rate_percent: number;
          tax_inclusive: number;
          hsn_code: string;
        }
      | undefined;

    if (!prod) {
      throw new AppError('NOT_FOUND', `Product #${productId} not found.`);
    }

    const requestedBatchId = Number(item.batchId || 0);
    const allocations: Array<{ batch: ReturnType<typeof getBatchById>; qty: number }> = [];

    if (requestedBatchId > 0) {
      const batch = getBatchById(db, requestedBatchId);
      if (batch.productId !== productId) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Batch ${batch.batchCode} does not match product ${prod.name}.`
        );
      }
      if (!batch.isActive || batch.stockQty < qty) {
        throw new AppError(
          'INSUFFICIENT_STOCK',
          `Insufficient stock in batch ${batch.batchCode}. Available: ${batch.stockQty}, requested: ${qty}.`
        );
      }
      allocations.push({ batch, qty });
    } else {
      const today = new Date().toISOString().slice(0, 10);
      const fifoRows = db.prepare(`
        SELECT * FROM product_batches
        WHERE product_id = ?
          AND is_active = 1
          AND stock_qty > 0
          AND (expiry_date IS NULL OR expiry_date >= ?)
        ORDER BY created_at ASC, id ASC
      `).all(productId, today) as Array<Record<string, unknown>>;

      let remaining = qty;
      for (const row of fifoRows) {
        if (remaining <= 0) break;
        const batch = getBatchById(db, Number(row.id));
        const allocated = Math.min(
          remaining,
          Math.round(batch.stockQty * 1000) / 1000
        );
        if (allocated > 0) {
          allocations.push({
            batch,
            qty: Math.round(allocated * 1000) / 1000,
          });
          remaining = Math.round((remaining - allocated) * 1000) / 1000;
        }
      }

      if (remaining > 0) {
        throw new AppError(
          'INSUFFICIENT_STOCK',
          `Insufficient unexpired stock for ${prod.name}. Available quantity is less than ${qty}.`
        );
      }
    }

    let discountAllocated = 0;
    for (let allocationIndex = 0; allocationIndex < allocations.length; allocationIndex++) {
      const allocation = allocations[allocationIndex];
      const batch = allocation.batch;
      const allocationQty = allocation.qty;
      const grossPaise = Math.round(allocationQty * batch.sellingPricePaise);
      const proportionalDisc = allocationIndex === allocations.length - 1
        ? itemDisc - discountAllocated
        : Math.round(itemDisc * allocationQty / qty);
      const cappedItemDisc = Math.min(
        Math.max(0, proportionalDisc),
        grossPaise
      );
      discountAllocated += cappedItemDisc;
      const afterItemDisc = Math.max(0, grossPaise - cappedItemDisc);

      itemDiscountSum += cappedItemDisc;

      drafts.push({
        productId,
        batchId: batch.id,
        productName: prod.name,
        batchCode: batch.batchCode,
        hsnCode: prod.hsn_code,
        unit: prod.unit,
        qty: allocationQty,
        mrpPaise: batch.mrpPaise,
        unitPricePaise: batch.sellingPricePaise,
        gstRatePercent: Number(prod.gst_rate_percent),
        taxInclusive: Number(prod.tax_inclusive) === 1,
        grossPaise,
        itemDiscountPaise: cappedItemDisc,
        afterItemDiscountPaise: afterItemDisc,
      });
    }
  }

  const billDiscountAllocations = allocateBillDiscountProportionally(
    drafts.map((d) => d.afterItemDiscountPaise),
    billDiscountRequested
  );

  const actualBillDiscountPaise = billDiscountAllocations.reduce(
    (s, v) => s + v,
    0
  );

  let subtotalPaise = 0;
  let taxablePaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  let rawGrandTotalPaise = 0;

  const lines: ComputedSaleLine[] = drafts.map((d, idx) => {
    const bDisc = billDiscountAllocations[idx] || 0;
    const lineNetPaise = Math.max(0, d.afterItemDiscountPaise - bDisc);
    const lineTotalDiscount = d.itemDiscountPaise + bDisc;

    let lineTaxable = 0;
    let lCgst = 0;
    let lSgst = 0;
    let lIgst = 0;
    let lTotal = 0;

    if (d.taxInclusive) {
      const ex = extractTaxFromInclusiveGross(
        lineNetPaise,
        d.gstRatePercent,
        isSameState
      );

      lineTaxable = ex.taxablePaise;
      lCgst = ex.cgstPaise;
      lSgst = ex.sgstPaise;
      lIgst = ex.igstPaise;
      lTotal = lineNetPaise;
    } else {
      lineTaxable = lineNetPaise;

      const sp = splitTaxAmounts(
        lineTaxable,
        d.gstRatePercent,
        isSameState
      );

      lCgst = sp.cgstPaise;
      lSgst = sp.sgstPaise;
      lIgst = sp.igstPaise;
      lTotal = lineTaxable + sp.totalTaxPaise;
    }

    subtotalPaise += d.grossPaise;
    taxablePaise += lineTaxable;
    cgstPaise += lCgst;
    sgstPaise += lSgst;
    igstPaise += lIgst;
    rawGrandTotalPaise += lTotal;

    return {
      productId: d.productId,
      batchId: d.batchId,
      productName: d.productName,
      batchCode: d.batchCode,
      hsnCode: d.hsnCode,
      unit: d.unit,
      qty: d.qty,
      mrpPaise: d.mrpPaise,
      unitPricePaise: d.unitPricePaise,
      grossAmountPaise: d.grossPaise,
      discountPaise: lineTotalDiscount,
      taxableAmountPaise: lineTaxable,
      gstRatePercent: d.gstRatePercent,
      cgstPaise: lCgst,
      sgstPaise: lSgst,
      igstPaise: lIgst,
      lineTotalPaise: lTotal,
    };
  });

  // Round to nearest rupee (100 paise) for clean retail counter cash settlement.
  const grandTotalPaise = Math.round(rawGrandTotalPaise / 100) * 100;
  const roundOffPaise = grandTotalPaise - rawGrandTotalPaise;

  return {
    lines,
    subtotalPaise,
    itemDiscountPaise: itemDiscountSum,
    billDiscountPaise: actualBillDiscountPaise,
    totalDiscountPaise: itemDiscountSum + actualBillDiscountPaise,
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    roundOffPaise,
    grandTotalPaise,
  };
}

export function previewSale(input: {
  items: CartLineInput[];
  billDiscountPaise?: number;
  customerStateCode?: string;
}): SalePreview {
  return computeSalePreviewInternal(getDb(), input);
}

export function createSale(input: CreateSaleInput): SaleRecord {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Cannot create bill with an empty cart.'
    );
  }

  let cashPaise = requireNonNegativePaise(
    input.cashAmountPaise,
    'Cash amount'
  );

  const digitalPaise = requireNonNegativePaise(
    input.digitalAmountPaise ?? input.upiAmountPaise ?? 0,
    'Digital payment amount'
  );

  const validDigitalMethods: DigitalPaymentMethod[] = [
    'UPI',
    'CREDIT_CARD',
    'DEBIT_CARD',
  ];

  const db = getDb();
  const settings = getStoreSettings();
  const now = new Date().toISOString();

  let saleId!: number;

  const tx = db.transaction(() => {
    const preview = computeSalePreviewInternal(db, {
      items: input.items,
      billDiscountPaise: input.billDiscountPaise ?? 0,
      customerStateCode: input.customerStateCode,
    });

    let digitalPaymentMethod: DigitalPaymentMethod | null = null;

    if (input.paymentMode === 'CASH') {
      // Exact cash payment can be recorded without entering the tender manually.
      if (cashPaise === 0) {
        cashPaise = preview.grandTotalPaise;
      } else if (cashPaise < preview.grandTotalPaise) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Cash received cannot be less than the bill total.'
        );
      }
    } else if (input.paymentMode === 'DIGITAL') {
      if (!input.digitalConfirmed) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Confirm that the digital payment was received before completing the bill.'
        );
      }

      if (
        !input.digitalPaymentMethod ||
        !validDigitalMethods.includes(input.digitalPaymentMethod)
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Select UPI, Credit Card, or Debit Card as the digital payment method.'
        );
      }

      if (digitalPaise !== preview.grandTotalPaise) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Digital payment amount must equal the bill total.'
        );
      }

      digitalPaymentMethod = input.digitalPaymentMethod;
        } else if (input.paymentMode === 'SPLIT') {
      if (cashPaise <= 0 || digitalPaise <= 0) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Split payment must contain both a cash amount and a digital amount.'
        );
      }

      if (cashPaise + digitalPaise !== preview.grandTotalPaise) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Cash and digital amounts together must exactly equal the bill total.'
        );
      }

      if (!input.digitalConfirmed) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Confirm that the digital payment was received before completing the bill.'
        );
      }

      if (
        !input.digitalPaymentMethod ||
        !validDigitalMethods.includes(input.digitalPaymentMethod)
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Select UPI, Credit Card, or Debit Card as the digital payment method.'
        );
      }

      digitalPaymentMethod = input.digitalPaymentMethod;
        } else if (input.paymentMode === 'SPLIT') {
      if (cashPaise <= 0 || digitalPaise <= 0) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Split payment must contain both a cash amount and a digital amount.'
        );
      }

      if (cashPaise + digitalPaise !== preview.grandTotalPaise) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Cash and digital amounts together must exactly equal the bill total.'
        );
      }

      if (!input.digitalConfirmed) {
        throw new AppError(
          'PAYMENT_MISMATCH',
          'Confirm that the digital payment was received before completing the bill.'
        );
      }

      if (
        !input.digitalPaymentMethod ||
        !validDigitalMethods.includes(input.digitalPaymentMethod)
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Select UPI, Credit Card, or Debit Card as the digital payment method.'
        );
      }

      digitalPaymentMethod = input.digitalPaymentMethod;
    } else {
      throw new AppError(
        'PAYMENT_MISMATCH',
        'Invalid payment method.'
      );
    }

    const invoiceNumber = consumeNextDocumentNumber(
      db,
      'SALE',
      settings.invoicePrefix
    );

    // UPI status is only used for UPI transactions.
    // Card transactions are confirmed at the counter and do not use UPI status.
    const upiStatus: UpiStatus =
      digitalPaymentMethod === 'UPI' ? 'PAID' : 'NONE';

    const saleRes = db
      .prepare(`
        INSERT INTO sales (
          invoice_number,
          customer_name,
          customer_phone,
          subtotal_paise,
          item_discount_paise,
          bill_discount_paise,
          total_discount_paise,
          taxable_paise,
          cgst_paise,
          sgst_paise,
          igst_paise,
          round_off_paise,
          grand_total_paise,
          payment_mode,
          digital_payment_method,
          cash_amount_paise,
          upi_amount_paise,
          upi_txn_ref,
          upi_status,
          status,
          cancelled_reason,
          created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', NULL, ?
        )
      `)
      .run(
        invoiceNumber,
        input.customerName?.trim() || null,
        input.customerPhone?.trim() || null,
        preview.subtotalPaise,
        preview.itemDiscountPaise,
        preview.billDiscountPaise,
        preview.totalDiscountPaise,
        preview.taxablePaise,
        preview.cgstPaise,
        preview.sgstPaise,
        preview.igstPaise,
        preview.roundOffPaise,
        preview.grandTotalPaise,
        input.paymentMode,
        digitalPaymentMethod,
        cashPaise,
        digitalPaise,
        input.upiTxnRef?.trim() || null,
        upiStatus,
        now
      );

    saleId = Number(saleRes.lastInsertRowid);

    const insertSaleItem = db.prepare(`
      INSERT INTO sale_items (
        sale_id,
        product_id,
        batch_id,
        product_name,
        batch_code,
        hsn_code,
        unit,
        qty,
        mrp_paise,
        unit_price_paise,
        gross_amount_paise,
        discount_paise,
        taxable_amount_paise,
        gst_rate_percent,
        cgst_paise,
        sgst_paise,
        igst_paise,
        line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of preview.lines) {
      insertSaleItem.run(
        saleId,
        line.productId,
        line.batchId,
        line.productName,
        line.batchCode,
        line.hsnCode,
        line.unit,
        line.qty,
        line.mrpPaise,
        line.unitPricePaise,
        line.grossAmountPaise,
        line.discountPaise,
        line.taxableAmountPaise,
        line.gstRatePercent,
        line.cgstPaise,
        line.sgstPaise,
        line.igstPaise,
        line.lineTotalPaise
      );

      applyStockDeltaInTx(db, {
        productId: line.productId,
        batchId: line.batchId,
        deltaQty: -line.qty,
        reason: 'SALE',
        refType: 'SALE',
        refId: saleId,
        notes: `Invoice ${invoiceNumber}`,
      });
    }
  });

  tx();

    writeAuditLog('SALE_CREATED', 'SALE', saleId, {
    paymentMode: input.paymentMode,
    cashAmountPaise: cashPaise,
    digitalAmountPaise: digitalPaise,
    digitalPaymentMethod:
      input.paymentMode === 'DIGITAL' ||
      input.paymentMode === 'SPLIT'
        ? input.digitalPaymentMethod
        : null,
  });

  return getSaleById(saleId);
}

function mapSaleRow(
  db: Database.Database,
  r: Record<string, unknown>,
  loadedItemRows?: Array<Record<string, unknown>>
): SaleRecord {
  const saleId = Number(r.id);

  const itemRows = loadedItemRows ?? db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id ASC')
    .all(saleId) as Array<Record<string, unknown>>;

  const lines: ComputedSaleLine[] = itemRows.map((ir) => ({
    productId: Number(ir.product_id),
    batchId: Number(ir.batch_id),
    productName: String(ir.product_name),
    batchCode: String(ir.batch_code),
    hsnCode: String(ir.hsn_code),
    unit: String(ir.unit),
    qty: Number(ir.qty),
    mrpPaise: Number(ir.mrp_paise),
    unitPricePaise: Number(ir.unit_price_paise),
    grossAmountPaise: Number(ir.gross_amount_paise),
    discountPaise: Number(ir.discount_paise),
    taxableAmountPaise: Number(ir.taxable_amount_paise),
    gstRatePercent: Number(ir.gst_rate_percent),
    cgstPaise: Number(ir.cgst_paise),
    sgstPaise: Number(ir.sgst_paise),
    igstPaise: Number(ir.igst_paise),
    lineTotalPaise: Number(ir.line_total_paise),
  }));

  return {
    id: saleId,
    invoiceNumber: String(r.invoice_number),
    customerName: r.customer_name ? String(r.customer_name) : null,
    customerPhone: r.customer_phone ? String(r.customer_phone) : null,
    lines,
    subtotalPaise: Number(r.subtotal_paise),
    itemDiscountPaise: Number(r.item_discount_paise),
    billDiscountPaise: Number(r.bill_discount_paise),
    totalDiscountPaise: Number(r.total_discount_paise),
    taxablePaise: Number(r.taxable_paise),
    cgstPaise: Number(r.cgst_paise),
    sgstPaise: Number(r.sgst_paise),
    igstPaise: Number(r.igst_paise),
    roundOffPaise: Number(r.round_off_paise),
    grandTotalPaise: Number(r.grand_total_paise),
    paymentMode: String(r.payment_mode) as SaleRecord['paymentMode'],
    digitalPaymentMethod: r.digital_payment_method
      ? (String(r.digital_payment_method) as DigitalPaymentMethod)
      : null,
    cashAmountPaise: Number(r.cash_amount_paise),
    upiAmountPaise: Number(r.upi_amount_paise),
    upiTxnRef: r.upi_txn_ref ? String(r.upi_txn_ref) : null,
    upiStatus: String(r.upi_status) as SaleRecord['upiStatus'],
    status: String(r.status) as SaleRecord['status'],
    cancelledReason: r.cancelled_reason
      ? String(r.cancelled_reason)
      : null,
    createdAt: String(r.created_at),
  };
}

function mapSaleRows(
  db: Database.Database,
  rows: Array<Record<string, unknown>>
): SaleRecord[] {
  const itemsBySale = new Map<number, Array<Record<string, unknown>>>();

  for (let offset = 0; offset < rows.length; offset += 500) {
    const ids = rows.slice(offset, offset + 500).map((row) => Number(row.id));
    if (ids.length === 0) continue;

    const itemRows = db
      .prepare(`
        SELECT * FROM sale_items
        WHERE sale_id IN (${ids.map(() => '?').join(',')})
        ORDER BY sale_id ASC, id ASC
      `)
      .all(...ids) as Array<Record<string, unknown>>;

    for (const item of itemRows) {
      const saleId = Number(item.sale_id);
      const grouped = itemsBySale.get(saleId);
      if (grouped) grouped.push(item);
      else itemsBySale.set(saleId, [item]);
    }
  }

  return rows.map((row) =>
    mapSaleRow(db, row, itemsBySale.get(Number(row.id)) ?? [])
  );
}

export function getSaleById(id: number): SaleRecord {
  const sid = requirePositiveId(id, 'saleId');
  const db = getDb();

  const r = db
    .prepare('SELECT * FROM sales WHERE id = ?')
    .get(sid) as Record<string, unknown> | undefined;

  if (!r) {
    throw new AppError('NOT_FOUND', `Sale #${sid} not found.`);
  }

  return mapSaleRow(db, r);
}


export function cancelSale(id: number, reason: string): SaleRecord {
  const sid = requirePositiveId(id, 'saleId');
  const cleanReason = requireNonEmptyString(reason, 'Cancellation reason');
  const db = getDb();

  const tx = db.transaction(() => {
    const sale = getSaleById(sid);

    if (sale.status === 'CANCELLED') {
      throw new AppError(
        'INVALID_STATE',
        `Invoice ${sale.invoiceNumber} is already cancelled.`
      );
    }

    for (const line of sale.lines) {
      applyStockDeltaInTx(db, {
        productId: line.productId,
        batchId: line.batchId,
        deltaQty: line.qty,
        reason: 'RETURN',
        refType: 'SALE_CANCEL',
        refId: sid,
        notes: `Restored from cancelled invoice ${sale.invoiceNumber}: ${cleanReason}`,
      });
    }

    db.prepare(
      "UPDATE sales SET status = 'CANCELLED', cancelled_reason = ? WHERE id = ?"
    ).run(cleanReason, sid);
  });

  tx();

  writeAuditLog('SALE_CANCELLED', 'SALE', sid, {
    reason: cleanReason,
  });

  return getSaleById(sid);
}


function buildSalesListQuery(filter: SalesListFilter = {}) {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filter.status && filter.status !== 'ALL') {
    clauses.push('status = ?');
    params.push(filter.status);
  }

  if (filter.customerType === 'WALK_IN') {
    clauses.push("(customer_name IS NULL OR TRIM(customer_name) = '')");
  } else if (filter.customerType === 'REGISTERED') {
    clauses.push("(customer_name IS NOT NULL AND TRIM(customer_name) != '')");
  }

  if (filter.paymentMode === 'DIGITAL') {
    clauses.push("payment_mode IN ('DIGITAL', 'UPI')");
  } else if (filter.paymentMode && filter.paymentMode !== 'ALL') {
    clauses.push('payment_mode = ?');
    params.push(filter.paymentMode);
  }

  if (filter.search?.trim()) {
    const like = `%${filter.search.trim()}%`;

    clauses.push(
      "(invoice_number LIKE ? OR COALESCE(customer_name, '') LIKE ? OR COALESCE(customer_phone, '') LIKE ? OR COALESCE(upi_txn_ref, '') LIKE ?)"
    );

    params.push(like, like, like, like);
  }

  if (filter.dateFrom) {
  clauses.push(
    "date(datetime(created_at, '+5 hours', '+30 minutes')) >= ?"
  );
  params.push(filter.dateFrom);
}

if (filter.dateTo) {
  clauses.push(
    "date(datetime(created_at, '+5 hours', '+30 minutes')) <= ?"
  );
  params.push(filter.dateTo);
}

  const whereSql =
    clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  return { whereSql, params };
}

export function listSales(filter: SalesListFilter = {}): SaleRecord[] {
  const db = getDb();
  const { whereSql, params } = buildSalesListQuery(filter);

  const limit = Math.max(1, Math.min(500, filter.limit ?? 100));

  const rows = db
    .prepare(
      `SELECT * FROM sales ${whereSql} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, limit) as Array<Record<string, unknown>>;

  return mapSaleRows(db, rows);
}

/**
 * Returns every sale matching the supplied filters.
 * Used for printable reports, not the normal Sales History list.
 */
export function listSalesForReport(
  filter: SalesListFilter = {}
): SaleRecord[] {
  const db = getDb();
  const { whereSql, params } = buildSalesListQuery(filter);

  const rows = db
    .prepare(
      `SELECT * FROM sales ${whereSql} ORDER BY id DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  return mapSaleRows(db, rows);
}
