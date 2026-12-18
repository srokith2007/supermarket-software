import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProductsStock } from '../../src/renderer/pages/ProductsStock';
import type { Product, ProductBarcodeDraft } from '../../src/shared/types';
import { mockApi } from './setup';

const tea: Product = {
  id: 10,
  sku: 'SKU-TEA-10',
  barcode: '8900000010',
  shortCode: 'TEA10',
  name: 'Tea',
  category: 'Grocery',
  unit: 'KG',
  gstRatePercent: 5,
  taxInclusive: true,
  hsnCode: '0902',
  reorderLevel: 2,
  isActive: true,
  batches: [{
    id: 101,
    productId: 10,
    batchCode: 'B-01',
    mrpPaise: 12000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 10000,
    stockQty: 12,
    expiryDate: '2027-01-01',
    isActive: true,
    createdAt: '2026-01-01',
  }],
  totalStock: 12,
  defaultPricePaise: 10000,
  defaultMrpPaise: 12000,
};

const listDraft = (
  id: number,
  details: Record<string, unknown> | null = null
): ProductBarcodeDraft => ({
  id,
  barcode: '8900000055',
  status: 'INCOMPLETE',
  productId: null,
  details,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

describe('Products and Inventory UI', () => {
  it('opens a barcode draft from an unknown POS scan with the barcode prefilled', async () => {
    const draft = listDraft(55);
    vi.mocked(mockApi.products.ensureBarcodeDraft).mockResolvedValue({
      ok: true,
      data: draft,
    });
    vi.mocked(mockApi.products.listBarcodeDrafts).mockResolvedValue({
      ok: true,
      data: [draft],
    });
    render(<ProductsStock initialBarcode={draft.barcode} />);

    expect(await screen.findByRole('heading', { name: 'Add Product & Opening Batch' }))
      .toBeInTheDocument();
    expect(screen.getByLabelText('Barcode')).toHaveValue(draft.barcode);
    expect(mockApi.products.ensureBarcodeDraft).toHaveBeenCalledWith(draft.barcode);
  });

  it('searches and selects an existing product to create a new batch, not a product', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.products.list).mockImplementation((query) =>
      Promise.resolve({ ok: true, data: query ? [tea] : [] })
    );
    render(<ProductsStock />);

    await user.click(screen.getByRole('button', { name: /Add Batch to Product/ }));
    await user.type(screen.getByLabelText('Existing product search'), 'Tea');
    const result = await screen.findByRole('button', { name: /Tea/ });
    await user.click(result);

    await user.type(screen.getByLabelText('New batch MRP'), '50');
    await user.type(screen.getByLabelText('New batch purchase rate'), '40');
    await user.type(screen.getByLabelText('New batch selling price'), '60');
    await user.type(screen.getByLabelText('New batch opening quantity'), '4');
    await user.click(screen.getByRole('button', { name: 'Create Batch & Add Stock' }));

    await waitFor(() => expect(mockApi.batches.save).toHaveBeenCalledOnce());
    expect(vi.mocked(mockApi.batches.save).mock.calls[0][0]).toMatchObject({
      productId: tea.id,
      batchCode: '',
      mrpPaise: 5000,
      purchaseRatePaise: 4000,
      sellingPricePaise: 6000,
      openingQty: 4,
    });
    expect(mockApi.products.save).not.toHaveBeenCalled();
  });

  it('shows inventory batches and product total stock, and edits prices without sending stock changes', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [tea] });
    render(<ProductsStock />);

    expect(await screen.findByText('B-01')).toBeInTheDocument();
    expect(screen.getByText('MRP ₹120.00')).toBeInTheDocument();
    expect(screen.getByText('→ Sell ₹100.00')).toBeInTheDocument();
    expect(screen.getByText('12 KG')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Product' });
    const nameInput = within(dialog).getByDisplayValue('Tea');
    await user.clear(nameInput);
    await user.type(nameInput, 'Premium Tea');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockApi.products.save).toHaveBeenCalledOnce());
    const input = vi.mocked(mockApi.products.save).mock.calls[0][0];
    expect(input.name).toBe('Premium Tea');
    expect(input.batchUpdates?.[0]).toMatchObject({
      id: 101,
      mrpPaise: 12000,
      sellingPricePaise: 10000,
    });
    expect(input.batchUpdates?.[0]).not.toHaveProperty('stockQty');
  });

  it('creates, autosaves, restores, and activates a barcode draft through user actions', async () => {
    const user = userEvent.setup();
    let savedDraft: ProductBarcodeDraft | null = null;
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [] });
    vi.mocked(mockApi.products.listBarcodeDrafts).mockImplementation(() =>
      Promise.resolve({ ok: true, data: savedDraft ? [savedDraft] : [] })
    );
    vi.mocked(mockApi.products.ensureBarcodeDraft).mockImplementation(() => {
      savedDraft = listDraft(55);
      return Promise.resolve({ ok: true, data: savedDraft });
    });
    vi.mocked(mockApi.products.saveBarcodeDraftDetails).mockImplementation((id, details) => {
      savedDraft = {
        ...listDraft(id, details),
        updatedAt: '2026-12-16T00:00:00.000Z',
      };
      return Promise.resolve({ ok: true, data: savedDraft });
    });

    const view = render(<ProductsStock />);
    await user.click(screen.getByRole('button', { name: /New Product/ }));
    const barcodeInput = screen.getByLabelText('Barcode');
    await user.type(barcodeInput, '8900000055');
    fireEvent.blur(barcodeInput);
    expect(await screen.findByText(/Incomplete – Details Required/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Product Name *'));
    await user.type(screen.getByLabelText('Product Name *'), 'Drafted Tea');
    await waitFor(() => expect(mockApi.products.saveBarcodeDraftDetails).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    view.unmount();
    render(<ProductsStock />);
    await user.click(screen.getByRole('button', { name: /New Product/ }));
    await user.click(await screen.findByRole('button', { name: /8900000055.*Resume/ }));
    expect(screen.getByLabelText('Product Name *')).toHaveValue('Drafted Tea');

    await user.click(screen.getByRole('button', { name: 'Save Product' }));
    await waitFor(() => expect(mockApi.products.saveBarcodeDraft).toHaveBeenCalledOnce());
    expect(vi.mocked(mockApi.products.saveBarcodeDraft).mock.calls[0][0]).toBe(55);
  });
});
