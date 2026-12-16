
import React, { useEffect, useRef, useState } from 'react';
import { Ban, Eye, CheckCircle2, Printer } from 'lucide-react';
import { api, unwrap } from '../api';
import { Modal } from '../components/Modal';
import { Receipt80mm } from '../components/Receipt80mm';
import { PrintActions } from '../components/PrintActions';
import { formatInrFromPaise } from '../../../electron/services/money';
import type { SaleRecord, StoreSettings } from '@shared/types';

function formatSaleDateTime(isoDate: string): string {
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

function formatReportDate(date: string): string {
  if (!date) return 'Not selected';

  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

interface SalesHistoryProps {
  settings: StoreSettings;
}

interface SalesReportData {
  sales: SaleRecord[];
  dateFrom: string;
  dateTo: string;
  generatedAt: string;
}

export const SalesHistory: React.FC<SalesHistoryProps> = ({ settings }) => {
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [search, setSearch] = useState('');

  const [customerType, setCustomerType] = useState<
    'ALL' | 'WALK_IN' | 'REGISTERED'
  >('ALL');

  const [paymentMode, setPaymentMode] = useState<
    'ALL' | 'CASH' | 'UPI' | 'SPLIT' | 'DIGITAL'
  >('ALL');

  const [status, setStatus] = useState<
    'ALL' | 'COMPLETED' | 'CANCELLED'
  >('ALL');

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedSale, setSelectedSale] = useState<SaleRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<SaleRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('Customer returned items');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [reportData, setReportData] = useState<SalesReportData | null>(null);
  const [printingReport, setPrintingReport] = useState(false);

  const searchRequestRef = useRef(0);

  const loadSales = async (
    query: string = search,
    customer: typeof customerType = customerType,
    payment: typeof paymentMode = paymentMode,
    saleStatus: typeof status = status,
    from: string = dateFrom,
    to: string = dateTo
  ) => {
    const requestId = ++searchRequestRef.current;

    try {
      const list = unwrap(
        await api.sales.list({
          search: query.trim() || undefined,
          customerType: customer === 'ALL' ? undefined : customer,
          paymentMode: payment === 'ALL' ? undefined : payment,
          status: saleStatus === 'ALL' ? undefined : saleStatus,
          dateFrom: from || undefined,
          dateTo: to || undefined,
          limit: 100,
        })
      );

      if (requestId === searchRequestRef.current) {
        setSales(list);
        setErrMsg(null);
      }
    } catch (e) {
      if (requestId === searchRequestRef.current) {
        setErrMsg((e as Error).message);
      }
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadSales(
        search,
        customerType,
        paymentMode,
        status,
        dateFrom,
        dateTo
      );
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [search, customerType, paymentMode, status, dateFrom, dateTo]);

  // Automatically open the print dialog after report data is rendered.
  useEffect(() => {
    if (!reportData) return;

    const handleAfterPrint = () => {
      setReportData(null);
      setPrintingReport(false);
    };

    window.addEventListener('afterprint', handleAfterPrint);

    const timer = window.setTimeout(() => {
      window.print();
    }, 300);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [reportData]);

  const handleClearFilters = () => {
    setSearch('');
    setCustomerType('ALL');
    setPaymentMode('ALL');
    setStatus('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const handlePrintReport = async () => {
    setErrMsg(null);
    setFeedback(null);
    setPrintingReport(true);

    try {
      const reportSales = unwrap(
        await api.sales.listForReport({
          search: search.trim() || undefined,
          customerType: customerType === 'ALL' ? undefined : customerType,
          paymentMode: paymentMode === 'ALL' ? undefined : paymentMode,
          status: status === 'ALL' ? undefined : status,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        })
      );

      if (reportSales.length === 0) {
        setPrintingReport(false);
        setFeedback('No sales found for the selected filters.');
        return;
      }

      setReportData({
        sales: reportSales,
        dateFrom,
        dateTo,
        generatedAt: new Date().toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
        }),
      });
    } catch (e) {
      setPrintingReport(false);
      setErrMsg((e as Error).message);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;

    setErrMsg(null);

    try {
      const cancelledSale = cancelTarget;

      unwrap(await api.sales.cancel(cancelledSale.id, cancelReason));

      setCancelTarget(null);
      setFeedback(
        `Cancelled ${cancelledSale.invoiceNumber} and restored batch stock.`
      );

      await loadSales();
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  const handleVerifyUpi = async (
    saleId: number,
    upiStatus: 'PAID' | 'FAILED'
  ) => {
    setErrMsg(null);

    try {
      const updated = unwrap(
        await api.payment.verifyUpi(saleId, upiStatus)
      );

      setSelectedSale(updated);
      setFeedback(
        `Updated UPI status for ${updated.invoiceNumber} to ${upiStatus}.`
      );

      await loadSales();
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  const getPaymentDisplay = (sale: SaleRecord): string => {
    if (sale.paymentMode === 'CASH') {
      return 'CASH';
    }

    const method =
      sale.digitalPaymentMethod === 'CREDIT_CARD'
        ? 'CREDIT CARD'
        : sale.digitalPaymentMethod === 'DEBIT_CARD'
          ? 'DEBIT CARD'
          : 'UPI';

    if (sale.paymentMode === 'SPLIT') {
      return `SPLIT — Cash + ${method}`;
    }

    if (method === 'UPI') {
      return `DIGITAL — UPI ${
        sale.upiStatus === 'NONE' ? '' : sale.upiStatus
      }`.trim();
    }

    return `DIGITAL — ${method} PAID`;
  };

  const completedReportSales =
    reportData?.sales.filter((sale) => sale.status === 'COMPLETED') ?? [];

  const cancelledReportSales =
    reportData?.sales.filter((sale) => sale.status === 'CANCELLED') ?? [];

  const reportTotal = completedReportSales.reduce(
    (sum, sale) => sum + sale.grandTotalPaise,
    0
  );

  const reportCashTotal = completedReportSales.reduce(
    (sum, sale) => sum + sale.cashAmountPaise,
    0
  );

  const reportDigitalTotal = completedReportSales.reduce(
    (sum, sale) => sum + sale.upiAmountPaise,
    0
  );

  return (
    <>
      <div className="p-5 space-y-4 bg-slate-50 min-h-full print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Sales History &amp; Bill Cancellation
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, customer, phone, UTR..."
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white w-64 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />

            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />

            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />

            <select
              value={customerType}
              onChange={(e) =>
                setCustomerType(e.target.value as typeof customerType)
              }
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            >
              <option value="ALL">All Customers</option>
              <option value="WALK_IN">Walk-in</option>
              <option value="REGISTERED">Registered</option>
            </select>

            <select
              value={paymentMode}
              onChange={(e) =>
                setPaymentMode(e.target.value as typeof paymentMode)
              }
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            >
              <option value="ALL">All Payments</option>
              <option value="CASH">Cash</option>
              <option value="DIGITAL">Digital</option>
              <option value="SPLIT">Split</option>
            </select>

            <select
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as typeof status)
              }
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <button
              type="button"
              onClick={handleClearFilters}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100"
            >
              Clear Filters
            </button>

            <button
              type="button"
              onClick={handlePrintReport}
              disabled={printingReport}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingReport ? 'Preparing...' : 'Print Report'}
            </button>
          </div>
        </div>

        {feedback && (
          <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {feedback}
          </div>
        )}

        {errMsg && (
          <div className="px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {errMsg}
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Invoice</th>
                <th className="py-2.5 px-3">Date / Time</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Payment</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {sales.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono font-semibold">
                    {s.invoiceNumber}
                  </td>

                  <td className="py-2.5 px-3 text-slate-500">
                    {formatSaleDateTime(s.createdAt)}
                  </td>

                  <td className="py-2.5 px-3">
                    {s.customerName || 'Walk-in'}
                  </td>

                  <td className="py-2.5 px-3">
                    <span className="font-semibold">
                      {getPaymentDisplay(s)}
                    </span>
                  </td>

                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        s.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>

                  <td className="py-2.5 px-3 text-right font-bold">
                    {formatInrFromPaise(s.grandTotalPaise)}
                  </td>

                  <td className="py-2.5 px-4 text-right space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedSale(s)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 font-medium"
                    >
                      <Eye className="w-3 h-3" /> Receipt
                    </button>

                    {s.status === 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => setCancelTarget(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 font-medium"
                      >
                        <Ban className="w-3 h-3" /> Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))}

              {sales.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No sales found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <Modal
          open={Boolean(selectedSale)}
          title={`Receipt — ${selectedSale?.invoiceNumber ?? ''}`}
          onClose={() => setSelectedSale(null)}
          maxWidthClass="max-w-md"
        >
          {selectedSale && (
            <div className="space-y-4">
              <Receipt80mm sale={selectedSale} settings={settings} />

              {selectedSale.upiAmountPaise > 0 &&
                selectedSale.upiStatus === 'PENDING' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleVerifyUpi(selectedSale.id, 'PAID')}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Confirm UPI Paid
                    </button>

                    <button
                      type="button"
                      onClick={() => handleVerifyUpi(selectedSale.id, 'FAILED')}
                      className="py-2 px-3 rounded-lg border border-red-300 text-red-700 text-xs font-semibold"
                    >
                      Mark Failed
                    </button>
                  </div>
                )}

              <PrintActions
                saleId={selectedSale.id}
                onResultMessage={(m) => setFeedback(m)}
              />
            </div>
          )}
        </Modal>

        <Modal
          open={Boolean(cancelTarget)}
          title={`Cancel Bill ${cancelTarget?.invoiceNumber ?? ''}`}
          subtitle="Cancelling restores all sold quantities back into their original batches."
          onClose={() => setCancelTarget(null)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleConfirmCancel} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">
                Reason for Cancellation *
              </label>

              <input
                required
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300"
              >
                Keep Bill
              </button>

              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
              >
                Confirm Cancellation
              </button>
            </div>
          </form>
        </Modal>
      </div>

      {reportData && (
        <div className="hidden print:block bg-white text-black p-6">
          
<style>{`
  @media print {
    @page {
      size: A4 portrait;
      margin: 12mm;
    }

    html, body, #root {
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
      background: white !important;
    }

    body * {
      visibility: hidden !important;
    }

    body .print\\:block,
    body .print\\:block * {
      visibility: visible !important;
    }

    body .print\\:block {
      display: block !important;
      position: absolute !important;
      left: 0 !important;
      top: 0 !important;
      width: 100% !important;
      padding: 0 !important;
      margin: 0 !important;
      background: white !important;
      color: black !important;
    }

    button,
    nav,
    aside,
    header,
    footer {
      display: none !important;
    }
  }
`}</style>


          <div className="mb-5 text-center">
            <h1 className="text-2xl font-bold">SALES REPORT</h1>
            <p className="text-sm mt-1">
              {reportData.dateFrom || reportData.dateTo
                ? `${reportData.dateFrom ? formatReportDate(reportData.dateFrom) : 'Beginning'} to ${reportData.dateTo ? formatReportDate(reportData.dateTo) : 'Today'}`
                : 'All Dates'}
            </p>
            <p className="text-xs mt-1">
              Generated: {reportData.generatedAt}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-5 text-sm">
            <div className="border p-3">
              <p className="text-gray-600">Completed Bills</p>
              <p className="text-xl font-bold">{completedReportSales.length}</p>
            </div>

            <div className="border p-3">
              <p className="text-gray-600">Completed Sales Total</p>
              <p className="text-xl font-bold">
                {formatInrFromPaise(reportTotal)}
              </p>
            </div>

            <div className="border p-3">
              <p className="text-gray-600">Cash Collected</p>
              <p className="text-lg font-bold">
                {formatInrFromPaise(reportCashTotal)}
              </p>
            </div>

            <div className="border p-3">
              <p className="text-gray-600">Digital Collected</p>
              <p className="text-lg font-bold">
                {formatInrFromPaise(reportDigitalTotal)}
              </p>
            </div>
          </div>

          <div className="mb-4 text-sm">
            <strong>Cancelled Bills:</strong> {cancelledReportSales.length}
            <span className="ml-4">
              <strong>Total Records:</strong> {reportData.sales.length}
            </span>
          </div>

          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-y-2 border-black">
                <th className="text-left py-2 pr-2">Invoice</th>
                <th className="text-left py-2 pr-2">Date / Time</th>
                <th className="text-left py-2 pr-2">Customer</th>
                <th className="text-left py-2 pr-2">Payment</th>
                <th className="text-left py-2 pr-2">Status</th>
                <th className="text-right py-2">Total</th>
              </tr>
            </thead>

            <tbody>
              {reportData.sales.map((sale) => (
                <tr key={sale.id} className="border-b border-gray-300">
                  <td className="py-2 pr-2 font-mono">
                    {sale.invoiceNumber}
                  </td>
                  <td className="py-2 pr-2">
                    {formatSaleDateTime(sale.createdAt)}
                  </td>
                  <td className="py-2 pr-2">
                    {sale.customerName || 'Walk-in'}
                  </td>
                  <td className="py-2 pr-2">
                    {getPaymentDisplay(sale)}
                  </td>
                  <td className="py-2 pr-2">{sale.status}</td>
                  <td className="py-2 text-right">
                    {formatInrFromPaise(sale.grandTotalPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <p className="mt-6 text-xs text-center text-gray-600">
            End of Sales Report
          </p>
        </div>
      )}
    </>
  );
};
