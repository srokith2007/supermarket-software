import React from 'react';
import { Layers, Check } from 'lucide-react';
import { Modal } from './Modal';
import type { Product, ProductBatch } from '@shared/types';
import { formatInrFromPaise } from '../../../electron/services/money';

interface MultiMrpModalProps {
  product: Product | null;
  onClose: () => void;
  onSelectBatch: (product: Product, batch: ProductBatch) => void;
}

export const MultiMrpModal: React.FC<MultiMrpModalProps> = ({
  product,
  onClose,
  onSelectBatch,
}) => {
  if (!product) return null;

  return (
    <Modal
      open={Boolean(product)}
      title={`Select Batch & MRP — ${product.name}`}
      subtitle={`SKU: ${product.sku} • Unit: ${product.unit} • GST: ${product.gstRatePercent}%`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-2.5">
        {product.batches.map((b) => {
          const outOfStock = b.stockQty <= 0;
          return (
            <button
              key={b.id}
              type="button"
              disabled={outOfStock || !b.isActive}
              onClick={() => {
                onSelectBatch(product, b);
                onClose();
              }}
              className="w-full text-left p-3.5 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/40 disabled:opacity-45 disabled:hover:border-slate-200 disabled:hover:bg-white transition-all flex items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                    <Layers className="w-3 h-3 text-emerald-700" />
                    {b.batchCode}
                  </span>
                  {b.expiryDate && (
                    <span className="text-[11px] text-slate-500">Exp: {b.expiryDate}</span>
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                  MRP: <span className="line-through">{formatInrFromPaise(b.mrpPaise)}</span> • Stock:{' '}
                  <span className={outOfStock ? 'text-red-600 font-semibold' : 'text-slate-800 font-semibold'}>
                    {b.stockQty} {product.unit}
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-base font-bold text-emerald-700 tabular-nums">
                  {formatInrFromPaise(b.sellingPricePaise)}
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 mt-0.5">
                  <Check className="w-3 h-3" /> Add to Bill
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Modal>
  );
};
