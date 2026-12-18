import React, { useEffect, useRef, useState } from 'react';
import { Plus, SlidersHorizontal, Layers } from 'lucide-react';
import { api, unwrap } from '../api';
import { Modal } from '../components/Modal';
import { formatInrFromPaise, rupeesToPaise } from '../../../electron/services/money';
import type {
  Product,
  ProductBarcodeDraft,
  ProductImportPreview,
  StockReason,
} from '@shared/types';

interface ProductsStockProps {
  initialBarcode?: string | null;
}

export const ProductsStock: React.FC<ProductsStockProps> = ({ initialBarcode }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importPreview, setImportPreview] = useState<ProductImportPreview | null>(null);
  const [importing, setImporting] = useState(false);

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
  const [barcodeDraftId, setBarcodeDraftId] = useState<number | null>(null);
  const [barcodeDrafts, setBarcodeDrafts] = useState<ProductBarcodeDraft[]>([]);
  const [loadingBarcodeDrafts, setLoadingBarcodeDrafts] = useState(false);
  const [existingBarcodeProduct, setExistingBarcodeProduct] = useState<Product | null>(null);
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
  const draftDetailsRef = useRef<Record<string, unknown> | null>(null);
  const barcodeDraftIdRef = useRef<number | null>(null);

  const [showAddExistingBatch, setShowAddExistingBatch] = useState(false);
  const [existingProductSearch, setExistingProductSearch] = useState('');
  const [existingProductResults, setExistingProductResults] = useState<Product[]>([]);
  const [selectedBatchProduct, setSelectedBatchProduct] = useState<Product | null>(null);
  const [newBatchMrp, setNewBatchMrp] = useState('');
  const [newBatchPurchaseRate, setNewBatchPurchaseRate] = useState('');
  const [newBatchSellingPrice, setNewBatchSellingPrice] = useState('');
  const [newBatchOpeningQty, setNewBatchOpeningQty] = useState('');
  const [newBatchExpiryDate, setNewBatchExpiryDate] = useState('');
  const [savingExistingBatch, setSavingExistingBatch] = useState(false);
  const existingProductSearchRef = useRef(0);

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

  const handleImportPreview = async () => {
    setErrMsg(null);
    setMsg(null);
    try {
      const preview = unwrap(await api.products.importPreview());
      setImportPreview(preview);
      setShowImport(true);
    } catch (e) {
      setErrMsg((e as Error).message);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    setErrMsg(null);
    setMsg(null);
    try {
      const result = unwrap(await api.products.importCommit(importPreview.token));
      setShowImport(false);
      setImportPreview(null);
      setMsg(`Import complete: ${result.imported} imported, ${result.rejected} rejected.`);
      await load();
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const loadBarcodeDrafts = async () => {
    setLoadingBarcodeDrafts(true);
    try {
      setBarcodeDrafts(unwrap(await api.products.listBarcodeDrafts()));
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setLoadingBarcodeDrafts(false);
    }
  };

  const draftDetails = {
    sku,
    barcode,
    shortCode,
    name,
    category,
    unit,
    gstRate,
    taxInclusive,
    hsnCode,
    reorderLevel,
    openingBatch: {
      batchCode,
      mrpRupees,
      purchaseRateRupees: purRupees,
      sellingPriceRupees: sellRupees,
      openingQty,
      expiryDate,
    },
  };
  const draftDetailsJson = JSON.stringify(draftDetails);
  draftDetailsRef.current = draftDetails;
  barcodeDraftIdRef.current = barcodeDraftId;

  useEffect(() => {
    if (!showAddProduct) return;
    const timer = window.setTimeout(() => {
      void loadBarcodeDrafts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [showAddProduct]);

  useEffect(() => {
    if (!showAddProduct || !barcodeDraftId) return;
    const timer = window.setTimeout(() => {
      const details = JSON.parse(draftDetailsJson) as Record<string, unknown>;
      void api.products.saveBarcodeDraftDetails(barcodeDraftId, details)
        .then((result) => {
          if (!result.ok) setErrMsg(result.error.message);
          else {
            setBarcodeDrafts((current) =>
              current.map((draft) => draft.id === result.data.id ? result.data : draft)
            );
          }
        })
        .catch((e) => setErrMsg((e as Error).message));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [barcodeDraftId, draftDetailsJson, showAddProduct]);

  useEffect(() => {
    return () => {
      const currentDraftId = barcodeDraftIdRef.current;
      if (currentDraftId && draftDetailsRef.current) {
        void api.products.saveBarcodeDraftDetails(
          currentDraftId,
          draftDetailsRef.current
        ).then((result) => {
          if (!result.ok) {
            console.error('Unable to persist barcode draft details.', result.error);
          }
        }).catch((e) => {
          console.error('Unable to persist barcode draft details.', e);
        });
      }
    };
  }, []);

  useEffect(() => {
    const requestId = ++existingProductSearchRef.current;
    const query = existingProductSearch.trim();
    if (!showAddExistingBatch || !query) {
      setExistingProductResults([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const found = unwrap(await api.products.list(query));
        if (requestId === existingProductSearchRef.current) {
          setExistingProductResults(found.filter((product) => product.isActive).slice(0, 20));
        }
      } catch (e) {
        if (requestId === existingProductSearchRef.current) {
          setErrMsg((e as Error).message);
        }
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [existingProductSearch, showAddExistingBatch]);

  const openAddExistingBatch = (product?: Product) => {
    setSelectedBatchProduct(product || null);
    setExistingProductSearch(product ? `${product.name} (${product.sku || ''})` : '');
    setExistingProductResults(product ? [product] : []);
    setNewBatchMrp('');
    setNewBatchPurchaseRate('');
    setNewBatchSellingPrice('');
    setNewBatchOpeningQty('');
    setNewBatchExpiryDate('');
    setShowAddExistingBatch(true);
  };

  const handleCreateExistingBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatchProduct || savingExistingBatch) return;

    const mrp = Number(newBatchMrp);
    const purchaseRate = Number(newBatchPurchaseRate);
    const sellingPrice = Number(newBatchSellingPrice);
    const openingQty = Number(newBatchOpeningQty);
    if (
      !newBatchMrp.trim() ||
      !newBatchPurchaseRate.trim() ||
      !newBatchSellingPrice.trim() ||
      !newBatchOpeningQty.trim() ||
      !Number.isFinite(mrp) ||
      !Number.isFinite(purchaseRate) ||
      !Number.isFinite(sellingPrice) ||
      !Number.isFinite(openingQty) ||
      mrp <= 0 ||
      purchaseRate <= 0 ||
      sellingPrice <= 0 ||
      openingQty <= 0
    ) {
      setErrMsg('Enter positive prices and an opening quantity greater than zero.');
      return;
    }

    setSavingExistingBatch(true);
    setErrMsg(null);
    try {
      const created = unwrap(await api.batches.save({
        productId: selectedBatchProduct.id,
        batchCode: '',
        mrpPaise: rupeesToPaise(mrp),
        purchaseRatePaise: rupeesToPaise(purchaseRate),
        sellingPricePaise: rupeesToPaise(sellingPrice),
        openingQty,
        expiryDate: newBatchExpiryDate || null,
      }));
      setShowAddExistingBatch(false);
      setSelectedBatchProduct(null);
      setMsg(`New batch ${created.batchCode} added to ${selectedBatchProduct.name}.`);
      await load(search.trim() || undefined);
    } catch (e) {
      setErrMsg((e as Error).message);
    } finally {
      setSavingExistingBatch(false);
    }
  };

  const persistDraftDetails = async () => {
    if (!barcodeDraftId || !draftDetailsRef.current) return;
    const result = unwrap(
      await api.products.saveBarcodeDraftDetails(
        barcodeDraftId,
        draftDetailsRef.current
      )
    );
    setBarcodeDrafts((current) =>
      current.map((draft) => draft.id === result.id ? result : draft)
    );
  };

  const restoreDraft = (draft: ProductBarcodeDraft) => {
    if (barcodeDraftId && barcodeDraftId !== draft.id) {
      void persistDraftDetails().catch((e) =>
        setErrMsg((e as Error).message)
      );
    }
    const details = draft.details || {};
    const opening = details.openingBatch;
    const openingBatch = opening && typeof opening === 'object'
      ? opening as Record<string, unknown>
      : {};
    const restorePrice = (rawKey: string, paiseKey: string) => {
      const raw = openingBatch[rawKey];
      if (typeof raw === 'string') return raw;
      const paise = openingBatch[paiseKey];
      return paise === undefined ? '' : (Number(paise) / 100).toFixed(2);
    };

    setBarcodeDraftId(draft.id);
    setExistingBarcodeProduct(null);
    setSku(String(details.sku ?? ''));
    setBarcode(draft.barcode);
    setShortCode(String(details.shortCode ?? ''));
    setName(String(details.name ?? ''));
    setCategory(String(details.category ?? 'Staples & Grains'));
    setUnit(String(details.unit ?? 'PCS'));
    setGstRate(String(details.gstRate ?? details.gstRatePercent ?? '5'));
    setTaxInclusive(details.taxInclusive !== false);
    setHsnCode(String(details.hsnCode ?? '1905'));
    setReorderLevel(String(details.reorderLevel ?? '10'));
    setBatchCode(String(openingBatch.batchCode ?? 'B-01'));
    setMrpRupees(restorePrice('mrpRupees', 'mrpPaise'));
    setPurRupees(restorePrice('purchaseRateRupees', 'purchaseRatePaise'));
    setSellRupees(restorePrice('sellingPriceRupees', 'sellingPricePaise'));
    setOpeningQty(String(openingBatch.openingQty ?? '20'));
    setExpiryDate(String(openingBatch.expiryDate ?? ''));
    setErrMsg(null);
    setMsg(`Resumed barcode draft ${draft.barcode}.`);
  };
  const restoreDraftRef = useRef(restoreDraft);
  restoreDraftRef.current = restoreDraft;

  useEffect(() => {
    if (!initialBarcode) return;
    let active = true;
    setShowAddProduct(true);
    void api.products.ensureBarcodeDraft(initialBarcode)
      .then((result) => {
        if (!active) return;
        const draft = unwrap(result);
        if (Array.isArray(draft)) {
          throw new Error('Unable to prepare the scanned barcode draft.');
        }
        if ('status' in draft) {
          restoreDraftRef.current(draft);
        } else {
          setExistingBarcodeProduct(draft);
          setBarcode(initialBarcode);
        }
      })
      .catch((e) => {
        if (active) setErrMsg((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [initialBarcode]);

  const closeAddProduct = async () => {
    try {
      await persistDraftDetails();
      setShowAddProduct(false);
    } catch (e) {
      setErrMsg((e as Error).message);
      setShowAddProduct(false);
    }
  };

  const resetNewProductForm = () => {
    if (barcodeDraftId) {
      void persistDraftDetails().catch((e) =>
        setErrMsg((e as Error).message)
      );
    }
    setBarcodeDraftId(null);
    setExistingBarcodeProduct(null);
    setSku('');
    setBarcode('');
    setShortCode('');
    setName('');
    setCategory('Staples & Grains');
    setUnit('PCS');
    setGstRate('5');
    setTaxInclusive(true);
    setHsnCode('1905');
    setReorderLevel('10');
    setBatchCode('B-01');
    setMrpRupees('100');
    setPurRupees('80');
    setSellRupees('95');
    setOpeningQty('20');
    setExpiryDate('');
    draftDetailsRef.current = null;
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

    if (existingBarcodeProduct) {
      setErrMsg('This barcode already belongs to an existing product. Add a new batch instead.');
      return;
    }

        try {
      const canContinue = await confirmDuplicateProduct(name, unit);

      if (!canContinue) return;

      const saveInput = {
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
        };

      if (barcodeDraftId) {
        unwrap(await api.products.saveBarcodeDraft(barcodeDraftId, saveInput));
      } else {
        unwrap(await api.products.save(saveInput));
      }

      setShowAddProduct(false);
      setSku('');
      setBarcode('');
      setShortCode('');
      setName('');
      setBarcodeDraftId(null);
      draftDetailsRef.current = null;
      await loadBarcodeDrafts();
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
            onClick={() => void handleImportPreview()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold"
          >
            Import Products
          </button>
          <button
            type="button"
            onClick={() => openAddExistingBatch()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-700 text-emerald-800 hover:bg-emerald-50 text-xs font-semibold"
          >
            <Layers className="w-4 h-4" /> Add Batch to Product
          </button>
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
                  {p.batches.filter((b) => b.stockQty > 0).map((b) => (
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
        onClose={() => void closeAddProduct()}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreateProduct} className="space-y-3 text-xs">
          {barcodeDrafts.length > 0 && (
            <section className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <div className="font-semibold text-amber-900">
                Incomplete barcode drafts
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {barcodeDrafts.map((draft) => (
                  <button
                    key={draft.id}
                    type="button"
                    onClick={() => restoreDraft(draft)}
                    className="rounded border border-amber-400 bg-white px-2.5 py-1.5 font-mono text-amber-900 hover:bg-amber-100"
                  >
                    {draft.barcode} · Resume
                  </button>
                ))}
              </div>
            </section>
          )}
          {loadingBarcodeDrafts && (
            <div className="text-slate-500">Loading saved drafts…</div>
          )}
          {barcodeDraftId && (
            <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              Incomplete – Details Required · Draft barcode: {barcode}
              <button
                type="button"
                onClick={resetNewProductForm}
                className="ml-3 underline"
              >
                Start a different product
              </button>
            </div>
          )}
          {existingBarcodeProduct && (
            <div className="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sky-900">
              Barcode already belongs to <strong>{existingBarcodeProduct.name}</strong>.
              {existingBarcodeProduct.isActive ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddProduct(false);
                    openAddExistingBatch(existingBarcodeProduct);
                  }}
                  className="ml-3 underline"
                >
                  Add a new batch to this product
                </button>
              ) : (
                <span className="ml-2">Reactivate the product before adding stock.</span>
              )}
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">SKU (Optional)</label>
              <input
                aria-label="SKU"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Auto-generated if empty"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Barcode</label>
              <input
                aria-label="Barcode"
                value={barcode}
                onChange={(e) => {
                  if (barcodeDraftId) {
                    void persistDraftDetails().catch((err) =>
                      setErrMsg((err as Error).message)
                    );
                  }
                  setBarcode(e.target.value);
                  setBarcodeDraftId(null);
                  setExistingBarcodeProduct(null);
                  setErrMsg(null);
                }}
                onBlur={async () => {
                  if (!barcode.trim()) return;
                  try {
                    const result = unwrap(await api.products.ensureBarcodeDraft(barcode));
                    if (Array.isArray(result)) return;
                    if ('status' in result && result.status === 'INCOMPLETE') {
                      setBarcodeDraftId(result.id);
                      setExistingBarcodeProduct(null);
                      setBarcodeDrafts((current) => [
                        result,
                        ...current.filter((draft) => draft.id !== result.id),
                      ]);
                      setMsg(`Incomplete - Details Required (${result.barcode})`);
                     } else if ('name' in result) {
                      setBarcodeDraftId(null);
                      setExistingBarcodeProduct(result);
                      setMsg(`Existing barcode identified: ${result.name}`);
                    }
                  } catch (err) {
                    setErrMsg((err as Error).message);
                  }
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Short Code</label>
              <input
                aria-label="Short Code"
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
                aria-label="Product Name *"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Category *</label>
              <input
                aria-label="Category *"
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
              onClick={() => void closeAddProduct()}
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

      <Modal
        open={showAddExistingBatch}
        title="Add a Batch to an Existing Product"
        onClose={() => {
          setShowAddExistingBatch(false);
          setSelectedBatchProduct(null);
        }}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreateExistingBatch} className="space-y-4 text-sm">
          <div>
            <label className="block font-medium mb-1">Find existing product</label>
            <input
              aria-label="Existing product search"
              value={existingProductSearch}
              onChange={(e) => {
                setExistingProductSearch(e.target.value);
                setSelectedBatchProduct(null);
              }}
              placeholder="Search by product name, SKU or barcode"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            {existingProductResults.length > 0 && !selectedBatchProduct && (
              <div className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-200">
                {existingProductResults.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => {
                      setSelectedBatchProduct(product);
                      setExistingProductSearch(`${product.name} (${product.sku || ''})`);
                      setErrMsg(null);
                    }}
                    className="block w-full border-b border-slate-100 px-3 py-2 text-left last:border-0 hover:bg-emerald-50"
                  >
                    <span className="font-semibold">{product.name}</span>
                    <span className="ml-2 text-slate-500">
                      SKU {product.sku || '—'} · {product.totalStock} {product.unit}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {existingProductSearch.trim() && existingProductResults.length === 0 && !selectedBatchProduct && (
              <p className="mt-2 text-xs text-slate-500">No matching active products.</p>
            )}
          </div>

          {selectedBatchProduct && (
            <>
              <div className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900">
                Selected: <strong>{selectedBatchProduct.name}</strong> · SKU {selectedBatchProduct.sku}
                <div className="text-xs">A new internal batch will be created. The product record will not be duplicated.</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Internal batch</label>
                  <input value="Auto-generated" readOnly className="w-full rounded border bg-slate-50 px-2 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">MRP ₹</label>
                  <input aria-label="New batch MRP" type="number" step="0.01" min="0.01" required value={newBatchMrp} onChange={(e) => setNewBatchMrp(e.target.value)} className="w-full rounded border px-2 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Purchase rate ₹</label>
                  <input aria-label="New batch purchase rate" type="number" step="0.01" min="0.01" required value={newBatchPurchaseRate} onChange={(e) => setNewBatchPurchaseRate(e.target.value)} className="w-full rounded border px-2 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Selling price ₹</label>
                  <input aria-label="New batch selling price" type="number" step="0.01" min="0.01" required value={newBatchSellingPrice} onChange={(e) => setNewBatchSellingPrice(e.target.value)} className="w-full rounded border px-2 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Opening quantity</label>
                  <input aria-label="New batch opening quantity" type="number" step="0.001" min="0.001" required value={newBatchOpeningQty} onChange={(e) => setNewBatchOpeningQty(e.target.value)} className="w-full rounded border px-2 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Expiry date</label>
                  <input type="date" value={newBatchExpiryDate} onChange={(e) => setNewBatchExpiryDate(e.target.value)} className="w-full rounded border px-2 py-2" />
                </div>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAddExistingBatch(false)} className="rounded-lg border px-4 py-2">
              Cancel
            </button>
            <button type="submit" disabled={!selectedBatchProduct || savingExistingBatch} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
              {savingExistingBatch ? 'Saving…' : 'Create Batch & Add Stock'}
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
      <Modal
        open={showImport}
        title="Import Products"
        subtitle={importPreview ? `${importPreview.fileName} (${importPreview.format})` : undefined}
        onClose={() => {
          if (!importing) {
            setShowImport(false);
            setImportPreview(null);
          }
        }}
        maxWidthClass="max-w-5xl"
      >
        {importPreview && (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 p-3">Rows: <b>{importPreview.totalRows}</b></div>
              <div className="rounded-lg bg-emerald-50 p-3 text-emerald-800">Valid: <b>{importPreview.validRows}</b></div>
              <div className="rounded-lg bg-red-50 p-3 text-red-700">Rejected: <b>{importPreview.rejectedRows}</b></div>
            </div>
            <div className="max-h-96 overflow-auto border rounded-lg">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    <th className="p-2 text-left">Row</th>
                    <th className="p-2 text-left">Product / SKU</th>
                    <th className="p-2 text-left">Status</th>
                    <th className="p-2 text-left">Errors</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.rows.map((row) => (
                    <tr key={row.rowNumber} className="border-t">
                      <td className="p-2">{row.rowNumber}</td>
                      <td className="p-2">{row.product ? `${row.product.name} / ${row.product.sku}` : '—'}</td>
                      <td className={`p-2 ${row.valid ? 'text-emerald-700' : 'text-red-700'}`}>
                        {row.valid ? 'Valid' : 'Rejected'}
                      </td>
                      <td className="p-2 text-red-700">{row.errors.join('; ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowImport(false);
                  setImportPreview(null);
                }}
                className="px-4 py-2 rounded-lg border"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importing || importPreview.validRows === 0}
                onClick={() => void handleConfirmImport()}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white disabled:opacity-50"
              >
                {importing ? 'Importing...' : `Import ${importPreview.validRows} Valid Product(s)`}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};