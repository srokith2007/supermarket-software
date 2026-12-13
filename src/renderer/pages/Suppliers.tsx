
import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, Users, Package } from 'lucide-react';
import { api, unwrap } from '../api';
import { Modal } from '../components/Modal';
import type { Product, Supplier, SupplierProduct } from '@shared/types';

export const Suppliers: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [linkedProducts, setLinkedProducts] = useState<SupplierProduct[]>([]);
  const [selectedSupplierId, setSelectedSupplierId] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [supplierModal, setSupplierModal] = useState(false);
  const [productModal, setProductModal] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [stateCode, setStateCode] = useState('33');
  const [address, setAddress] = useState('');

  const [productId, setProductId] = useState(0);
  const [purchaseRate, setPurchaseRate] = useState('');
  const [supplierCode, setSupplierCode] = useState('');

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedSupplier = suppliers.find((s) => s.id === selectedSupplierId);

  const loadSuppliers = async () => {
    const result = unwrap(await api.suppliers.list());
    setSuppliers(result);
    if (!selectedSupplierId && result[0]) {
      setSelectedSupplierId(result[0].id);
    } else if (selectedSupplierId && !result.some((s) => s.id === selectedSupplierId)) {
      setSelectedSupplierId(result[0]?.id ?? 0);
    }
  };

  const loadProducts = async () => {
    const result = unwrap(await api.products.list());
    setProducts(result.filter((p) => p.isActive));
  };

  
const linkedProductsRequest = React.useRef(0);

const loadLinkedProducts = async (supplierId: number) => {
  const requestId = ++linkedProductsRequest.current;

  if (!supplierId) {
    setLinkedProducts([]);
    return;
  }

  try {
    const result = unwrap(
      await api.suppliers.listProducts(supplierId)
    );

    if (requestId !== linkedProductsRequest.current) return;

    setLinkedProducts(result);
  } catch (e) {
    if (requestId === linkedProductsRequest.current) {
      throw e;
    }
  }
};


  const loadAll = async () => {
    try {
      setError(null);
      await Promise.all([loadSuppliers(), loadProducts()]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    void loadLinkedProducts(selectedSupplierId).catch((e) => {
      setError((e as Error).message);
    });
  }, [selectedSupplierId]);

  const availableProducts = useMemo(
    () => products.filter((p) => !linkedProducts.some((lp) => lp.productId === p.id)),
    [products, linkedProducts]
  );

  const filteredSuppliers = suppliers.filter((s) =>
    `${s.name} ${s.phone ?? ''} ${s.gstin ?? ''}`.toLowerCase().includes(search.toLowerCase())
  );

  const openNewSupplier = () => {
    setEditingSupplier(null);
    setName('');
    setPhone('');
    setGstin('');
    setStateCode('33');
    setAddress('');
    setSupplierModal(true);
  };

  const openEditSupplier = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setName(supplier.name);
    setPhone(supplier.phone ?? '');
    setGstin(supplier.gstin ?? '');
    setStateCode(supplier.stateCode);
    setAddress(supplier.address ?? '');
    setSupplierModal(true);
  };

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const saved = unwrap(await api.suppliers.save({
        id: editingSupplier?.id,
        name,
        phone,
        gstin,
        stateCode,
        address,
      }));
      setMessage(editingSupplier ? 'Supplier updated.' : 'Supplier created.');
      setSupplierModal(false);
      await loadSuppliers();
      setSelectedSupplierId(saved.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierId || !productId) return;
    setError(null);
    setMessage(null);
    try {
      unwrap(await api.suppliers.addProduct({
        supplierId: selectedSupplierId,
        productId,
        purchaseRatePaise: purchaseRate.trim()
          ? Math.round(Number(purchaseRate) * 100)
          : null,
        supplierProductCode: supplierCode.trim() || null,
      }));
      setProductModal(false);
      setProductId(0);
      setPurchaseRate('');
      setSupplierCode('');
      await loadLinkedProducts(selectedSupplierId);
      setMessage('Product linked to supplier.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const removeProduct = async (product: SupplierProduct) => {
    if (!window.confirm(`Remove ${product.productName} from ${selectedSupplier?.name}?`)) return;
    try {
      unwrap(await api.suppliers.removeProduct(selectedSupplierId, product.productId));
      await loadLinkedProducts(selectedSupplierId);
      setMessage('Product link removed. Product and purchase history are unchanged.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="p-5 space-y-5 bg-slate-50 min-h-full">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-slate-900">Supplier Management</h1>
        <button onClick={openNewSupplier} className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm flex items-center gap-2">
          <Plus size={16} /> Add Supplier
        </button>
      </div>

      {message && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-700 text-sm">{message}</div>}
      {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3 font-semibold">
            <Users size={17} /> Suppliers ({suppliers.length})
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier..."
            className="w-full border rounded-lg px-3 py-2 text-sm mb-3"
          />
          <div className="space-y-1 max-h-[65vh] overflow-y-auto">
            {filteredSuppliers.map((supplier) => (
              <button
                key={supplier.id}
                onClick={() => setSelectedSupplierId(supplier.id)}
                className={`w-full text-left p-3 rounded-lg border ${
                  selectedSupplierId === supplier.id
                    ? 'border-emerald-500 bg-emerald-50'
                    : 'border-transparent hover:bg-slate-50'
                }`}
              >
                <div className="font-medium text-sm">{supplier.name}</div>
                <div className="text-xs text-slate-500 mt-1">{supplier.phone || 'No phone'} · {supplier.gstin || 'No GSTIN'}</div>
              </button>
            ))}
            {!filteredSuppliers.length && <p className="text-sm text-slate-500 py-4">No suppliers found.</p>}
          </div>
        </section>

        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4">
          {selectedSupplier ? (
            <>
              <div className="flex justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-semibold text-lg">{selectedSupplier.name}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {selectedSupplier.phone || 'No phone'} · {selectedSupplier.gstin || 'No GSTIN'} · State {selectedSupplier.stateCode}
                  </p>
                  {selectedSupplier.address && <p className="text-xs text-slate-500 mt-1">{selectedSupplier.address}</p>}
                </div>
                <button onClick={() => openEditSupplier(selectedSupplier)} className="h-9 px-3 border rounded-lg text-sm flex items-center gap-2">
                  <Pencil size={14} /> Edit
                </button>
              </div>

              <div className="flex items-center justify-between border-t pt-4 mb-3">
                <div className="font-semibold flex items-center gap-2">
                  <Package size={17} /> Supplied Products ({linkedProducts.length})
                </div>
                <button
                  onClick={() => setProductModal(true)}
                  disabled={!availableProducts.length}
                  className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm flex items-center gap-2 disabled:opacity-40"
                >
                  <Plus size={15} /> Link Product
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-500 bg-slate-50">
                    <tr>
                      <th className="text-left p-2">Product</th>
                      <th className="text-left p-2">SKU</th>
                      <th className="text-right p-2">Purchase Rate</th>
                      <th className="text-left p-2">Supplier Code</th>
                      <th className="text-right p-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {linkedProducts.map((product) => (
                      <tr key={product.id}>
                        <td className="p-2 font-medium">{product.productName}</td>
                        <td className="p-2">{product.sku}</td>
                        <td className="p-2 text-right">
                          {product.purchaseRatePaise === null ? '—' : `₹${(product.purchaseRatePaise / 100).toFixed(2)}`}
                        </td>
                        <td className="p-2">{product.supplierProductCode || '—'}</td>
                        <td className="p-2 text-right">
                          <button onClick={() => removeProduct(product)} className="text-red-600 hover:text-red-800" title="Remove link">
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!linkedProducts.length && (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-500">No products linked to this supplier yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="p-10 text-center text-slate-500">Add a supplier or select one from the list.</div>
          )}
        </section>
      </div>

      <Modal open={supplierModal} title={editingSupplier ? 'Edit Supplier' : 'Add Supplier'} onClose={() => setSupplierModal(false)}>
        <form onSubmit={saveSupplier} className="space-y-3">
          <label className="block text-sm font-medium">Supplier Name</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full border rounded-lg p-2" />
          <label className="block text-sm font-medium">Phone</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full border rounded-lg p-2" />
          <label className="block text-sm font-medium">GSTIN</label>
          <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} className="w-full border rounded-lg p-2" />
          <label className="block text-sm font-medium">State Code</label>
          <input required maxLength={2} value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="w-full border rounded-lg p-2" />
          <label className="block text-sm font-medium">Address</label>
          <textarea value={address} onChange={(e) => setAddress(e.target.value)} className="w-full border rounded-lg p-2" rows={3} />
          <button type="submit" className="w-full bg-emerald-600 text-white rounded-lg py-2">Save Supplier</button>
        </form>
      </Modal>

      <Modal open={productModal} title="Link Product to Supplier" onClose={() => setProductModal(false)}>
        <form onSubmit={addProduct} className="space-y-3">
          <label className="block text-sm font-medium">Product</label>
          <select required value={productId} onChange={(e) => setProductId(Number(e.target.value))} className="w-full border rounded-lg p-2">
            <option value={0}>Select product</option>
            {availableProducts.map((product) => (
              <option key={product.id} value={product.id}>{product.name} ({product.sku})</option>
            ))}
          </select>
          <label className="block text-sm font-medium">Supplier Purchase Rate (₹)</label>
          <input type="number" min="0" step="0.01" value={purchaseRate} onChange={(e) => setPurchaseRate(e.target.value)} className="w-full border rounded-lg p-2" />
          <label className="block text-sm font-medium">Supplier Product Code (Optional)</label>
          <input value={supplierCode} onChange={(e) => setSupplierCode(e.target.value)} className="w-full border rounded-lg p-2" />
          <button type="submit" disabled={!productId} className="w-full bg-emerald-600 text-white rounded-lg py-2 disabled:opacity-40">Link Product</button>
        </form>
      </Modal>
    </div>
  );
};
