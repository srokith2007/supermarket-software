
export type PaymentMode = 'CASH' | 'DIGITAL' | 'SPLIT';

export type DigitalPaymentMethod =
  | 'UPI'
  | 'CREDIT_CARD'
  | 'DEBIT_CARD';

// Supports payment modes from existing historical sales.
export type HistoricalPaymentMode = 'CASH' | 'UPI' | 'SPLIT' | 'DIGITAL';

export type UpiStatus = 'NONE' | 'PENDING' | 'PAID' | 'FAILED';
export type SaleStatus = 'COMPLETED' | 'CANCELLED';
export type StockReason = 'OPENING' | 'PURCHASE' | 'SALE' | 'RETURN' | 'DAMAGE' | 'EXPIRED' | 'ADJUSTMENT';

export interface AppErrorPayload {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: AppErrorPayload };

export interface StoreSettings {
  storeName: string;
  addressLine1: string;
  addressLine2: string;
  cityStatePin: string;
  gstin: string;
  stateCode: string;
  phone: string;
  invoicePrefix: string;
  purchasePrefix: string;
  lowStockThreshold: number;
  pinEnabled: boolean;
  scaleConfig?: ScaleConfig;
}

export interface ProductBatch {
  id: number;
  productId: number;
  batchCode: string;
  mrpPaise: number;
  purchaseRatePaise: number;
  sellingPricePaise: number;
  stockQty: number;
  expiryDate: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface Product {
  id: number;
  sku?: string;
  barcode: string | null;
  shortCode: string | null;
  name: string;
  category: string;
  unit: string;
  gstRatePercent: number;
  taxInclusive: boolean;
  hsnCode: string;
  reorderLevel: number;
  isActive: boolean;
  batches: ProductBatch[];
  totalStock: number;
  defaultPricePaise: number;
  defaultMrpPaise: number;
}

export interface ProductInput {
  id?: number;
  sku: string;
  barcode?: string | null;
  shortCode?: string | null;
  name: string;
  category: string;
  unit: string;
  gstRatePercent: number;
  taxInclusive: boolean;
  hsnCode: string;
  reorderLevel: number;
  openingBatch?: {
    batchCode: string;
    mrpPaise: number;
    purchaseRatePaise: number;
    sellingPricePaise: number;
    openingQty: number;
    expiryDate?: string | null;
  };
  batchUpdates?: Array<{
    id: number;
    batchCode: string;
    mrpPaise: number;
    purchaseRatePaise: number;
    sellingPricePaise: number;
    expiryDate?: string | null;
    isActive: boolean;
  }>;
    newBatches?: Array<{
    batchCode?: string;
    mrpPaise: number;
    purchaseRatePaise: number;
    sellingPricePaise: number;
    openingQty: number;
    expiryDate?: string | null;
  }>;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string | null;
  gstin: string | null;
  stateCode: string;
  address: string | null;
  isActive: boolean;
}

export interface SupplierInput {
  id?: number;
  name: string;
  phone?: string | null;
  gstin?: string | null;
  stateCode: string;
  address?: string | null;
}

export interface SupplierProduct {
  id: number;
  supplierId: number;
  productId: number;
  productName: string;
  sku: string;
  purchaseRatePaise: number | null;
  supplierProductCode: string | null;
}

export interface PurchaseLineInput {
  productId: number;
  batchId?: number | null;
  batchCode: string;
  supplierBatchNumber?: string | null;
  mrpPaise: number;
  purchaseRatePaise: number;
  sellingPricePaise: number;
  billedQty: number;
  freeQty: number;
  gstRatePercent: number;
  taxInclusive: boolean;
  expiryDate?: string | null;
}

export interface PurchaseLineRecord extends PurchaseLineInput {
  id: number;
  purchaseId: number;
  productName: string;
  unit: string;
  lineSubtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface PurchaseRecord {
  id: number;
  purchaseNumber: string;
  supplierId: number;
  supplierName: string;
  supplierGstin: string | null;
  supplierStateCode: string;
  invoiceDate: string;
  supplierInvoiceNumber: string | null;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  notes: string | null;
  createdAt: string;
  isReversed: boolean;
  lines?: PurchaseLineRecord[];
}

export interface SupplierReturnLineInput {
  productId: number;
  batchId: number;
  returnedQty: number;
  purchaseItemId?: number;
}

export interface SupplierReturnLineRecord extends Omit<SupplierReturnLineInput, 'purchaseItemId'> {
  id: number;
  purchaseItemId: number | null;
  productName: string;
  batchCode: string;
  supplierBatchNumber: string | null;
  unitCostPaise: number;
  lineTotalPaise: number;
}

export interface SupplierReturnableItem {
  purchaseItemId: number;
  supplierId: number;
  productId: number;
  productName: string;
  sku: string;
  unit: string;
  batchId: number;
  batchCode: string;
  supplierBatchNumber: string | null;
  purchaseNumbers: string;
  purchaseDates: string;
  purchasedQty: number;
  previouslyReturnedQty: number;
  unattributedReturnedQty?: number;
  remainingQty: number;
  availableQty: number;
  purchaseRatePaise: number;
}

export interface SupplierReturnRecord {
  id: number;
  returnNumber: string;
  supplierId: number;
  supplierName: string;
  supplierCreditNoteNumber: string | null;
  notes: string | null;
  totalPaise: number;
  createdAt: string;
  isReversed: boolean;
  lines: SupplierReturnLineRecord[];
}

export interface CartLineInput {
  productId: number;
  batchId: number;
  qty: number;
  discountPaise?: number;
}

export interface ComputedSaleLine {
  productId: number;
  batchId: number;
  productName: string;
  batchCode: string;
  hsnCode: string;
  unit: string;
  qty: number;
  mrpPaise: number;
  unitPricePaise: number;
  grossAmountPaise: number;
  discountPaise: number;
  taxableAmountPaise: number;
  gstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface SalePreview {
  lines: ComputedSaleLine[];
  subtotalPaise: number;
  itemDiscountPaise: number;
  billDiscountPaise: number;
  totalDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
}

export interface CreateSaleInput {
  items: CartLineInput[];
  billDiscountPaise?: number;
  customerName?: string;
  customerPhone?: string;
  customerStateCode?: string;

  paymentMode: PaymentMode;

  cashAmountPaise: number;
  upiAmountPaise?: number;
  digitalAmountPaise?: number;

  digitalConfirmed?: boolean;
  digitalPaymentMethod?: DigitalPaymentMethod;

  upiTxnRef?: string;
  upiStatus?: UpiStatus;
}

export interface SaleRecord extends SalePreview {
  id: number;
  invoiceNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  paymentMode: HistoricalPaymentMode;
  digitalPaymentMethod: DigitalPaymentMethod | null;
  cashAmountPaise: number;
  upiAmountPaise: number;
  upiTxnRef: string | null;
  upiStatus: UpiStatus;
  status: SaleStatus;
  cancelledReason: string | null;
  createdAt: string;
}

export interface SalesListFilter {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: SaleStatus | 'ALL';
  customerType?: 'WALK_IN' | 'REGISTERED' | 'ALL';
  paymentMode?: HistoricalPaymentMode | 'ALL';
  limit?: number;
}

export interface HeldBillInput {
  items: CartLineInput[];
  billDiscountPaise: number;
  billDiscountPercent: number;
  customerName: string;
  customerPhone: string;

  paymentMode: PaymentMode;
  cashAmountPaise: number;

  digitalAmountPaise?: number;
  digitalConfirmed?: boolean;
  digitalPaymentMethod?: DigitalPaymentMethod;
}

export interface HeldBillRecord extends HeldBillInput {
  id: number;
  createdAt: string;
  updatedAt: string;
}

export interface StockAdjustmentInput {
  productId: number;
  batchId: number;
  deltaQty: number;
  reason: StockReason;
  notes?: string | null;
}

export interface DashboardSummary {
  todayDate: string;
  todaySalesPaise: number;
  todayBillsCount: number;
  cancelledBillsCount: number;
  cashCollectedPaise: number;
  digitalCollectedPaise: number;
  upiCollectedPaise: number;
  creditCardCollectedPaise: number;
  debitCardCollectedPaise: number;
  otherDigitalCollectedPaise: number;
  lowStockProducts: Array<{
    productId: number;
    sku: string;
    name: string;
    totalStock: number;
    reorderLevel: number;
    unit: string;
  }>;
  nearExpiryBatches: Array<{
    batchId: number;
    productId: number;
    productName: string;
    batchCode: string;
    expiryDate: string;
    stockQty: number;
    daysLeft: number;
  }>;
  recentBills: SaleRecord[];
}

export interface BackupInfo {
  fileName: string;
  fullPath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface PrintReceiptResult {
  printed: boolean;
  pdfPath?: string;
  htmlPreview: string;
}

export interface SessionState {
  pinRequired: boolean;
  unlocked: boolean;
}

export interface LogExportResult {
  cancelled?: boolean;
  exported?: boolean;
  outputDirectory?: string;
}

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: 'OWNER' | 'EMPLOYEE';
  isActive: boolean;
}

export interface AuthStatus {
  needsSetup: boolean;
  pinRequired: boolean;
  user: AuthUser | null;
}

export interface ScaleConfig {
  enabled: boolean;
  path: string;
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
  maxCapacityKg: 20 | 30;
  format: 'unit-suffix' | 'status-prefixed';
}

export interface ScaleReading {
  weightGrams: number;
  weightKg: number;
  stable: boolean;
  timestamp: number;
}

export type ScaleEvent =
  | { type: 'reading'; reading: ScaleReading }
  | { type: 'status'; status: string; connected: boolean };

export interface ScalePortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
}

export interface ProductBarcodeDraft {
  id: number;
  barcode: string;
  status: 'INCOMPLETE' | 'ACTIVE';
  productId: number | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}


export interface ProductImportPreviewRow {
  rowNumber: number;
  product: ProductInput | null;
  errors: string[];
  valid: boolean;
}

export interface ProductImportPreview {
  token: string;
  fileName: string;
  format: 'CSV' | 'XLSX';
  totalRows: number;
  validRows: number;
  rejectedRows: number;
  rows: ProductImportPreviewRow[];
}

export interface ProductImportResult {
  imported: number;
  rejected: number;
  errors: Array<{ rowNumber: number; message: string }>;
}

export interface AppApi {
  auth: {
    status: () => Promise<ApiResult<AuthStatus>>;
    setupOwner: (input: { email: string; name: string; password: string; currentPin?: string })
      => Promise<ApiResult<{ recoveryCodes: string[] }>>;
    login: (email: string, password: string) => Promise<ApiResult<AuthUser>>;
    logout: () => Promise<ApiResult<void>>;
    recover: (email: string, code: string, password: string) => Promise<ApiResult<void>>;
  };

  employees: {
    list: () => Promise<ApiResult<AuthUser[]>>;
    create: (input: { email: string; name: string; password: string }) => Promise<ApiResult<{ id: number }>>;
    update: (
      id: number,
      patch: { password?: string; isActive?: boolean; deleted?: boolean }
    ) => Promise<ApiResult<void>>;
  };

  settings: {
    get: () => Promise<ApiResult<StoreSettings>>;
    update: (patch: Partial<StoreSettings>) => Promise<ApiResult<StoreSettings>>;
  };

  products: {
    list: (search?: string, forPos?: boolean) => Promise<ApiResult<Product[]>>;
    lookup: (code: string) => Promise<ApiResult<Product[]>>;
    save: (input: ProductInput) => Promise<ApiResult<Product>>;
    ensureBarcodeDraft: (barcode: string) =>
      Promise<ApiResult<ProductBarcodeDraft | ProductBarcodeDraft[] | Product>>;
    listBarcodeDrafts: () => Promise<ApiResult<ProductBarcodeDraft[]>>;
    saveBarcodeDraft: (draftId: number, input: ProductInput) =>
      Promise<ApiResult<Product>>;
    saveBarcodeDraftDetails: (
      draftId: number,
      details: Record<string, unknown>
    ) => Promise<ApiResult<ProductBarcodeDraft>>;
    toggleActive: (id: number, isActive: boolean) => Promise<ApiResult<{ updated: boolean }>>;
    delete: (id: number) => Promise<ApiResult<{ deleted: boolean; archived: boolean }>>;
    importPreview: () => Promise<ApiResult<ProductImportPreview>>;
    importCommit: (token: string) => Promise<ApiResult<ProductImportResult>>;
  };

 batches: {
  save: (input: {
    id?: number;
    productId: number;
    batchCode: string;
    mrpPaise: number;
    purchaseRatePaise: number;
    sellingPricePaise: number;
    expiryDate?: string | null;
    isActive?: boolean;
    openingQty?: number;
  }) => Promise<ApiResult<ProductBatch>>;
};

  stock: {
    adjust: (input: StockAdjustmentInput) =>
      Promise<ApiResult<{ batch: ProductBatch; totalStock: number }>>;
  };

  suppliers: {
    list: (search?: string) => Promise<ApiResult<Supplier[]>>;
    save: (input: SupplierInput) => Promise<ApiResult<Supplier>>;
    listProducts: (supplierId: number) => Promise<ApiResult<SupplierProduct[]>>;
    addProduct: (input: {
      supplierId: number;
      productId: number;
      purchaseRatePaise?: number | null;
      supplierProductCode?: string | null;
    }) => Promise<ApiResult<SupplierProduct>>;
    removeProduct: (
      supplierId: number,
      productId: number
    ) => Promise<ApiResult<{ removed: boolean }>>;
  };

  purchases: {
    list: (limit?: number) => Promise<ApiResult<PurchaseRecord[]>>;
    getById: (id: number) => Promise<ApiResult<PurchaseRecord>>;
    create: (input: {
      supplierId: number;
      invoiceDate: string;
      supplierInvoiceNumber?: string | null;
      notes?: string | null;
      lines: PurchaseLineInput[];
    }) => Promise<ApiResult<PurchaseRecord>>;
    updateSupplierInvoiceNumber: (
      purchaseId: number,
      invoiceNumber: string | null
    ) => Promise<ApiResult<PurchaseRecord>>;
    delete: (purchaseId: number) => Promise<ApiResult<{ reversed: boolean }>>;
  };

  supplierReturns: {
    create: (input: {
      supplierId: number;
      supplierCreditNoteNumber?: string | null;
      notes?: string | null;
      lines: Array<SupplierReturnLineInput & { purchaseItemId: number }>;
    }) => Promise<ApiResult<SupplierReturnRecord>>;
    list: (limit?: number) => Promise<ApiResult<SupplierReturnRecord[]>>;
    listEligible: (supplierId: number) => Promise<ApiResult<SupplierReturnableItem[]>>;
    delete: (supplierReturnId: number) => Promise<ApiResult<{ reversed: boolean }>>;
  };

  sales: {
    preview: (input: {
      items: CartLineInput[];
      billDiscountPaise?: number;
      customerStateCode?: string;
    }) => Promise<ApiResult<SalePreview>>;
    create: (input: CreateSaleInput) => Promise<ApiResult<SaleRecord>>;
    list: (filter?: SalesListFilter) => Promise<ApiResult<SaleRecord[]>>;
    listForReport: (filter?: SalesListFilter) => Promise<ApiResult<SaleRecord[]>>;
    getById: (id: number) => Promise<ApiResult<SaleRecord>>;
    cancel: (id: number, reason: string) => Promise<ApiResult<SaleRecord>>;
  };

  heldBills: {
    list: () => Promise<ApiResult<HeldBillRecord[]>>;
    save: (input: HeldBillInput) => Promise<ApiResult<HeldBillRecord>>;
    resume: (id: number) => Promise<ApiResult<HeldBillRecord>>;
    delete: (id: number) => Promise<ApiResult<{ deleted: boolean }>>;
  };

  payment: {
    generateUpiQr: (amountPaise: number, note: string) => Promise<ApiResult<{ uri: string; dataUrl: string }>>;
  };

  dashboard: {
    summary: () => Promise<ApiResult<DashboardSummary>>;
  };

  backup: {
    create: () => Promise<ApiResult<BackupInfo>>;
    list: () => Promise<ApiResult<BackupInfo[]>>;
    restore: (fileName: string) => Promise<ApiResult<{ restored: boolean; safetyBackup: string }>>;
    download: () => Promise<ApiResult<{ cancelled: boolean; downloaded?: boolean; filePath?: string }>>;
    restoreFromFile: () => Promise<ApiResult<{ restored: boolean; safetyBackup: string; cancelled?: boolean }>>;
  };

  print: {
    receipt80mm: (saleId: number, savePdf?: boolean) => Promise<ApiResult<PrintReceiptResult>>;
  };

  weighing: {
    listPorts: () => Promise<ApiResult<ScalePortInfo[]>>;
    connect: (config: ScaleConfig) => Promise<ApiResult<{ connected: boolean }>>;
    testConnection: (config: ScaleConfig) => Promise<ApiResult<{ tested: boolean }>>;
    disconnect: () => Promise<ApiResult<void>>;
    isConnected: () => Promise<ApiResult<boolean>>;
    onReading: (callback: (event: ScaleEvent) => void) => () => void;
  };

  logs: {
    export: () => Promise<ApiResult<LogExportResult>>;
  };
}
