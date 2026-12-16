
import React, { useEffect, useState } from 'react';
import { Scale, CheckCircle2 } from 'lucide-react';
import { Modal } from './Modal';
import type { Product, ProductBatch, ScaleReading } from '@shared/types';
import { formatInrFromPaise } from '../../../electron/services/money';
import { api } from '../api';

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
  const [scaleReading, setScaleReading] = useState<ScaleReading | null>(null);

  useEffect(() => {
    const unsubscribe = api.weighing.onReading((event) => {
      if (event.type === 'reading') {
        setScaleReading(event.reading);
      } else if (
        !event.connected ||
        event.status.startsWith('Invalid scale') ||
        event.status.startsWith('Scale error')
      ) {
        setScaleReading(null);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!scaleReading) return;
    const timer = window.setInterval(() => {
      setScaleReading((current) => current ? { ...current } : null);
    }, 500);
    return () => window.clearInterval(timer);
  }, [scaleReading?.timestamp]);

  if (!product || !batch) return null;

  const enteredGrams = Number(grams);

  const validWeight =
    grams.trim() !== '' &&
    Number.isFinite(enteredGrams) &&
    enteredGrams > 0 &&
    enteredGrams <= batch.stockQty * 1000;

  const qty = validWeight
    ? Math.round((enteredGrams / 1000) * 1000) / 1000
    : 0;

  const amountPaise = Math.round(qty * batch.sellingPricePaise);
  const scaleReadingCurrent = Boolean(
    scaleReading &&
    Date.now() >= scaleReading.timestamp &&
    Date.now() - scaleReading.timestamp <= 2500
  );
  const validScaleReading = Boolean(
    scaleReading &&
    scaleReadingCurrent &&
    scaleReading.stable &&
    scaleReading.weightGrams >= 1 &&
    scaleReading.weightGrams <= batch.stockQty * 1000
  );

  const handleAdd = () => {
    if (!validWeight) return;

    onAdd(product, batch, qty);
    setGrams('');
  };

  const useScaleWeight = () => {
    if (!scaleReading || !validScaleReading) return;

    setGrams(String(scaleReading.weightGrams));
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
        {/* Available Stock */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Scale className="w-4 h-4 text-emerald-700" />
            Available Stock
          </div>

          <div className="text-lg font-bold text-slate-900 mt-1">
            {batch.stockQty} KG
          </div>
        </div>

        {/* Weighing Machine */}
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-blue-800">
            <Scale className="w-4 h-4" />
            Weighing Machine
          </div>

          {scaleReading ? (
            <>
              <p className="text-xl font-bold text-slate-900">
                {scaleReading.weightGrams} g
              </p>

              <p className="text-xs text-slate-600">
                {!scaleReadingCurrent
                  ? 'Reading expired; waiting for a fresh value'
                  : validScaleReading
                    ? 'Stable reading within available stock'
                    : 'Waiting for a stable, valid reading'}
              </p>

              <button
                type="button"
                disabled={!validScaleReading}
                onClick={useScaleWeight}
                className="w-full rounded-lg bg-blue-600 px-3 py-2 text-white font-semibold disabled:opacity-40"
              >
                Use Scale Weight
              </button>
              <p className="text-xs text-slate-600">
                Review the filled weight and select Add to Bill to confirm it.
              </p>
            </>
          ) : (
            <p className="text-sm text-slate-600">
              No scale reading received. You can enter weight manually below.
            </p>
          )}
        </div>

        {/* Manual Weight Entry */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Weight in Grams (g)
          </label>

          <input
            type="number"
            min="1"
            max={Math.floor(batch.stockQty * 1000)}
            step="0.001"
            value={grams}
            onChange={(e) => setGrams(e.target.value)}
            placeholder="Example: 750"
            className="w-full px-3 py-3 text-lg font-semibold rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />

          <p className="text-[11px] text-slate-500 mt-1">
            Enter weight in grams; supports up to 3 decimal places.
          </p>

          {grams.trim() !== '' && !validWeight && (
            <p className="text-xs text-red-600 mt-1">
              Enter a valid weight within available stock.
            </p>
          )}
        </div>

        {/* Amount Preview */}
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

        {/* Add to Bill */}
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
