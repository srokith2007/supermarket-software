import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SalesHistory } from '../../src/renderer/pages/SalesHistory';
import type { SaleRecord, StoreSettings } from '../../src/shared/types';
import { mockApi } from './setup';

const settings: StoreSettings = {
  storeName: 'Test Store',
  addressLine1: '',
  addressLine2: '',
  cityStatePin: '',
  gstin: '',
  stateCode: '33',
  phone: '',
  upiId: '',
  upiPayeeName: '',
  invoicePrefix: 'INV',
  purchasePrefix: 'PUR',
  lowStockThreshold: 5,
  pinEnabled: true,
};

const sale: SaleRecord = {
  id: 21,
  invoiceNumber: 'INV-TEST-0021',
  customerName: 'UI Test Customer',
  customerPhone: '9000000042',
  paymentMode: 'CASH',
  digitalPaymentMethod: null,
  cashAmountPaise: 12000,
  upiAmountPaise: 0,
  upiTxnRef: null,
  upiStatus: 'NONE',
  status: 'COMPLETED',
  cancelledReason: null,
  createdAt: '2026-12-16T10:00:00.000Z',
  lines: [{
    productId: 8,
    batchId: 9,
    productName: 'Test Rice',
    batchCode: 'B-01',
    hsnCode: '1006',
    unit: 'KG',
    qty: 1,
    mrpPaise: 12000,
    unitPricePaise: 10000,
    grossAmountPaise: 10000,
    discountPaise: 0,
    taxableAmountPaise: 9524,
    gstRatePercent: 5,
    cgstPaise: 238,
    sgstPaise: 238,
    igstPaise: 0,
    lineTotalPaise: 10000,
  }],
  subtotalPaise: 10000,
  itemDiscountPaise: 0,
  billDiscountPaise: 0,
  totalDiscountPaise: 0,
  taxablePaise: 9524,
  cgstPaise: 238,
  sgstPaise: 238,
  igstPaise: 0,
  roundOffPaise: 0,
  grandTotalPaise: 10000,
};

describe('Sales history UI', () => {
  it('debounces filter changes, opens the receipt, and submits cancellation with a reason', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.sales.list).mockResolvedValue({ ok: true, data: [sale] });
    vi.mocked(mockApi.sales.cancel).mockResolvedValue({ ok: true, data: sale });
    render(<SalesHistory settings={settings} />);

    expect(await screen.findByText(sale.invoiceNumber)).toBeInTheDocument();
    const filterSelects = screen.getAllByRole('combobox');
    await user.selectOptions(filterSelects[0], 'REGISTERED');
    await waitFor(() => {
      expect(mockApi.sales.list).toHaveBeenLastCalledWith(expect.objectContaining({
        customerType: 'REGISTERED',
        limit: 100,
      }));
    });

    await user.click(screen.getByRole('button', { name: /Receipt/ }));
    expect(await screen.findByRole('dialog', { name: `Receipt — ${sale.invoiceNumber}` })).toBeInTheDocument();
    expect(screen.getByText('Test Rice')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close/ }));

    await user.click(screen.getByRole('button', { name: /Cancel/ }));
    const dialog = await screen.findByRole('dialog', { name: `Cancel Bill ${sale.invoiceNumber}` });
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), 'Customer returned rice');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Cancellation' }));

    await waitFor(() =>
      expect(mockApi.sales.cancel).toHaveBeenCalledWith(sale.id, 'Customer returned rice')
    );
    expect(await screen.findByText(/restored batch stock/i)).toBeInTheDocument();
  });

  it('requests a filtered report and displays a no-results message', async () => {
    const user = userEvent.setup();
    vi.mocked(mockApi.sales.list).mockResolvedValue({ ok: true, data: [sale] });
    vi.mocked(mockApi.sales.listForReport).mockResolvedValue({ ok: true, data: [sale] });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<SalesHistory settings={settings} />);

    expect(await screen.findByText(sale.invoiceNumber)).toBeInTheDocument();
    const search = screen.getByPlaceholderText('Search invoice, customer, phone, UTR...');
    await user.type(search, 'UI Test Customer');
    await user.click(screen.getByRole('button', { name: 'Print Report' }));

    await waitFor(() =>
      expect(mockApi.sales.listForReport).toHaveBeenCalledWith(expect.objectContaining({
        search: 'UI Test Customer',
      }))
    );
    expect(await screen.findByText('SALES REPORT')).toBeInTheDocument();
    expect(screen.getAllByText('UI Test Customer').length).toBeGreaterThan(0);

    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(screen.queryByText('SALES REPORT')).not.toBeInTheDocument());
    vi.mocked(mockApi.sales.listForReport).mockResolvedValue({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: /Print Report/ }));
    expect(await screen.findByText('No sales found for the selected filters.')).toBeInTheDocument();
  });

  it('debounces sales searches and ignores stale responses', async () => {
    const user = userEvent.setup();
    let resolveInitial: ((result: { ok: true; data: SaleRecord[] }) => void) | null = null;
    let resolveSearch: ((result: { ok: true; data: SaleRecord[] }) => void) | null = null;
    vi.mocked(mockApi.sales.list).mockImplementation((filter) =>
      new Promise((resolve) => {
        if (filter?.search) resolveSearch = resolve;
        else resolveInitial = resolve;
      })
    );
    render(<SalesHistory settings={settings} />);
    await waitFor(() => expect(mockApi.sales.list).toHaveBeenCalledOnce());
    await user.type(
      screen.getByPlaceholderText('Search invoice, customer, phone, UTR...'),
      'UI Test Customer'
    );
    await waitFor(
      () => expect(mockApi.sales.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'UI Test Customer' })
      ),
      { timeout: 2000 }
    );

    await act(async () => {
      resolveSearch?.({ ok: true, data: [sale] });
    });
    expect(await screen.findByText(sale.invoiceNumber)).toBeInTheDocument();
    await act(async () => {
      resolveInitial?.({ ok: true, data: [] });
    });
    expect(screen.getByText(sale.invoiceNumber)).toBeInTheDocument();
  });
});
