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

function renderPurchases() {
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
      upiId: '',
      upiPayeeName: 'Test Store',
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
    },
  });
  render(<Purchases />);
  return user;
}

describe('Purchases UI', () => {
  it('clears product-specific values when another linked product is selected', async () => {
    const user = renderPurchases();
    const [supplierSelect, productSelect] = screen.getAllByRole('combobox');
    await screen.findByRole('option', { name: /Wheat \(W-12\)/ });

    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '5');
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter MRP'), '100');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '95');
    await user.selectOptions(productSelect, '12');

    expect(screen.getByPlaceholderText('Enter billed quantity')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter purchase rate')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter MRP')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter selling price')).toHaveValue(null);
    expect(screen.getByLabelText('Free quantity')).toHaveValue(0);
    expect(supplierSelect).toHaveValue('1');
  });

  it('clears entered prices and quantities when the supplier changes', async () => {
    const user = renderPurchases();
    const [supplierSelect, productSelect] = screen.getAllByRole('combobox');
    await screen.findByRole('option', { name: /Wheat \(W-12\)/ });
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '95');
    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '5');

    await user.selectOptions(supplierSelect, '2');
    await waitFor(() => expect(productSelect).toHaveValue('21'));
    expect(screen.getByPlaceholderText('Enter purchase rate')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter selling price')).toHaveValue(null);
    expect(screen.getByPlaceholderText('Enter billed quantity')).toHaveValue(null);
    expect(screen.getByLabelText('Free quantity')).toHaveValue(0);
  });

  it('requires warning acknowledgement, then allows a price above MRP', async () => {
    const user = renderPurchases();
    await screen.findByRole('option', { name: /Rice \(R-11\)/ });

    await user.type(screen.getByPlaceholderText('Enter billed quantity'), '1');
    await user.type(screen.getByPlaceholderText('Enter purchase rate'), '80');
    await user.type(screen.getByPlaceholderText('Enter MRP'), '50');
    await user.type(screen.getByPlaceholderText('Enter selling price'), '60');

    const submit = screen.getByRole('button', { name: 'Save Purchase Bill' });
    await user.click(submit);
    expect(await screen.findByText(/Acknowledge the purchase-rate warning/)).toBeInTheDocument();
    expect(mockApi.purchases.create).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText(/I have reviewed these prices/));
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

  it('records a supplier return against the selected product batch and refreshes history', async () => {
    const user = renderPurchases();
    const product = {
      id: 11,
      sku: 'R-11',
      barcode: null,
      shortCode: null,
      name: 'Rice',
      category: 'Grocery',
      unit: 'KG',
      gstRatePercent: 5,
      taxInclusive: true,
      hsnCode: '1006',
      reorderLevel: 10,
      isActive: true,
      totalStock: 8,
      defaultPricePaise: 7000,
      defaultMrpPaise: 10000,
      batches: [{
        id: 101,
        productId: 11,
        batchCode: 'B-RETURN-01',
        mrpPaise: 10000,
        purchaseRatePaise: 7000,
        sellingPricePaise: 9000,
        stockQty: 8,
        expiryDate: null,
        isActive: true,
        createdAt: '2026-12-16T00:00:00.000Z',
      }],
    };
    const returnRecord = {
      id: 5,
      returnNumber: 'RET-000005',
      supplierId: 1,
      supplierName: 'First Supplier',
      supplierCreditNoteNumber: 'CN-55',
      notes: null,
      totalPaise: 14000,
      createdAt: '2026-12-16T00:00:00.000Z',
      lines: [{
        id: 6,
        productId: 11,
        productName: 'Rice',
        batchId: 101,
        batchCode: 'B-RETURN-01',
        supplierBatchNumber: 'SUP-LOT-1',
        returnedQty: 2,
        unitCostPaise: 7000,
        lineTotalPaise: 14000,
      }],
    };
    vi.mocked(mockApi.products.list).mockResolvedValue({ ok: true, data: [product] });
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
    await user.type(screen.getByLabelText('Return product search'), 'Rice');
    await user.click(await screen.findByRole('button', { name: /Rice \(R-11\)/ }));
    await user.selectOptions(screen.getByLabelText('Return batch'), '101');
    await user.type(screen.getByLabelText('Return quantity'), '2');
    await user.type(screen.getByLabelText('Supplier credit note number'), 'CN-55');
    await user.click(screen.getByRole('button', { name: 'Record Supplier Return' }));

    await waitFor(() => {
      expect(mockApi.supplierReturns.create).toHaveBeenCalledWith({
        supplierId: 1,
        supplierCreditNoteNumber: 'CN-55',
        notes: null,
        lines: [{
          productId: 11,
          batchId: 101,
          returnedQty: 2,
        }],
      });
    });
    expect(await screen.findByText('RET-000005')).toBeInTheDocument();
    expect(screen.getByText('B-RETURN-01')).toBeInTheDocument();
  });
});
