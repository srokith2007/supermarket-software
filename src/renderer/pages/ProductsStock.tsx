import React, { useEffect, useState } from 'react';
import { Plus, SlidersHorizontal, Layers } from 'lucide-react';
import { api, unwrap } from '../api';
import { Modal } from '../components/Modal';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type { Product, StockReason } from '@shared/types';

export const ProductsStock: React.FC = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Add Product modal
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Staples & Grains');
  const [unit, setUnit] = useState('PCS');
  const [gstRate, setGstRate] = useState('5');
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [hsnCode, setHsnCode] = useState('1905');
  const [reorderLevel, setReorderLevel] = useState('10');
  const [batchCode, setBatchCode] = useState('B-01');
  const [mrpRupees, setMrpRupees] = useState('100');
  const [purRupees, setPurRupees] = useState('80');
  const [sellRupees, setSellRupees] = useState('95');
  const [openingQty, setOpeningQty] = useState('20');
  const [expiryDate, setExpiryDate] = useState('');

  // Stock Adjust modal
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjBatchId, setAdjBatchId] = useState<number>(0);
  const [adjDelta, setAdjDelta] = useState<string>('-1');
  const [adjReason, setAdjReason] = useState<StockReason>('DAMAGE');
  const [adjNotes, setAdjNotes] = useState('');

  const load = async (q?: string) => {
    try {
      const data = unwrap(await api.products.list(q));
      setProducts(data);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    try {
      unwrap(
        await api.products.save({
          sku,
          barcode: barcode || null,
          shortCode: shortCode || null,
          name,
          category,
          unit,
          gstRatePercent: Number(gstRate),
          taxInclusive,
          hsnCode,
          reorderLevel: Number(reorderLevel),
          openingBatch: {
            batchCode: batchCode || 'B-01',
            mrpPaise: rupeesToPaise(Number(mrpRupees) || 0),
            purchaseRatePaise: rupeesToPaise(Number(purRupees) || 0),
            sellingPricePaise: rupeesToPaise(Number(sellRupees) || 0),
            openingQty: Number(openingQty) || 0,
            expiryDate: expiryDate || null,
          },
        })
      );
      setShowAddProduct(false);
      setSku('');
      setBarcode('');
      setShortCode('');
      setName('');
      setMsg('Product & opening batch saved.');
      await load(search || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  const openAdjustModal = (p: Product) => {
    setAdjustTarget(p);
    setAdjBatchId(p.batches[0]?.id || 0);
    setAdjDelta('-1');
    setAdjReason('DAMAGE');
    setAdjNotes('');
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || !adjBatchId) return;
    setErrMsg(null);
    try {
      unwrap(
        await api.stock.adjust({
          productId: adjustTarget.id,
          batchId: adjBatchId,
          deltaQty: Number(adjDelta),
          reason: adjReason,
          notes: adjNotes || null,
        })
      );
      setAdjustTarget(null);
      setMsg('Stock adjustment recorded.');
      await load(search || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  return (
    <div className="p-5 space-y-4 bg-slate-50 min-h-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Products, Multi-MRP Batches &amp; Stock</h1>
          <p className="text-xs text-slate-500">
            Manage barcodes, short codes, GST slabs, batch-level MRPs, and stock adjustments
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              load(e.target.value);
            }}
            placeholder="Search SKU, barcode, item..."
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white w-60 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
          <button
            type="button"
            onClick={() => setShowAddProduct(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> New Product
          </button>
        </div>
      </div>

      {msg && (
        <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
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
              <th className="py-2.5 px-4">Product</th>
              <th className="py-2.5 px-3">Codes</th>
              <th className="py-2.5 px-3">GST</th>
              <th className="py-2.5 px-3">Batches &amp; MRP</th>
              <th className="py-2.5 px-3 text-right">Total Stock</th>
              <th className="py-2.5 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {products.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4">
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{p.category} • HSN {p.hsnCode}</div>
                </td>
                <td className="py-3 px-3 font-mono text-[11px] text-slate-600">
                  <div>SKU: {p.sku}</div>
                  {p.barcode && <div>BC: {p.barcode}</div>}
                  {p.shortCode && <div>Key: #{p.shortCode}</div>}
                </td>
                <td className="py-3 px-3">
                  <span className="font-semibold">{p.gstRatePercent}%</span>
                  <div className="text-[10px] text-slate-500">
                    {p.taxInclusive ? 'Inclusive' : 'Exclusive'}
                  </div>
                </td>
                <td className="py-3 px-3 space-y-1">
                  {p.batches.map((b) => (
                    <div key={b.id} className="inline-flex items-center gap-1.5 mr-2 px-2 py-0.5 rounded bg-slate-100 text-[11px]">
                      <Layers className="w-3 h-3 text-emerald-700" />
                      <span className="font-mono font-semibold">{b.batchCode}</span>
                      <span>MRP {formatInrFromPaise(b.mrpPaise)}</span>
                      <span>→ Sell {formatInrFromPaise(b.sellingPricePaise)}</span>
                      <span className="font-bold">({b.stockQty})</span>
                    </div>
                  ))}
                </td>
                <td className="py-3 px-3 text-right font-bold text-slate-900">
                  {p.totalStock} {p.unit}
                </td>
                <td className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => openAdjustModal(p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 text-xs font-medium text-slate-700"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Adjust
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Product Modal */}
      <Modal
        open={showAddProduct}
        title="Add Product & Opening Batch"
        onClose={() => setShowAddProduct(false)}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreateProduct} className="space-y-3 text-xs">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">SKU *</label>
              <input required value={sku} onChange={(e) => setSku(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Barcode</label>
              <input value={barcode} onChange={(e) => setBarcode(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Short Code</label>
              <input value={shortCode} onChange={(e) => setShortCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Product Name *</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Category *</label>
              <input required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block font-medium mb-1">Unit</label>
              <select value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
                {['PCS', 'PKT', 'PCH', 'BAG', 'BOX', 'BTL', 'KG', 'GM', 'L', 'ML'].map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">GST %</label>
              <select value={gstRate} onChange={(e) => setGstRate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
                {[0, 5, 12, 18, 28].map((r) => (
                  <option key={r} value={r}>{r}%</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">HSN</label>
              <input value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Reorder Level</label>
              <input type="number" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 font-semibold text-slate-800">
            Initial Batch &amp; Pricing (₹)
          </div>

          <div className="grid grid-cols-5 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Batch</label>
              <input value={batchCode} onChange={(e) => setBatchCode(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">MRP ₹</label>
              <input type="number" step="0.01" value={mrpRupees} onChange={(e) => setMrpRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Pur Rate ₹</label>
              <input type="number" step="0.01" value={purRupees} onChange={(e) => setPurRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Sell ₹</label>
              <input type="number" step="0.01" value={sellRupees} onChange={(e) => setSellRupees(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">Open Qty</label>
              <input type="number" step="0.01" value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={taxInclusive} onChange={(e) => setTaxInclusive(e.target.checked)} />
              <span>Prices are Tax-Inclusive</span>
            </label>
            <div className="flex items-center gap-2">
              <label className="text-slate-600">Expiry:</label>
              <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="px-2 py-1 rounded border border-slate-300" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button type="button" onClick={() => setShowAddProduct(false)} className="px-4 py-2 rounded-lg border border-slate-300">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">
              Save Product
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        title={`Adjust Stock — ${adjustTarget?.name ?? ''}`}
        onClose={() => setAdjustTarget(null)}
        maxWidthClass="max-w-md"
      >
        {adjustTarget && (
          <form onSubmit={handleSaveAdjustment} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Batch</label>
              <select
                value={adjBatchId}
                onChange={(e) => setAdjBatchId(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
              >
                {adjustTarget.batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batchCode} (Current: {b.stockQty})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Delta Qty (+/-)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjDelta}
                  onChange={(e) => setAdjDelta(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Reason</label>
                <select
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as StockReason)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {(['DAMAGE', 'EXPIRED', 'RETURN', 'ADJUSTMENT'] as StockReason[]).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Notes</label>
              <input
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Optional audit note"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAdjustTarget(null)} className="px-4 py-2 rounded-lg border border-slate-300">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold">
                Apply Adjustment
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
