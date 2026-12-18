
import { getDb } from '../db/connection';
import { getStoreSettings } from './settingsService';
import { listSales } from './salesService';
import type { DashboardSummary } from '../../src/shared/types';

function localTodayIso(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getDashboardSummary(): DashboardSummary {
  const db = getDb();
  const settings = getStoreSettings();
  const today = localTodayIso();

  const salesAgg = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN grand_total_paise ELSE 0 END), 0) AS total_sales,
        COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_cnt,
        COALESCE(SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END), 0) AS cancelled_cnt,
        COALESCE(SUM(CASE
          WHEN status = 'COMPLETED' AND payment_mode = 'CASH' THEN grand_total_paise
          WHEN status = 'COMPLETED' AND payment_mode = 'SPLIT' THEN cash_amount_paise
          ELSE 0
        END), 0) AS cash_paid,
        COALESCE(SUM(CASE
          WHEN status = 'COMPLETED' AND (
            payment_mode = 'UPI' OR digital_payment_method = 'UPI'
          ) THEN CASE
            WHEN payment_mode = 'SPLIT' THEN upi_amount_paise
            WHEN upi_amount_paise > 0 THEN upi_amount_paise
            ELSE grand_total_paise
          END
          ELSE 0
        END), 0) AS upi_paid,
        COALESCE(SUM(CASE
          WHEN status = 'COMPLETED' AND digital_payment_method = 'CREDIT_CARD'
            THEN upi_amount_paise ELSE 0
        END), 0) AS credit_card_paid,
        COALESCE(SUM(CASE
          WHEN status = 'COMPLETED' AND digital_payment_method = 'DEBIT_CARD'
            THEN upi_amount_paise ELSE 0
        END), 0) AS debit_card_paid,
        COALESCE(SUM(CASE
          WHEN status = 'COMPLETED'
            AND payment_mode IN ('DIGITAL', 'SPLIT')
            AND digital_payment_method IS NULL
          THEN CASE
            WHEN payment_mode = 'SPLIT' THEN upi_amount_paise
            WHEN upi_amount_paise > 0 THEN upi_amount_paise
            ELSE grand_total_paise
          END
          ELSE 0
        END), 0) AS other_digital_paid
      FROM sales
      WHERE date(created_at, 'localtime') = ?
    `)
    .get(today) as Record<string, unknown>;

  const upiCollectedPaise = Number(salesAgg.upi_paid || 0);
  const creditCardCollectedPaise = Number(salesAgg.credit_card_paid || 0);
  const debitCardCollectedPaise = Number(salesAgg.debit_card_paid || 0);
  const otherDigitalCollectedPaise = Number(salesAgg.other_digital_paid || 0);

  const lowStockRows = db
    .prepare(`
      SELECT p.id AS product_id, p.sku, p.name, p.unit,
             MAX(p.reorder_level, ?) AS threshold,
             COALESCE(SUM(b.stock_qty), 0) AS total_stock
      FROM products p
      LEFT JOIN product_batches b ON b.product_id = p.id AND b.is_active = 1
      WHERE p.is_active = 1
      GROUP BY p.id
      HAVING total_stock <= threshold
      ORDER BY total_stock ASC, p.name ASC
      LIMIT 12
    `)
    .all(settings.lowStockThreshold) as Array<Record<string, unknown>>;

  const nearExpiryRows = db
    .prepare(`
      SELECT b.id AS batch_id, b.product_id, pr.name AS product_name,
             b.batch_code, b.expiry_date, b.stock_qty
      FROM product_batches b
      JOIN products pr ON pr.id = b.product_id
      WHERE b.is_active = 1 AND b.stock_qty > 0 AND b.expiry_date IS NOT NULL
        AND julianday(b.expiry_date) - julianday(?) <= 30
      ORDER BY b.expiry_date ASC
      LIMIT 12
    `)
    .all(today) as Array<Record<string, unknown>>;

  const nowMs = new Date(`${today}T00:00:00Z`).getTime();

  const nearExpiryBatches = nearExpiryRows.map((r) => {
    const expStr = String(r.expiry_date);
    const expMs = new Date(`${expStr}T00:00:00Z`).getTime();
    const daysLeft = Math.round(
      (expMs - nowMs) / (1000 * 60 * 60 * 24)
    );

    return {
      batchId: Number(r.batch_id),
      productId: Number(r.product_id),
      productName: String(r.product_name),
      batchCode: String(r.batch_code),
      expiryDate: expStr,
      stockQty: Number(r.stock_qty),
      daysLeft,
    };
  });

  const recentBills = listSales({ limit: 8 });

  return {
    todayDate: today,
    todaySalesPaise: Number(salesAgg.total_sales || 0),
    todayBillsCount: Number(salesAgg.completed_cnt || 0),
    cancelledBillsCount: Number(salesAgg.cancelled_cnt || 0),
    cashCollectedPaise: Number(salesAgg.cash_paid || 0),
    digitalCollectedPaise:
      upiCollectedPaise +
      creditCardCollectedPaise +
      debitCardCollectedPaise +
      otherDigitalCollectedPaise,
    upiCollectedPaise,
    creditCardCollectedPaise,
    debitCardCollectedPaise,
    otherDigitalCollectedPaise,
    lowStockProducts: lowStockRows.map((r) => ({
      productId: Number(r.product_id),
      sku: String(r.sku),
      name: String(r.name),
      totalStock: Number(r.total_stock),
      reorderLevel: Number(r.threshold),
      unit: String(r.unit),
    })),
    nearExpiryBatches,
    recentBills,
  };
}
