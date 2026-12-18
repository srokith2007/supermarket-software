
import React, { useEffect, useState } from 'react';
import {
  IndianRupee,
  FileCheck2,
  AlertTriangle,
  Clock,
  Smartphone,
  Banknote,
} from 'lucide-react';
import { api, unwrap } from '../api';
import { formatInrFromPaise } from '../../../electron/services/money';
import type { DashboardSummary } from '@shared/types';

export const Dashboard: React.FC = () => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let timer: number | undefined;

    const refreshDashboard = async () => {
      if (!active || inFlight || document.visibilityState !== 'visible') {
        return;
      }

      inFlight = true;

      try {
        const data = unwrap(await api.dashboard.summary());

        if (active) {
          setSummary(data);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError((err as Error).message);
        }
      } finally {
        inFlight = false;
      }
    };

    const startPolling = () => {
      if (!active) return;

      if (timer !== undefined) {
        window.clearInterval(timer);
      }

      void refreshDashboard();

      timer = window.setInterval(() => {
        void refreshDashboard();
      }, 30000);
    };

    const stopPolling = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === 'visible') {
      startPolling();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <div className="p-5 space-y-5 bg-slate-50 min-h-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Counter Overview
          </h1>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {!summary && !error && (
        <div className="text-xs text-slate-500 py-6">
          Loading dashboard...
        </div>
      )}

      {summary && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 tabular-nums">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Today's Net Sales</span>
                <IndianRupee className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">
                {formatInrFromPaise(summary.todaySalesPaise)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {summary.todayBillsCount} completed • {summary.cancelledBillsCount} cancelled
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Cash Collected</span>
                <Banknote className="w-4 h-4 text-slate-700" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">
                {formatInrFromPaise(summary.cashCollectedPaise)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Cash payments received
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Digital Collected</span>
                <Smartphone className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-2">
                {formatInrFromPaise(summary.digitalCollectedPaise)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                UPI {formatInrFromPaise(summary.upiCollectedPaise)} · Credit {formatInrFromPaise(summary.creditCardCollectedPaise)} · Debit {formatInrFromPaise(summary.debitCardCollectedPaise)}
                {summary.otherDigitalCollectedPaise > 0 &&
                  ` · Other ${formatInrFromPaise(summary.otherDigitalCollectedPaise)}`}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Stock &amp; Expiry Watch</span>
                <FileCheck2 className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-2">
                {summary.lowStockProducts.length} / {summary.nearExpiryBatches.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Low-stock items / 30-day expiry batches
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-3">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Low Stock Alerts
              </div>

              {summary.lowStockProducts.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  All active products are above reorder threshold.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs tabular-nums">
                  {summary.lowStockProducts.map((item) => (
                    <div key={item.productId} className="py-2 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-900">{item.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 ml-2">
                          {item.sku}
                        </span>
                      </div>
                      <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                        {item.totalStock} / {item.reorderLevel} {item.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-3">
                <Clock className="w-4 h-4 text-red-600" />
                Near-Expiry Batches (≤ 30 Days)
              </div>

              {summary.nearExpiryBatches.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No batches expiring within 30 days.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs tabular-nums">
                  {summary.nearExpiryBatches.map((b) => (
                    <div key={b.batchId} className="py-2 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-900">{b.productName}</span>
                        <span className="text-[10px] font-mono text-slate-500 ml-2">
                          ({b.batchCode} • Exp {b.expiryDate})
                        </span>
                      </div>
                      <span className="font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                        {b.daysLeft}d left ({b.stockQty})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              Recent Invoices
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Mode</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {summary.recentBills.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 pr-3 font-mono font-semibold">
                        {b.invoiceNumber}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {b.customerName || 'Walk-in'}
                      </td>
                      <td className="py-2 pr-3">{b.paymentMode}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            b.status === 'COMPLETED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                      <td className="py-2 text-right font-bold">
                        {formatInrFromPaise(b.grandTotalPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
