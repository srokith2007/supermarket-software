import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { validateGstin, validateStateCode } from './validation';
import type { ScaleConfig, StoreSettings } from '../../src/shared/types';

const DEFAULT_SCALE_CONFIG: ScaleConfig = {
  enabled: false,
  path: '',
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  maxCapacityKg: 30,
  format: 'unit-suffix',
};

function readScaleConfig(value: string | undefined): ScaleConfig {
  if (!value) return DEFAULT_SCALE_CONFIG;

  try {
    const config = JSON.parse(value) as ScaleConfig;
    if (
      typeof config.enabled !== 'boolean' ||
      typeof config.path !== 'string' ||
      ![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(config.baudRate) ||
      ![7, 8].includes(config.dataBits) ||
      ![1, 2].includes(config.stopBits) ||
      !['none', 'even', 'odd'].includes(config.parity) ||
      ![20, 30].includes(config.maxCapacityKg) ||
      !['unit-suffix', 'status-prefixed'].includes(config.format)
    ) {
      throw new Error('Stored RS232 settings contain unsupported values.');
    }
    return config;
  } catch (error) {
    throw new Error(`Unable to read stored RS232 settings: ${(error as Error).message}`);
  }
}

export function getStoreSettings(): StoreSettings {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;

  return {
    storeName: map.storeName || '',
    addressLine1: map.addressLine1 || '',
    addressLine2: map.addressLine2 || '',
    cityStatePin: map.cityStatePin || '',
    gstin: map.gstin || '',
    stateCode: map.stateCode || '',
    phone: map.phone || '',
    invoicePrefix: map.invoicePrefix || 'INV-',
    purchasePrefix: map.purchasePrefix || 'PUR-',
    lowStockThreshold: Number(map.lowStockThreshold || 10),
    pinEnabled: map.pinEnabled === 'true',
    scaleConfig: readScaleConfig(map.scaleConfig),
  };
}

export function getStorePaymentSettings(): {
  upiId: string;
  upiPayeeName: string;
  storeName: string;
} {
  const rows = getDb().prepare(`
    SELECT key, value FROM settings
    WHERE key IN ('upiId', 'upiPayeeName', 'storeName')
  `).all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const row of rows) map[row.key] = row.value;
  const isDemoDestination =
    (map.upiId || '').trim().toLowerCase() === 'annaisupermart@okicici';
  return {
    upiId: isDemoDestination ? '' : map.upiId || '',
    upiPayeeName: isDemoDestination ? '' : map.upiPayeeName || map.storeName || '',
    storeName: map.storeName || '',
  };
}

export function isStoreConfigured(settings = getStoreSettings()): boolean {
  return Boolean(
    settings.storeName.trim() &&
    settings.addressLine1.trim() &&
    settings.cityStatePin.trim() &&
    settings.stateCode.trim()
  );
}

export function requireStoreConfigured(): void {
  if (!isStoreConfigured()) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Configure the store name, address, city/state/PIN and state code in Settings before billing or printing receipts.'
    );
  }
}

// pinHash and pinEnabled are deliberately absent: only the PIN functions may change them.
const EDITABLE_KEYS = [
  'storeName', 'addressLine1', 'addressLine2', 'cityStatePin', 'gstin', 'stateCode',
  'phone', 'invoicePrefix', 'purchasePrefix', 'lowStockThreshold',
  'scaleConfig',
] as const;

export function updateStoreSettings(patch: Partial<StoreSettings>): StoreSettings {
  const current = getStoreSettings();
  const next: StoreSettings = { ...current, ...patch };

  if (patch.scaleConfig) {
    readScaleConfig(JSON.stringify(patch.scaleConfig));
  }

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
      const value = key === 'scaleConfig'
        ? JSON.stringify(next.scaleConfig || DEFAULT_SCALE_CONFIG)
        : String(next[key]);
      upsert.run(key, value);
    }
    if (patch.invoicePrefix) {
      db.prepare("UPDATE sequences SET prefix = ? WHERE doc_type = 'SALE'").run(patch.invoicePrefix);
    }
    if (patch.purchasePrefix) {
      db.prepare("UPDATE sequences SET prefix = ? WHERE doc_type = 'PURCHASE'").run(patch.purchasePrefix);
    }
    writeAuditLog('SETTINGS_UPDATED', 'SETTINGS', null, { keys: Object.keys(patch) });
  });
  tx();

  return getStoreSettings();
}
