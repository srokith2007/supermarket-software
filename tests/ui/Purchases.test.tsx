import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Purchases } from '../../src/renderer/pages/Purchases';
import { mockApi } from './setup';

const suppliers = [
  { id: 1, name: 'First Supplier', phone: null, gstin: null, stateCode: '33', address: null, isActive: true },
  { id: 2, name: 'Second Supplier', phone: null, gstin: null, stateCode: '33', address: null, isActive: true },
];

const firstSupplierProducts = [
  { id: 1, supplierId: 1, productId: 11, productName: 'Rice', sku: 'R-11', purchaseRatePaise: 7000, supplierProductCode: null },
  { id: 2, supplierId: 1, productId: 12, productName: 'Wheat', sku: 'W-12', purchaseRatePaise: 8000, supplierProductCode: null },
];

const secondSupplierProducts = [
  { id: 3, supplierId: 2, productId: 21, productName: 'Oil', sku: 'O-21', purchaseRatePaise: 9000, supplierProductCode: null },
];

async function renderPurchases() {
  const user = userEvent.setup();
  vi.mocked(mockApi.suppliers.list).mockResolvedValue({
    ok: true,
    data: suppliers,
  });
  vi.mocked(mockApi.suppliers.listProducts).mockImplementation((supplierId) =>
    Promise.resolve({
      ok: true,
      data: supplierId === 1 ? firstSupplierProducts : secondSupplierProducts,
    })
  );
  vi.mocked(mockApi.settings.get).mockResolvedValue({
    ok: true,
    data: {
      storeName: 'Test Store',
      addressLine1: '',
      addressLine2: '',
      cityStatePin: 'Chennai',
      gstin: '',
      stateCode: '33',
      phone: '',
      invoicePrefix: 'INV-',
      purchasePrefix: 'PUR-',
      lowStockThreshold: 10,
      pinEnabled: false,
    },
  });
  vi.mocked(mockApi.purchases.create).mockResolvedValue({
    ok: true,
    data: {
      id: 1,
      purchaseNumber: 'PUR-000001',
      supplierId: 1,
      supplierName: 'First Supplier',
      supplierGstin: null,
      supplierStateCode: '33',
      invoiceDate: '2026-12-16',
      supplierInvoiceNumber: null,
      subtotalPaise: 10000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 10000,
      notes: null,
      createdAt: '2026-12-16T00:00:00.000Z',
      isReversed: false,
    },
  });
  render(<Purchases />);
  await waitFor(() => expect(screen.getByLabelText('Supplier')).toHaveValue('1'));
  await screen.findByRole('option', { name: /Rice \(R-11\)/ });
  return user;
}

describe('Purchases UI', () => {
  it('clears product-specific values when another linked product is selected', async () => {
    const user = await renderPurchases();
    const supplierSelect = screen.getByLabelText('Supplier');
    const productSelect = screen.getByLabelText('Product 1');

    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '5');
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter MRP'), '100');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '95');
    await user.selectOptions(productSelect, '12');

    expect(screen.getByPlaceholderText('Enter billed quantity')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter purchase rate')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter MRP')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter selling price')).toHaveValue(null);
    expect(screen.getByLabelText('Free quantity 1')).toHaveValue(0);
    expect(supplierSelect).toHaveValue('1');
  });

  it('clears entered prices and quantities when the supplier changes', async () => {
    const user = await renderPurchases();
    const supplierSelect = screen.getByLabelText('Supplier');
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '95');
    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '5');

    await user.selectOptions(supplierSelect, '2');
    await waitFor(() => expect(screen.getByLabelText('Product 1')).toHaveValue('21'));
    expect(screen.getByPlaceholderText('Enter purchase rate')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter selling price')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter billed quantity')).toHaveValue(null);
    expect(screen.getByLabelText('Free quantity 1')).toHaveValue(0);
  });

  it('requires warning acknowledgement, then allows a price above MRP', async () => {
    const user = await renderPurchases();
    await screen.findByRole('option', { name: /Rice \(R-11\)/ });

    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '1');
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter MRP'), '50');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '60');

    const submit = screen.getByRole('button', { name: 'Save Purchase Bill' });
    await user.click(submit);
    expect(await screen.findByText(/Acknowledge the purchase-rate warning/)).toBeInTheDocument();
    expect(mockApi.purchases.create).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText(/I have reviewed this line's prices/));
    await user.click(submit);
    await waitFor(() => expect(mockApi.purchases.create).toHaveBeenCalledOnce());
    expect(vi.mocked(mockApi.purchases.create).mock.calls[0][0].lines[0]).toMatchObject({
      mrpPaise: 5000,
      purchaseRatePaise: 8000,
      sellingPricePaise: 6000,
      billedQty: 1,
      freeQty: 0,
    });
  });

  it('saves several purchase products with independent batch and tax details', async () => {
    const user = await renderPurchases();
    await screen.findByRole('option', { name: /Rice \(R-11\)/ });
    await user.type(screen.getByLabelText('Billed quantity 1'), '2');
    await user.type(screen.getByLabelText('Free quantity 1'), '1');
    await user.type(screen.getByLabelText('Purchase rate 1'), '80');
    await user.type(screen.getByLabelText('MRP 1'), '100');
    await user.type(screen.getByLabelText('Selling price 1'), '95');
    await user.type(screen.getByLabelText('Supplier batch number 1'), 'LOT-RICE');

    await user.click(screen.getByRole('button', { name: 'Add Product' }));
    await user.selectOptions(screen.getByLabelText('Product 2'), '12');
    await user.type(screen.getByLabelText('Billed quantity 2'), '3');
    await user.type(screen.getByLabelText('Purchase rate 2'), '50');
    await user.type(screen.getByLabelText('MRP 2'), '70');
    await user.type(screen.getByLabelText('Selling price 2'), '65');
    await user.selectOptions(screen.getByLabelText('GST rate 2'), '18');
    await user.selectOptions(screen.getByLabelText('Tax treatment 2'), 'exclusive');
    await user.type(screen.getByLabelText('Expiry date 2'), '2027-12-31');

    expect(screen.getByText('Purchase total:')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Purchase Bill' }));

    await waitFor(() => expect(mockApi.purchases.create).toHaveBeenCalledOnce());
    const lines = vi.mocked(mockApi.purchases.create).mock.calls[0][0].lines;
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      productId: 11,
      supplierBatchNumber: 'LOT-RICE',
      billedQty: 2,
      freeQty: 1,
      purchaseRatePaise: 8000,
      gstRatePercent: 5,
      taxInclusive: true,
    });
    expect(lines[1]).toMatchObject({
      productId: 12,
      billedQty: 3,
      purchaseRatePaise: 5000,
      gstRatePercent: 18,
      taxInclusive: false,
      expiryDate: '2027-12-31',
    });
  }, 15000);

  it('records multiple supplier returns against eligible original batches and refreshes history', async () => {
    const user = await renderPurchases();
    const eligibleItems = [
      {
        purchaseItemId: 1001,
        supplierId: 1,
        productId: 11,
        productName: 'Rice',
        sku: 'R-11',
        unit: 'KG',
        batchId: 101,
        batchCode: 'B-RETURN-RICE',
        supplierBatchNumber: 'SUP-LOT-1',
        purchaseNumbers: 'PUR-000101',
        purchaseDates: '2026-12-01',
        purchasedQty: 8,
        previouslyReturnedQty: 2,
        remainingQty: 6,
        availableQty: 5,
        purchaseRatePaise: 7000,
      },
      {
        purchaseItemId: 1002,
        supplierId: 1,
        productId: 12,
        productName: 'Wheat',
        sku: 'W-12',
        unit: 'KG',
        batchId: 102,
        batchCode: 'B-RETURN-WHEAT',
        supplierBatchNumber: 'SUP-LOT-2',
        purchaseNumbers: 'PUR-000102',
        purchaseDates: '2026-12-02',
        purchasedQty: 5,
        previouslyReturnedQty: 0,
        remainingQty: 5,
        availableQty: 4,
        purchaseRatePaise: 8000,
      },
    ];
    const returnRecord = {
      id: 5,
      returnNumber: 'RET-000005',
      supplierId: 1,
      supplierName: 'First Supplier',
      supplierCreditNoteNumber: 'CN-55',
      notes: null,
      totalPaise: 22000,
      createdAt: '2026-12-16T00:00:00.000Z',
      isReversed: false,
      lines: [
        {
          id: 6,
          purchaseItemId: 1001,
          productId: 11,
          productName: 'Rice',
          batchId: 101,
          batchCode: 'B-RETURN-RICE',
          supplierBatchNumber: 'SUP-LOT-1',
          returnedQty: 2,
          unitCostPaise: 7000,
          lineTotalPaise: 14000,
        },
        {
          id: 7,
          purchaseItemId: 1002,
          productId: 12,
          productName: 'Wheat',
          batchId: 102,
          batchCode: 'B-RETURN-WHEAT',
          supplierBatchNumber: 'SUP-LOT-2',
          returnedQty: 1,
          unitCostPaise: 8000,
          lineTotalPaise: 8000,
        },
      ],
    };
    vi.mocked(mockApi.supplierReturns.listEligible).mockResolvedValue({
      ok: true,
      data: eligibleItems,
    });
    vi.mocked(mockApi.supplierReturns.list).mockResolvedValue({
      ok: true,
      data: [returnRecord],
    });
    vi.mocked(mockApi.supplierReturns.create).mockResolvedValue({
      ok: true,
      data: returnRecord,
    });

    await screen.findByLabelText('Return supplier');
    await user.selectOptions(screen.getByLabelText('Return supplier'), '1');
    await user.selectOptions(screen.getByLabelText('Return product 1'), '11');
    await user.selectOptions(screen.getByLabelText('Original purchase batch 1'), '1001');
    await user.type(screen.getByLabelText('Return quantity 1'), '2');
    await user.click(screen.getByRole('button', { name: 'Add Return Product' }));
    await user.selectOptions(screen.getByLabelText('Return product 2'), '12');
    await user.selectOptions(screen.getByLabelText('Original purchase batch 2'), '1002');
    await user.type(screen.getByLabelText('Return quantity 2'), '1');
    await user.type(screen.getByLabelText('Supplier credit note number'), 'CN-55');
    await user.click(screen.getByRole('button', { name: 'Record Supplier Return' }));

    await waitFor(() => {
      expect(mockApi.supplierReturns.create).toHaveBeenCalledWith({
        supplierId: 1,
        supplierCreditNoteNumber: 'CN-55',
        notes: null,
        lines: [
          { productId: 11, purchaseItemId: 1001, batchId: 101, returnedQty: 2 },
          { productId: 12, purchaseItemId: 1002, batchId: 102, returnedQty: 1 },
        ],
      });
    });
    expect(await screen.findAllByText('RET-000005')).toHaveLength(2);
    expect(screen.getByText('B-RETURN-RICE')).toBeInTheDocument();
    expect(screen.getByText('B-RETURN-WHEAT')).toBeInTheDocument();
  });

  it('labels transaction actions as reversals and keeps reversed records visible', async () => {
    let purchaseReversed = false;
    let returnReversed = false;
    const purchaseRecord = {
      id: 8,
      purchaseNumber: 'PUR-000008',
      supplierId: 1,
      supplierName: 'First Supplier',
      supplierGstin: null,
      supplierStateCode: '33',
      invoiceDate: '2026-12-16',
      supplierInvoiceNumber: null,
      subtotalPaise: 10000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 10000,
      notes: null,
      createdAt: '2026-12-16T00:00:00.000Z',
      get isReversed() { return purchaseReversed; },
    };
    const returnRecord = {
      id: 9,
      returnNumber: 'RET-000009',
      supplierId: 1,
      supplierName: 'First Supplier',
      supplierCreditNoteNumber: null,
      notes: null,
      totalPaise: 7000,
      createdAt: '2026-12-16T00:00:00.000Z',
      get isReversed() { return returnReversed; },
      lines: [{
        id: 10,
        purchaseItemId: 1001,
        productId: 11,
        productName: 'Rice',
        batchId: 101,
        batchCode: 'B-REVERSAL',
        supplierBatchNumber: null,
        returnedQty: 1,
        unitCostPaise: 7000,
        lineTotalPaise: 7000,
      }],
    };
    vi.mocked(mockApi.purchases.list).mockImplementation(() =>
      Promise.resolve({ ok: true, data: [purchaseRecord] })
    );
    vi.mocked(mockApi.supplierReturns.list).mockImplementation(() =>
      Promise.resolve({ ok: true, data: [returnRecord] })
    );
    vi.mocked(mockApi.purchases.delete).mockImplementation(async () => {
      purchaseReversed = true;
      return { ok: true, data: { reversed: true } };
    });
    vi.mocked(mockApi.supplierReturns.delete).mockImplementation(async () => {
      returnReversed = true;
      return { ok: true, data: { reversed: true } };
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);

    try {
      const user = await renderPurchases();
      expect(await screen.findByText('PUR-000008')).toBeInTheDocument();
      expect(await screen.findByText('RET-000009')).toBeInTheDocument();
      const reverseButtons = screen.getAllByRole('button', { name: 'Reverse' });
      await user.click(reverseButtons[0]);
      await waitFor(() => expect(mockApi.purchases.delete).toHaveBeenCalledWith(8));
      expect(await screen.findAllByText('REVERSED')).toHaveLength(1);
      expect(screen.getByText('PUR-000008')).toBeInTheDocument();
      expect(screen.getByText('RET-000009')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Reverse' }));
      await waitFor(() => expect(mockApi.supplierReturns.delete).toHaveBeenCalledWith(9));
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls[0][0]).toContain('Reverse purchase');
      expect(confirm.mock.calls[1][0]).toContain('Reverse supplier return');
      expect(screen.getAllByText('REVERSED')).toHaveLength(2);
      expect(screen.queryByRole('button', { name: 'Reverse' })).not.toBeInTheDocument();
    } finally {
      confirm.mockRestore();
    }
  });
});
