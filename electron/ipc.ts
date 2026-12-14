import { ipcMain, dialog, app } from 'electron';
import fs from 'fs';
import path from 'path';
import { IPC } from '../src/shared/channels';
import { wrapIpc } from './services/errors';
import {
  assertSessionUnlocked,
  getSessionState,
  lockSession,
  setCounterPin,
  unlockSession,
} from './services/security';
import { getStoreSettings, updateStoreSettings } from './services/settingsService';
import {
  listProducts,
  lookupProductsByCode,
  saveProduct,
  toggleProductActive,
  deleteProduct,
} from './services/productService';
import { saveBatch } from './services/batchService';
import { adjustStock } from './services/stockService';
import { listSuppliers, saveSupplier } from './services/supplierService';
import { createPurchase, getPurchaseById, listPurchases, updatePurchaseSupplierInvoiceNumber, } from './services/purchaseService';
import { cancelSale, createSale, getSaleById, listSales, previewSale } from './services/salesService';
import {
  listHeldBills,
  saveHeldBill,
  resumeHeldBill,
  deleteHeldBill,
} from './services/heldBillsService';
import { generateUpiQr, verifyUpiPayment } from './services/paymentService';
import { getDashboardSummary } from './services/dashboardService';
import {
  createBackupSnapshot,
  listBackupSnapshots,
  restoreBackupSnapshot,
  restoreBackupFile,
} from './services/backupService';
import { printReceipt80mm } from './services/printService';
import { getLogFiles } from './services/logService';
import {
  listSupplierProducts,
  addSupplierProduct,
  removeSupplierProduct,
} from './services/supplierProductService';

export function registerIpcHandlers(): void {
  ipcMain.handle(IPC.SESSION_STATUS, () => wrapIpc(() => getSessionState()));
  ipcMain.handle(IPC.SESSION_UNLOCK, (_e, pin: string) =>
    wrapIpc(() => ({ unlocked: unlockSession(pin) }))
  );
  ipcMain.handle(IPC.SESSION_LOCK, () => wrapIpc(() => ({ unlocked: lockSession() })));
  ipcMain.handle(IPC.SESSION_SET_PIN, (_e, currentPin: string | null, newPin: string) =>
    wrapIpc(() => ({ updated: setCounterPin(currentPin, newPin) }))
  );

  ipcMain.handle(IPC.SETTINGS_GET, () => wrapIpc(() => getStoreSettings()));
  ipcMain.handle(IPC.SETTINGS_UPDATE, (_e, patch) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return updateStoreSettings(patch);
    })
  );

  ipcMain.handle(IPC.PRODUCTS_LIST, (_e, search?: string) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listProducts(search);
    })
  );
  ipcMain.handle(IPC.PRODUCTS_LOOKUP, (_e, code: string) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return lookupProductsByCode(code);
    })
  );
  ipcMain.handle(IPC.PRODUCTS_SAVE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return saveProduct(input);
    })
  );
  ipcMain.handle(IPC.PRODUCTS_TOGGLE_ACTIVE, (_e, id: number, isActive: boolean) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return toggleProductActive(id, isActive);
    })
  ); ipcMain.handle(IPC.PRODUCTS_DELETE, (_e, id: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return deleteProduct(id);
    })
  );


  ipcMain.handle(IPC.BATCHES_SAVE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return saveBatch(input);
    })
  );

  ipcMain.handle(IPC.STOCK_ADJUST, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return adjustStock(input);
    })
  );

  ipcMain.handle(IPC.SUPPLIERS_LIST, (_e, search?: string) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listSuppliers(search);
    })
  );
  ipcMain.handle(IPC.SUPPLIERS_SAVE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return saveSupplier(input);
    })
  );
  ipcMain.handle(IPC.SUPPLIER_PRODUCTS_LIST, (_e, supplierId: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listSupplierProducts(supplierId);
    })
  );

  ipcMain.handle(IPC.SUPPLIER_PRODUCTS_ADD, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return addSupplierProduct(input);
    })
  );

  ipcMain.handle(
    IPC.SUPPLIER_PRODUCTS_REMOVE,
    (_e, supplierId: number, productId: number) =>
      wrapIpc(() => {
        assertSessionUnlocked();
        return removeSupplierProduct(supplierId, productId);
      })
  );

  ipcMain.handle(IPC.PURCHASES_LIST, (_e, limit?: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listPurchases(limit);
    })
  );
  ipcMain.handle(IPC.PURCHASES_GET, (_e, id: number) =>

    wrapIpc(() => {
      assertSessionUnlocked();
      return getPurchaseById(id);
    })
  );
  ipcMain.handle(
    IPC.PURCHASES_UPDATE_SUPPLIER_INVOICE_NUMBER,
    (_e, purchaseId: number, invoiceNumber: string | null) =>
      wrapIpc(() => {
        assertSessionUnlocked();
        return updatePurchaseSupplierInvoiceNumber(purchaseId, invoiceNumber);
      })
  );
  ipcMain.handle(IPC.PURCHASES_CREATE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return createPurchase(input);
    })
  );

  ipcMain.handle(IPC.SALES_PREVIEW, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return previewSale(input);
    })
  );
  ipcMain.handle(IPC.SALES_CREATE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return createSale(input);
    })
  );
  ipcMain.handle(IPC.SALES_LIST, (_e, filter) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listSales(filter);
    })
  );
  ipcMain.handle(IPC.SALES_GET, (_e, id: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return getSaleById(id);
    })
  );
  ipcMain.handle(IPC.SALES_CANCEL, (_e, id: number, reason: string) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return cancelSale(id, reason);
    })
  );

  ipcMain.handle(IPC.HELD_BILLS_LIST, () =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listHeldBills();
    })
  );

  ipcMain.handle(IPC.HELD_BILLS_SAVE, (_e, input) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return saveHeldBill(input);
    })
  );

  ipcMain.handle(IPC.HELD_BILLS_RESUME, (_e, id: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return resumeHeldBill(id);
    })
  );

  ipcMain.handle(IPC.HELD_BILLS_DELETE, (_e, id: number) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return deleteHeldBill(id);
    })
  );

  ipcMain.handle(IPC.PAYMENT_UPI_QR, (_e, amountPaise: number, note: string) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return generateUpiQr(amountPaise, note);
    })
  );
  ipcMain.handle(IPC.PAYMENT_VERIFY_UPI, (_e, saleId: number, status: 'PAID' | 'FAILED', txnRef?: string | null) =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return verifyUpiPayment(saleId, status, txnRef);
    })
  );

  ipcMain.handle(IPC.DASHBOARD_SUMMARY, () =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return getDashboardSummary();
    })
  );

  ipcMain.handle(IPC.BACKUP_CREATE, () =>
    wrapIpc(async () => {
      assertSessionUnlocked();
      return createBackupSnapshot();
    })
  );
  ipcMain.handle(IPC.BACKUP_LIST, () =>
    wrapIpc(() => {
      assertSessionUnlocked();
      return listBackupSnapshots();
    })
  );
  ipcMain.handle(IPC.BACKUP_RESTORE, (_e, fileName: string) =>
    wrapIpc(async () => {
      assertSessionUnlocked();
      return restoreBackupSnapshot(fileName);
    })
  );

  ipcMain.handle(IPC.BACKUP_DOWNLOAD, () =>
    wrapIpc(async () => {
      assertSessionUnlocked();

      const backup = await createBackupSnapshot();

      const result = await dialog.showSaveDialog({
        title: 'Download Supermarket Database Backup',
        defaultPath: path.join(
          app.getPath('documents'),
          'supermarket-pos-backup.sqlite'
        ),
        buttonLabel: 'Save Backup',
        filters: [{ name: 'SQLite Backup', extensions: ['sqlite'] }],
      });

      if (result.canceled || !result.filePath) {
        return { cancelled: true };
      }

      fs.copyFileSync(backup.fullPath, result.filePath);

      return {
        cancelled: false,
        downloaded: true,
        filePath: result.filePath,
      };
    })
  );

  ipcMain.handle(IPC.BACKUP_RESTORE_FILE, () =>
    wrapIpc(async () => {
      assertSessionUnlocked();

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


  ipcMain.handle(IPC.PRINT_RECEIPT_80MM, (_e, saleId: number, savePdf?: boolean) =>
    wrapIpc(async () => {
      assertSessionUnlocked();
      return printReceipt80mm(saleId, Boolean(savePdf));
    })
  );
  ipcMain.handle(IPC.LOGS_EXPORT, () =>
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
