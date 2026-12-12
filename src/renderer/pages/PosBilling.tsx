import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Banknote,
  Smartphone,
  Split,
  Receipt,
  Layers,
  CheckCircle2,
} from 'lucide-react';
import { api, unwrap } from '../api';
import { MultiMrpModal } from '../components/MultiMrpModal';
import { UpiPanel } from '../components/UpiPanel';
import { Receipt80mm } from '../components/Receipt80mm';
import { PrintActions } from '../components/PrintActions';
import { Modal } from '../components/Modal';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type {
  CartLineInput,
  PaymentMode,
  Product,
  ProductBatch,
  SalePreview,
  SaleRecord,
  StoreSettings,
} from '@shared/types';

interface CartEntry extends CartLineInput {
  key: string;
  productName: string;
  sku: string;
  unit: string;
  batchCode: string;
  mrpPaise: number;
  sellingPricePaise: number;
  stockQty: number;
  gstRatePercent: number;
}

interface PosBillingProps {
  settings: StoreSettings;
}

export const PosBilling: React.FC<PosBillingProps> = ({ settings }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [preview, setPreview] = useState<SalePreview | null>(null);
  const [billDiscountRupees, setBillDiscountRupees] = useState<string>('0');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [cashRupees, setCashRupees] = useState<string>('0');
  const [upiRupees, setUpiRupees] = useState<string>('0');
  const [upiTxnRef, setUpiTxnRef] = useState<string>('');
  const [upiStatus, setUpiStatus] = useState<'PENDING' | 'PAID' | 'FAILED'>('PENDING');

  const [mrpModalProduct, setMrpModalProduct] = useState<Product | null>(null);
  const [completedSale, setCompletedSale] = useState<SaleRecord | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const loadProducts = async (q?: string) => {
    try {
      const list = unwrap(await api.products.list(q));
      setProducts(list.filter((p) => p.isActive));
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  useEffect(() => {
    loadProducts();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F9' && cart.length > 0) {
        e.preventDefault();
        handleCheckout();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    for (const p of products) set.add(p.category);
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const catMatch = selectedCategory === 'ALL' || p.category === selectedCategory;
      if (!catMatch) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.shortCode && p.shortCode.toLowerCase().includes(q))
      );
    });
  }, [products, searchQuery, selectedCategory]);

  const addBatchToCart = (product: Product, batch: ProductBatch) => {
    setErrorBanner(null);
    if (batch.stockQty <= 0) {
      setErrorBanner(`Batch ${batch.batchCode} of ${product.name} is out of stock.`);
      return;
    }
    const key = `${product.id}-${batch.id}`;
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        const nextQty = Math.min(batch.stockQty, existing.qty + 1);
        return prev.map((c) => (c.key === key ? { ...c, qty: nextQty } : c));
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          batchId: batch.id,
          productName: product.name,
          sku: product.sku,
          unit: product.unit,
          batchCode: batch.batchCode,
          mrpPaise: batch.mrpPaise,
          sellingPricePaise: batch.sellingPricePaise,
          stockQty: batch.stockQty,
          gstRatePercent: product.gstRatePercent,
          qty: 1,
          discountPaise: 0,
        },
      ];
    });
  };

  const handleProductClick = (product: Product) => {
    const activeBatches = product.batches.filter((b) => b.isActive && b.stockQty > 0);
    if (activeBatches.length > 1) {
      setMrpModalProduct(product);
      return;
    }
    const chosen = activeBatches[0] || product.batches[0];
    if (!chosen) {
      setErrorBanner(`No batch configured for ${product.name}.`);
      return;
    }
    addBatchToCart(product, chosen);
  };

  const handleScanEnter = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const code = searchQuery.trim();
    if (!code) return;
    try {
      const matches = unwrap(await api.products.lookup(code));
      if (matches.length === 1) {
        handleProductClick(matches[0]);
        setSearchQuery('');
      } else if (matches.length > 1) {
        setMrpModalProduct(matches[0]);
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  useEffect(() => {
    let active = true;
    const runPreview = async () => {
      if (cart.length === 0) {
        setPreview(null);
        return;
      }
      try {
        const billDiscPaise = Math.max(0, rupeesToPaise(Number(billDiscountRupees) || 0));
        const res = unwrap(
          await api.sales.preview({
            items: cart.map((c) => ({
              productId: c.productId,
              batchId: c.batchId,
              qty: c.qty,
              discountPaise: c.discountPaise || 0,
            })),
            billDiscountPaise: billDiscPaise,
            customerStateCode: settings.stateCode,
          })
        );
        if (active) {
          setPreview(res);
          if (paymentMode === 'CASH') {
            setCashRupees((res.grandTotalPaise / 100).toFixed(2));
            setUpiRupees('0.00');
          } else if (paymentMode === 'UPI') {
            setUpiRupees((res.grandTotalPaise / 100).toFixed(2));
            setCashRupees('0.00');
          }
        }
      } catch (err) {
        if (active) setErrorBanner((err as Error).message);
      }
    };
    runPreview();
    return () => {
      active = false;
    };
  }, [cart, billDiscountRupees, paymentMode, settings.stateCode]);

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.key !== key) return c;
          const next = Math.round((c.qty + delta) * 1000) / 1000;
          if (next <= 0) return null;
          return { ...c, qty: Math.min(c.stockQty, next) };
        })
        .filter(Boolean) as CartEntry[]
    );
  };

  const removeCartItem = (key: string) => {
    setCart((prev) => prev.filter((c) => c.key !== key));
  };

  const handleCheckout = async () => {
    if (!preview || cart.length === 0) return;
    setSubmitting(true);
    setErrorBanner(null);
    setStatusBanner(null);

    try {
      const billDiscPaise = Math.max(0, rupeesToPaise(Number(billDiscountRupees) || 0));
      let cashPaise = Math.max(0, rupeesToPaise(Number(cashRupees) || 0));
      let upiPaise = Math.max(0, rupeesToPaise(Number(upiRupees) || 0));

      if (paymentMode === 'CASH' && cashPaise < preview.grandTotalPaise) {
        cashPaise = preview.grandTotalPaise;
      }
      if (paymentMode === 'UPI') {
        upiPaise = preview.grandTotalPaise;
        cashPaise = 0;
      }

      const sale = unwrap(
        await api.sales.create({
          customerName: customerName.trim() || null,
          customerPhone: customerPhone.trim() || null,
          customerStateCode: settings.stateCode,
          items: cart.map((c) => ({
            productId: c.productId,
            batchId: c.batchId,
            qty: c.qty,
            discountPaise: c.discountPaise || 0,
          })),
          billDiscountPaise: billDiscPaise,
          paymentMode,
          cashAmountPaise: cashPaise,
          upiAmountPaise: upiPaise,
          upiTxnRef: upiTxnRef.trim() || null,
          upiStatus: upiPaise > 0 ? upiStatus : 'NONE',
        })
      );

      setCompletedSale(sale);
      setCart([]);
      setBillDiscountRupees('0');
      setCustomerName('');
      setCustomerPhone('');
      setUpiTxnRef('');
      setUpiStatus('PENDING');
      await loadProducts(searchQuery || undefined);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const grandTotalPaise = preview?.grandTotalPaise ?? 0;
  const cashPaiseNum = Math.max(0, rupeesToPaise(Number(cashRupees) || 0));
  const upiPaiseNum = Math.max(0, rupeesToPaise(Number(upiRupees) || 0));
  const changeDuePaise =
    paymentMode === 'CASH' ? Math.max(0, cashPaiseNum - grandTotalPaise) : 0;

  return (
    <div className="h-full grid grid-cols-12 gap-4 p-4 bg-slate-50">
      {/* Left 7 cols: Product Catalog & Scanner */}
      <div className="col-span-7 flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleScanEnter}
                placeholder="Scan barcode, enter short code, or search item name... (F2)"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
              />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                  selectedCategory === cat
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat === 'ALL' ? 'All Items' : cat}
              </button>
            ))}
          </div>
        </div>

        {errorBanner && (
          <div className="mx-3.5 mt-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between">
            <span>{errorBanner}</span>
            <button onClick={() => setErrorBanner(null)} className="font-semibold ml-2">
              Dismiss
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3.5 grid grid-cols-2 xl:grid-cols-3 gap-2.5 content-start">
          {filteredProducts.map((p) => {
            const multiBatchCount = p.batches.filter((b) => b.isActive && b.stockQty > 0).length;
            const outOfStock = p.totalStock <= 0;
            return (
              <button
                key={p.id}
                type="button"
                disabled={outOfStock}
                onClick={() => handleProductClick(p)}
                className="text-left p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:shadow-sm disabled:opacity-45 disabled:hover:border-slate-200 bg-white transition-all flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="text-[10px] font-mono text-slate-400">
                      {p.shortCode ? `#${p.shortCode}` : p.sku}
                    </span>
                    {multiBatchCount > 1 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        <Layers className="w-2.5 h-2.5" /> {multiBatchCount} MRPs
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-900 line-clamp-2 mt-0.5">
                    {p.name}
                  </div>
                </div>

                <div className="flex items-end justify-between pt-1 border-t border-slate-50 tabular-nums">
                  <div>
                    <div className="text-sm font-bold text-emerald-700">
                      {formatInrFromPaise(p.defaultPricePaise)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      MRP {formatInrFromPaise(p.defaultMrpPaise)}
                    </div>
                  </div>
                  <div
                    className={`text-[11px] font-semibold ${
                      p.totalStock <= p.reorderLevel ? 'text-amber-700' : 'text-slate-600'
                    }`}
                  >
                    {p.totalStock} {p.unit}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right 5 cols: Active Bill Cart & Payment */}
      <div className="col-span-5 flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">Counter Bill</h2>
            <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
              {cart.length}
            </span>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => setCart([])}
              className="text-xs font-medium text-red-600 hover:text-red-700"
            >
              Clear All
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-3">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 py-12">
              <Receipt className="w-9 h-9 mb-2 opacity-40" />
              <p className="text-xs font-medium">Tap an item or scan barcode to start billing</p>
            </div>
          ) : (
            cart.map((item) => (
              <div key={item.key} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {item.productName}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Batch <span className="font-mono">{item.batchCode}</span> •{' '}
                    {formatInrFromPaise(item.sellingPricePaise)}/{item.unit}
                  </div>
                </div>

                <div className="flex items-center gap-1 tabular-nums">
                  <button
                    type="button"
                    onClick={() => updateCartQty(item.key, -1)}
                    className="w-6 h-6 rounded border border-slate-300 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-9 text-center text-xs font-bold">{item.qty}</span>
                  <button
                    type="button"
                    onClick={() => updateCartQty(item.key, 1)}
                    className="w-6 h-6 rounded border border-slate-300 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                <div className="w-20 text-right text-xs font-bold text-slate-900 tabular-nums">
                  {formatInrFromPaise(item.qty * item.sellingPricePaise)}
                </div>

                <button
                  type="button"
                  onClick={() => removeCartItem(item.key)}
                  className="p-1 text-slate-400 hover:text-red-600"
                  aria-label="Remove item"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Totals & Settlement */}
        <div className="p-3.5 border-t border-slate-200 bg-slate-50/50 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-xs">
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer (optional)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
            />
            <input
              type="text"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Mobile (optional)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
            />
            <div className="flex items-center rounded-lg border border-slate-300 bg-white px-2">
              <span className="text-[11px] text-slate-500 mr-1">Disc ₹</span>
              <input
                type="number"
                min="0"
                step="1"
                value={billDiscountRupees}
                onChange={(e) => setBillDiscountRupees(e.target.value)}
                className="w-full py-1.5 text-xs font-mono text-right focus:outline-none tabular-nums"
              />
            </div>
          </div>

          {/* Payment Mode Selector */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { mode: 'CASH', label: 'Cash', icon: Banknote },
                { mode: 'UPI', label: 'UPI QR', icon: Smartphone },
                { mode: 'SPLIT', label: 'Cash + UPI', icon: Split },
              ] as const
            ).map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPaymentMode(mode)}
                className={`py-2 px-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                  paymentMode === mode
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          {paymentMode === 'CASH' && (
            <div className="flex items-center justify-between gap-3 bg-white p-2.5 rounded-lg border border-slate-200 text-xs tabular-nums">
              <label className="font-medium text-slate-700">Cash Tendered (₹)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={cashRupees}
                onChange={(e) => setCashRupees(e.target.value)}
                className="w-28 px-2 py-1 rounded border border-slate-300 text-right font-mono font-semibold"
              />
              <div className="text-right">
                <div className="text-[10px] text-slate-500">Change Due</div>
                <div className="font-bold text-emerald-700">{formatInrFromPaise(changeDuePaise)}</div>
              </div>
            </div>
          )}

          {paymentMode === 'SPLIT' && (
            <div className="grid grid-cols-2 gap-2 bg-white p-2.5 rounded-lg border border-slate-200 text-xs tabular-nums">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Cash Portion (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={cashRupees}
                  onChange={(e) => setCashRupees(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-slate-300 text-right font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">UPI Portion (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={upiRupees}
                  onChange={(e) => setUpiRupees(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-slate-300 text-right font-mono"
                />
              </div>
            </div>
          )}

          {(paymentMode === 'UPI' || (paymentMode === 'SPLIT' && upiPaiseNum > 0)) && (
            <UpiPanel
              amountPaise={paymentMode === 'UPI' ? grandTotalPaise : upiPaiseNum}
              note={`${settings.storeName} Bill`}
              upiId={settings.upiId}
              upiTxnRef={upiTxnRef}
              onChangeTxnRef={setUpiTxnRef}
              upiStatus={upiStatus}
              onChangeUpiStatus={setUpiStatus}
            />
          )}

          <div className="space-y-1 text-xs tabular-nums pt-1">
            <div className="flex justify-between text-slate-500">
              <span>Taxable + GST (CGST+SGST)</span>
              <span>
                {formatInrFromPaise(preview?.taxablePaise ?? 0)} +{' '}
                {formatInrFromPaise((preview?.cgstPaise ?? 0) + (preview?.sgstPaise ?? 0) + (preview?.igstPaise ?? 0))}
              </span>
            </div>
            {(preview?.totalDiscountPaise ?? 0) > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Total Discount</span>
                <span>-{formatInrFromPaise(preview?.totalDiscountPaise ?? 0)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between pt-1.5 border-t border-slate-200">
              <span className="text-sm font-bold text-slate-900">Grand Total</span>
              <span className="text-xl font-extrabold text-emerald-700">
                {formatInrFromPaise(grandTotalPaise)}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || cart.length === 0}
            onClick={handleCheckout}
            className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-sm font-bold shadow-sm transition-colors flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? 'Generating Bill...' : `Complete & Print Bill (F9)`}
          </button>
        </div>
      </div>

      <MultiMrpModal
        product={mrpModalProduct}
        onClose={() => setMrpModalProduct(null)}
        onSelectBatch={addBatchToCart}
      />

      <Modal
        open={Boolean(completedSale)}
        title={`Invoice ${completedSale?.invoiceNumber ?? ''} Created`}
        subtitle="Receipt ready for 80mm thermal printer or PDF export"
        onClose={() => {
          setCompletedSale(null);
          setStatusBanner(null);
        }}
        maxWidthClass="max-w-md"
      >
        {completedSale && (
          <div className="space-y-4">
            <Receipt80mm sale={completedSale} settings={settings} />
            <PrintActions saleId={completedSale.id} onResultMessage={(m) => setStatusBanner(m)} />
            {statusBanner && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {statusBanner}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
