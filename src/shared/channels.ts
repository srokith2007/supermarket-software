
export const IPC = {
  AUTH_STATUS: 'auth:status',
  AUTH_SETUP: 'auth:setup',
  AUTH_LOGIN: 'auth:login',
  AUTH_LOGOUT: 'auth:logout',
  AUTH_RECOVER: 'auth:recover',
  EMPLOYEES_LIST: 'employees:list',
  EMPLOYEES_CREATE: 'employees:create',
  EMPLOYEES_UPDATE: 'employees:update',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  PRODUCTS_LIST: 'products:list',
  PRODUCTS_LOOKUP: 'products:lookup',
  PRODUCTS_SAVE: 'products:save',
  PRODUCTS_BARCODE_DRAFT_ENSURE: 'products:barcode-draft:ensure',
  PRODUCTS_BARCODE_DRAFT_SAVE: 'products:barcode-draft:save',
  PRODUCTS_TOGGLE_ACTIVE: 'products:toggleActive',
  PRODUCTS_DELETE: 'products:delete',
  PRODUCTS_IMPORT_PREVIEW: 'products:import-preview',
  PRODUCTS_IMPORT_COMMIT: 'products:import-commit',

  BATCHES_SAVE: 'batches:save',
  STOCK_ADJUST: 'stock:adjust',

  SUPPLIERS_LIST: 'suppliers:list',
  SUPPLIERS_SAVE: 'suppliers:save',
  SUPPLIER_PRODUCTS_LIST: 'supplier-products:list',
  SUPPLIER_PRODUCTS_ADD: 'supplier-products:add',
  SUPPLIER_PRODUCTS_REMOVE: 'supplier-products:remove',

  PURCHASES_LIST: 'purchases:list',
  PURCHASES_GET: 'purchases:get',
  PURCHASES_UPDATE_SUPPLIER_INVOICE_NUMBER:
  'purchases:update-supplier-invoice-number',
  PURCHASES_CREATE: 'purchases:create',
  PURCHASES_DELETE: 'purchases:delete',
  SUPPLIER_RETURNS_DELETE: 'supplier-returns:delete',

  SALES_PREVIEW: 'sales:preview',
SALES_CREATE: 'sales:create',
SALES_LIST: 'sales:list',
SALES_REPORT_LIST: 'sales:report-list',
SALES_GET: 'sales:get',
SALES_CANCEL: 'sales:cancel',

  HELD_BILLS_LIST: 'heldBills:list',
  HELD_BILLS_SAVE: 'heldBills:save',
  HELD_BILLS_RESUME: 'heldBills:resume',
  HELD_BILLS_DELETE: 'heldBills:delete',

  PAYMENT_UPI_QR: 'payment:upiQr',

  DASHBOARD_SUMMARY: 'dashboard:summary',

  BACKUP_CREATE: 'backup:create',
  BACKUP_LIST: 'backup:list',
  BACKUP_RESTORE: 'backup:restore',
  BACKUP_DOWNLOAD: 'backup:download',
  BACKUP_RESTORE_FILE: 'backup:restore-file',

  PRINT_RECEIPT_80MM: 'print:receipt80mm',
  SCALE_LIST_PORTS: 'scale:list-ports',
  SCALE_CONNECT: 'scale:connect',
  SCALE_DISCONNECT: 'scale:disconnect',
  SCALE_STATUS: 'scale:status',
  SCALE_READING: 'scale:reading',
  LOGS_EXPORT: 'logs:export',
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];
