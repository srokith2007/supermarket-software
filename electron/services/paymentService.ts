import QRCode from 'qrcode';
import { AppError } from './errors';
import { getStorePaymentSettings } from './settingsService';
import { paiseToRupees } from './money';

export async function generateUpiQr(
  amountPaise: number,
  note: string
): Promise<{ uri: string; dataUrl: string }> {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError('VALIDATION_ERROR', 'UPI QR amount must be a positive whole number of paise.');
  }
  const settings = getStorePaymentSettings();
  const upiId = settings.upiId.trim();
  if (!upiId || !upiId.includes('@')) {
    throw new AppError('UPI_NOT_CONFIGURED', 'Configure a valid Store UPI ID in Settings first.');
  }
  const rupees = paiseToRupees(amountPaise).toFixed(2);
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
