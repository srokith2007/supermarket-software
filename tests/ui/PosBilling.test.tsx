import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PosBilling } from '../../src/renderer/pages/PosBilling';
import type { Product, SaleRecord, StoreSettings } from '../../src/shared/types';
import { mockApi } from './setup';

const settings: StoreSettings = {
  storeName: 'Test Store',
  addressLine1: '',
  addressLine2: '',
  cityStatePin: '',
  gstin: '',
  stateCode: '33',
  phone: '',
  invoicePrefix: 'INV',
  purchasePrefix: 'PUR',
  lowStockThreshold: 5,
  pinEnabled: true,
};

const rice: Product = {
  id: 8,
  sku: 'RICE-008',
  barcode: '8900000008',
  shortCode: 'RICE8',
  name: 'Loose Rice',
  category: 'Grains',
  unit: 'KG',
  gstRatePercent: 5,
  taxInclusive: true,
  hsnCode: '1006',
  reorderLevel: 1,
  isActive: true,
  batches: [{
    id: 9,
    productId: 8,
    batchCode: 'B-01',
    mrpPaise: 12000,
    purchaseRatePaise: 7000,
    sellingPricePaise: 10000,
    stockQty: 2,
    expiryDate: null,
    isActive: true,
    createdAt: '2026-01-01',
  }],
  totalStock: 2,
  defaultPricePaise: 10000,
  defaultMrpPaise: 12000,
};

const completedSale: SaleRecord = {
  id: 21,
  invoiceNumber: 'INV-UI-OK',
  customerName: null,
  customerPhone: null,
  paymentMode: 'CASH',
  digitalPaymentMethod: null,
  cashAmountPaise: 7500,
  upiAmountPaise: 0,
  upiTxnRef: null,
  upiStatus: 'NONE',
  status: 'COMPLETED',
  cancelledReason: null,
  createdAt: '2026-12-16T10:00:00.000Z',
  lines: [{
    productId: rice.id,
    batchId: rice.batches[0].id,
    productName: rice.name,
    batchCode: rice.batches[0].batchCode,
    hsnCode: rice.hsnCode,
    unit: rice.unit,
    qty: 0.75,
    mrpPaise: rice.batches[0].mrpPaise,
    unitPricePaise: rice.batches[0].sellingPricePaise,
    grossAmountPaise: 7500,
    discountPaise: 0,
    taxableAmountPaise: 7143,
    gstRatePercent: rice.gstRatePercent,
    cgstPaise: 179,
    sgstPaise: 178,
    igstPaise: 0,
    lineTotalPaise: 7500,
  }],
  subtotalPaise: 7500,
  itemDiscountPaise: 0,
  billDiscountPaise: 0,
  totalDiscountPaise: 0,
  taxablePaise: 7143,
  cgstPaise: 179,
  sgstPaise: 178,
  igstPaise: 0,
  roundOffPaise: 0,
  grandTotalPaise: 7500,
};

describe('POS billing UI', () => {
  it('searches products, adds a manually weighed item, and reports checkout errors', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [rice] });
    vi.mocked(mockApi.sales.preview).mockResolvedValue({
      ok: true,
      data: {
        lines: [],
        subtotalPaise: 7500,
        itemDiscountPaise: 0,
        billDiscountPaise: 0,
        totalDiscountPaise: 0,
        taxablePaise: 7143,
        cgstPaise: 179,
        sgstPaise: 178,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 7500,
      },
    });
    vi.mocked(mockApi.sales.create).mockResolvedValue({
      ok: false,
      error: { code: 'INSUFFICIENT_STOCK', message: 'Stock changed. Refresh and retry.' },
    });
    render(<PosBilling settings={settings} />);

    const search = screen.getByPlaceholderText(
      'Scan barcode, enter short code, or search item name...'
    );
    await user.type(search, 'RICE8');
    await user.click(await screen.findByRole('button', { name: /Loose Rice/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Example: 750'), '750');
    await user.click(screen.getByRole('button', { name: 'Add to Bill' }));

    expect(await screen.findAllByText('Loose Rice')).toHaveLength(2);
    await waitFor(() => expect(mockApi.sales.preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Complete & Print Bill' }));

    await waitFor(() =>
      expect(mockApi.sales.create).toHaveBeenCalledWith(expect.objectContaining({
        items: [{ productId: rice.id, batchId: rice.batches[0].id, qty: 0.75, discountPaise: 0 }],
        customerStateCode: '33',
        paymentMode: 'CASH',
      }))
    );
    expect(await screen.findByText('Stock changed. Refresh and retry.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Scan barcode, enter short code, or search item name...')).toBeInTheDocument();
  });

  it('keeps the product list interactive while filtering by barcode and reports missing scans', async () => {
    const user = userEvent.setup();
    const onAddUnknownBarcode = vi.fn();
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [rice] });
    render(
      <PosBilling
        settings={settings}
        onAddUnknownBarcode={onAddUnknownBarcode}
      />
    );

    const search = screen.getByPlaceholderText(
      'Scan barcode, enter short code, or search item name...'
    );
    await user.type(search, '8900000008');
    expect(await screen.findByRole('button', { name: /Loose Rice/ })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'UNKNOWN-BARCODE{Enter}');

    expect(await screen.findByText('Product Not Found: UNKNOWN-BARCODE')).toBeInTheDocument();
    expect(mockApi.products.lookup).toHaveBeenCalledWith('UNKNOWN-BARCODE');
    expect(await screen.findByRole('button', { name: /Loose Rice/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Product' }));
    expect(onAddUnknownBarcode).toHaveBeenCalledWith('UNKNOWN-BARCODE');
  });

  it('uses the complete search value when a pause splits a barcode-like entry', async () => {
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [rice] });
    vi.mocked(mockApi.products.lookup).mockResolvedValue({ ok: true, data: [] });
    render(<PosBilling settings={settings} />);

    const search = screen.getByPlaceholderText(
      'Scan barcode, enter short code, or search item name...'
    );
    const code = 'UNKNOWN-BARCODE';
    fireEvent.change(search, { target: { value: code } });

    const times = [
      1000,
      1200,
      ...Array.from({ length: code.length - 2 }, (_, index) => 1210 + index * 10),
      1340,
    ];
    vi.spyOn(Date, 'now').mockImplementation(() => times.shift() ?? 1400);

    for (const key of code) {
      fireEvent.keyDown(search, { key });
    }
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(await screen.findByText('Product Not Found: UNKNOWN-BARCODE')).toBeInTheDocument();
    expect(mockApi.products.lookup).toHaveBeenCalledWith(code);
  });

  it('debounces product search and ignores an older initial-load response', async () => {
    const user = userEvent.setup();
    let resolveInitial: ((result: { ok: true; data: Product[] }) => void) | null = null;
    let resolveSearch: ((result: { ok: true; data: Product[] }) => void) | null = null;
    vi.mocked(mockApi.products.list).mockImplementation((query) =>
      new Promise((resolve) => {
        if (query) resolveSearch = resolve;
        else resolveInitial = resolve;
      })
    );
    render(<PosBilling settings={settings} />);
    await waitFor(() =>
      expect(mockApi.products.list).toHaveBeenCalledWith(undefined, true)
    );

    await user.type(
      screen.getByPlaceholderText('Scan barcode, enter short code, or search item name...'),
      'Rice'
    );
    await waitFor(() =>
      expect(mockApi.products.list).toHaveBeenCalledWith('Rice', true),
      { timeout: 1500 }
    );

    await act(async () => {
      resolveSearch?.({ ok: true, data: [rice] });
    });
    expect(await screen.findByRole('button', { name: /Loose Rice/ })).toBeInTheDocument();

    await act(async () => {
      resolveInitial?.({ ok: true, data: [] });
    });
    expect(screen.getByRole('button', { name: /Loose Rice/ })).toBeInTheDocument();
    expect(mockApi.products.list).toHaveBeenCalledTimes(2);
  });

  it('completes a cash bill and opens its receipt', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [rice] });
    vi.mocked(mockApi.sales.preview).mockResolvedValue({
      ok: true,
      data: {
        lines: completedSale.lines,
        subtotalPaise: 7500,
        itemDiscountPaise: 0,
        billDiscountPaise: 0,
        totalDiscountPaise: 0,
        taxablePaise: 7143,
        cgstPaise: 179,
        sgstPaise: 178,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 7500,
      },
    });
    vi.mocked(mockApi.sales.create).mockResolvedValue({ ok: true, data: completedSale });
    render(<PosBilling settings={settings} />);

    await user.click(await screen.findByRole('button', { name: /Loose Rice/ }));
    await user.type(screen.getByPlaceholderText('Example: 750'), '750');
    await user.click(screen.getByRole('button', { name: 'Add to Bill' }));
    await waitFor(() => expect(mockApi.sales.preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Complete & Print Bill' }));

    expect(await screen.findByRole('dialog', { name: /Invoice INV-UI-OK Created/ })).toBeInTheDocument();
    expect(mockApi.sales.create).toHaveBeenCalledWith(expect.objectContaining({
      items: [{ productId: rice.id, batchId: rice.batches[0].id, qty: 0.75, discountPaise: 0 }],
      paymentMode: 'CASH',
    }));
  });

  it('finds and submits a sale for product 100 after the initial 60-item page', async () => {
    const user = userEvent.setup();
    const catalog: Product[] = Array.from({ length: 100 }, (_, index) => ({
      ...rice,
      id: index + 1,
      sku: `CAT-${String(index + 1).padStart(3, '0')}`,
      barcode: `CAT-BAR-${index + 1}`,
      name: `Catalog Product ${String(index + 1).padStart(3, '0')}`,
      batches: rice.batches.map((batch) => ({
        ...batch,
        id: index + 1,
        productId: index + 1,
      })),
    }));
    const outsideProduct: Product = {
      ...rice,
      id: 101,
      sku: 'ZZZ-CATALOG-101',
      barcode: 'ZZZ-BAR-101',
      name: 'ZZZ Product Beyond Initial Page',
      unit: 'PCS',
      batches: rice.batches.map((batch) => ({
        ...batch,
        id: 101,
        productId: 101,
      })),
    };
    vi.mocked(mockApi.products.list).mockImplementation((query) =>
      Promise.resolve({ ok: true, data: query ? [outsideProduct] : catalog.slice(0, 60) })
    );
    vi.mocked(mockApi.sales.preview).mockResolvedValue({
      ok: true,
      data: {
        lines: [],
        subtotalPaise: 10000,
        itemDiscountPaise: 0,
        billDiscountPaise: 0,
        totalDiscountPaise: 0,
        taxablePaise: 10000,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 10000,
      },
    });
    vi.mocked(mockApi.sales.create).mockResolvedValue({
      ok: true,
      data: {
        ...completedSale,
        id: 101,
        invoiceNumber: 'INV-CAT-101',
      },
    });
    render(<PosBilling settings={settings} />);

    expect(await screen.findByRole('button', { name: /Catalog Product 060/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ZZZ Product Beyond Initial Page/ })).not.toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText('Scan barcode, enter short code, or search item name...'),
      'ZZZ-CATALOG-101'
    );
    await user.click(await screen.findByRole('button', { name: /ZZZ Product Beyond Initial Page/ }));
    expect(await screen.findAllByText('ZZZ Product Beyond Initial Page')).toHaveLength(2);
    await waitFor(() => expect(mockApi.sales.preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Complete & Print Bill' }));

    await waitFor(() =>
      expect(mockApi.sales.create).toHaveBeenCalledWith(expect.objectContaining({
        items: [{ productId: 101, batchId: 0, qty: 1, discountPaise: 0 }],
      }))
    );
    expect(await screen.findByRole('dialog', { name: /Invoice INV-CAT-101 Created/ }))
      .toBeInTheDocument();
  }, 15000);
});
