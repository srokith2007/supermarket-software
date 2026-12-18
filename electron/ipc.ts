import { ipcMain, dialog, app } from 'electron';
import fs from 'fs';
import path from 'path';
import { IPC } from '../src/shared/channels';
import { AppError, wrapIpc } from './services/errors';
import { isPinConfigured } from './services/security';
import * as auth from './services/auth/authService';
import { guard } from './services/auth/guard';
import type { IpcChannel } from '../src/shared/channels';
import { getStoreSettings, updateStoreSettings } from './services/settingsService';
import {
  listProducts,
  lookupProductsByCode,
  saveProduct,
  ensureBarcodeDraft,
  saveBarcodeDraft,
  saveBarcodeDraftDetails,
  toggleProductActive,
  deleteProduct,
  readProductImportBuffer,
  previewProductImport,
  commitProductImport,
} from './services/productService';
import { adjustStock } from './services/stockService';
import { listSuppliers, saveSupplier } from './services/supplierService';
import { createPurchase, getPurchaseById, listPurchases, updatePurchaseSupplierInvoiceNumber, deletePurchase } from './services/purchaseService';
import {
  createSupplierReturn,
  listSupplierReturnableItems,
  listSupplierReturns,
  deleteSupplierReturn,
} from './services/supplierReturnService';
import {
  cancelSale,
  createSale,
  getSaleById,
  listSales,
  listSalesForReport,
  previewSale,
} from './services/salesService';
import {
  listHeldBills,
  saveHeldBill,
  resumeHeldBill,
  deleteHeldBill,
} from './services/heldBillsService';
import { generateUpiQr } from './services/paymentService';
import { getDashboardSummary } from './services/dashboardService';
import {
  createBackupSnapshot,
  exportAutomaticBackupSnapshot,
  getAutomaticBackupSnapshot,
  listBackupSnapshots,
  restoreBackupSnapshot,
  restoreBackupFile,
} from './services/backupService';
import { printReceipt80mm } from './services/printService';
import {
  listSupplierProducts,
  addSupplierProduct,
  removeSupplierProduct,
} from './services/supplierProductService';
import {
  getAvailablePorts,
  connectScale,
  disconnectScale,
  isScaleConnected,
  testScaleConnection,
} from './weighing/scaleService';
import { getLogFiles, writeLog } from './services/logService';
import {
  saveBatch,
  createBatchWithOpeningStock,
} from './services/batchService';

type Listener = Parameters<typeof ipcMain.handle>[1];

/** Every handler is registered through here, so none can skip the permission check. */
function handle(channel: IpcChannel, listener: (e: Parameters<Listener>[0], ...args: any[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted sender.');
    return guard(channel, () => listener(event, ...args));
  });
}

export function registerIpcHandlers(): void {
  handle(IPC.AUTH_STATUS, () => wrapIpc(() => ({
    needsSetup: auth.needsOwnerSetup(),
    pinRequired: isPinConfigured(),
    user: auth.getCurrentUser(false),
  })));
  handle(IPC.AUTH_SETUP, (_e, input) => wrapIpc(() => auth.createOwner(input)));
  handle(IPC.AUTH_LOGIN, (_e, email: string, password: string) =>
    wrapIpc(() => auth.login(email, password)));
  handle(IPC.AUTH_LOGOUT, () => wrapIpc(() => auth.logout()));
  handle(IPC.AUTH_RECOVER, (_e, email: string, code: string, password: string) =>
    wrapIpc(() => auth.resetWithRecoveryCode(email, code, password)));
  handle(IPC.EMPLOYEES_LIST, () => wrapIpc(() => auth.listEmployees()));
  handle(IPC.EMPLOYEES_CREATE, (_e, input) => wrapIpc(() => auth.createEmployee(input)));
  handle(IPC.EMPLOYEES_UPDATE, (_e, id: number, patch) =>
    wrapIpc(() => auth.updateEmployee(id, patch)));

  handle(IPC.SETTINGS_GET, () => wrapIpc(() => getStoreSettings()));
  handle(IPC.SETTINGS_UPDATE, (_e, patch) =>
    wrapIpc(() => {
      return updateStoreSettings(patch);
    })
  );

  handle(IPC.PRODUCTS_LIST, (_e, search?: string, forPos = false) =>
    wrapIpc(() => {
      return listProducts(search, forPos === true);
    })
  );
  handle(IPC.PRODUCTS_LOOKUP, (_e, code: string) =>
    wrapIpc(() => {
      return lookupProductsByCode(code);
    })
  );
  handle(IPC.PRODUCTS_SAVE, (_e, input) =>
    wrapIpc(() => {
      return saveProduct(input);
    })
  );
  handle(IPC.PRODUCTS_BARCODE_DRAFT_ENSURE, (_e, barcode: string) =>
    wrapIpc(() => ensureBarcodeDraft(barcode))
  );
  handle(
    IPC.PRODUCTS_BARCODE_DRAFT_SAVE,
    (_e, draftId: number, input, activate = true) =>
      wrapIpc(() =>
        activate
          ? saveBarcodeDraft(draftId, input)
          : saveBarcodeDraftDetails(draftId, input)
      )
  );
  handle(IPC.PRODUCTS_TOGGLE_ACTIVE, (_e, id: number, isActive: boolean) =>
    wrapIpc(() => {
      return toggleProductActive(id, isActive);
    })
  ); handle(IPC.PRODUCTS_DELETE, (_e, id: number) =>
    wrapIpc(() => {
      return deleteProduct(id);
    })
  );
  handle(IPC.PRODUCTS_IMPORT_PREVIEW, () =>
    wrapIpc(async () => {
      const result = await dialog.showOpenDialog({
        title: 'Select Products CSV or XLSX File',
        properties: ['openFile'],
        filters: [
          { name: 'CSV or Excel', extensions: ['csv', 'xlsx'] },
        ],
      });
      if (result.canceled || result.filePaths.length !== 1) {
        throw new Error('Import cancelled.');
      }
      const filePath = result.filePaths[0];
      const extension = path.extname(filePath).toLowerCase();
      if (extension !== '.csv' && extension !== '.xlsx') {
        throw new AppError('VALIDATION_ERROR', 'Only CSV and XLSX files are supported.');
      }
      const buffer = readProductImportBuffer(filePath);
      return previewProductImport(
        buffer,
        path.basename(filePath),
        extension === '.csv' ? 'CSV' : 'XLSX'
      );
    })
  );
  handle(IPC.PRODUCTS_IMPORT_COMMIT, (_e, token: string) =>
    wrapIpc(() => commitProductImport(token))
  );


  handle(IPC.BATCHES_SAVE, (_e, input) =>
  wrapIpc(() => {
    return input.id
      ? saveBatch(input)
      : createBatchWithOpeningStock(input);
  })
);

  handle(IPC.STOCK_ADJUST, (_e, input) =>
    wrapIpc(() => {
      if (input?.operation === 'SUPPLIER_RETURN') {
        return createSupplierReturn(input);
      }
      return adjustStock(input);
    })
  );

  handle(IPC.SUPPLIERS_LIST, (_e, search?: string) =>
    wrapIpc(() => {
      return listSuppliers(search);
    })
  );
  handle(IPC.SUPPLIERS_SAVE, (_e, input) =>
    wrapIpc(() => {
      return saveSupplier(input);
    })
  );
  handle(IPC.SUPPLIER_PRODUCTS_LIST, (_e, supplierId: number) =>
    wrapIpc(() => {
      return listSupplierProducts(supplierId);
    })
  );

  handle(IPC.SUPPLIER_PRODUCTS_ADD, (_e, input) =>
    wrapIpc(() => {
      return addSupplierProduct(input);
    })
  );

  handle(
    IPC.SUPPLIER_PRODUCTS_REMOVE,
    (_e, supplierId: number, productId: number) =>
      wrapIpc(() => {
        return removeSupplierProduct(supplierId, productId);
      })
  );

  handle(IPC.PURCHASES_LIST, (_e, limit?: number, includeSupplierReturns = false, returnableSupplierId?: number) =>
    wrapIpc(() => {
      if (
        typeof returnableSupplierId === 'number' &&
        Number.isInteger(returnableSupplierId) &&
        returnableSupplierId > 0
      ) {
        return listSupplierReturnableItems(returnableSupplierId);
      }
      if (includeSupplierReturns === true) return listSupplierReturns(limit);
      return listPurchases(limit);
    })
  );
  handle(IPC.PURCHASES_GET, (_e, id: number) =>

    wrapIpc(() => {
      return getPurchaseById(id);
    })
  );
  handle(
    IPC.PURCHASES_UPDATE_SUPPLIER_INVOICE_NUMBER,
    (_e, purchaseId: number, invoiceNumber: string | null) =>
      wrapIpc(() => {
        return updatePurchaseSupplierInvoiceNumber(purchaseId, invoiceNumber);
      })
  );
  handle(IPC.PURCHASES_CREATE, (_e, input) =>
    wrapIpc(() => {
      return createPurchase(input);
    })
  );
  handle(IPC.PURCHASES_DELETE, (_e, purchaseId: number) =>
    wrapIpc(() => deletePurchase(purchaseId))
  );
  handle(IPC.SUPPLIER_RETURNS_DELETE, (_e, supplierReturnId: number) =>
    wrapIpc(() => deleteSupplierReturn(supplierReturnId))
  );

  handle(IPC.SALES_PREVIEW, (_e, input) =>
    wrapIpc(() => {
      return previewSale(input);
    })
  );
  handle(IPC.SALES_CREATE, (_e, input) =>
    wrapIpc(() => {
      return createSale(input);
    })
  );
  handle(IPC.SALES_LIST, (_e, filter) =>
    wrapIpc(() => {
      return listSales(filter);
    })
  );
handle(IPC.SALES_REPORT_LIST, (_e, filter) =>
  wrapIpc(() => {
    return listSalesForReport(filter);
  })
);

  handle(IPC.SALES_GET, (_e, id: number) =>
    wrapIpc(() => {
      return getSaleById(id);
    })
  );
  handle(IPC.SALES_CANCEL, (_e, id: number, reason: string) =>
    wrapIpc(() => {
      return cancelSale(id, reason);
    })
  );

  handle(IPC.HELD_BILLS_LIST, () =>
    wrapIpc(() => {
      return listHeldBills();
    })
  );

  handle(IPC.HELD_BILLS_SAVE, (_e, input) =>
    wrapIpc(() => {
      return saveHeldBill(input);
    })
  );

  handle(IPC.HELD_BILLS_RESUME, (_e, id: number) =>
    wrapIpc(() => {
      return resumeHeldBill(id);
    })
  );

  handle(IPC.HELD_BILLS_DELETE, (_e, id: number) =>
    wrapIpc(() => {
      return deleteHeldBill(id);
    })
  );

  handle(IPC.PAYMENT_UPI_QR, (_e, amountPaise: number, note: string) =>
    wrapIpc(() => {
      return generateUpiQr(amountPaise, note);
    })
  );
  handle(IPC.DASHBOARD_SUMMARY, () =>
    wrapIpc(() => {
      return getDashboardSummary();
    })
  );

  handle(IPC.BACKUP_CREATE, () =>
    wrapIpc(async () => {
      return createBackupSnapshot();
    })
  );
  handle(IPC.BACKUP_LIST, () =>
    wrapIpc(() => {
      return listBackupSnapshots();
    })
  );
  handle(IPC.BACKUP_RESTORE, (_e, fileName: string) =>
    wrapIpc(async () => {
      return restoreBackupSnapshot(fileName);
    })
  );

  handle(IPC.BACKUP_DOWNLOAD, () =>
    wrapIpc(async () => {
      getAutomaticBackupSnapshot();

      const result = await dialog.showSaveDialog({
        title: 'Download Supermarket Database Backup',
        defaultPath: path.join(
          app.getPath('documents'),
          'supermarket-pos-backup-export.sqlite'
        ),
        buttonLabel: 'Save Backup',
        filters: [{ name: 'SQLite Backup', extensions: ['sqlite'] }],
      });

      if (result.canceled || !result.filePath) {
        return { cancelled: true };
      }

      const exported = exportAutomaticBackupSnapshot(result.filePath);

      return {
        cancelled: false,
        downloaded: true,
        filePath: exported.fullPath,
      };
    })
  );

  handle(IPC.BACKUP_RESTORE_FILE, () =>
    wrapIpc(async () => {

      const result = await dialog.showOpenDialog({
        title: 'Select a Supermarket Database Backup',
        properties: ['openFile'],
        filters: [{ name: 'SQLite Backup', extensions: ['sqlite', 'db'] }],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { cancelled: true };
      }

      return restoreBackupFile(result.filePaths[0]);
    })
  );


  handle(IPC.PRINT_RECEIPT_80MM, (_e, saleId: number, savePdf?: boolean) =>
    wrapIpc(async () => {
      return printReceipt80mm(saleId, Boolean(savePdf));
    })
  );
  

  handle(IPC.SCALE_LIST_PORTS, () =>
    wrapIpc(async () => {
      return getAvailablePorts();
    })
  );

  handle(IPC.SCALE_CONNECT, (event, config, testOnly?: boolean) =>
    wrapIpc(async () => {
      if (testOnly) {
        await testScaleConnection(config);
        return { tested: true };
      }

      await connectScale(
        config,
        (reading) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC.SCALE_READING, { type: 'reading', reading });
          }
        },
        (status) => {
          writeLog('INFO', `Weighing scale: ${status}`);
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC.SCALE_READING, {
              type: 'status',
              status,
              connected: isScaleConnected(),
            });
          }
        }
      );

      return { connected: isScaleConnected() };
    })
  );

  handle(IPC.SCALE_DISCONNECT, () =>
    wrapIpc(async () => {
      await disconnectScale();
      return { disconnected: true };
    })
  );

    handle(IPC.SCALE_STATUS, () =>
    wrapIpc(() => isScaleConnected())
  );


  handle(IPC.LOGS_EXPORT, () =>
    wrapIpc(async () => {
      const files = getLogFiles();

      if (files.length === 0) {
        throw new Error('No diagnostic log files are available.');
      }

      const result = await dialog.showSaveDialog({
        title: 'Export Diagnostic Logs',
        defaultPath: path.join(
          app.getPath('documents'),
          `ChennaiSupermarketPOS-logs-${new Date().toISOString().slice(0, 10)}`
        ),
        buttonLabel: 'Export Logs',
      });

      if (result.canceled || !result.filePath) {
        return { cancelled: true };
      }

      const outputDirectory = `${result.filePath}-logs`;
      fs.mkdirSync(outputDirectory, { recursive: true });

      for (const file of files) {
        fs.copyFileSync(file, path.join(outputDirectory, path.basename(file)));
      }

      return {
        cancelled: false,
        exported: true,
        outputDirectory,
      };
    })
  );
}
