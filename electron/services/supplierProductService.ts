
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { requirePositiveId } from './validation';

export interface SupplierProduct {
  id: number;
  supplierId: number;
  productId: number;
  productName: string;
  sku: string;
  purchaseRatePaise: number | null;
  supplierProductCode: string | null;
}

export function listSupplierProducts(supplierId: number): SupplierProduct[] {
  const id = requirePositiveId(supplierId, 'supplierId');
  const db = getDb();

  return (
    db.prepare(`
      SELECT
        sp.id,
        sp.supplier_id,
        sp.product_id,
        p.name AS product_name,
        p.sku,
        sp.purchase_rate_paise,
        sp.supplier_product_code
      FROM supplier_products sp
      INNER JOIN products p ON p.id = sp.product_id
      WHERE sp.supplier_id = ?
        AND p.is_active = 1
      ORDER BY p.name ASC
    `).all(id) as Array<Record<string, unknown>>
  ).map((row) => ({
    id: Number(row.id),
    supplierId: Number(row.supplier_id),
    productId: Number(row.product_id),
    productName: String(row.product_name),
    sku: String(row.sku),
    purchaseRatePaise:
      row.purchase_rate_paise === null ? null : Number(row.purchase_rate_paise),
    supplierProductCode: row.supplier_product_code
      ? String(row.supplier_product_code)
      : null,
  }));
}

export function addSupplierProduct(input: {
  supplierId: number;
  productId: number;
  purchaseRatePaise?: number | null;
  supplierProductCode?: string | null;
}): SupplierProduct {
  const supplierId = requirePositiveId(input.supplierId, 'supplierId');
  const productId = requirePositiveId(input.productId, 'productId');
  const db = getDb();

  const supplier = db.prepare(
    'SELECT id FROM suppliers WHERE id = ? AND is_active = 1'
  ).get(supplierId);

  if (!supplier) {
    throw new AppError('NOT_FOUND', 'Active supplier not found.');
  }

  const product = db.prepare(
    'SELECT id FROM products WHERE id = ? AND is_active = 1'
  ).get(productId);

  if (!product) {
    throw new AppError('NOT_FOUND', 'Active product not found.');
  }

  const rate = input.purchaseRatePaise ?? null;
  if (rate !== null && (!Number.isSafeInteger(rate) || rate < 0)) {
    throw new AppError('VALIDATION_ERROR', 'Purchase rate must be a valid non-negative amount.');
  }

  const supplierCode = input.supplierProductCode?.trim() || null;
  const now = new Date().toISOString();

  try {
    db.prepare(`
      INSERT INTO supplier_products (
        supplier_id,
        product_id,
        purchase_rate_paise,
        supplier_product_code,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(supplierId, productId, rate, supplierCode, now, now);
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed')) {
      throw new AppError('VALIDATION_ERROR', 'This product is already linked to this supplier.');
    }
    throw error;
  }

  writeAuditLog('SUPPLIER_PRODUCT_ADDED', 'SUPPLIER', supplierId, {
    productId,
    purchaseRatePaise: rate,
  });

  return listSupplierProducts(supplierId).find((item) => item.productId === productId)!;
}

export function removeSupplierProduct(supplierId: number, productId: number): { removed: boolean } {
  const sid = requirePositiveId(supplierId, 'supplierId');
  const pid = requirePositiveId(productId, 'productId');
  const db = getDb();

  const result = db.prepare(
    'DELETE FROM supplier_products WHERE supplier_id = ? AND product_id = ?'
  ).run(sid, pid);

  if (result.changes > 0) {
    writeAuditLog('SUPPLIER_PRODUCT_REMOVED', 'SUPPLIER', sid, { productId: pid });
  }

  return { removed: result.changes > 0 };
}
