
import React, { useState } from 'react';
import { Scale, CheckCircle2 } from 'lucide-react';
import { Modal } from './Modal';
import type { Product, ProductBatch } from '@shared/types';
import { formatInrFromPaise } from '../../../electron/services/money';

interface WeightEntryModalProps {
  product: Product | null;
  batch: ProductBatch | null;
  onClose: () => void;
  onAdd: (product: Product, batch: ProductBatch, qty: number) => void;
}

export const WeightEntryModal: React.FC<WeightEntryModalProps> = ({
  product,
  batch,
  onClose,
  onAdd,
}) => {
  const [grams, setGrams] = useState('');

  if (!product || !batch) return null;

  const enteredGrams = Number(grams);
  const validWeight =
    grams.trim() !== '' &&
    Number.isInteger(enteredGrams) &&
    enteredGrams > 0 &&
    enteredGrams <= batch.stockQty * 1000;

  const qty = validWeight
    ? Math.round((enteredGrams / 1000) * 1000) / 1000
    : 0;

  const amountPaise = Math.round(qty * batch.sellingPricePaise);

  const handleAdd = () => {
    if (!validWeight) return;

    onAdd(product, batch, qty);
    setGrams('');
  };

  return (
    <Modal
      open={Boolean(product && batch)}
      title={`Enter Weight — ${product.name}`}
      subtitle={`Batch: ${batch.batchCode} • Price: ${formatInrFromPaise(batch.sellingPricePaise)}/KG`}
      onClose={onClose}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Scale className="w-4 h-4 text-emerald-700" />
            Available Stock
          </div>

          <div className="text-lg font-bold text-slate-900 mt-1">
            {batch.stockQty} KG
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Weight in Grams (g)
          </label>

          <input
            type="number"
            min="1"
            max={Math.floor(batch.stockQty * 1000)}
            step="1"
            value={grams}
            onChange={(e) => setGrams(e.target.value)}
            placeholder="Example: 750"
            className="w-full px-3 py-3 text-lg font-semibold rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />

          <p className="text-[11px] text-slate-500 mt-1">
            Enter weight in whole grams.
          </p>

          {grams.trim() !== '' && !validWeight && (
            <p className="text-xs text-red-600 mt-1">
              Enter a valid weight within available stock.
            </p>
          )}
        </div>

        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-slate-600">Weight</span>
            <span className="font-semibold text-slate-900">
              {qty.toFixed(3)} KG
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span className="text-slate-600">Price per KG</span>
            <span className="font-semibold text-slate-900">
              {formatInrFromPaise(batch.sellingPricePaise)}
            </span>
          </div>

          <div className="border-t border-emerald-200 pt-2 flex justify-between items-center">
            <span className="font-bold text-slate-900">Total Amount</span>
            <span className="text-xl font-extrabold text-emerald-700">
              {formatInrFromPaise(amountPaise)}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={!validWeight}
          onClick={handleAdd}
          className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4" />
          Add to Bill
        </button>
      </div>
    </Modal>
  );
};
