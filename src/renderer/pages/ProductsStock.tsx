import React, { useEffect, useRef, useState } from 'react';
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

  const searchRequestRef = useRef(0);

  // Edit Product modal
  const [editTarget, setEditTarget] = useState<Product | null>(null);
  const [editSku, setEditSku] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editShortCode, setEditShortCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editUnit, setEditUnit] = useState('PCS');
  const [editGstRate, setEditGstRate] = useState('5');
  const [editTaxInclusive, setEditTaxInclusive] = useState(true);
  const [editHsnCode, setEditHsnCode] = useState('1905');
  const [editReorderLevel, setEditReorderLevel] = useState('10');
  const [savingEdit, setSavingEdit] = useState(false);

  const [editBatches, setEditBatches] = useState<
    Array<{
      id: number;
      batchCode: string;
      mrp: string;
      purchaseRate: string;
      sellingPrice: string;
      expiryDate: string;
    }>
  >([]);

  const [newEditBatches, setNewEditBatches] = useState<
    Array<{
      batchCode: string;
      mrp: string;
      purchaseRate: string;
      sellingPrice: string;
      openingQty: string;
      expiryDate: string;
    }>
  >([]);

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
    const requestId = ++searchRequestRef.current;

    try {
      const data = unwrap(await api.products.list(q));

      if (requestId === searchRequestRef.current) {
        setProducts(data.filter((p) => p.isActive));
        setErrMsg(null);
      }
    } catch (e) {
      if (requestId === searchRequestRef.current) {
        setErrMsg((e as Error).message);
      }
    }
  };

  // Debounced product search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      load(search.trim() || undefined);
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

    // Warn about products with the same normalized name and unit.
  // This is a warning only; the user can still continue.
  const confirmDuplicateProduct = async (
    productName: string,
    productUnit: string,
    excludeProductId?: number
  ): Promise<boolean> => {
    const allProducts = unwrap(await api.products.list());

    const normalize = (value: string) =>
      value.trim().replace(/\s+/g, ' ').toLowerCase();

    const duplicate = allProducts.find(
      (p) =>
        p.id !== excludeProductId &&
        normalize(p.name) === normalize(productName) &&
        normalize(p.unit) === normalize(productUnit)
    );

    if (!duplicate) return true;

    return window.confirm(
      `A product with the same name and unit already exists:\n\n` +
      `Product: ${duplicate.name}\n` +
      `Unit: ${duplicate.unit}\n` +
      `SKU: ${duplicate.sku || 'N/A'}\n\n` +
      `Do you still want to create/update this product?`
    );
  };

  // Create Product
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setMsg(null);

        try {
      const canContinue = await confirmDuplicateProduct(name, unit);

      if (!canContinue) return;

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

      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  // Activate or deactivate a product without deleting its history
  const handleToggleActive = async (p: Product) => {
    const nextActive = !p.isActive;
    const action = nextActive ? 'activate' : 'deactivate';

    if (!window.confirm(`Are you sure you want to ${action} "${p.name}"?`)) {
      return;
    }

    setErrMsg(null);
    setMsg(null);

    try {
      unwrap(await api.products.toggleActive(p.id, nextActive));

      setMsg(
        `${p.name} ${nextActive ? 'activated' : 'deactivated'} successfully.`
      );

      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  // Open Edit Product modal
  const openEditModal = (p: Product) => {
    setEditTarget(p);
    setEditSku(p.sku || '');
    setEditBarcode(p.barcode || '');
    setEditShortCode(p.shortCode || '');
    setEditName(p.name);
    setEditCategory(p.category);
    setEditUnit(p.unit);
    setEditGstRate(String(p.gstRatePercent));
    setEditTaxInclusive(p.taxInclusive);
    setEditHsnCode(p.hsnCode);
    setEditReorderLevel(String(p.reorderLevel));

    setEditBatches(
      p.batches.map((b) => ({
        id: b.id,
        batchCode: b.batchCode,
        mrp: (b.mrpPaise / 100).toFixed(2),
        purchaseRate: (b.purchaseRatePaise / 100).toFixed(2),
        sellingPrice: (b.sellingPricePaise / 100).toFixed(2),
        expiryDate: b.expiryDate || '',
      }))
    );

    setNewEditBatches([]);
  };

  // Save product edits and create additional batches
  const handleEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!editTarget || savingEdit) return;

    setSavingEdit(true);
    setErrMsg(null);
    setMsg(null);

        try {
      const canContinue = await confirmDuplicateProduct(
        editName,
        editUnit,
        editTarget.id
      );

      if (!canContinue) return;

      // Validate existing batch pricing
      const batchUpdates = editBatches.map((batch) => {
        const mrp = Number(batch.mrp);
        const purchaseRate = Number(batch.purchaseRate);
        const sellingPrice = Number(batch.sellingPrice);

        if (
          !batch.batchCode.trim() ||
          !Number.isFinite(mrp) || mrp < 0 ||
          !Number.isFinite(purchaseRate) || purchaseRate < 0 ||
          !Number.isFinite(sellingPrice) || sellingPrice < 0
        ) {
          throw new Error(
            `Invalid pricing details for batch ${batch.batchCode}.`
          );
        }

        const originalBatch = editTarget.batches.find(
          (b) => b.id === batch.id
        );

        if (!originalBatch) {
          throw new Error('Batch not found. Please reopen Edit Product.');
        }

        return {
          id: batch.id,
          batchCode: batch.batchCode.trim(),
          mrpPaise: Math.round(mrp * 100),
          purchaseRatePaise: Math.round(purchaseRate * 100),
          sellingPricePaise: Math.round(sellingPrice * 100),
          expiryDate: batch.expiryDate || null,
          isActive: originalBatch.isActive,
        };
      });

      // Validate all new batches before saving
      const batchesToCreate = newEditBatches.map((batch, index) => {
        const mrp = Number(batch.mrp);
        const purchaseRate = Number(batch.purchaseRate);
        const sellingPrice = Number(batch.sellingPrice);
        const openingQty = Number(batch.openingQty);

        if (
          batch.mrp.trim() === '' ||
          batch.purchaseRate.trim() === '' ||
          batch.sellingPrice.trim() === '' ||
          batch.openingQty.trim() === '' ||
          !Number.isFinite(mrp) || mrp < 0 ||
          !Number.isFinite(purchaseRate) || purchaseRate < 0 ||
          !Number.isFinite(sellingPrice) || sellingPrice < 0 ||
          !Number.isFinite(openingQty) || openingQty < 0
        ) {
          throw new Error(`Invalid details for new batch ${index + 1}.`);
        }

        return {
          batchCode: batch.batchCode.trim(),
          mrpPaise: Math.round(mrp * 100),
          purchaseRatePaise: Math.round(purchaseRate * 100),
          sellingPricePaise: Math.round(sellingPrice * 100),
          openingQty,
          expiryDate: batch.expiryDate || null,
        };
      });
      console.log('EDIT PRODUCT DEBUG', {
  id: editTarget.id,
  sku: editSku,
  barcode: editBarcode,
  shortCode: editShortCode,
  batchUpdates,
  newBatches: batchesToCreate,
});
      // Save product details and existing batch price updates
      unwrap(
        await api.products.save({
          id: editTarget.id,
          sku: editSku,
          barcode: editBarcode || null,
          shortCode: editShortCode || null,
          name: editName,
          category: editCategory,
          unit: editUnit,
          gstRatePercent: Number(editGstRate),
          taxInclusive: editTaxInclusive,
          hsnCode: editHsnCode,
          reorderLevel: Number(editReorderLevel),
          batchUpdates,
          newBatches: batchesToCreate,
        })
      );

      // Create new batches with their own opening stock
      

      const addedCount = batchesToCreate.length;

      setEditTarget(null);
      setNewEditBatches([]);

      setMsg(
        addedCount > 0
          ? `${editName} updated and ${addedCount} new batch(es) added.`
          : `${editName} updated successfully.`
      );

      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  // Delete product
  const handleDeleteProduct = async (p: Product) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${p.name}"?\n\nProducts with sales, purchase or stock history will be archived to preserve records.`
    );

    if (!confirmed) return;

    setErrMsg(null);
    setMsg(null);

    try {
      const result = unwrap(await api.products.delete(p.id));

      setMsg(
        result.archived
          ? `${p.name} deleted from active inventory. Historical records preserved.`
          : `${p.name} permanently deleted.`
      );

      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  // Open Stock Adjustment modal
  const openAdjustModal = (p: Product) => {
    setAdjustTarget(p);
    setAdjBatchId(p.batches[0]?.id || 0);
    setAdjDelta('-1');
    setAdjReason('DAMAGE');
    setAdjNotes('');
  };

  // Save Stock Adjustment
  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!adjustTarget || !adjBatchId) return;

    setErrMsg(null);
    setMsg(null);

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

      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  return (
    <div className="p-5 space-y-4 bg-slate-50 min-h-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Products, Multi-MRP Batches &amp; Stock
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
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

      {/* Product Inventory Table */}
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
              <tr
                key={p.id}
                className={`hover:bg-slate-50/70 ${
                  !p.isActive ? 'bg-slate-50/60' : ''
                }`}
              >
                <td className="py-3 px-4">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-semibold ${
                        p.isActive ? 'text-slate-900' : 'text-slate-400'
                      }`}
                    >
                      {p.name}
                    </span>

                    {!p.isActive && (
                      <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-semibold">
                        INACTIVE
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500">
                    {p.category} • HSN {p.hsnCode}
                  </div>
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
                    <div
                      key={b.id}
                      className="inline-flex items-center gap-1.5 mr-2 px-2 py-0.5 rounded bg-slate-100 text-[11px]"
                    >
                      <Layers className="w-3 h-3 text-emerald-700" />
                      <span className="font-mono font-semibold">
                        {b.batchCode}
                      </span>
                      <span>MRP {formatInrFromPaise(b.mrpPaise)}</span>
                      <span>→ Sell {formatInrFromPaise(b.sellingPricePaise)}</span>
                      <span className="font-bold">({b.stockQty})</span>
                    </div>
                  ))}
                </td>

                <td className="py-3 px-3 text-right font-bold text-slate-900">
                  {p.totalStock} {p.unit}
                </td>

                <td className="py-3 px-4">
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      disabled={!p.isActive}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 text-xs font-medium text-slate-700 disabled:opacity-40"
                    >
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteProduct(p)}
                      className="px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-xs font-medium"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}

            {products.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500">
                  No products found.
                </td>
              </tr>
            )}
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
              <label className="block font-medium mb-1">SKU (Optional)</label>
              <input
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Auto-generated if empty"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Barcode</label>
              <input
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Short Code</label>
              <input
                value={shortCode}
                onChange={(e) => setShortCode(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Product Name *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Category *</label>
              <input
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block font-medium mb-1">Unit</label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                {['PCS', 'PKT', 'PCH', 'BAG', 'BOX', 'BTL', 'KG', 'GM', 'L', 'ML'].map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium mb-1">GST %</label>
              <select
                value={gstRate}
                onChange={(e) => setGstRate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                {[0, 5, 12, 18, 28, 40].map((r) => (
                  <option key={r} value={r}>{r}%</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium mb-1">HSN</label>
              <input
                value={hsnCode}
                onChange={(e) => setHsnCode(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Reorder Level</label>
              <input
                type="number"
                value={reorderLevel}
                onChange={(e) => setReorderLevel(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 font-semibold text-slate-800">
            Initial Batch &amp; Pricing (₹)
          </div>

          <div className="grid grid-cols-5 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Batch</label>
              <input
                value={batchCode}
                onChange={(e) => setBatchCode(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">MRP ₹</label>
              <input
                type="number"
                step="0.01"
                value={mrpRupees}
                onChange={(e) => setMrpRupees(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Pur Rate ₹</label>
              <input
                type="number"
                step="0.01"
                value={purRupees}
                onChange={(e) => setPurRupees(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Sell ₹</label>
              <input
                type="number"
                step="0.01"
                value={sellRupees}
                onChange={(e) => setSellRupees(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Open Qty</label>
              <input
                type="number"
                step="0.01"
                value={openingQty}
                onChange={(e) => setOpeningQty(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          {purRupees !== '' &&
            sellRupees !== '' &&
            Number.isFinite(Number(purRupees)) &&
            Number.isFinite(Number(sellRupees)) &&
            Number(purRupees) > Number(sellRupees) && (
              <p className="text-xs text-amber-700">
                Warning: Purchase rate is higher than selling price.
                You may incur a loss.
              </p>
            )}

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={taxInclusive}
                onChange={(e) => setTaxInclusive(e.target.checked)}
              />
              <span>Prices are Tax-Inclusive</span>
            </label>

            <div className="flex items-center gap-2">
              <label className="text-slate-600">Expiry:</label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="px-2 py-1 rounded border border-slate-300"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setShowAddProduct(false)}
              className="px-4 py-2 rounded-lg border border-slate-300"
            >
              Cancel
            </button>

            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              Save Product
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Product Modal */}
      <Modal
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        title="Edit Product"
      >
        <form onSubmit={handleEditProduct} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Product Name</label>
            <input
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">SKU</label>
              <input
                value={editSku}
                onChange={(e) => setEditSku(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">Barcode</label>
              <input
                value={editBarcode}
                onChange={(e) => setEditBarcode(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Short Code</label>
              <input
                value={editShortCode}
                onChange={(e) => setEditShortCode(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">Category</label>
              <input
                required
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Unit</label>
              <input
                required
                value={editUnit}
                onChange={(e) => setEditUnit(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">GST Rate (%)</label>
              <select
                value={editGstRate}
                onChange={(e) => setEditGstRate(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              >
                {[0, 5, 12, 18, 28, 40].map((rate) => (
                  <option key={rate} value={rate}>{rate}%</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">HSN Code</label>
              <input
                value={editHsnCode}
                onChange={(e) => setEditHsnCode(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">Reorder Level</label>
              <input
                type="number"
                min="0"
                value={editReorderLevel}
                onChange={(e) => setEditReorderLevel(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>

          {/* Batch Pricing */}
          <div className="border rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-sm">Batch Pricing</h3>

              <button
                type="button"
                onClick={() =>
                  setNewEditBatches((prev) => [
                    ...prev,
                    {
                      batchCode: '',
                      mrp: '',
                      purchaseRate: '',
                      sellingPrice: '',
                      openingQty: '0',
                      expiryDate: '',
                    },
                  ])
                }
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                <Plus className="inline w-3 h-3 mr-1" />
                Add Another Batch
              </button>
            </div>

            {/* Existing batches */}
            {editBatches.length === 0 ? (
              <p className="text-sm text-gray-500">
                No batches available for this product.
              </p>
            ) : (
              editBatches.map((batch) => (
                <div key={batch.id} className="border rounded-lg p-3 space-y-2">
                  <p className="font-medium text-sm">{batch.batchCode}</p>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-xs">MRP (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={batch.mrp}
                        onChange={(e) =>
                          setEditBatches((prev) =>
                            prev.map((b) =>
                              b.id === batch.id
                                ? { ...b, mrp: e.target.value }
                                : b
                            )
                          )
                        }
                        className="w-full border rounded px-2 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label className="text-xs">Purchase (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={batch.purchaseRate}
                        onChange={(e) =>
                          setEditBatches((prev) =>
                            prev.map((b) =>
                              b.id === batch.id
                                ? { ...b, purchaseRate: e.target.value }
                                : b
                            )
                          )
                        }
                        className="w-full border rounded px-2 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label className="text-xs">Selling (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={batch.sellingPrice}
                        onChange={(e) =>
                          setEditBatches((prev) =>
                            prev.map((b) =>
                              b.id === batch.id
                                ? { ...b, sellingPrice: e.target.value }
                                : b
                            )
                          )
                        }
                        className="w-full border rounded px-2 py-2 text-sm"
                      />
                    </div>
                  </div>

                  {Number(batch.purchaseRate) > Number(batch.sellingPrice) &&
                    Number.isFinite(Number(batch.purchaseRate)) &&
                    Number.isFinite(Number(batch.sellingPrice)) && (
                      <p className="text-sm text-amber-600">
                        Warning: Purchase rate is higher than selling price. You may incur a loss.
                      </p>
                    )}
                </div>
              ))
            )}

            {/* New batches */}
            {newEditBatches.map((batch, index) => (
              <div
                key={`new-batch-${index}`}
                className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <p className="font-medium text-sm">
                    New Batch {index + 1}
                  </p>

                  <button
                    type="button"
                    onClick={() =>
                      setNewEditBatches((prev) =>
                        prev.filter((_, i) => i !== index)
                      )
                    }
                    className="text-xs text-red-600 hover:text-red-700"
                  >
                    Remove
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-xs">Batch Code (blank = auto)</label>
                    <input
                      value={batch.batchCode}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, batchCode: e.target.value }
                              : b
                          )
                        )
                      }
                      placeholder="Auto: B-01"
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs">MRP (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={batch.mrp}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, mrp: e.target.value }
                              : b
                          )
                        )
                      }
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs">Purchase Rate (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={batch.purchaseRate}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, purchaseRate: e.target.value }
                              : b
                          )
                        )
                      }
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs">Selling Price (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={batch.sellingPrice}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, sellingPrice: e.target.value }
                              : b
                          )
                        )
                      }
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs">Opening Stock</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={batch.openingQty}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, openingQty: e.target.value }
                              : b
                          )
                        )
                      }
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs">Expiry Date</label>
                    <input
                      type="date"
                      value={batch.expiryDate}
                      onChange={(e) =>
                        setNewEditBatches((prev) =>
                          prev.map((b, i) =>
                            i === index
                              ? { ...b, expiryDate: e.target.value }
                              : b
                          )
                        )
                      }
                      className="w-full border rounded px-2 py-2 text-sm"
                    />
                  </div>
                </div>

                {batch.purchaseRate !== '' &&
                  batch.sellingPrice !== '' &&
                  Number(batch.purchaseRate) > Number(batch.sellingPrice) && (
                    <p className="text-xs text-amber-700">
                      Warning: Purchase rate is higher than selling price. You may incur a loss.
                    </p>
                  )}
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={editTaxInclusive}
              onChange={(e) => setEditTaxInclusive(e.target.checked)}
            />
            Selling price is inclusive of GST
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setEditTarget(null);
                setNewEditBatches([]);
              }}
              className="px-4 py-2 rounded-lg border"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={savingEdit}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50"
            >
              {savingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};