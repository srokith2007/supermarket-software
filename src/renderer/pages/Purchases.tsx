
import React, { useEffect, useState } from 'react';
import { Truck, Plus, Eye, Printer, X } from 'lucide-react';
import { api, unwrap } from '../api';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type {
  PurchaseRecord,
  Supplier,
  SupplierProduct,
  StoreSettings,
} from '@shared/types';

export const Purchases: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettings | null>(null);

  const [supplierId, setSupplierId] = useState<number>(0);
  const [invoiceDate, setInvoiceDate] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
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

  const [selectedPurchase, setSelectedPurchase] =
    useState<PurchaseRecord | null>(null);
  const [loadingInvoice, setLoadingInvoice] = useState(false);

  const [supplierInvoiceEdit, setSupplierInvoiceEdit] = useState('');
  const [savingSupplierInvoice, setSavingSupplierInvoice] = useState(false);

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
  setProductId(0);
  setError(null);

  if (!id) return;

  try {
    const linked = unwrap(await api.suppliers.listProducts(id));

    // Ignore outdated requests when the supplier changes quickly.
    if (requestId !== supplierProductsRequest.current) return;

    setSupplierProducts(linked);

    if (linked.length > 0) {
      setProductId(linked[0].productId);

      if (linked[0].purchaseRatePaise !== null) {
        setPurRateRupees(
          (linked[0].purchaseRatePaise / 100).toFixed(2)
        );
      }
    }
  } catch (e) {
    if (requestId === supplierProductsRequest.current) {
      setError((e as Error).message);
    }
  }
};
  // Load suppliers, recent purchases and store settings when the screen opens.
  useEffect(() => {
    void loadAll();
  }, []);

  // Load only the products linked to the selected supplier.
  useEffect(() => {
    void loadSupplierProducts(supplierId);
  }, [supplierId]);
  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!supplierId || !productId || supplierProducts.length === 0) {
      setError('Select a supplier with at least one linked product.');
      return;
    }

    try {
      const created = unwrap(
        await api.purchases.create({
          supplierId,
          invoiceDate,
          supplierInvoiceNumber: supplierInvoiceNumber.trim() || null,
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

      setMessage(
        `Recorded purchase ${created.purchaseNumber} (${formatInrFromPaise(created.totalPaise)}). Stock updated.`
      );

      setSupplierInvoiceNumber('');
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

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block font-medium mb-1">Supplier</label>
            <select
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

          <div>
            <label className="block font-medium mb-1">Product</label>
            <select
              value={productId}
              onChange={(e) => {
                const id = Number(e.target.value);
                setProductId(id);

                const selected = supplierProducts.find(
                  (p) => p.productId === id
                );

                if (
                  selected?.purchaseRatePaise !== null &&
                  selected?.purchaseRatePaise !== undefined
                ) {
                  setPurRateRupees(
                    (selected.purchaseRatePaise / 100).toFixed(2)
                  );
                }
              }}
              disabled={supplierProducts.length === 0}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
            >
              {supplierProducts.length === 0 ? (
                <option value={0}>No linked products</option>
              ) : (
                supplierProducts.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.productName} ({p.sku})
                  </option>
                ))
              )}
            </select>

            {supplierProducts.length === 0 && supplierId !== 0 && (
              <p className="text-amber-700 mt-1">
                Link products to this supplier in Supplier Management first.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 tabular-nums">
          <div>
            <label className="block font-medium mb-1">Batch Code</label>
            <input
              value={batchCode}
              onChange={(e) => setBatchCode(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Billed Qty</label>
            <input
              type="number"
              step="0.01"
              value={billedQty}
              onChange={(e) => setBilledQty(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Free Qty</label>
            <input
              type="number"
              step="0.01"
              value={freeQty}
              onChange={(e) => setFreeQty(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Pur Rate ₹</label>
            <input
              type="number"
              step="0.01"
              value={purRateRupees}
              onChange={(e) => setPurRateRupees(e.target.value)}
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
            <label className="block font-medium mb-1">Sell Price ₹</label>
            <input
              type="number"
              step="0.01"
              value={sellRupees}
              onChange={(e) => setSellRupees(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">GST %</label>
            <select
              value={gstRate}
              onChange={(e) => setGstRate(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
            >
              {[0, 5, 12, 18, 28, 40].map((r) => (
                <option key={r} value={r}>
                  {r}%
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={!supplierId || !productId || supplierProducts.length === 0}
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
                    <button
                      type="button"
                      onClick={() => handleViewInvoice(p.id)}
                      disabled={loadingInvoice}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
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
                        className="border border-slate-300 rounded px-2 py-1 w-48 text-sm"
                      />

                      <button
                        type="button"
                        onClick={handleSaveSupplierInvoice}
                        disabled={savingSupplierInvoice}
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
