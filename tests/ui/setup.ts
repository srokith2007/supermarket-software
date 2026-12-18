import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { AppApi } from '../../src/shared/types';

const ok = <T>(data: T) => Promise.resolve({ ok: true as const, data });

export const mockApi = {
  auth: {
    status: vi.fn(() => ok({ needsSetup: false, pinRequired: false, user: null })),
    setupOwner: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    recover: vi.fn(),
  },
  employees: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
  settings: {
    get: vi.fn(() => ok({})),
    update: vi.fn((patch: unknown) => ok(patch)),
  },
  products: {
    list: vi.fn(() => ok([])),
    lookup: vi.fn(() => ok([])),
    save: vi.fn(() => ok({})),
    ensureBarcodeDraft: vi.fn(() => ok({})),
    listBarcodeDrafts: vi.fn(() => ok([])),
    saveBarcodeDraft: vi.fn(() => ok({})),
    saveBarcodeDraftDetails: vi.fn(() => ok({})),
    toggleActive: vi.fn(() => ok({ updated: true })),
    delete: vi.fn(() => ok({ deleted: true, archived: false })),
    importPreview: vi.fn(() => ok({ token: 'test', fileName: 'products.csv', format: 'CSV', totalRows: 0, validRows: 0, rejectedRows: 0, rows: [] })),
    importCommit: vi.fn(() => ok({ imported: 0, rejected: 0, errors: [] })),
  },
  batches: { save: vi.fn(() => ok({ batchCode: 'B-01' })) },
  stock: { adjust: vi.fn(() => ok({})) },
  suppliers: {
    list: vi.fn(() => ok([])),
    save: vi.fn(() => ok({})),
    listProducts: vi.fn(() => ok([])),
    addProduct: vi.fn(() => ok({})),
    removeProduct: vi.fn(() => ok({ removed: true })),
  },
  purchases: {
    list: vi.fn(() => ok([])),
    getById: vi.fn(() => ok({})),
    create: vi.fn(() => ok({ purchaseNumber: 'PUR-000001', totalPaise: 0 })),
    updateSupplierInvoiceNumber: vi.fn(() => ok({})),
    delete: vi.fn(() => ok({ reversed: true })),
  },
  supplierReturns: {
    list: vi.fn(() => ok([])),
    create: vi.fn(() => ok({ returnNumber: 'RET-000001' })),
    listEligible: vi.fn(() => ok([])),
    delete: vi.fn(() => ok({ reversed: true })),
  },
  sales: {
    preview: vi.fn(() => ok({ lines: [], grandTotalPaise: 0 })),
    create: vi.fn(() => ok({})),
    list: vi.fn(() => ok([])),
    listForReport: vi.fn(() => ok([])),
    getById: vi.fn(() => ok({})),
    cancel: vi.fn(() => ok({})),
  },
  heldBills: {
    list: vi.fn(() => ok([])),
    save: vi.fn(() => ok({})),
    resume: vi.fn(() => ok({})),
    delete: vi.fn(() => ok({})),
  },
  payment: { generateUpiQr: vi.fn() },
  dashboard: { summary: vi.fn(() => ok({})) },
  backup: {
    create: vi.fn(() => ok({})),
    list: vi.fn(() => ok([])),
    restore: vi.fn(() => ok({})),
    download: vi.fn(() => ok({ cancelled: true })),
    restoreFromFile: vi.fn(() => ok({ cancelled: true })),
  },
  weighing: {
    listPorts: vi.fn(() => ok([])),
    connect: vi.fn(() => ok({ connected: true })),
    testConnection: vi.fn(() => ok({ tested: true })),
    disconnect: vi.fn(() => ok({ disconnected: true })),
    isConnected: vi.fn(() => ok(false)),
    onReading: vi.fn(() => () => {}),
  },
  logs: { export: vi.fn(() => ok({ cancelled: true })) },
} as unknown as AppApi;

Object.defineProperty(window, 'api', {
  configurable: true,
  value: mockApi,
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});
