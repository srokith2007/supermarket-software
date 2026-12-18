
import React, { useEffect, useState } from 'react';
import { Truck, Plus, Eye, Printer, X } from 'lucide-react';
import { api, unwrap } from '../api';
import {
  extractTaxFromInclusiveGross,
  formatInrFromPaise,
  rupeesToPaise,
  splitTaxAmounts,
} from '../../../electron/services/money';
import {
  canProceedWithPurchasePricing,
  purchasePriceWarningRequired,
} from '@shared/purchasePricing';
import type {
  Product,
  PurchaseRecord,
  Supplier,
  SupplierProduct,
  SupplierReturnableItem,
  SupplierReturnRecord,
  StoreSettings,
} from '@shared/types';

interface PurchaseDraftLine {
  id: number;
  productId: number;
  supplierBatchNumber: string;
  billedQty: string;
  freeQty: string;
  purchaseRate: string;
  mrp: string;
  sellingPrice: string;
  gstRate: string;
  taxInclusive: boolean;
  expiryDate: string;
  warningAcknowledged: boolean;
}

interface ReturnDraftLine {
  id: number;
  productId: number;
  purchaseItemId: number;
  returnedQty: string;
}

function getDraftPurchaseAmounts(line: PurchaseDraftLine, isSameState: boolean) {
  const quantity = Number(line.billedQty) || 0;
  const ratePaise = rupeesToPaise(Number(line.purchaseRate) || 0);
  const grossPaise = Math.round(quantity * ratePaise);
  const gstRate = Number(line.gstRate) || 0;

  if (line.taxInclusive) {
    const tax = extractTaxFromInclusiveGross(grossPaise, gstRate, isSameState);
    return {
      subtotalPaise: tax.taxablePaise,
      taxPaise: tax.cgstPaise + tax.sgstPaise + tax.igstPaise,
      totalPaise: grossPaise,
    };
  }

  const tax = splitTaxAmounts(grossPaise, gstRate, isSameState);
  return {
    subtotalPaise: grossPaise,
    taxPaise: tax.totalTaxPaise,
    totalPaise: grossPaise + tax.totalTaxPaise,
  };
}

export const Purchases: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [supplierReturns, setSupplierReturns] = useState<SupplierReturnRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettings | null>(null);

  const [supplierId, setSupplierId] = useState<number>(0);
  const [invoiceDate, setInvoiceDate] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<PurchaseDraftLine[]>([]);
  const nextPurchaseLineId = React.useRef(0);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedPurchase, setSelectedPurchase] =
    useState<PurchaseRecord | null>(null);
  const [loadingInvoice, setLoadingInvoice] = useState(false);

  const [supplierInvoiceEdit, setSupplierInvoiceEdit] = useState('');
  const [savingSupplierInvoice, setSavingSupplierInvoice] = useState(false);
  const [returnSupplierId, setReturnSupplierId] = useState(0);
  const [returnSupplierProducts, setReturnSupplierProducts] = useState<SupplierProduct[]>([]);
  const [returnableItems, setReturnableItems] = useState<SupplierReturnableItem[]>([]);
  const [returnLines, setReturnLines] = useState<ReturnDraftLine[]>([]);
  const [returnCreditNote, setReturnCreditNote] = useState('');
  const [returnNotes, setReturnNotes] = useState('');
  const [savingReturn, setSavingReturn] = useState(false);
  const returnRequest = React.useRef(0);
  const nextReturnLineId = React.useRef(0);

  const createPurchaseLine = (productId = 0): PurchaseDraftLine => ({
    id: ++nextPurchaseLineId.current,
    productId,
    supplierBatchNumber: '',
    billedQty: '',
    freeQty: '0',
    purchaseRate: '',
    mrp: '',
    sellingPrice: '',
    gstRate: '5',
    taxInclusive: true,
    expiryDate: '',
    warningAcknowledged: false,
  });

  const createReturnLine = (): ReturnDraftLine => ({
    id: ++nextReturnLineId.current,
    productId: 0,
    purchaseItemId: 0,
    returnedQty: '',
  });

  const loadAll = async () => {
    try {
      const [sups, purs, store] = await Promise.all([
        api.suppliers.list(),
        api.purchases.list(30),
        api.settings.get(),
      ]);

      const sList = unwrap(sups);
      setSuppliers(sList);
      setPurchases(unwrap(purs));
      setSettings(unwrap(store));

      if (sList.length > 0 && !supplierId) {
        setSupplierId(sList[0].id);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  
const supplierProductsRequest = React.useRef(0);

const loadSupplierProducts = async (id: number) => {
  const requestId = ++supplierProductsRequest.current;

  setSupplierProducts([]);
  setPurchaseLines([createPurchaseLine()]);
  setError(null);

  if (!id) return;

  try {
    const linked = unwrap(await api.suppliers.listProducts(id));

    // Ignore outdated requests when the supplier changes quickly.
    if (requestId !== supplierProductsRequest.current) return;

    setSupplierProducts(linked);

    if (linked.length > 0) {
      setPurchaseLines([createPurchaseLine(linked[0].productId)]);
    }
  } catch (e) {
    if (requestId === supplierProductsRequest.current) {
      setError((e as Error).message);
    }
  }
};

const loadSupplierReturns = async () => {
  try {
    setSupplierReturns(unwrap(await api.supplierReturns.list(50)));
  } catch (e) {
    setError((e as Error).message);
  }
};

const loadReturnSupplierData = async (id: number) => {
  const requestId = ++returnRequest.current;
  setReturnSupplierProducts([]);
  setReturnableItems([]);
  setReturnLines([createReturnLine()]);
  if (!id) return;

  try {
    const [linked, eligible] = await Promise.all([
      api.suppliers.listProducts(id),
      api.supplierReturns.listEligible(id),
    ]);
    if (requestId !== returnRequest.current) return;
    setReturnSupplierProducts(unwrap(linked));
    setReturnableItems(unwrap(eligible));
  } catch (e) {
    if (requestId === returnRequest.current) {
      setError((e as Error).message);
    }
  }
};

const updatePurchaseLine = (id: number, patch: Partial<PurchaseDraftLine>) => {
  setPurchaseLines((current) =>
    current.map((line) => (line.id === id ? { ...line, ...patch } : line))
  );
};

const changePurchaseLineProduct = (line: PurchaseDraftLine, productId: number) => {
  const reset = { ...createPurchaseLine(productId), id: line.id };
  setPurchaseLines((current) => current.map((item) =>
    item.id === line.id
      ? reset
      : item
  ));
};

const updateReturnLine = (id: number, patch: Partial<ReturnDraftLine>) => {
  setReturnLines((current) =>
    current.map((line) => (line.id === id ? { ...line, ...patch } : line))
  );
};

const purchaseSupplierStateCode = suppliers.find(
  (supplier) => supplier.id === supplierId
)?.stateCode;
const purchaseSameState = Boolean(
  purchaseSupplierStateCode && settings?.stateCode === purchaseSupplierStateCode
);
const purchaseSummary = purchaseLines.reduce((summary, line) => {
  const amounts = getDraftPurchaseAmounts(line, purchaseSameState);
  return {
    subtotalPaise: summary.subtotalPaise + amounts.subtotalPaise,
    taxPaise: summary.taxPaise + amounts.taxPaise,
    totalPaise: summary.totalPaise + amounts.totalPaise,
  };
}, { subtotalPaise: 0, taxPaise: 0, totalPaise: 0 });
  // Load suppliers, recent purchases and store settings when the screen opens.
  useEffect(() => {
    void loadAll();
  }, []);

  // Load only the products linked to the selected supplier.
  useEffect(() => {
    void loadSupplierProducts(supplierId);
  }, [supplierId]);

  useEffect(() => {
    void loadSupplierReturns();
  }, []);

  useEffect(() => {
    void loadReturnSupplierData(returnSupplierId);
  }, [returnSupplierId]);

  const handleRecordSupplierReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!returnSupplierId || returnLines.length === 0) {
      setError('Select a supplier and at least one product batch for the return.');
      return;
    }

    const lines: Array<{
      productId: number;
      purchaseItemId: number;
      batchId: number;
      returnedQty: number;
    }> = [];
    for (const line of returnLines) {
      const eligible = returnableItems.find(
        (item) => item.purchaseItemId === line.purchaseItemId
      );
      const quantity = Number(line.returnedQty);
      if (
        !line.productId ||
        !eligible ||
        eligible.productId !== line.productId ||
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        Math.round(quantity * 1000) / 1000 !== quantity ||
        quantity > eligible.remainingQty ||
        quantity > eligible.availableQty
      ) {
        setError('Each return line must have a valid source purchase and a quantity within the eligible and available stock.');
        return;
      }
      lines.push({
        productId: line.productId,
        purchaseItemId: line.purchaseItemId,
        batchId: eligible.batchId,
        returnedQty: quantity,
      });
    }

    if (new Set(lines.map((line) => line.purchaseItemId)).size !== lines.length) {
      setError('Select each original purchase batch only once.');
      return;
    }

    setSavingReturn(true);
    try {
      const created = unwrap(await api.supplierReturns.create({
        supplierId: returnSupplierId,
        supplierCreditNoteNumber: returnCreditNote.trim() || null,
        notes: returnNotes.trim() || null,
        lines,
      }));

      setMessage(`Recorded supplier return ${created.returnNumber}. Original batch stock was deducted.`);
      setReturnLines([createReturnLine()]);
      setReturnCreditNote('');
      setReturnNotes('');
      await Promise.all([
        loadSupplierReturns(),
        loadReturnSupplierData(returnSupplierId),
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingReturn(false);
    }
  };

  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!supplierId || supplierProducts.length === 0 || purchaseLines.length === 0) {
      setError('Select a supplier with at least one linked product.');
      return;
    }

    if (purchaseLines.some((line) => !line.productId || !line.billedQty || !line.purchaseRate || !line.mrp || !line.sellingPrice)) {
      setError('Complete the product, billed quantity, purchase rate, MRP and selling price for every line.');
      return;
    }

    if (purchaseLines.some((line) => !canProceedWithPurchasePricing(
      line.purchaseRate,
      line.sellingPrice,
      line.warningAcknowledged
    ))) {
      setError('Acknowledge the purchase-rate warning on every affected line before saving.');
      return;
    }

    try {
      const created = unwrap(
        await api.purchases.create({
          supplierId,
          invoiceDate,
          supplierInvoiceNumber: supplierInvoiceNumber.trim() || null,
          lines: purchaseLines.map((line) => ({
            productId: line.productId,
            batchCode: '',
            supplierBatchNumber: line.supplierBatchNumber.trim() || null,
            mrpPaise: rupeesToPaise(Number(line.mrp) || 0),
            purchaseRatePaise: rupeesToPaise(Number(line.purchaseRate) || 0),
            sellingPricePaise: rupeesToPaise(Number(line.sellingPrice) || 0),
            billedQty: Number(line.billedQty) || 0,
            freeQty: Number(line.freeQty) || 0,
            gstRatePercent: Number(line.gstRate) || 0,
            taxInclusive: line.taxInclusive,
            expiryDate: line.expiryDate || null,
          })),
        })
      );

      setMessage(
        `Recorded purchase ${created.purchaseNumber} (${formatInrFromPaise(created.totalPaise)}). Stock updated.`
      );

      setSupplierInvoiceNumber('');
      setPurchaseLines([createPurchaseLine(supplierProducts[0]?.productId ?? 0)]);
      await loadAll();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleViewInvoice = async (id: number) => {
    setLoadingInvoice(true);
    setError(null);
    setMessage(null);

    try {
      const purchase = unwrap(await api.purchases.getById(id));
      setSelectedPurchase(purchase);
      setSupplierInvoiceEdit(purchase.supplierInvoiceNumber || '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingInvoice(false);
    }
  };

  const handleSaveSupplierInvoice = async () => {
    if (!selectedPurchase) return;

    setSavingSupplierInvoice(true);
    setError(null);
    setMessage(null);

    try {
      const updated = unwrap(
        await api.purchases.updateSupplierInvoiceNumber(
          selectedPurchase.id,
          supplierInvoiceEdit.trim() || null
        )
      );

      setSelectedPurchase(updated);
      setPurchases((current) =>
        current.map((p) => (p.id === updated.id ? updated : p))
      );

      setMessage('Supplier invoice number updated successfully.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingSupplierInvoice(false);
    }
  };

  const handlePrintInvoice = () => {
    window.print();
  };

  const handleDeletePurchase = async (purchase: PurchaseRecord) => {
    const confirmed = window.confirm(
      `Reverse purchase "${purchase.purchaseNumber}" from ${purchase.supplierName}?\n\nThe purchase and its history will be preserved. Only purchases with untouched stock can be reversed.`
    );
    if (!confirmed) return;
    setError(null);
    setMessage(null);
    try {
      unwrap(await api.purchases.delete(purchase.id));
      setPurchases((current) => current.map((item) =>
        item.id === purchase.id ? { ...item, isReversed: true } : item
      ));
      setMessage(`Purchase ${purchase.purchaseNumber} reversed successfully. Its history was preserved.`);
      await loadAll();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleDeleteSupplierReturn = async (record: SupplierReturnRecord) => {
    const confirmed = window.confirm(
      `Reverse supplier return "${record.returnNumber}" for ${record.supplierName}?\n\nThe return and its history will be preserved. Reversal is only allowed when no later stock or sales activity exists.`
    );
    if (!confirmed) return;
    setError(null);
    setMessage(null);
    try {
      unwrap(await api.supplierReturns.delete(record.id));
      setSupplierReturns((current) => current.map((item) =>
        item.id === record.id ? { ...item, isReversed: true } : item
      ));
      setMessage(`Supplier return ${record.returnNumber} reversed successfully. Its history was preserved.`);
      await loadSupplierReturns();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="p-5 space-y-5 bg-slate-50 min-h-full">
      <style>
        {`
          @media print {
            body * {
              visibility: hidden !important;
            }

            #purchase-invoice-print,
            #purchase-invoice-print * {
              visibility: visible !important;
            }

            #purchase-invoice-print {
              position: absolute !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              margin: 0 !important;
              padding: 24px !important;
              background: white !important;
              color: black !important;
              border: none !important;
              box-shadow: none !important;
            }

            .no-print {
              display: none !important;
            }
          }
        `}
      </style>

      <div>
        <h1 className="text-lg font-bold text-slate-900">
          Supplier Purchases &amp; Inward Stock
        </h1>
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

      <form
        onSubmit={handleRecordPurchase}
        className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs"
      >
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
          <Truck className="w-4 h-4 text-emerald-700" />
          New Purchase Entry
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium mb-1">Supplier</label>
            <select
              aria-label="Supplier"
              value={supplierId}
              onChange={(e) => setSupplierId(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value={0}>Select supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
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

          <div>
            <label className="block font-medium mb-1">
              Supplier Invoice Number
            </label>
            <input
              type="text"
              value={supplierInvoiceNumber}
              onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
              placeholder="e.g. DEC/2026/458"
              maxLength={100}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
            />
          </div>

        </div>

        {supplierProducts.length === 0 && supplierId !== 0 ? (
          <p className="text-amber-700">
            Link products to this supplier in Supplier Management first.
          </p>
        ) : (
          purchaseLines.map((line, index) => {
            const amounts = getDraftPurchaseAmounts(line, purchaseSameState);
            const warning = purchasePriceWarningRequired(
              line.purchaseRate,
              line.sellingPrice
            );
            return (
              <section key={line.id} className="rounded-lg border border-slate-200 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">Purchase line {index + 1}</h3>
                  <button
                    type="button"
                    aria-label={`Remove purchase line ${index + 1}`}
                    disabled={purchaseLines.length === 1}
                    onClick={() => setPurchaseLines((current) =>
                      current.filter((item) => item.id !== line.id)
                    )}
                    className="px-2 py-1 rounded border border-red-200 text-red-700 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 tabular-nums">
                  <div>
                    <label className="block font-medium mb-1">Product</label>
                    <select
                      aria-label={`Product ${index + 1}`}
                      required
                      value={line.productId}
                      onChange={(e) => changePurchaseLineProduct(line, Number(e.target.value))}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value={0}>Select product</option>
                      {supplierProducts.map((product) => (
                        <option key={product.productId} value={product.productId}>
                          {product.productName} ({product.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Supplier Batch No.</label>
                    <input
                      aria-label={`Supplier batch number ${index + 1}`}
                      maxLength={100}
                      value={line.supplierBatchNumber}
                      onChange={(e) => updatePurchaseLine(line.id, { supplierBatchNumber: e.target.value })}
                      placeholder="Optional"
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Billed Qty</label>
                    <input
                      aria-label={`Billed quantity ${index + 1}`}
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      value={line.billedQty}
                      placeholder="Enter billed quantity"
                      onChange={(e) => updatePurchaseLine(line.id, { billedQty: e.target.value })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Free Qty</label>
                    <input
                      aria-label={`Free quantity ${index + 1}`}
                      type="number"
                      step="0.001"
                      min="0"
                      value={line.freeQty}
                      onChange={(e) => updatePurchaseLine(line.id, { freeQty: e.target.value })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Pur Rate ₹</label>
                    <input
                      aria-label={`Purchase rate ${index + 1}`}
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={line.purchaseRate}
                      placeholder="Enter purchase rate"
                      onChange={(e) => updatePurchaseLine(line.id, {
                        purchaseRate: e.target.value,
                        warningAcknowledged: false,
                      })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">MRP ₹</label>
                    <input
                      aria-label={`MRP ${index + 1}`}
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={line.mrp}
                      placeholder="Enter MRP"
                      onChange={(e) => updatePurchaseLine(line.id, { mrp: e.target.value })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Sell Price ₹</label>
                    <input
                      aria-label={`Selling price ${index + 1}`}
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={line.sellingPrice}
                      placeholder="Enter selling price"
                      onChange={(e) => updatePurchaseLine(line.id, {
                        sellingPrice: e.target.value,
                        warningAcknowledged: false,
                      })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">GST %</label>
                    <select
                      aria-label={`GST rate ${index + 1}`}
                      value={line.gstRate}
                      onChange={(e) => updatePurchaseLine(line.id, { gstRate: e.target.value })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      {[0, 5, 12, 18, 28, 40].map((rate) => (
                        <option key={rate} value={rate}>{rate}%</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Tax treatment</label>
                    <select
                      aria-label={`Tax treatment ${index + 1}`}
                      value={line.taxInclusive ? 'inclusive' : 'exclusive'}
                      onChange={(e) => updatePurchaseLine(line.id, {
                        taxInclusive: e.target.value === 'inclusive',
                      })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="inclusive">GST inclusive</option>
                      <option value="exclusive">GST exclusive</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Expiry date</label>
                    <input
                      aria-label={`Expiry date ${index + 1}`}
                      type="date"
                      value={line.expiryDate}
                      onChange={(e) => updatePurchaseLine(line.id, { expiryDate: e.target.value })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div className="self-end text-slate-600">
                    New internal batch is assigned on save.
                  </div>
                </div>

                {warning && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">
                    <p>Warning: purchase rate is higher than selling price. Verify this line before proceeding.</p>
                    <label className="mt-2 inline-flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={line.warningAcknowledged}
                        onChange={(e) => updatePurchaseLine(line.id, {
                          warningAcknowledged: e.target.checked,
                        })}
                      />
                      I have reviewed this line's prices and want to continue.
                    </label>
                  </div>
                )}
                <p className="text-right text-slate-600">
                  Line total: <strong>{formatInrFromPaise(amounts.totalPaise)}</strong>
                </p>
              </section>
            );
          })
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <button
            type="button"
            disabled={!supplierId || supplierProducts.length === 0}
            onClick={() => setPurchaseLines((current) => [
              ...current,
              createPurchaseLine(supplierProducts[0]?.productId ?? 0),
            ])}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" /> Add Product
          </button>
          <div className="text-right space-y-1">
            <p>Subtotal: <strong>{formatInrFromPaise(purchaseSummary.subtotalPaise)}</strong></p>
            <p>GST: <strong>{formatInrFromPaise(purchaseSummary.taxPaise)}</strong></p>
            <p className="text-sm">Purchase total: <strong>{formatInrFromPaise(purchaseSummary.totalPaise)}</strong></p>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={!supplierId || supplierProducts.length === 0 || purchaseLines.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold"
          >
            <Plus className="w-4 h-4" /> Save Purchase Bill
          </button>
        </div>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 mb-3">
          Recent Purchase Invoices
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Purchase #</th>
                <th className="py-2 pr-3">Supplier Invoice #</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Supplier</th>
                <th className="py-2 pr-3 text-right">Taxable</th>
                <th className="py-2 pr-3 text-right">GST</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-mono font-semibold">
                    {p.purchaseNumber}
                    {p.isReversed && (
                      <span className="block font-sans text-[10px] font-semibold text-amber-700">REVERSED</span>
                    )}
                  </td>
                  <td className="py-2 pr-3">
                    {p.supplierInvoiceNumber || '—'}
                  </td>
                  <td className="py-2 pr-3">{p.invoiceDate}</td>
                  <td className="py-2 pr-3">{p.supplierName}</td>
                  <td className="py-2 pr-3 text-right">
                    {formatInrFromPaise(p.subtotalPaise)}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {formatInrFromPaise(
                      p.cgstPaise + p.sgstPaise + p.igstPaise
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right font-bold">
                    {formatInrFromPaise(p.totalPaise)}
                  </td>
                  <td className="py-2 text-right">
                    <div className="inline-flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => handleViewInvoice(p.id)}
                        disabled={loadingInvoice}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View
                      </button>
                      {!p.isReversed && (
                        <button
                          type="button"
                          onClick={() => void handleDeletePurchase(p)}
                          className="px-2.5 py-1.5 rounded-md border border-red-300 text-red-700 hover:bg-red-50"
                        >
                          Reverse
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {purchases.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-400">
                    No purchase invoices recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <section className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Supplier Returns</h2>
          <p className="text-xs text-slate-500 mt-1">
            Returns are linked to the supplier purchase and exact stock batch. Quantity and available stock are checked before saving.
          </p>
        </div>

        <form onSubmit={handleRecordSupplierReturn} className="space-y-3 text-xs">
          <div className="max-w-sm">
            <label className="block font-medium mb-1">Return supplier</label>
            <select
              aria-label="Return supplier"
              required
              value={returnSupplierId}
              onChange={(e) => setReturnSupplierId(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value={0}>Select supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
              ))}
            </select>
          </div>

          {returnLines.map((line, index) => {
            const batchesForProduct = returnableItems.filter(
              (item) => item.productId === line.productId && item.remainingQty > 0
            );
            const selectedSource = returnableItems.find(
              (item) => item.purchaseItemId === line.purchaseItemId
            );
            const quantity = Number(line.returnedQty) || 0;
            const lineTotalPaise = selectedSource
              ? Math.round(quantity * selectedSource.purchaseRatePaise)
              : 0;

            return (
              <section key={line.id} className="rounded-lg border border-slate-200 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">Return line {index + 1}</h3>
                  <button
                    type="button"
                    aria-label={`Remove return line ${index + 1}`}
                    disabled={returnLines.length === 1}
                    onClick={() => setReturnLines((current) =>
                      current.filter((item) => item.id !== line.id)
                    )}
                    className="px-2 py-1 rounded border border-red-200 text-red-700 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Supplier product</label>
                    <select
                      aria-label={`Return product ${index + 1}`}
                      required
                      value={line.productId}
                      disabled={!returnSupplierId}
                      onChange={(e) => updateReturnLine(line.id, {
                        productId: Number(e.target.value),
                        purchaseItemId: 0,
                        returnedQty: '',
                      })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value={0}>Select linked product</option>
                      {returnSupplierProducts.map((product) => (
                        <option key={product.productId} value={product.productId}>
                          {product.productName} ({product.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block font-medium mb-1">Original purchase and batch</label>
                    <select
                      aria-label={`Original purchase batch ${index + 1}`}
                      required
                      value={line.purchaseItemId}
                      disabled={!line.productId}
                      onChange={(e) => updateReturnLine(line.id, {
                        purchaseItemId: Number(e.target.value),
                        returnedQty: '',
                      })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value={0}>Select original purchase batch</option>
                      {batchesForProduct.map((item) => (
                        <option key={item.purchaseItemId} value={item.purchaseItemId}>
                          {item.purchaseNumbers} · {item.batchCode} · remaining {item.remainingQty} · stock {item.availableQty}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Return quantity</label>
                    <input
                      aria-label={`Return quantity ${index + 1}`}
                      type="number"
                      min="0.001"
                      step="0.001"
                      max={selectedSource
                        ? Math.min(selectedSource.remainingQty, selectedSource.availableQty)
                        : undefined}
                      required
                      value={line.returnedQty}
                      onChange={(e) => updateReturnLine(line.id, { returnedQty: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                </div>

                {selectedSource ? (
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 rounded bg-slate-50 p-2 text-slate-600">
                      <p>Original purchase: {selectedSource.purchaseNumbers}</p>
                      <p>Purchase date: {selectedSource.purchaseDates}</p>
                      <p>Supplier batch: {selectedSource.supplierBatchNumber || '—'}</p>
                      <p>Internal batch: {selectedSource.batchCode}</p>
                      <p>Purchased: {selectedSource.purchasedQty} {selectedSource.unit}</p>
                      <p>Previously returned: {selectedSource.previouslyReturnedQty} {selectedSource.unit}</p>
                      <p>Eligible remaining: {selectedSource.remainingQty} {selectedSource.unit}</p>
                      <p>Currently available: {selectedSource.availableQty} {selectedSource.unit}</p>
                      <p className="col-span-2 md:col-span-4 text-right font-semibold">
                        Estimated return value: {formatInrFromPaise(lineTotalPaise)}
                      </p>
                    </div>
                    {Boolean(selectedSource.unattributedReturnedQty) && (
                      <p className="text-amber-700">
                        {selectedSource.unattributedReturnedQty} {selectedSource.unit} of prior returns lack a purchase-item link; remaining quantity is conservatively limited.
                      </p>
                    )}
                  </>
                ) : (
                  line.productId > 0 && batchesForProduct.length === 0 && (
                    <p className="text-amber-700">
                      {returnableItems.some((item) =>
                        item.productId === line.productId && Boolean(item.unattributedReturnedQty)
                      )
                        ? 'Prior returns for this product lack a purchase-item link, so no additional return quantity can be safely allocated.'
                        : 'No eligible unreturned purchase batches are available for this product.'}
                    </p>
                  )
                )}
              </section>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={!returnSupplierId || returnSupplierProducts.length === 0}
              onClick={() => setReturnLines((current) => [...current, createReturnLine()])}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" /> Add Return Product
            </button>
            <div className="text-right font-semibold">
              Return lines: {returnLines.length}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Supplier credit note number</label>
              <input
                aria-label="Supplier credit note number"
                maxLength={100}
                value={returnCreditNote}
                onChange={(e) => setReturnCreditNote(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Return notes</label>
              <input
                aria-label="Supplier return notes"
                maxLength={500}
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingReturn || !returnSupplierId || returnLines.length === 0}
              className="px-4 py-2 rounded-lg bg-amber-600 text-white font-semibold disabled:opacity-50"
            >
              {savingReturn ? 'Recording Return...' : 'Record Supplier Return'}
            </button>
          </div>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Return # / Date</th>
                <th className="py-2 pr-3">Supplier / Credit Note</th>
                <th className="py-2 pr-3">Product / Batch</th>
                <th className="py-2 pr-3 text-right">Qty</th>
                <th className="py-2 pr-3 text-right">Return Cost</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {supplierReturns.flatMap((record) => record.lines.map((line) => (
                <tr key={`${record.id}-${line.id}`}>
                  <td className="py-2 pr-3">
                    <span className="font-mono font-semibold">{record.returnNumber}</span>
                    {record.isReversed && (
                      <span className="block text-[10px] font-semibold text-amber-700">REVERSED</span>
                    )}
                    <span className="block text-slate-500">{record.createdAt.slice(0, 10)}</span>
                  </td>
                  <td className="py-2 pr-3">
                    {record.supplierName}
                    <span className="block text-slate-500">{record.supplierCreditNoteNumber || '—'}</span>
                  </td>
                  <td className="py-2 pr-3">
                    {line.productName}
                    <span className="block text-slate-500">{line.batchCode}</span>
                  </td>
                  <td className="py-2 pr-3 text-right">{line.returnedQty}</td>
                  <td className="py-2 pr-3 text-right font-semibold">{formatInrFromPaise(line.lineTotalPaise)}</td>
                  <td className="py-2 text-right">
                    {!record.isReversed && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSupplierReturn(record)}
                        className="px-2.5 py-1.5 rounded-md border border-red-300 text-red-700 hover:bg-red-50"
                      >
                        Reverse
                      </button>
                    )}
                  </td>
                </tr>
              )))}
              {supplierReturns.length === 0 && (
                <tr><td colSpan={6} className="py-5 text-center text-slate-400">No supplier returns recorded.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedPurchase && (
        <div className="fixed inset-0 z-50 bg-black/50 overflow-y-auto p-4">
          <div className="max-w-4xl mx-auto bg-white rounded-xl shadow-xl my-5">
            <div className="flex items-center justify-between p-4 border-b border-slate-200 no-print">
              <h2 className="font-bold text-slate-900">
                Purchase Invoice
              </h2>

              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                className="p-2 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div id="purchase-invoice-print" className="p-7 text-slate-900">
              <div className="text-center border-b-2 border-slate-800 pb-4 mb-5">
                <h1 className="text-2xl font-bold">
                  {settings?.storeName || 'Store Name'}
                </h1>
                <p>{settings?.addressLine1}</p>
                {settings?.addressLine2 && <p>{settings.addressLine2}</p>}
                <p>{settings?.cityStatePin}</p>
                {settings?.phone && <p>Phone: {settings.phone}</p>}
                {settings?.gstin && <p>GSTIN: {settings.gstin}</p>}
                <h2 className="text-lg font-bold mt-4">
                  PURCHASE INVOICE
                </h2>
                {selectedPurchase.isReversed && (
                  <p className="mt-2 font-bold text-amber-700">REVERSED — HISTORICAL RECORD</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-6 mb-6 text-sm">
                <div>
                  <h3 className="font-bold mb-2">Supplier Details</h3>
                  <p className="font-semibold">
                    {selectedPurchase.supplierName}
                  </p>
                  {selectedPurchase.supplierGstin && (
                    <p>GSTIN: {selectedPurchase.supplierGstin}</p>
                  )}
                  <p>
                    Supplier State Code: {selectedPurchase.supplierStateCode}
                  </p>
                </div>

                <div className="text-right">
                  <p>
                    <strong>Purchase No:</strong>{' '}
                    {selectedPurchase.purchaseNumber}
                  </p>
                  <p>
                    <strong>Invoice Date:</strong>{' '}
                    {selectedPurchase.invoiceDate}
                  </p>

                  <div className="mt-2 no-print">
                    <label className="block text-xs font-semibold mb-1">
                      Supplier Invoice No.
                    </label>

                    <div className="flex gap-2 justify-end">
                      <input
                        type="text"
                        value={supplierInvoiceEdit}
                        onChange={(e) => setSupplierInvoiceEdit(e.target.value)}
                        placeholder="Enter invoice number"
                        maxLength={100}
                        disabled={selectedPurchase.isReversed}
                        className="border border-slate-300 rounded px-2 py-1 w-48 text-sm"
                      />

                      <button
                        type="button"
                        onClick={handleSaveSupplierInvoice}
                        disabled={savingSupplierInvoice || selectedPurchase.isReversed}
                        className="bg-blue-600 text-white px-3 py-1 rounded disabled:opacity-50"
                      >
                        {savingSupplierInvoice ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </div>

                  <div className="hidden print:block">
                    <strong>Supplier Invoice No:</strong>{' '}
                    {selectedPurchase.supplierInvoiceNumber || '—'}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-300 p-2 text-left">#</th>
                      <th className="border border-slate-300 p-2 text-left">Product</th>
                      <th className="border border-slate-300 p-2 text-left">Batch</th>
                      <th className="border border-slate-300 p-2 text-right">Qty</th>
                      <th className="border border-slate-300 p-2 text-right">Free</th>
                      <th className="border border-slate-300 p-2 text-right">Rate</th>
                      <th className="border border-slate-300 p-2 text-right">GST %</th>
                      <th className="border border-slate-300 p-2 text-right">Taxable</th>
                      <th className="border border-slate-300 p-2 text-right">Total</th>
                    </tr>
                  </thead>

                  <tbody>
                    {(selectedPurchase.lines || []).map((line, index) => (
                      <tr key={line.id}>
                        <td className="border border-slate-300 p-2">{index + 1}</td>
                        <td className="border border-slate-300 p-2">
                          {line.productName}
                          <div className="text-slate-500">{line.unit}</div>
                        </td>
                        <td className="border border-slate-300 p-2">
                          {line.batchCode}
                        </td>
                        <td className="border border-slate-300 p-2 text-right">
                          {line.billedQty}
                        </td>
                        <td className="border border-slate-300 p-2 text-right">
                          {line.freeQty}
                        </td>
                        <td className="border border-slate-300 p-2 text-right">
                          {formatInrFromPaise(line.purchaseRatePaise)}
                        </td>
                        <td className="border border-slate-300 p-2 text-right">
                          {line.gstRatePercent}%
                        </td>
                        <td className="border border-slate-300 p-2 text-right">
                          {formatInrFromPaise(line.lineSubtotalPaise)}
                        </td>
                        <td className="border border-slate-300 p-2 text-right font-semibold">
                          {formatInrFromPaise(line.lineTotalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end mt-6">
                <div className="w-72 text-sm space-y-2">
                  <div className="flex justify-between">
                    <span>Taxable Amount</span>
                    <span>{formatInrFromPaise(selectedPurchase.subtotalPaise)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span>CGST</span>
                    <span>{formatInrFromPaise(selectedPurchase.cgstPaise)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span>SGST</span>
                    <span>{formatInrFromPaise(selectedPurchase.sgstPaise)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span>IGST</span>
                    <span>{formatInrFromPaise(selectedPurchase.igstPaise)}</span>
                  </div>

                  <div className="flex justify-between border-t-2 border-slate-800 pt-2 text-base font-bold">
                    <span>Grand Total</span>
                    <span>{formatInrFromPaise(selectedPurchase.totalPaise)}</span>
                  </div>
                </div>
              </div>

              {selectedPurchase.notes && (
                <div className="mt-6 text-sm">
                  <strong>Notes:</strong> {selectedPurchase.notes}
                </div>
              )}

              <div className="border-t border-slate-300 mt-10 pt-4 text-center text-xs text-slate-500">
                Computer-generated purchase record.
              </div>
            </div>

            <div className="flex justify-end gap-2 p-4 border-t border-slate-200 no-print">
              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700"
              >
                Close
              </button>

              <button
                type="button"
                onClick={handlePrintInvoice}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
              >
                <Printer className="w-4 h-4" />
                Print Invoice
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
