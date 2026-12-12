import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { requireNonEmptyString, requirePositiveId, validateGstin, validateStateCode } from './validation';
import type { Supplier, SupplierInput } from '../../src/shared/types';

function mapSupplier(r: Record<string, unknown>): Supplier {
  return {
    id: Number(r.id),
    name: String(r.name),
    phone: r.phone ? String(r.phone) : null,
    gstin: r.gstin ? String(r.gstin) : null,
    stateCode: String(r.state_code),
    address: r.address ? String(r.address) : null,
    isActive: Number(r.is_active) === 1,
  };
}

export function listSuppliers(search?: string): Supplier[] {
  const db = getDb();
  const q = (search || '').trim();
  if (!q) {
    return (db.prepare('SELECT * FROM suppliers WHERE is_active = 1 ORDER BY name ASC').all() as Array<
      Record<string, unknown>
    >).map(mapSupplier);
  }
  const like = `%${q}%`;
  return (
    db
      .prepare("SELECT * FROM suppliers WHERE is_active = 1 AND (name LIKE ? OR COALESCE(gstin, '') LIKE ? OR COALESCE(phone, '') LIKE ?) ORDER BY name ASC")
      .all(like, like, like) as Array<Record<string, unknown>>
  ).map(mapSupplier);
}

export function saveSupplier(input: SupplierInput): Supplier {
  const name = requireNonEmptyString(input.name, 'Supplier name');
  const stateCode = validateStateCode(input.stateCode || '33');
  const gstin = input.gstin?.trim() ? validateGstin(input.gstin) : null;
  if (gstin && gstin.slice(0, 2) !== stateCode) {
    throw new AppError(
      'VALIDATION_ERROR',
      `GSTIN state code (${gstin.slice(0, 2)}) does not match supplier state code (${stateCode}).`
    );
  }
  const phone = input.phone?.trim() || null;
  const address = input.address?.trim() || null;

  const db = getDb();
  const now = new Date().toISOString();

  if (input.id) {
    const id = requirePositiveId(input.id, 'supplierId');
    db.prepare('UPDATE suppliers SET name = ?, phone = ?, gstin = ?, state_code = ?, address = ? WHERE id = ?').run(
      name,
      phone,
      gstin,
      stateCode,
      address,
      id
    );
    writeAuditLog('SUPPLIER_UPDATED', 'SUPPLIER', id, { name });
    const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as Record<string, unknown>;
    return mapSupplier(row);
  }

  const res = db
    .prepare('INSERT INTO suppliers (name, phone, gstin, state_code, address, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(name, phone, gstin, stateCode, address, now);
  const id = Number(res.lastInsertRowid);
  writeAuditLog('SUPPLIER_CREATED', 'SUPPLIER', id, { name });
  const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as Record<string, unknown>;
  return mapSupplier(row);
}
