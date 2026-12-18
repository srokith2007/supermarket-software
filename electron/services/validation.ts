
import { AppError } from './errors';
import type { StockReason } from '../../src/shared/types';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const STATE_CODE_REGEX = /^(0[1-9]|[1-2][0-9]|3[0-8])$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_UNITS = new Set([
  'PCS', 'PKT', 'PCH', 'BAG', 'BOX', 'BTL', 'KG', 'GM', 'L', 'ML',
]);

const ALLOWED_REASONS = new Set<StockReason>([
  'OPENING',
  'PURCHASE',
  'SALE',
  'RETURN',
  'DAMAGE',
  'EXPIRED',
  'ADJUSTMENT',
]);

export function requirePositiveId(id: unknown, label = 'ID'): number {
  const num = Number(id);

  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError('VALIDATION_ERROR', `Invalid ${label}: must be a positive integer.`);
  }

  return num;
}

export function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} is required.`);
  }

  return value.trim();
}

export function requirePositiveQty(qty: unknown, fieldName = 'Quantity'): number {
  const n = Number(qty);

  if (!Number.isFinite(n) || n <= 0) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be greater than zero.`);
  }
  if (Math.abs(n * 1000 - Math.round(n * 1000)) > 0.000001) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${fieldName} must have no more than 3 decimal places.`
    );
  }

  const milliUnits = Math.round(n * 1000);
  if (!Number.isSafeInteger(milliUnits)) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} is too large.`);
  }
  return milliUnits / 1000;
}

// Strict validator for quantities where zero is allowed.
export function requireNonNegativeQty(qty: unknown, fieldName = 'Quantity'): number {
  if (qty === null || qty === undefined || String(qty).trim() === '') {
    throw new AppError('VALIDATION_ERROR', `${fieldName} is required.`);
  }

  const n = Number(qty);

  if (!Number.isFinite(n) || n < 0) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be zero or greater.`);
  }
  if (Math.abs(n * 1000 - Math.round(n * 1000)) > 0.000001) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${fieldName} must have no more than 3 decimal places.`
    );
  }

  const milliUnits = Math.round(n * 1000);
  if (!Number.isSafeInteger(milliUnits)) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} is too large.`);
  }
  return milliUnits / 1000;
}

export function requireStockDeltaQty(qty: unknown, fieldName = 'Stock change'): number {
  const n = Number(qty);
  if (!Number.isFinite(n) || n === 0) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be a non-zero quantity.`);
  }

  const milliUnits = Math.round(n * 1000);
  if (
    Math.abs(n * 1000 - milliUnits) > 0.000001 ||
    !Number.isSafeInteger(milliUnits)
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${fieldName} must have no more than 3 decimal places and be within the supported range.`
    );
  }
  return milliUnits / 1000;
}

export function requireNonNegativePaise(amount: unknown, fieldName = 'Amount'): number {
  const n = Number(amount);

  if (!Number.isSafeInteger(n) || n < 0) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be a non-negative integer in paise.`);
  }

  return n;
}

// Strict validator for prices that must be greater than zero.
export function requirePositivePaise(amount: unknown, fieldName = 'Price'): number {
  if (amount === null || amount === undefined || String(amount).trim() === '') {
    throw new AppError('VALIDATION_ERROR', `${fieldName} is required.`);
  }

  const n = Number(amount);

  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be a positive integer in paise.`);
  }

  return n;
}

export function validateReorderLevel(value: unknown): number {
  if (value === null || value === undefined || String(value).trim() === '') {
    throw new AppError('VALIDATION_ERROR', 'Reorder level is required.');
  }

  const n = Number(value);

  if (!Number.isSafeInteger(n) || n < 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Reorder level must be a non-negative whole number.'
    );
  }

  return n;
}

export function validateUnit(unit: unknown): string {
  const u = String(unit || 'PCS').toUpperCase().trim();

  if (!ALLOWED_UNITS.has(u)) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Unsupported unit "${u}". Allowed: ${Array.from(ALLOWED_UNITS).join(', ')}`
    );
  }

  return u;
}

export function validateGstRate(rate: unknown): number {
  const r = Number(rate);

  if (!Number.isFinite(r) || r < 0 || r > 40) {
    throw new AppError('VALIDATION_ERROR', 'GST rate must be between 0% and 40%.');
  }

  return Math.round(r * 100) / 100;
}

export function validateStateCode(code: string): string {
  const trimmed = code.trim();

  if (!STATE_CODE_REGEX.test(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Invalid Indian state code "${code}". Expected 01-38 (e.g., 33 for Tamil Nadu).`
    );
  }

  return trimmed;
}

export function validateGstin(gstin: string): string {
  const upper = gstin.trim().toUpperCase();

  if (!GSTIN_REGEX.test(upper)) {
    throw new AppError('VALIDATION_ERROR', `Invalid GSTIN format "${gstin}".`);
  }

  return upper;
}

export function validateIsoDate(dateStr: string, fieldName = 'Date'): string {
  if (!DATE_REGEX.test(dateStr)) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be in YYYY-MM-DD format.`);
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new AppError('VALIDATION_ERROR', `${fieldName} must be a real calendar date.`);
  }

  return dateStr;
}

export function validateStockReason(reason: unknown): StockReason {
  const r = String(reason || '').toUpperCase() as StockReason;

  if (!ALLOWED_REASONS.has(r)) {
    throw new AppError('VALIDATION_ERROR', `Invalid stock movement reason "${reason}".`);
  }

  return r;
}
