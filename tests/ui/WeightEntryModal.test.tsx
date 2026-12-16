import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WeightEntryModal } from '../../src/renderer/components/WeightEntryModal';
import type { Product, ProductBatch, ScaleEvent } from '../../src/shared/types';
import { mockApi } from './setup';

const product: Product = {
  id: 8,
  sku: 'KG-008',
  barcode: null,
  shortCode: null,
  name: 'Loose Rice',
  category: 'Grains',
  unit: 'KG',
  gstRatePercent: 5,
  taxInclusive: true,
  hsnCode: '1006',
  reorderLevel: 1,
  isActive: true,
  batches: [],
  totalStock: 2,
  defaultPricePaise: 10000,
  defaultMrpPaise: 12000,
};

const batch: ProductBatch = {
  id: 9,
  productId: product.id,
  batchCode: 'B-01',
  mrpPaise: 12000,
  purchaseRatePaise: 7000,
  sellingPricePaise: 10000,
  stockQty: 2,
  expiryDate: null,
  isActive: true,
  createdAt: '2026-01-01',
};

describe('manual weight entry', () => {
  it('accepts a manually entered KG amount without a connected scale', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    vi.mocked(mockApi.weighing.onReading).mockReturnValue(() => {});
    render(
      <WeightEntryModal
        product={product}
        batch={batch}
        onClose={vi.fn()}
        onAdd={onAdd}
      />
    );

    await user.type(screen.getByPlaceholderText('Example: 750'), '750');
    expect(screen.getByText('No scale reading received. You can enter weight manually below.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add to Bill' }));

    expect(onAdd).toHaveBeenCalledWith(product, batch, 0.75);
  });

  it('rejects manual weights above available stock', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    render(
      <WeightEntryModal
        product={product}
        batch={batch}
        onClose={vi.fn()}
        onAdd={onAdd}
      />
    );

    await user.type(screen.getByPlaceholderText('Example: 750'), '2001');
    expect(screen.getByText('Enter a valid weight within available stock.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to Bill' })).toBeDisabled();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('rejects unstable, stale and over-stock scale readings while preserving manual fallback after disconnect', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    let emitScaleEvent: ((event: ScaleEvent) => void) | null = null;
    vi.mocked(mockApi.weighing.onReading).mockImplementation((callback) => {
      emitScaleEvent = callback;
      return () => {};
    });
    render(
      <WeightEntryModal
        product={product}
        batch={batch}
        onClose={vi.fn()}
        onAdd={onAdd}
      />
    );

    const emit = (event: ScaleEvent) => {
      act(() => emitScaleEvent?.(event));
    };
    emit({
      type: 'reading',
      reading: { weightGrams: 500, weightKg: 0.5, stable: false, timestamp: Date.now() },
    });
    expect(screen.getByRole('button', { name: 'Use Scale Weight' })).toBeDisabled();

    emit({
      type: 'reading',
      reading: { weightGrams: 3000, weightKg: 3, stable: true, timestamp: Date.now() },
    });
    expect(screen.getByRole('button', { name: 'Use Scale Weight' })).toBeDisabled();

    emit({
      type: 'reading',
      reading: { weightGrams: 500, weightKg: 0.5, stable: true, timestamp: Date.now() - 3000 },
    });
    expect(screen.getByRole('button', { name: 'Use Scale Weight' })).toBeDisabled();

    emit({
      type: 'reading',
      reading: { weightGrams: 500, weightKg: 0.5, stable: true, timestamp: Date.now() },
    });
    const useReading = screen.getByRole('button', { name: 'Use Scale Weight' });
    expect(useReading).toBeEnabled();
    await user.click(useReading);
    expect(screen.getByPlaceholderText('Example: 750')).toHaveValue(500);

    emit({
      type: 'status',
      status: 'Invalid scale weight received. Check the scale and its output format.',
      connected: true,
    });
    expect(screen.getByText('No scale reading received. You can enter weight manually below.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to Bill' })).toBeEnabled();

    emit({ type: 'status', status: 'Disconnected', connected: false });
    await user.click(screen.getByRole('button', { name: 'Add to Bill' }));
    expect(onAdd).toHaveBeenCalledWith(product, batch, 0.5);
  });
});
