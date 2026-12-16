import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SettingsBackup } from '../../src/renderer/pages/SettingsBackup';
import type { ScaleConfig, ScaleEvent, StoreSettings } from '../../src/shared/types';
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

const defaultScaleConfig: ScaleConfig = {
  enabled: false,
  path: '',
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  maxCapacityKg: 30,
  format: 'unit-suffix',
};

describe('RS232 settings UI', () => {
  it('keeps scale optional, tests a selected port, and persists the configuration', async () => {
    const user = userEvent.setup();
    const onSettingsUpdated = vi.fn();
    let emitScaleEvent: ((event: ScaleEvent) => void) | null = null;
    const savedSettings = { ...settings, scaleConfig: { ...defaultScaleConfig, enabled: true, path: 'COM4' } };
    vi.mocked(mockApi.weighing.listPorts).mockResolvedValue({
      ok: true,
      data: [{ path: 'COM4', manufacturer: 'Test Scale' }],
    });
    vi.mocked(mockApi.settings.update).mockResolvedValue({ ok: true, data: savedSettings });
    vi.mocked(mockApi.weighing.connect).mockResolvedValue({
      ok: true,
      data: { connected: true },
    });
    vi.mocked(mockApi.weighing.onReading).mockImplementation((callback) => {
      emitScaleEvent = callback;
      return () => {};
    });
    render(
      <SettingsBackup
        settings={settings}
        onSettingsUpdated={onSettingsUpdated}
        onLockNow={vi.fn()}
      />
    );

    const enable = screen.getByRole('checkbox', { name: /Enable optional RS232/ });
    expect(enable).not.toBeChecked();
    await user.click(enable);
    await user.selectOptions(screen.getByLabelText('Scale COM port'), 'COM4');
    await user.selectOptions(screen.getByLabelText('Scale output format'), 'status-prefixed');
    await user.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => expect(mockApi.weighing.testConnection).toHaveBeenCalledWith({
      ...defaultScaleConfig,
      enabled: true,
      path: 'COM4',
      format: 'status-prefixed',
    }));
    expect(await screen.findByText(/Test passed - valid scale data received/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Connect Scale' }));
    await waitFor(() => expect(mockApi.weighing.connect).toHaveBeenCalledOnce());
    act(() => emitScaleEvent?.({
      type: 'reading',
      reading: { weightGrams: 750, weightKg: 0.75, stable: true, timestamp: Date.now() },
    }));
    expect(await screen.findByText('0.750 kg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('No scale reading received.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Scale Settings' }));
    await waitFor(() =>
      expect(mockApi.settings.update).toHaveBeenCalledWith({
        scaleConfig: {
          ...defaultScaleConfig,
          enabled: true,
          path: 'COM4',
          format: 'status-prefixed',
        },
      })
    );
    expect(onSettingsUpdated).toHaveBeenCalledWith(savedSettings);
  });
});
