import React, { useEffect, useState } from 'react';
import { QrCode, CheckCircle2, XCircle, RefreshCw } from 'lucide-react';
import { api, unwrap } from '../api';
import { formatInrFromPaise } from '../../../electron/services/money';

interface UpiPanelProps {
  amountPaise: number;
  note: string;
  upiId: string;
  upiTxnRef: string;
  onChangeTxnRef: (ref: string) => void;
  upiStatus: 'PENDING' | 'PAID' | 'FAILED';
  onChangeUpiStatus: (status: 'PENDING' | 'PAID' | 'FAILED') => void;
}

export const UpiPanel: React.FC<UpiPanelProps> = ({
  amountPaise,
  note,
  upiId,
  upiTxnRef,
  onChangeTxnRef,
  upiStatus,
  onChangeUpiStatus,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [upiUri, setUpiUri] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);

  const loadQr = async () => {
    if (amountPaise <= 0) {
      setQrDataUrl(null);
      return;
    }
    setLoadingQr(true);
    setQrError(null);
    try {
      const res = unwrap(await api.payment.generateUpiQr(amountPaise, note));
      setQrDataUrl(res.dataUrl);
      setUpiUri(res.uri);
    } catch (err) {
      setQrError((err as Error).message);
      setQrDataUrl(null);
    } finally {
      setLoadingQr(false);
    }
  };

  useEffect(() => {
    loadQr();
  }, [amountPaise, note, upiId]);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <QrCode className="w-4 h-4 text-emerald-700" />
          Static UPI QR Counter
        </div>
        <button
          type="button"
          onClick={loadQr}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
        >
          <RefreshCw className={`w-3 h-3 ${loadingQr ? 'animate-spin' : ''}`} /> Refresh QR
        </button>
      </div>

      {qrError ? (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
          {qrError}
        </div>
      ) : (
        <div className="flex items-center gap-3.5">
          <div className="w-28 h-28 rounded-lg bg-white border border-slate-200 p-1.5 flex items-center justify-center shrink-0">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="UPI Payment QR" className="w-full h-full object-contain" />
            ) : (
              <span className="text-[11px] text-slate-400">No QR</span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="text-xs font-bold text-slate-900 tabular-nums">
              Payable: {formatInrFromPaise(amountPaise)}
            </div>
            <div className="text-[11px] font-mono text-slate-600 truncate">
              VPA: {upiId || 'Not set'}
            </div>
            {upiUri && (
              <div className="text-[10px] font-mono text-slate-400 truncate" title={upiUri}>
                {upiUri}
              </div>
            )}
          </div>
        </div>
      )}

      <div>
        <label className="block text-[11px] font-medium text-slate-600 mb-1">
          UPI Reference / UTR (Optional)
        </label>
        <input
          type="text"
          value={upiTxnRef}
          onChange={(e) => onChangeTxnRef(e.target.value)}
          placeholder="e.g. 634712984512"
          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
      </div>

      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onChangeUpiStatus('PAID')}
          className={`flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors ${
            upiStatus === 'PAID'
              ? 'bg-emerald-600 text-white border-emerald-600'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" /> Mark Paid
        </button>
        <button
          type="button"
          onClick={() => onChangeUpiStatus('PENDING')}
          className={`py-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
            upiStatus === 'PENDING'
              ? 'bg-amber-100 text-amber-900 border-amber-300'
              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
          }`}
        >
          Pending
        </button>
        <button
          type="button"
          onClick={() => onChangeUpiStatus('FAILED')}
          className={`py-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
            upiStatus === 'FAILED'
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-white text-slate-600 border-slate-300 hover:bg-red-50'
          }`}
        >
          <XCircle className="w-3.5 h-3.5 inline" /> Failed
        </button>
      </div>
    </div>
  );
};
