import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { validateGstin, validateStateCode } from './validation';
import type { StoreSettings } from '../../src/shared/types';

export function getStoreSettings(): StoreSettings {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;

  return {
    storeName: map.storeName || 'Annai Super Mart',
    addressLine1: map.addressLine1 || '',
    addressLine2: map.addressLine2 || '',
    cityStatePin: map.cityStatePin || 'Chennai, Tamil Nadu - 600001',
    gstin: map.gstin || '',
    stateCode: map.stateCode || '33',
    phone: map.phone || '',
    upiId: map.upiId || '',
    upiPayeeName: map.upiPayeeName || map.storeName || 'Store',
    invoicePrefix: map.invoicePrefix || 'INV-',
    purchasePrefix: map.purchasePrefix || 'PUR-',
    lowStockThreshold: Number(map.lowStockThreshold || 10),
    pinEnabled: map.pinEnabled === 'true',
  };
}

// pinHash and pinEnabled are deliberately absent: only the PIN functions may change them.
const EDITABLE_KEYS = [
  'storeName', 'addressLine1', 'addressLine2', 'cityStatePin', 'gstin', 'stateCode',
  'phone', 'upiId', 'upiPayeeName', 'invoicePrefix', 'purchasePrefix', 'lowStockThreshold',
] as const;

export function updateStoreSettings(patch: Partial<StoreSettings>): StoreSettings {
  const current = getStoreSettings();
  const next: StoreSettings = { ...current, ...patch };

  if (next.gstin && next.gstin.trim()) {
    validateGstin(next.gstin.trim());
  }
  if (next.stateCode) {
    validateStateCode(next.stateCode.trim());
  }

  const db = getDb();
  const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  const tx = db.transaction(() => {
    for (const key of EDITABLE_KEYS) {
      upsert.run(key, String(next[key]));
    }
    if (patch.invoicePrefix) {
      db.prepare("UPDATE sequences SET prefix = ? WHERE doc_type = 'SALE'").run(patch.invoicePrefix);
    }
    if (patch.purchasePrefix) {
      db.prepare("UPDATE sequences SET prefix = ? WHERE doc_type = 'PURCHASE'").run(patch.purchasePrefix);
    }
  });
  tx();

  writeAuditLog('SETTINGS_UPDATED', 'SETTINGS', null, { keys: Object.keys(patch) });
  return getStoreSettings();
}
