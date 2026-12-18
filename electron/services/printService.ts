import fs from 'fs';
import path from 'path';
import { BrowserWindow } from 'electron';
import { getDataDir } from '../db/connection';
import { getSaleById } from './salesService';
import { getStoreSettings, requireStoreConfigured } from './settingsService';
import { formatInrFromPaise } from './money';
import type { PrintReceiptResult, SaleRecord, StoreSettings } from '../../src/shared/types';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function formatReceiptDateTime(isoDate: string): string {
  return new Date(isoDate).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function getReceiptPdfPageSize(contentHeightPx: number): {
  width: number;
  height: number;
} {
  if (!Number.isFinite(contentHeightPx) || contentHeightPx <= 0) {
    throw new Error('Receipt content height is invalid.');
  }
  return {
    width: 80000,
    height: Math.max(80000, Math.ceil(contentHeightPx * 25400 / 96) + 4000),
  };
}

export function getSafeReceiptPdfPath(
  receiptsDir: string,
  invoiceNumber: string,
  saleId: number
): string {
  let filename = invoiceNumber.replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '');
  filename = filename.slice(0, 120);
  if (!filename || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(filename)) {
    filename = `receipt_${saleId}`;
  }

  const resolvedDir = path.resolve(receiptsDir);
  const resolvedPath = path.resolve(resolvedDir, `${filename}.pdf`);
  const relativePath = path.relative(resolvedDir, resolvedPath);
  if (
    !relativePath ||
    relativePath.startsWith('..') ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error('Receipt filename resolves outside the receipts directory.');
  }
  return resolvedPath;
}

export function build80mmReceiptHtml(sale: SaleRecord, settings: StoreSettings): string {
  const rowsHtml = sale.lines
    .map(
      (l) => `
      <tr class="item-row">
        <td>${escapeHtml(l.productName)}</td>
        <td class="num">${l.qty} ${escapeHtml(l.unit)}</td>
        <td class="num">${formatInrFromPaise(l.lineTotalPaise)}</td>
      </tr>
    `
    )
    .join('');

  const paymentSummaryHtml = (() => {
    if (sale.paymentMode === 'CASH') {
      return `
        <div class="tot-row">
          <span>Payment Mode</span><span>CASH</span>
        </div>
        <div class="tot-row">
          <span>Cash Received</span>
          <span>${formatInrFromPaise(sale.cashAmountPaise)}</span>
        </div>
      `;
    }

    const method =
      sale.digitalPaymentMethod === 'CREDIT_CARD'
        ? 'Credit Card'
        : sale.digitalPaymentMethod === 'DEBIT_CARD'
          ? 'Debit Card'
          : 'UPI';

    if (sale.paymentMode === 'SPLIT') {
      return `
        <div class="tot-row">
          <span>Payment Mode</span><span>SPLIT</span>
        </div>
        <div class="tot-row">
          <span>Cash</span>
          <span>${formatInrFromPaise(sale.cashAmountPaise)}</span>
        </div>
        <div class="tot-row">
          <span>${method}</span>
          <span>${formatInrFromPaise(sale.upiAmountPaise)}</span>
        </div>
      `;
    }

    return `
      <div class="tot-row">
        <span>Payment Mode</span><span>DIGITAL</span>
      </div>
      <div class="tot-row">
        <span>${method}</span>
        <span>${formatInrFromPaise(sale.upiAmountPaise)}</span>
      </div>
    `;
  })();

  const taxSummaryHtml =
    sale.igstPaise > 0
      ? `<div><span>IGST</span><span>${formatInrFromPaise(sale.igstPaise)}</span></div>`
      : `<div><span>CGST</span><span>${formatInrFromPaise(sale.cgstPaise)}</span></div>
         <div><span>SGST</span><span>${formatInrFromPaise(sale.sgstPaise)}</span></div>`;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: 80mm auto; margin: 2mm; }
    body {
      font-family: 'Courier New', monospace;
      width: 74mm;
      margin: 0 auto;
      color: #0f172a;
      font-size: 11px;
      line-height: 1.35;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .hr { border-top: 1px dashed #334155; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .tot-row { display: flex; justify-content: space-between; margin: 2px 0; }
    .grand { font-size: 14px; font-weight: 700; border-top: 1px solid #0f172a; border-bottom: 1px solid #0f172a; padding: 4px 0; margin: 4px 0; }
    .status-badge { display: inline-block; padding: 2px 6px; border: 1px solid #0f172a; font-weight: 700; margin-top: 4px; }
    .item-heading {
  text-align: left;
  font-size: 10px;
  padding-bottom: 4px;
  border-bottom: 1px dashed #334155;
}

.item-row td {
  font-size: 11px;
  padding: 5px 0;
  border-bottom: 1px dotted #e2e8f0;
}

.item-row td:first-child {
  font-weight: 700;
  overflow-wrap: anywhere;
  word-break: break-word;
}
  </style>
</head>
<body>
  <div class="center">
    <div class="bold" style="font-size: 14px;">${escapeHtml(settings.storeName)}</div>
    <div>${escapeHtml(settings.addressLine1)}</div>
    <div>${escapeHtml(settings.cityStatePin)}</div>
    ${settings.phone ? `<div>Ph: ${escapeHtml(settings.phone)}</div>` : ''}
    ${settings.gstin ? `<div class="bold">GSTIN: ${escapeHtml(settings.gstin)}</div>` : ''}
    ${sale.status === 'CANCELLED' ? `<div class="status-badge">CANCELLED BILL</div>` : ''}
  </div>
  <div class="hr"></div>
  <div class="tot-row"><span>Inv: <b>${escapeHtml(sale.invoiceNumber)}</b></span><span>${escapeHtml(formatReceiptDateTime(sale.createdAt))}</span></div>
  ${sale.customerName ? `<div>Customer: ${escapeHtml(sale.customerName)}</div>` : ''}
  <div class="hr"></div>
  <table>
  <thead>
    <tr>
      <th class="item-heading">ITEM</th>
      <th class="num item-heading">QTY</th>
      <th class="num item-heading">AMOUNT</th>
    </tr>
  </thead>
  <tbody>${rowsHtml}</tbody>
  </table>
  <div class="hr"></div>
  <div class="tot-row"><span>Subtotal</span><span>${formatInrFromPaise(sale.subtotalPaise)}</span></div>
  ${sale.totalDiscountPaise > 0 ? `<div class="tot-row"><span>Discount</span><span>-${formatInrFromPaise(sale.totalDiscountPaise)}</span></div>` : ''}
  <div class="tot-row"><span>Taxable</span><span>${formatInrFromPaise(sale.taxablePaise)}</span></div>
  ${taxSummaryHtml}
  ${sale.roundOffPaise !== 0 ? `<div class="tot-row"><span>Round Off</span><span>${formatInrFromPaise(sale.roundOffPaise)}</span></div>` : ''}
    <div class="tot-row grand"><span>GRAND TOTAL</span><span>${formatInrFromPaise(sale.grandTotalPaise)}</span></div>
  <div class="hr"></div>
  ${paymentSummaryHtml}
  <div class="hr"></div>
  <div class="center" style="font-size: 10px;">Thank you for shopping with us!</div>
</body>
</html>`;
}

export async function printReceipt80mm(
  saleId: number,
  savePdf = false
): Promise<PrintReceiptResult> {
  requireStoreConfigured();
  const sale = getSaleById(saleId);
  const settings = getStoreSettings();
  const htmlPreview = build80mmReceiptHtml(sale, settings);

  const worker = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
    },
  });

  try {
    await worker.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlPreview)}`);

    let pdfPath: string | undefined;
    if (savePdf) {
      const receiptsDir = path.join(getDataDir(), 'receipts');
      fs.mkdirSync(receiptsDir, { recursive: true });
      pdfPath = getSafeReceiptPdfPath(receiptsDir, sale.invoiceNumber, sale.id);
      const measuredContentHeight: unknown = await worker.webContents.executeJavaScript(
        'Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)'
      );
      if (typeof measuredContentHeight !== 'number') {
        throw new Error('Unable to measure receipt content for PDF output.');
      }
      const pdfData = await worker.webContents.printToPDF({
        printBackground: true,
        pageSize: getReceiptPdfPageSize(measuredContentHeight),
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      fs.writeFileSync(pdfPath, pdfData);
    }

    let printed = false;
    try {
      await new Promise<void>((resolve, reject) => {
        worker.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
          if (!success && failureReason && !failureReason.toLowerCase().includes('cancel')) {
            reject(new Error(failureReason));
          } else {
            printed = success;
            resolve();
          }
        });
      });
    } catch {
      printed = false;
    }

    return { printed, pdfPath, htmlPreview };
  } finally {
    if (!worker.isDestroyed()) worker.destroy();
  }
}
