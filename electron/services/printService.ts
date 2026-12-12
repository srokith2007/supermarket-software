import fs from 'fs';
import path from 'path';
import { BrowserWindow } from 'electron';
import { getDataDir } from '../db/connection';
import { getSaleById } from './salesService';
import { getStoreSettings } from './settingsService';
import { formatInrFromPaise } from './money';
import type { PrintReceiptResult, SaleRecord, StoreSettings } from '../../src/shared/types';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function build80mmReceiptHtml(sale: SaleRecord, settings: StoreSettings): string {
  const rowsHtml = sale.lines
    .map(
      (l) => `
      <tr>
        <td colspan="4" class="item-name">${escapeHtml(l.productName)} <span class="batch">(${escapeHtml(l.batchCode)})</span></td>
      </tr>
      <tr class="item-meta">
        <td>${l.qty} ${escapeHtml(l.unit)}</td>
        <td>@ ${formatInrFromPaise(l.unitPricePaise)}</td>
        <td>GST ${l.gstRatePercent}%</td>
        <td class="num">${formatInrFromPaise(l.lineTotalPaise)}</td>
      </tr>
    `
    )
    .join('');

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
    .item-name { font-weight: 700; padding-top: 4px; }
    .batch { font-weight: 400; font-size: 10px; color: #475569; }
    .item-meta td { font-size: 10px; padding-bottom: 3px; border-bottom: 1px dotted #e2e8f0; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .tot-row { display: flex; justify-content: space-between; margin: 2px 0; }
    .grand { font-size: 14px; font-weight: 700; border-top: 1px solid #0f172a; border-bottom: 1px solid #0f172a; padding: 4px 0; margin: 4px 0; }
    .status-badge { display: inline-block; padding: 2px 6px; border: 1px solid #0f172a; font-weight: 700; margin-top: 4px; }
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
  <div class="tot-row"><span>Inv: <b>${escapeHtml(sale.invoiceNumber)}</b></span><span>${escapeHtml(sale.createdAt.slice(0, 16).replace('T', ' '))}</span></div>
  ${sale.customerName ? `<div>Customer: ${escapeHtml(sale.customerName)}</div>` : ''}
  <div class="hr"></div>
  <table>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="hr"></div>
  <div class="tot-row"><span>Subtotal</span><span>${formatInrFromPaise(sale.subtotalPaise)}</span></div>
  ${sale.totalDiscountPaise > 0 ? `<div class="tot-row"><span>Discount</span><span>-${formatInrFromPaise(sale.totalDiscountPaise)}</span></div>` : ''}
  <div class="tot-row"><span>Taxable</span><span>${formatInrFromPaise(sale.taxablePaise)}</span></div>
  ${taxSummaryHtml}
  ${sale.roundOffPaise !== 0 ? `<div class="tot-row"><span>Round Off</span><span>${formatInrFromPaise(sale.roundOffPaise)}</span></div>` : ''}
  <div class="tot-row grand"><span>GRAND TOTAL</span><span>${formatInrFromPaise(sale.grandTotalPaise)}</span></div>
  <div class="tot-row"><span>Mode: ${escapeHtml(sale.paymentMode)}</span><span>UPI: ${escapeHtml(sale.upiStatus)}</span></div>
  ${sale.cashAmountPaise > 0 ? `<div class="tot-row"><span>Cash</span><span>${formatInrFromPaise(sale.cashAmountPaise)}</span></div>` : ''}
  ${sale.upiAmountPaise > 0 ? `<div class="tot-row"><span>UPI</span><span>${formatInrFromPaise(sale.upiAmountPaise)}</span></div>` : ''}
  <div class="hr"></div>
  <div class="center" style="font-size: 10px;">Thank you for shopping with us!</div>
</body>
</html>`;
}

export async function printReceipt80mm(
  saleId: number,
  savePdf = false
): Promise<PrintReceiptResult> {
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
      pdfPath = path.join(receiptsDir, `${sale.invoiceNumber}.pdf`);
      const pdfData = await worker.webContents.printToPDF({
        printBackground: true,
        pageSize: { width: 80000, height: 220000 },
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
