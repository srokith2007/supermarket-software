import QRCode from 'qrcode';
import { getDb } from '../db/connection';
import { writeAuditLog } from './audit';
import { AppError } from './errors';
import { getStoreSettings } from './settingsService';
import { getSaleById } from './salesService';
import { paiseToRupees } from './money';
import { requirePositiveId } from './validation';
import type { SaleRecord } from '../../src/shared/types';

export async function generateUpiQr(
  amountPaise: number,
  note: string
): Promise<{ uri: string; dataUrl: string }> {
  const settings = getStoreSettings();
  const upiId = settings.upiId.trim();
  if (!upiId || !upiId.includes('@')) {
    throw new AppError('UPI_NOT_CONFIGURED', 'Configure a valid Store UPI ID in Settings first.');
  }
  const rupees = paiseToRupees(Math.max(100, amountPaise)).toFixed(2);
  const payee = encodeURIComponent(settings.upiPayeeName || settings.storeName);
  const tn = encodeURIComponent((note || settings.storeName).slice(0, 60));
  const uri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${payee}&am=${rupees}&cu=INR&tn=${tn}`;
  const dataUrl = await QRCode.toDataURL(uri, {
    width: 240,
    margin: 1,
    errorCorrectionLevel: 'M',
  });
  return { uri, dataUrl };
}

export function verifyUpiPayment(
  saleId: number,
  status: 'PAID' | 'FAILED',
  txnRef?: string | null
): SaleRecord {
  const sid = requirePositiveId(saleId, 'saleId');
  const db = getDb();
  const sale = getSaleById(sid);

  const cleanedRef = txnRef?.trim() ? txnRef.trim() : sale.upiTxnRef;
  db.prepare('UPDATE sales SET upi_status = ?, upi_txn_ref = ? WHERE id = ?').run(
    status,
    cleanedRef,
    sid
  );

  writeAuditLog('UPI_PAYMENT_VERIFIED', 'SALE', sid, { status, txnRef: cleanedRef });
  return getSaleById(sid);
}
