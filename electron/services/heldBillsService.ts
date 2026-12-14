
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import type {
  HeldBillInput,
  HeldBillRecord,
} from '../../src/shared/types';

export function listHeldBills(): HeldBillRecord[] {
  const db = getDb();

  const rows = db.prepare(`
    SELECT id, bill_data, created_at, updated_at
    FROM held_bills
    ORDER BY created_at DESC
  `).all() as {
    id: number;
    bill_data: string;
    created_at: string;
    updated_at: string;
  }[];

  return rows.map((row) => {
    let billData: HeldBillInput;

    try {
      billData = JSON.parse(row.bill_data) as HeldBillInput;
    } catch {
      throw new AppError(
        'INVALID_HELD_BILL',
        `Held bill ${row.id} contains invalid data.`
      );
    }

    return {
      ...billData,
      id: row.id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function saveHeldBill(input: HeldBillInput): HeldBillRecord {
  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    throw new AppError('INVALID_HELD_BILL', 'Cannot hold an empty bill.');
  }

  const db = getDb();
  const now = new Date().toISOString();

  const result = db.prepare(`
    INSERT INTO held_bills (
      bill_data,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?)
  `).run(JSON.stringify(input), now, now);

  const id = Number(result.lastInsertRowid);

  writeAuditLog('HELD_BILL_SAVE', 'held_bill', id);

  return {
    ...input,
    id,
    createdAt: now,
    updatedAt: now,
  };
}

export function resumeHeldBill(id: number): HeldBillRecord {
  const db = getDb();

  const row = db.prepare(`
    SELECT id, bill_data, created_at, updated_at
    FROM held_bills
    WHERE id = ?
  `).get(id) as {
    id: number;
    bill_data: string;
    created_at: string;
    updated_at: string;
  } | undefined;

  if (!row) {
    throw new AppError('HELD_BILL_NOT_FOUND', 'Held bill was not found.');
  }

  let billData: HeldBillInput;

  try {
    billData = JSON.parse(row.bill_data) as HeldBillInput;
  } catch {
    throw new AppError(
      'INVALID_HELD_BILL',
      'This held bill contains invalid data.'
    );
  }

  return {
    ...billData,
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function deleteHeldBill(id: number): { deleted: boolean } {
  const db = getDb();

  const result = db.prepare(`
    DELETE FROM held_bills
    WHERE id = ?
  `).run(id);

  if (result.changes > 0) {
    writeAuditLog('HELD_BILL_DELETE', 'held_bill', id);
  }

  return { deleted: result.changes > 0 };
}
