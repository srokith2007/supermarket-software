export const IPC = {
  SESSION_STATUS: 'session:status',
  SESSION_UNLOCK: 'session:unlock',
  SESSION_LOCK: 'session:lock',
  SESSION_SET_PIN: 'session:setPin',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  PRODUCTS_LIST: 'products:list',
  PRODUCTS_LOOKUP: 'products:lookup',
  PRODUCTS_SAVE: 'products:save',
  PRODUCTS_TOGGLE_ACTIVE: 'products:toggleActive',

  BATCHES_SAVE: 'batches:save',
  STOCK_ADJUST: 'stock:adjust',

  SUPPLIERS_LIST: 'suppliers:list',
  SUPPLIERS_SAVE: 'suppliers:save',

  PURCHASES_LIST: 'purchases:list',
  PURCHASES_GET: 'purchases:get',
  PURCHASES_CREATE: 'purchases:create',

  SALES_PREVIEW: 'sales:preview',
  SALES_CREATE: 'sales:create',
  SALES_LIST: 'sales:list',
  SALES_GET: 'sales:get',
  SALES_CANCEL: 'sales:cancel',

  PAYMENT_UPI_QR: 'payment:upiQr',
  PAYMENT_VERIFY_UPI: 'payment:verifyUpi',

  DASHBOARD_SUMMARY: 'dashboard:summary',

  BACKUP_CREATE: 'backup:create',
  BACKUP_LIST: 'backup:list',
  BACKUP_RESTORE: 'backup:restore',

  PRINT_RECEIPT_80MM: 'print:receipt80mm',
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];
