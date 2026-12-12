import React, { useState } from 'react';
import { Printer, FileDown } from 'lucide-react';
import { api, unwrap } from '../api';

interface PrintActionsProps {
  saleId: number;
  onResultMessage?: (msg: string) => void;
}

export const PrintActions: React.FC<PrintActionsProps> = ({ saleId, onResultMessage }) => {
  const [printing, setPrinting] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);

  const handlePrint = async () => {
    setPrinting(true);
    try {
      const res = unwrap(await api.print.receipt80mm(saleId, false));
      onResultMessage?.(res.printed ? 'Sent 80mm receipt to printer.' : 'Print dialog closed.');
    } catch (err) {
      onResultMessage?.((err as Error).message);
    } finally {
      setPrinting(false);
    }
  };

  const handleSavePdf = async () => {
    setSavingPdf(true);
    try {
      const res = unwrap(await api.print.receipt80mm(saleId, true));
      onResultMessage?.(res.pdfPath ? `PDF receipt saved: ${res.pdfPath}` : 'PDF exported.');
    } catch (err) {
      onResultMessage?.((err as Error).message);
    } finally {
      setSavingPdf(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={handlePrint}
        disabled={printing}
        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
      >
        <Printer className="w-3.5 h-3.5" />
        {printing ? 'Printing...' : 'Print 80mm'}
      </button>
      <button
        type="button"
        onClick={handleSavePdf}
        disabled={savingPdf}
        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold transition-colors"
      >
        <FileDown className="w-3.5 h-3.5" />
        {savingPdf ? 'Saving...' : 'Save PDF'}
      </button>
    </div>
  );
};
