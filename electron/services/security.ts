import crypto from 'crypto';
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import type { SessionState } from '../../src/shared/types';

let sessionUnlocked = false;

function hashPin(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 64).toString('hex');
}

export function isPinConfigured(): boolean {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'pinHash'").get() as
    | { value: string }
    | undefined;
  return Boolean(row && row.value && row.value.includes(':'));
}

export function isPinEnabledInSettings(): boolean {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'pinEnabled'").get() as
    | { value: string }
    | undefined;
  return row?.value === 'true';
}

export function getSessionState(): SessionState {
  const pinRequired = isPinEnabledInSettings() && isPinConfigured();
  if (!pinRequired) {
    return { pinRequired: false, unlocked: true };
  }
  return { pinRequired: true, unlocked: sessionUnlocked };
}

export function assertSessionUnlocked(): void {
  const state = getSessionState();
  if (state.pinRequired && !state.unlocked) {
    throw new AppError('PIN_LOCKED', 'Counter session is locked. Enter manager/cashier PIN to continue.');
  }
}

export function unlockSession(pin: string): boolean {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'pinHash'").get() as
    | { value: string }
    | undefined;
  if (!row || !row.value.includes(':')) {
    sessionUnlocked = true;
    return true;
  }
  const [salt, storedHex] = row.value.split(':');
  const candidateHex = hashPin(pin, salt);
  const a = Buffer.from(storedHex, 'hex');
  const b = Buffer.from(candidateHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    writeAuditLog('PIN_UNLOCK_FAILED', 'SESSION');
    throw new AppError('INVALID_PIN', 'Incorrect PIN. Please try again.');
  }
  sessionUnlocked = true;
  writeAuditLog('PIN_UNLOCKED', 'SESSION');
  return true;
}

export function lockSession(): boolean {
  sessionUnlocked = false;
  writeAuditLog('PIN_LOCKED', 'SESSION');
  return true;
}

export function setCounterPin(currentPin: string | null, newPin: string): boolean {
  const cleaned = newPin.trim();
  if (!/^\d{4,8}$/.test(cleaned)) {
    throw new AppError('VALIDATION_ERROR', 'PIN must be 4 to 8 digits.');
  }
  const db = getDb();
  if (isPinConfigured()) {
    if (!currentPin) {
      throw new AppError('AUTH_ERROR', 'Current PIN is required to change the PIN.');
    }
    const row = db.prepare("SELECT value FROM settings WHERE key = 'pinHash'").get() as { value: string };
    const [salt, storedHex] = row.value.split(':');
    const candidateHex = hashPin(currentPin.trim(), salt);
    const a = Buffer.from(storedHex, 'hex');
    const b = Buffer.from(candidateHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new AppError('INVALID_PIN', 'Current PIN does not match.');
    }
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = hashPin(cleaned, salt);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pinHash', ?)").run(`${salt}:${digest}`);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pinEnabled', 'true')").run();
  sessionUnlocked = true;
  writeAuditLog('PIN_UPDATED', 'SETTINGS');
  return true;
}
