
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../src/shared/channels';
import type { AppApi, ScaleEvent } from '../src/shared/types';

const api: AppApi = {
  auth: {
    status: () => ipcRenderer.invoke(IPC.AUTH_STATUS),
    setupOwner: (input) => ipcRenderer.invoke(IPC.AUTH_SETUP, input),
    login: (email, password) => ipcRenderer.invoke(IPC.AUTH_LOGIN, email, password),
    logout: () => ipcRenderer.invoke(IPC.AUTH_LOGOUT),
    recover: (email, code, password) => ipcRenderer.invoke(IPC.AUTH_RECOVER, email, code, password),
  },

  employees: {
    list: () => ipcRenderer.invoke(IPC.EMPLOYEES_LIST),
    create: (input) => ipcRenderer.invoke(IPC.EMPLOYEES_CREATE, input),
    update: (id, patch) => ipcRenderer.invoke(IPC.EMPLOYEES_UPDATE, id, patch),
  },

  settings: {
    get: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, patch),
  },

  products: {
    list: (search, forPos) => ipcRenderer.invoke(IPC.PRODUCTS_LIST, search, forPos),
    lookup: (code) => ipcRenderer.invoke(IPC.PRODUCTS_LOOKUP, code),
    save: (input) => ipcRenderer.invoke(IPC.PRODUCTS_SAVE, input),
    ensureBarcodeDraft: (barcode) =>
      ipcRenderer.invoke(IPC.PRODUCTS_BARCODE_DRAFT_ENSURE, barcode),
    listBarcodeDrafts: () =>
      ipcRenderer.invoke(IPC.PRODUCTS_BARCODE_DRAFT_ENSURE, ''),
    saveBarcodeDraft: (draftId, input) =>
      ipcRenderer.invoke(IPC.PRODUCTS_BARCODE_DRAFT_SAVE, draftId, input),
    saveBarcodeDraftDetails: (draftId, details) =>
      ipcRenderer.invoke(IPC.PRODUCTS_BARCODE_DRAFT_SAVE, draftId, details, false),
    toggleActive: (id, isActive) =>
      ipcRenderer.invoke(IPC.PRODUCTS_TOGGLE_ACTIVE, id, isActive),
    delete: (id) => ipcRenderer.invoke(IPC.PRODUCTS_DELETE, id),
    importPreview: () => ipcRenderer.invoke(IPC.PRODUCTS_IMPORT_PREVIEW),
    importCommit: (token) => ipcRenderer.invoke(IPC.PRODUCTS_IMPORT_COMMIT, token),
  },

  batches: {
    save: (input) => ipcRenderer.invoke(IPC.BATCHES_SAVE, input),
  },

  stock: {
    adjust: (input) => ipcRenderer.invoke(IPC.STOCK_ADJUST, input),
  },

  suppliers: {
    list: (search) => ipcRenderer.invoke(IPC.SUPPLIERS_LIST, search),
    save: (input) => ipcRenderer.invoke(IPC.SUPPLIERS_SAVE, input),
    listProducts: (supplierId) =>
      ipcRenderer.invoke(IPC.SUPPLIER_PRODUCTS_LIST, supplierId),
    addProduct: (input) =>
      ipcRenderer.invoke(IPC.SUPPLIER_PRODUCTS_ADD, input),
    removeProduct: (supplierId, productId) =>
      ipcRenderer.invoke(IPC.SUPPLIER_PRODUCTS_REMOVE, supplierId, productId),
  },

  purchases: {
    list: (limit) => ipcRenderer.invoke(IPC.PURCHASES_LIST, limit),
    getById: (id) => ipcRenderer.invoke(IPC.PURCHASES_GET, id),
    create: (input) => ipcRenderer.invoke(IPC.PURCHASES_CREATE, input),
    updateSupplierInvoiceNumber: (purchaseId, invoiceNumber) =>
      ipcRenderer.invoke(
        IPC.PURCHASES_UPDATE_SUPPLIER_INVOICE_NUMBER,
        purchaseId,
        invoiceNumber
      ),
    delete: (purchaseId) => ipcRenderer.invoke(IPC.PURCHASES_DELETE, purchaseId),
  },

  supplierReturns: {
    create: (input) =>
      ipcRenderer.invoke(IPC.STOCK_ADJUST, {
        operation: 'SUPPLIER_RETURN',
        ...input,
      }),
    list: (limit) => ipcRenderer.invoke(IPC.PURCHASES_LIST, limit, true),
    listEligible: (supplierId) =>
      ipcRenderer.invoke(IPC.PURCHASES_LIST, undefined, false, supplierId),
    delete: (supplierReturnId) =>
      ipcRenderer.invoke(IPC.SUPPLIER_RETURNS_DELETE, supplierReturnId),
  },

  sales: {
  preview: (input) => ipcRenderer.invoke(IPC.SALES_PREVIEW, input),
  create: (input) => ipcRenderer.invoke(IPC.SALES_CREATE, input),
  list: (filter) => ipcRenderer.invoke(IPC.SALES_LIST, filter),
  listForReport: (filter) =>
    ipcRenderer.invoke(IPC.SALES_REPORT_LIST, filter),
  getById: (id) => ipcRenderer.invoke(IPC.SALES_GET, id),
  cancel: (id, reason) => ipcRenderer.invoke(IPC.SALES_CANCEL, id, reason),
},

  heldBills: {
    list: () => ipcRenderer.invoke(IPC.HELD_BILLS_LIST),
    save: (input) => ipcRenderer.invoke(IPC.HELD_BILLS_SAVE, input),
    resume: (id) => ipcRenderer.invoke(IPC.HELD_BILLS_RESUME, id),
    delete: (id) => ipcRenderer.invoke(IPC.HELD_BILLS_DELETE, id),
  },

  payment: {
    generateUpiQr: (amountPaise, note) =>
      ipcRenderer.invoke(IPC.PAYMENT_UPI_QR, amountPaise, note),
  },

  dashboard: {
    summary: () => ipcRenderer.invoke(IPC.DASHBOARD_SUMMARY),
  },

  backup: {
    create: () => ipcRenderer.invoke(IPC.BACKUP_CREATE),
    list: () => ipcRenderer.invoke(IPC.BACKUP_LIST),
    restore: (fileName) => ipcRenderer.invoke(IPC.BACKUP_RESTORE, fileName),
    download: () => ipcRenderer.invoke(IPC.BACKUP_DOWNLOAD),
    restoreFromFile: () => ipcRenderer.invoke(IPC.BACKUP_RESTORE_FILE),
  },

  print: {
    receipt80mm: (saleId, savePdf) =>
      ipcRenderer.invoke(IPC.PRINT_RECEIPT_80MM, saleId, savePdf),
  },

  weighing: {
    listPorts: () => ipcRenderer.invoke(IPC.SCALE_LIST_PORTS),
    connect: (config) => ipcRenderer.invoke(IPC.SCALE_CONNECT, config),
    testConnection: (config) => ipcRenderer.invoke(IPC.SCALE_CONNECT, config, true),
    disconnect: () => ipcRenderer.invoke(IPC.SCALE_DISCONNECT),
    isConnected: () => ipcRenderer.invoke(IPC.SCALE_STATUS),

    onReading: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, scaleEvent: ScaleEvent) => {
        callback(scaleEvent);
      };

      ipcRenderer.on(IPC.SCALE_READING, listener);

      return () => {
        ipcRenderer.removeListener(IPC.SCALE_READING, listener);
      };
    },
  },

  logs: {
    export: () => ipcRenderer.invoke(IPC.LOGS_EXPORT),
  },
};

contextBridge.exposeInMainWorld('api', api);
