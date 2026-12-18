
import { app, BrowserWindow, dialog } from 'electron';
import path from 'path';
import { closeDb, getDb } from './db/connection';
import { runMigrations } from './db/migrations';
import { registerIpcHandlers } from './ipc';
import { writeLog } from './services/logService';

process.on('uncaughtException', (error) => {
  writeLog('ERROR', 'Uncaught main-process exception', error);
  app.quit();
});

process.on('unhandledRejection', (reason) => {
  writeLog('ERROR', 'Unhandled promise rejection', reason);
});

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1120,
    minHeight: 700,
    show: false,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // The app never needs to open new windows or navigate away from its own page.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) event.preventDefault();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeLog(
      'ERROR',
      `Renderer process terminated: ${details.reason}, exit code: ${details.exitCode}`
    );
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    writeLog(
      'ERROR',
      `Renderer failed to load: ${errorDescription} (${errorCode})`
    );
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function handlePinRecovery(): Promise<boolean> {
  if (!process.argv.includes('--reset-counter-pin')) {
    return false;
  }

  const result = await dialog.showMessageBox({
    type: 'warning',
    title: 'Counter PIN Recovery',
    message: 'Reset the forgotten counter PIN?',
    detail:
      'Only the PIN settings will be removed. Products, sales, inventory, suppliers, customers and database backups will remain unchanged.',
    buttons: ['Cancel', 'Reset PIN'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });

  if (result.response !== 1) {
    closeDb();
    app.quit();
    return true;
  }

  const db = getDb();

  db.prepare(
    "DELETE FROM settings WHERE key IN ('pinHash', 'pinEnabled')"
  ).run();

  writeLog('WARN', 'Counter PIN reset using owner recovery');

  closeDb();

  await dialog.showMessageBox({
    type: 'info',
    title: 'PIN Reset Successful',
    message: 'Counter PIN has been reset successfully.',
    detail: 'Open the application normally and configure a new PIN in Settings.',
    buttons: ['OK'],
  });

  app.quit();
  return true;
}

app.whenReady().then(async () => {
  writeLog('INFO', 'Application started');

  const db = getDb();
  runMigrations(db);

  if (await handlePinRecovery()) {
    return;
  }

  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
}).catch(async (error: unknown) => {
  writeLog('ERROR', 'Application startup failed', error);
  try {
    closeDb();
  } catch (closeError) {
    writeLog('ERROR', 'Database close failed after startup error', closeError);
  }
  await dialog.showMessageBox({
    type: 'error',
    title: 'Chennai Supermarket POS could not start',
    message: 'The application could not safely initialize its database.',
    detail: 'No database reset or automatic restore was performed. Check the application logs or contact support before trying again.',
    buttons: ['OK'],
    noLink: true,
  });
  app.quit();
});

app.on('window-all-closed', () => {
  writeLog('INFO', 'Application shutting down');
  closeDb();

  if (process.platform !== 'darwin') {
    app.quit();
  }
});
