
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Banknote,
  Smartphone,
  Receipt,
  Layers,
  CheckCircle2,
} from 'lucide-react';
import { api, unwrap } from '../api';
import { MultiMrpModal } from '../components/MultiMrpModal';
import { WeightEntryModal } from '../components/WeightEntryModal';
import { Receipt80mm } from '../components/Receipt80mm';
import { PrintActions } from '../components/PrintActions';
import { Modal } from '../components/Modal';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type {
  CartLineInput,
  DigitalPaymentMethod,
  PaymentMode,
  Product,
  ProductBatch,
  SalePreview,
  SaleRecord,
  StoreSettings,
  HeldBillRecord,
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
  isActive?: boolean;
  onAddUnknownBarcode?: (barcode: string) => void;
}

export const PosBilling: React.FC<PosBillingProps> = ({
  settings,
  isActive = true,
  onAddUnknownBarcode,
}) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [preview, setPreview] = useState<SalePreview | null>(null);
  const [billDiscountRupees, setBillDiscountRupees] = useState('0');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [digitalPaymentMethod, setDigitalPaymentMethod] =
    useState<DigitalPaymentMethod>('UPI');
  const [cashRupees, setCashRupees] = useState('0');
  const [digitalRupees, setDigitalRupees] = useState('0');
  const [digitalConfirmed, setDigitalConfirmed] = useState(false);

  const [mrpModalProduct, setMrpModalProduct] = useState<Product | null>(null);
  const [weightModalSelection, setWeightModalSelection] = useState<{
    product: Product;
    batch: Product['batches'][number];
  } | null>(null);
  const [completedSale, setCompletedSale] = useState<SaleRecord | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [heldBills, setHeldBills] = useState<HeldBillRecord[]>([]);
  const [loadingHeldBills, setLoadingHeldBills] = useState(false);
  const [resumingHeldBill, setResumingHeldBill] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const scanInProgressRef = useRef(false);
  const cartLengthRef = useRef(cart.length);
  const handleCheckoutRef = useRef<() => void>(() => {});
  const previewRequestRef = useRef(0);
  const productSearchRequestRef = useRef(0);
  const previousProductSearchRef = useRef('');
  const previousPreviewInputRef = useRef<string | null>(null);
  const previousGrandTotalRef = useRef<number | null>(null);
  const cashReceivedInputRef = useRef<HTMLInputElement>(null);
  const cashRupeesRef = useRef(cashRupees);

  cashRupeesRef.current = cashRupees;
  cartLengthRef.current = cart.length;

  const loadProducts = async (q?: string, requestId?: number) => {
    const activeRequestId = requestId ?? ++productSearchRequestRef.current;
    try {
      const list = unwrap(await api.products.list(q, true));
      if (activeRequestId === productSearchRequestRef.current) {
        setProducts(list.filter((p) => p.isActive));
      }
    } catch (err) {
      if (activeRequestId === productSearchRequestRef.current) {
        setErrorBanner((err as Error).message);
      }
    }
  };

  const loadHeldBills = async () => {
    setLoadingHeldBills(true);
    try {
      const list = unwrap(await api.heldBills.list());
      setHeldBills(list);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setLoadingHeldBills(false);
    }
  };

  const billDiscountPercent = Math.min(
    100,
    Math.max(0, Number(billDiscountRupees) || 0)
  );

  const billDiscountBasePaise = cart.reduce((total, item) => {
    const grossPaise = Math.round(item.qty * item.sellingPricePaise);
    const cappedItemDisc = Math.min(item.discountPaise || 0, grossPaise);
    return total + Math.max(0, grossPaise - cappedItemDisc);
  }, 0);

  const billDiscPaise = Math.round(
    (billDiscountBasePaise * billDiscountPercent) / 100
  );

  const handleHoldBill = async () => {
    if (cart.length === 0) {
      setErrorBanner('Add products before holding a bill.');
      return;
    }

    try {
      const saved = unwrap(
        await api.heldBills.save({
          items: cart.map((item) => ({
            productId: item.productId,
            batchId: item.batchId,
            qty: item.qty,
            discountPaise: item.discountPaise,
          })),
          billDiscountPaise: billDiscPaise,
          billDiscountPercent,
          customerName,
          customerPhone,
          paymentMode,
          cashAmountPaise: rupeesToPaise(Number(cashRupees) || 0),
          digitalAmountPaise: rupeesToPaise(Number(digitalRupees) || 0),
          digitalConfirmed,
          digitalPaymentMethod,
        })
      );

      setHeldBills((prev) => [saved, ...prev]);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setPaymentMode('CASH');
      setDigitalPaymentMethod('UPI');
      setCashRupees('0');
      setDigitalRupees('0');
      setBillDiscountRupees('0');
      setDigitalConfirmed(false);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleResumeBill = async (heldBill: HeldBillRecord) => {
    if (resumingHeldBill) return;

    let savedCurrentBill: HeldBillRecord | null = null;

    if (cart.length > 0) {
      const confirmed = window.confirm(
        'Current bill will be held and the selected bill will be resumed. Continue?'
      );
      if (!confirmed) return;
    }

    setResumingHeldBill(true);
    setErrorBanner(null);

    try {
      if (cart.length > 0) {
        savedCurrentBill = unwrap(
          await api.heldBills.save({
            items: cart.map((item) => ({
              productId: item.productId,
              batchId: item.batchId,
              qty: item.qty,
              discountPaise: item.discountPaise,
            })),
            billDiscountPaise: billDiscPaise,
            billDiscountPercent,
            customerName,
            customerPhone,
            paymentMode,
            cashAmountPaise: rupeesToPaise(Number(cashRupees) || 0),
            digitalAmountPaise: rupeesToPaise(Number(digitalRupees) || 0),
            digitalConfirmed,
            digitalPaymentMethod,
          })
        );
      }

      const restoredCart: CartEntry[] = [];

      for (const savedItem of heldBill.items) {
        const product = products.find((p) => p.id === savedItem.productId);
        const batch = product?.batches.find((b) => b.id === savedItem.batchId);

        if (!product || !batch || !batch.isActive || batch.stockQty < savedItem.qty) {
          throw new Error(
            `Product or stock unavailable for product ID ${savedItem.productId}.`
          );
        }

        restoredCart.push({
          key: `${product.id}-${batch.id}`,
          productId: product.id,
          batchId: batch.id,
          productName: product.name,
          sku: product.sku ?? '',
          unit: product.unit,
          batchCode: batch.batchCode,
          mrpPaise: batch.mrpPaise,
          sellingPricePaise: batch.sellingPricePaise,
          stockQty: batch.stockQty,
          gstRatePercent: product.gstRatePercent,
          qty: savedItem.qty,
          discountPaise: savedItem.discountPaise,
        });
      }

      unwrap(await api.heldBills.delete(heldBill.id));

      setHeldBills((prev) => {
        const remaining = prev.filter((bill) => bill.id !== heldBill.id);
        return savedCurrentBill
          ? [savedCurrentBill, ...remaining]
          : remaining;
      });

      setCart(restoredCart);
      setBillDiscountRupees(String(heldBill.billDiscountPercent));
      setCustomerName(heldBill.customerName);
      setCustomerPhone(heldBill.customerPhone);
      setPaymentMode(heldBill.paymentMode);
      setCashRupees((heldBill.cashAmountPaise / 100).toFixed(2));
      setDigitalRupees(((heldBill.digitalAmountPaise ?? 0) / 100).toFixed(2));
      setDigitalConfirmed(false);
      setDigitalPaymentMethod(heldBill.digitalPaymentMethod ?? 'UPI');
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setResumingHeldBill(false);
    }
  };

  const handleDeleteHeldBill = async (id: number) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete Held Bill #${id}?`
    );
    if (!confirmed) return;

    try {
      unwrap(await api.heldBills.delete(id));
      setHeldBills((prev) => prev.filter((bill) => bill.id !== id));
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    for (const p of products) set.add(p.category);
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return products.filter((p) => {
      const catMatch =
        selectedCategory === 'ALL' || p.category === selectedCategory;
      if (!catMatch) return false;
      if (!q) return true;

      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? '').toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.shortCode ?? '').toLowerCase().includes(q) ||
        (p.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, selectedCategory]);

  const addBatchToCart = (
    product: Product,
    batch: ProductBatch,
    quantity: number = 1
  ) => {
    setErrorBanner(null);

    if (!batch.isActive || batch.stockQty <= 0) {
      setErrorBanner(
        `Batch ${batch.batchCode} of ${product.name} is out of stock.`
      );
      return;
    }

    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > batch.stockQty
    ) {
      setErrorBanner(`Invalid quantity for ${product.name}.`);
      return;
    }

    const key = `${product.id}-${batch.id}`;

    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);

      if (existing) {
        const newQty = Math.round((existing.qty + quantity) * 1000) / 1000;

        if (newQty > batch.stockQty) {
          setErrorBanner(
            `Maximum available stock reached for ${product.name}.`
          );
          return prev;
        }

        return prev.map((c) =>
          c.key === key ? { ...c, qty: newQty } : c
        );
      }

      return [
        ...prev,
        {
          key,
          productId: product.id,
          batchId: batch.id,
          productName: product.name,
          sku: product.sku ?? '',
          unit: product.unit,
          batchCode: batch.batchCode,
          mrpPaise: batch.mrpPaise,
          sellingPricePaise: batch.sellingPricePaise,
          stockQty: batch.stockQty,
          gstRatePercent: product.gstRatePercent,
          qty: Math.round(quantity * 1000) / 1000,
          discountPaise: 0,
        },
      ];
    });
  };

  const handleProductClick = (product: Product) => {
    setErrorBanner(null);

    const activeBatches = product.batches.filter(
      (b) => b.isActive && b.stockQty > 0
    );

    if (activeBatches.length > 1) {
      setMrpModalProduct(product);
      return;
    }

    const chosen = activeBatches[0];

    if (!chosen) {
      setErrorBanner(`No active stock available for ${product.name}.`);
      return;
    }

    if (product.unit.toUpperCase() === 'KG') {
      setWeightModalSelection({ product, batch: chosen });
      return;
    }

    addBatchToCart(product, { ...chosen, id: 0, batchCode: 'FIFO' });
  };

  const handleScanCode = async (code: string) => {
    if (!code || scanInProgressRef.current) return;

    scanInProgressRef.current = true;
    setErrorBanner(null);
    setUnknownBarcode(null);

    try {
      const matches = unwrap(await api.products.lookup(code));

      if (matches.length === 0) {
        setUnknownBarcode(code);
        setErrorBanner(`Product Not Found: ${code}`);
        return;
      }

      if (matches.length === 1) {
        handleProductClick(matches[0]);
        return;
      }

      const exactMatches = matches.filter(
        (p) =>
          (p.barcode ?? '').trim().toLowerCase() === code.toLowerCase() ||
          (p.shortCode ?? '').trim().toLowerCase() === code.toLowerCase() ||
          (p.sku ?? '').trim().toLowerCase() === code.toLowerCase()
      );

      if (exactMatches.length === 1) {
        handleProductClick(exactMatches[0]);
      } else {
        setErrorBanner(
          `Multiple products matched "${code}". Please select the correct product from the product list.`
        );
      }
    } catch (err) {
      setUnknownBarcode(null);
      setErrorBanner((err as Error).message);
    } finally {
      setSearchQuery('');
      scanInProgressRef.current = false;
    }
  };

  useEffect(() => {
    void loadProducts();
    void loadHeldBills();
  }, []);

  useEffect(() => {
    const query = searchQuery.trim();
    if (!query && !previousProductSearchRef.current) return;

    previousProductSearchRef.current = query;
    const requestId = ++productSearchRequestRef.current;
    if (!query) {
      void loadProducts(undefined, requestId);
      return;
    }

    const timer = window.setTimeout(() => {
      void loadProducts(query, requestId);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [role="textbox"]'
        )
      );
      const modalOpen = Boolean(document.querySelector('[role="dialog"]'));

      if (modalOpen || isEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;

      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (
        e.key === 'F9' &&
        !e.repeat &&
        cartLengthRef.current > 0
      ) {
        e.preventDefault();
        handleCheckoutRef.current();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    let buffer = '';
    let firstKeyTime = 0;
    let lastKeyTime = 0;
    let scanTarget: EventTarget | null = null;
    let cashValueBeforeScan = '';

    const handleGlobalScan = (e: KeyboardEvent) => {
      if (e.target === searchInputRef.current) return;

      if (e.ctrlKey || e.altKey || e.metaKey) {
        buffer = '';
        scanTarget = null;
        return;
      }

      const now = Date.now();

      if (e.key === 'Enter') {
        const duration = now - firstKeyTime;
        const isScannerInput =
          buffer.length >= 4 &&
          duration <= 1000 &&
          now - lastKeyTime < 150;

        if (isScannerInput) {
          e.preventDefault();
          e.stopPropagation();

          if (scanTarget === cashReceivedInputRef.current) {
            setCashRupees(cashValueBeforeScan);
          }

          void handleScanCode(buffer);
        }

        buffer = '';
        firstKeyTime = 0;
        lastKeyTime = 0;
        scanTarget = null;
        return;
      }

      if (e.key.length !== 1) {
        buffer = '';
        scanTarget = null;
        return;
      }

      if (!buffer || now - lastKeyTime > 100) {
        buffer = e.key;
        firstKeyTime = now;
        scanTarget = e.target;
        cashValueBeforeScan = cashRupeesRef.current;
      } else {
        buffer += e.key;
      }

      lastKeyTime = now;
    };

    window.addEventListener('keydown', handleGlobalScan, true);
    return () => window.removeEventListener('keydown', handleGlobalScan, true);
  }, [isActive]);

  useEffect(() => {
    let active = true;
    const requestId = ++previewRequestRef.current;

    const runPreview = async () => {
      if (cart.length === 0) {
        previewRequestRef.current++;
        setPreview(null);
        setCashRupees('0');
        setDigitalRupees('0');
        setBillDiscountRupees('0');
        setDigitalConfirmed(false);
        previousPreviewInputRef.current = null;
        previousGrandTotalRef.current = null;
        return;
      }

      try {
        const inputKey = JSON.stringify({
          items: cart.map((c) => ({
            productId: c.productId,
            batchId: c.batchId,
            qty: c.qty,
            discountPaise: c.discountPaise || 0,
          })),
          billDiscountPaise: billDiscPaise,
          customerStateCode: settings.stateCode,
        });

        if (previousPreviewInputRef.current === inputKey) return;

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

        if (!active || requestId !== previewRequestRef.current) return;

        const previousInput = previousPreviewInputRef.current;
        const billChanged =
          previousInput !== null && previousInput !== inputKey;

        setPreview(res);

        if (billChanged) setDigitalConfirmed(false);

        previousPreviewInputRef.current = inputKey;
        previousGrandTotalRef.current = res.grandTotalPaise;
      } catch (err) {
        if (active && requestId === previewRequestRef.current) {
          setErrorBanner((err as Error).message);
        }
      }
    };

    const timer = window.setTimeout(() => void runPreview(), 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [cart, billDiscountRupees, settings.stateCode]);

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
    if (!preview || cart.length === 0 || submitting) return;

    if (
      (paymentMode === 'DIGITAL' || paymentMode === 'SPLIT') &&
      !digitalConfirmed
    ) {
      setErrorBanner(
        'Please confirm that the UPI or card payment has been received.'
      );
      return;
    }

    setSubmitting(true);
    setErrorBanner(null);
    setStatusBanner(null);

    try {
      const totalPaise = preview.grandTotalPaise;
      let cashPaise = 0;
      let digitalPaise = 0;

      if (paymentMode === 'CASH') {
        cashPaise = Math.max(
          totalPaise,
          rupeesToPaise(Number(cashRupees) || 0)
        );
      } else if (paymentMode === 'DIGITAL') {
        digitalPaise = totalPaise;
      } else if (paymentMode === 'SPLIT') {
        cashPaise = rupeesToPaise(Number(cashRupees) || 0);
        digitalPaise = rupeesToPaise(Number(digitalRupees) || 0);

        if (cashPaise <= 0 || digitalPaise <= 0) {
          setErrorBanner(
            'Cash and digital amounts must both be greater than zero.'
          );
          return;
        }

        if (cashPaise + digitalPaise !== totalPaise) {
          setErrorBanner(
            'Cash and digital amounts must exactly equal the bill total.'
          );
          return;
        }
      }

      const sale = unwrap(
        await api.sales.create({
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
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
          digitalAmountPaise: digitalPaise,
          digitalConfirmed:
            paymentMode === 'DIGITAL' || paymentMode === 'SPLIT'
              ? digitalConfirmed
              : false,
          digitalPaymentMethod:
            paymentMode === 'DIGITAL' || paymentMode === 'SPLIT'
              ? digitalPaymentMethod
              : undefined,
        })
      );

      setCompletedSale(sale);
      setCart([]);
      setBillDiscountRupees('0');
      setCustomerName('');
      setCustomerPhone('');
      setCashRupees('0');
      setDigitalRupees('0');
      setDigitalConfirmed(false);

      await loadProducts(searchQuery || undefined);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  handleCheckoutRef.current = handleCheckout;

  const grandTotalPaise = preview?.grandTotalPaise ?? 0;

  const cashPaiseNum = Math.max(
    0,
    rupeesToPaise(Number(cashRupees) || 0)
  );

  const remainingSplitPaise = Math.max(
    0,
    grandTotalPaise - cashPaiseNum
  );

  const changeDuePaise =
    paymentMode === 'CASH'
      ? Math.max(0, cashPaiseNum - grandTotalPaise)
      : 0;

  return (
    <div className="h-full grid grid-cols-12 gap-4 p-4 bg-slate-50">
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
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleScanCode(e.currentTarget.value.trim());
                  }
                }}
                autoComplete="off"
                autoFocus
                placeholder="Scan barcode, enter short code, or search item name..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
              />
            </div>

            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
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
                onClick={() => {
                  setSelectedCategory(cat);
                  searchInputRef.current?.focus();
                }}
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
            <div className="flex items-center gap-3 ml-2 shrink-0">
              {unknownBarcode && onAddUnknownBarcode && (
                <button
                  type="button"
                  onClick={() => {
                    const barcode = unknownBarcode;
                    setUnknownBarcode(null);
                    setErrorBanner(null);
                    onAddUnknownBarcode(barcode);
                  }}
                  className="font-semibold underline"
                >
                  Add Product
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUnknownBarcode(null);
                  setErrorBanner(null);
                  searchInputRef.current?.focus();
                }}
                className="font-semibold"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3.5 grid grid-cols-2 xl:grid-cols-3 gap-2.5 content-start">
          {filteredProducts.map((p) => {
            const multiBatchCount = p.batches.filter(
              (b) => b.isActive && b.stockQty > 0
            ).length;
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
                      {p.shortCode ? `#${p.shortCode}` : p.sku ?? ''}
                    </span>
                    {multiBatchCount > 1 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        <Layers className="w-2.5 h-2.5" /> {multiBatchCount} MRPs
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-bold text-slate-900 line-clamp-2 mt-0.5">
                    {p.name}
                  </div>

                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-sm font-bold text-emerald-700">
                      {formatInrFromPaise(p.defaultPricePaise)}
                    </span>
                    <span className="text-[10px] font-normal text-slate-400">
                      MRP {formatInrFromPaise(p.defaultMrpPaise)}
                    </span>
                  </div>

                  <div
                    className={`text-[10px] font-normal mt-0.5 ${
                      p.totalStock <= p.reorderLevel
                        ? 'text-amber-700'
                        : 'text-slate-500'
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

      <div className="col-span-5 flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">Counter Bill</h2>
            <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
              {cart.length}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {cart.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleHoldBill()}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  Hold Bill
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setCashRupees('0');
                    setDigitalRupees('0');
                    setBillDiscountRupees('0');
                    setDigitalConfirmed(false);
                    setErrorBanner(null);
                  }}
                  className="text-xs font-medium text-red-600 hover:text-red-700"
                >
                  Clear All
                </button>
              </>
            )}
          </div>
        </div>

        {heldBills.length > 0 && (
          <div className="px-3 py-2 border-b border-slate-200 bg-blue-50/50">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold text-slate-800">
                Held Bills ({heldBills.length})
              </h3>
              {loadingHeldBills && (
                <span className="text-[10px] text-slate-500">Loading...</span>
              )}
            </div>

            <div className="space-y-2 max-h-36 overflow-y-auto">
              {heldBills.map((bill) => (
                <div
                  key={bill.id}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 bg-white"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800">
                      Bill #{bill.id}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {bill.customerName || 'Walk-in Customer'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={resumingHeldBill || loadingHeldBills}
                      onClick={() => handleResumeBill(bill)}
                      className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-[10px] font-semibold hover:bg-blue-700 disabled:opacity-40"
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteHeldBill(bill.id)}
                      className="px-2 py-1.5 rounded-md border border-red-200 text-red-600 text-[10px] font-semibold hover:bg-red-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 px-3">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 py-12">
              <Receipt className="w-9 h-9 mb-2 opacity-40" />
              <p className="text-xs font-medium">
                Tap an item or scan barcode to start billing
              </p>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={item.key}
                className="py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {item.productName}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Batch <span className="font-mono">{item.batchCode}</span> •{' '}
                    {formatInrFromPaise(item.sellingPricePaise)}/{item.unit}
                  </div>
                </div>

                <div className="flex items-center gap-1 tabular-nums">
                  <button
                    type="button"
                    onClick={() =>
                      updateCartQty(
                        item.key,
                        item.unit.toUpperCase() === 'KG' ? -0.001 : -1
                      )
                    }
                    className="w-6 h-6 rounded border border-slate-300 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-9 text-center text-xs font-bold">
                    {item.unit.toUpperCase() === 'KG'
                      ? item.qty.toFixed(3)
                      : item.qty}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCartQty(
                        item.key,
                        item.unit.toUpperCase() === 'KG' ? 0.001 : 1
                      )
                    }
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

        <div className="shrink-0 max-h-[70%] overflow-y-auto p-3 border-t border-slate-200 bg-slate-50 space-y-2">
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
              <span className="text-[11px] text-slate-500 mr-1">Disc %</span>
              <input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={billDiscountRupees}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === '') {
                    setBillDiscountRupees('');
                    return;
                  }
                  const percentage = Number(value);
                  if (
                    Number.isFinite(percentage) &&
                    percentage >= 0 &&
                    percentage <= 100
                  ) {
                    setBillDiscountRupees(value);
                  }
                }}
                className="w-full py-1.5 text-xs font-mono text-right focus:outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { mode: 'CASH', label: 'Cash', icon: Banknote },
                { mode: 'DIGITAL', label: 'Digital', icon: Smartphone },
                { mode: 'SPLIT', label: 'Split', icon: Receipt },
              ] as const
            ).map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setPaymentMode(mode);
                  setDigitalConfirmed(false);
                  setErrorBanner(null);
                }}
                className={`py-2.5 px-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                  paymentMode === mode
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4" /> {label}
              </button>
            ))}
          </div>

          {paymentMode === 'CASH' && (
            <div className="flex items-center justify-between gap-3 bg-white p-2.5 rounded-lg border border-slate-200 text-xs tabular-nums">
              <label className="font-medium text-slate-700">
                Cash Received (₹)
              </label>
              <input
                ref={cashReceivedInputRef}
                type="number"
                min="0"
                step="0.01"
                value={cashRupees}
                onChange={(e) => setCashRupees(e.target.value)}
                className="w-28 px-2 py-1 rounded border border-slate-300 text-right font-mono font-semibold"
              />
              <div className="text-right">
                <div className="text-[10px] text-slate-500">Change Due</div>
                <div className="font-bold text-emerald-700">
                  {formatInrFromPaise(changeDuePaise)}
                </div>
              </div>
            </div>
          )}

          {paymentMode === 'SPLIT' && (
            <div className="bg-white p-3 rounded-lg border border-slate-200 space-y-2">
              <label className="text-sm font-semibold text-slate-700">
                Cash Portion (₹)
              </label>
              <input
                type="number"
                min="0"
                max={grandTotalPaise / 100}
                step="0.01"
                value={cashRupees}
                onChange={(e) => {
                  const value = e.target.value;

                  if (value === '') {
                    setCashRupees('');
                  } else {
                    const amountPaise = rupeesToPaise(Number(value) || 0);
                    if (amountPaise <= grandTotalPaise) {
                      setCashRupees(value);
                    }
                  }

                  setErrorBanner(null);
                }}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-lg font-semibold"
                placeholder="Enter cash amount"
              />
              <p className="text-xs text-slate-500">
                Enter the amount the customer will pay in cash.
              </p>
            </div>
          )}

          {(paymentMode === 'DIGITAL' || paymentMode === 'SPLIT') && (
            <div className="bg-white p-3 rounded-lg border border-slate-200 space-y-3">
              {paymentMode === 'SPLIT' && (
                <div className="mb-3 space-y-2">
                  <label className="text-sm font-semibold text-slate-700">
                    Digital Portion (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={remainingSplitPaise / 100}
                    step="0.01"
                    value={digitalRupees}
                    onChange={(e) => {
                      const value = e.target.value;

                      if (value === '') {
                        setDigitalRupees('');
                      } else {
                        const amountPaise = rupeesToPaise(Number(value) || 0);
                        if (amountPaise <= remainingSplitPaise) {
                          setDigitalRupees(value);
                        }
                      }

                      setDigitalConfirmed(false);
                      setErrorBanner(null);
                    }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-lg font-semibold"
                    placeholder="Enter digital amount"
                  />
                  <p className="text-xs text-slate-500">
                    Enter the amount to be paid using the selected digital method.
                  </p>
                  <p className="text-xs font-semibold text-slate-700">
                    Remaining amount: {formatInrFromPaise(remainingSplitPaise)}
                  </p>
                </div>
              )}

              <div className="text-xs font-semibold text-slate-700">
                Select Digital Payment Method
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { method: 'UPI', label: 'UPI' },
                    { method: 'CREDIT_CARD', label: 'Credit Card' },
                    { method: 'DEBIT_CARD', label: 'Debit Card' },
                  ] as const
                ).map(({ method, label }) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => {
                      setDigitalPaymentMethod(method);
                      setDigitalConfirmed(false);
                      setErrorBanner(null);
                    }}
                    className={`py-2 px-1 rounded-lg text-xs font-semibold border transition-colors ${
                      digitalPaymentMethod === method
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="text-xs text-slate-600">
                {paymentMode === 'SPLIT'
                  ? 'Collect the digital portion entered above using the selected payment method.'
                  : 'Collect the exact bill amount using the selected payment method.'}
              </div>

              <label className="flex items-start gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={digitalConfirmed}
                  onChange={(e) => {
                    setDigitalConfirmed(e.target.checked);
                    setErrorBanner(null);
                  }}
                  className="mt-0.5"
                />
                I confirm that the customer's{' '}
                {digitalPaymentMethod === 'UPI'
                  ? 'UPI'
                  : digitalPaymentMethod === 'CREDIT_CARD'
                    ? 'credit card'
                    : 'debit card'}{' '}
                payment was received successfully.
              </label>
            </div>
          )}

          <div className="space-y-1 text-xs tabular-nums pt-1">
            <div className="flex justify-between text-slate-500">
              <span>Taxable + GST (CGST+SGST)</span>
              <span>
                {formatInrFromPaise(preview?.taxablePaise ?? 0)} +{' '}
                {formatInrFromPaise(
                  (preview?.cgstPaise ?? 0) +
                    (preview?.sgstPaise ?? 0) +
                    (preview?.igstPaise ?? 0)
                )}
              </span>
            </div>

            {(preview?.totalDiscountPaise ?? 0) > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Total Discount</span>
                <span>
                  -{formatInrFromPaise(preview?.totalDiscountPaise ?? 0)}
                </span>
              </div>
            )}

            <div className="flex items-baseline justify-between pt-1.5 border-t border-slate-200">
              <span className="text-sm font-bold text-slate-900">
                Grand Total
              </span>
              <span className="text-xl font-extrabold text-emerald-700">
                {formatInrFromPaise(grandTotalPaise)}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || cart.length === 0}
            onClick={handleCheckout}
            className="sticky bottom-0 z-10 w-full shrink-0 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-sm font-bold shadow-lg transition-colors flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? 'Generating Bill...' : 'Complete & Print Bill'}
          </button>
        </div>
      </div>

      <MultiMrpModal
        product={mrpModalProduct}
        onClose={() => setMrpModalProduct(null)}
        onSelectBatch={(product, batch) => {
          if (product.unit.toUpperCase() === 'KG') {
            setWeightModalSelection({ product, batch });
          } else {
            addBatchToCart(product, batch);
          }
          setMrpModalProduct(null);
        }}
      />

      <WeightEntryModal
        product={weightModalSelection?.product ?? null}
        batch={weightModalSelection?.batch ?? null}
        onClose={() => setWeightModalSelection(null)}
        onAdd={(product, batch, qty) => {
          addBatchToCart(product, batch, qty);
          setWeightModalSelection(null);
        }}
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
            <PrintActions
              saleId={completedSale.id}
              onResultMessage={(m) => setStatusBanner(m)}
            />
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
