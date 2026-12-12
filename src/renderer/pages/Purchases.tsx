import React, { useEffect, useState } from 'react';
import { Truck, Plus } from 'lucide-react';
import { api, unwrap } from '../api';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type { Product, PurchaseRecord, Supplier } from '@shared/types';

export const Purchases: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);

  const [supplierId, setSupplierId] = useState<number>(0);
  const [invoiceDate, setInvoiceDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [productId, setProductId] = useState<number>(0);
  const [batchCode, setBatchCode] = useState('B-NEW');
  const [mrpRupees, setMrpRupees] = useState('120');
  const [purRateRupees, setPurRateRupees] = useState('95');
  const [sellRupees, setSellRupees] = useState('112');
  const [billedQty, setBilledQty] = useState('10');
  const [freeQty, setFreeQty] = useState('1');
  const [gstRate, setGstRate] = useState('5');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [sups, prods, purs] = await Promise.all([
        api.suppliers.list(),
        api.products.list(),
        api.purchases.list(30),
      ]);
      const sList = unwrap(sups);
      const pList = unwrap(prods);
      const purList = unwrap(purs);
      setSuppliers(sList);
      setProducts(pList);
      setPurchases(purList);
      if (sList[0] && !supplierId) setSupplierId(sList[0].id);
      if (pList[0] && !productId) setProductId(pList[0].id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const created = unwrap(
        await api.purchases.create({
          supplierId,
          invoiceDate,
          lines: [
            {
              productId,
              batchCode,
              mrpPaise: rupeesToPaise(Number(mrpRupees) || 0),
              purchaseRatePaise: rupeesToPaise(Number(purRateRupees) || 0),
              sellingPricePaise: rupeesToPaise(Number(sellRupees) || 0),
              billedQty: Number(billedQty) || 0,
              freeQty: Number(freeQty) || 0,
              gstRatePercent: Number(gstRate) || 0,
              taxInclusive: true,
            },
          ],
        })
      );
      setMessage(`Recorded purchase ${created.purchaseNumber} (${formatInrFromPaise(created.totalPaise)}). Stock updated.`);
      await loadAll();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="p-5 space-y-5 bg-slate-50 min-h-full">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Supplier Purchases &amp; Inward Stock</h1>
        <p className="text-xs text-slate-500">
          Record supplier bills with billed + free quantity stock increments and batch MRP updates
        </p>
      </div>

      {message && (
        <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      <form onSubmit={handleRecordPurchase} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
          <Truck className="w-4 h-4 text-emerald-700" /> New Purchase Entry
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block font-medium mb-1">Supplier</label>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Invoice Date</label>
            <input
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block font-medium mb-1">Product</label>
            <select
              value={productId}
              onChange={(e) => setProductId(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 tabular-nums">
          <div>
            <label className="block font-medium mb-1">Batch Code</label>
            <input value={batchCode} onChange={(e) => setBatchCode(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono" />
          </div>
          <div>
            <label className="block font-medium mb-1">Billed Qty</label>
            <input type="number" step="0.01" value={billedQty} onChange={(e) => setBilledQty(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-medium mb-1">Free Qty</label>
            <input type="number" step="0.01" value={freeQty} onChange={(e) => setFreeQty(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-medium mb-1">Pur Rate ₹</label>
            <input type="number" step="0.01" value={purRateRupees} onChange={(e) => setPurRateRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-medium mb-1">MRP ₹</label>
            <input type="number" step="0.01" value={mrpRupees} onChange={(e) => setMrpRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-medium mb-1">Sell Price ₹</label>
            <input type="number" step="0.01" value={sellRupees} onChange={(e) => setSellRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-medium mb-1">GST %</label>
            <select value={gstRate} onChange={(e) => setGstRate(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white">
              {[0, 5, 12, 18, 28].map((r) => (
                <option key={r} value={r}>{r}%</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
          >
            <Plus className="w-4 h-4" /> Save Purchase Bill
          </button>
        </div>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 mb-3">Recent Purchase Invoices</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Purchase #</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Supplier</th>
                <th className="py-2 pr-3 text-right">Taxable</th>
                <th className="py-2 pr-3 text-right">GST</th>
                <th className="py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-mono font-semibold">{p.purchaseNumber}</td>
                  <td className="py-2 pr-3">{p.invoiceDate}</td>
                  <td className="py-2 pr-3">{p.supplierName}</td>
                  <td className="py-2 pr-3 text-right">{formatInrFromPaise(p.subtotalPaise)}</td>
                  <td className="py-2 pr-3 text-right">
                    {formatInrFromPaise(p.cgstPaise + p.sgstPaise + p.igstPaise)}
                  </td>
                  <td className="py-2 text-right font-bold">{formatInrFromPaise(p.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
