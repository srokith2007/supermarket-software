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

describe('store configuration and backups UI', () => {
  it('removes UPI configuration and Diagnostic Logs while preserving scale settings', async () => {
    render(
      <SettingsBackup
        settings={settings}
        onSettingsUpdated={vi.fn()}
        onLockNow={vi.fn()}
      />
    );

    expect(screen.queryByLabelText(/UPI ID \(VPA\)/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/UPI Payee Name/)).not.toBeInTheDocument();
    expect(screen.queryByText('Diagnostic Logs')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export Diagnostic Logs/ })).not.toBeInTheDocument();
    expect(screen.getByText('Weighing Scale (RS232)')).toBeInTheDocument();
  });

  it('shows one automatic snapshot, exports it without creating another, and confirms restores', async () => {
    const user = userEvent.setup();
    const backup = {
      fileName: 'supermarket-pos-backup-latest.sqlite',
      fullPath: 'C:/temp/supermarket-pos-backup-latest.sqlite',
      sizeBytes: 1024,
      createdAt: '2026-12-16T10:00:00.000Z',
    };
    vi.mocked(mockApi.backup.list).mockResolvedValue({ ok: true, data: [backup] });
    vi.mocked(mockApi.backup.download).mockResolvedValue({
      ok: true,
      data: { cancelled: false, downloaded: true, filePath: 'C:/Downloads/shop.sqlite' },
    });
    vi.mocked(mockApi.backup.restore).mockResolvedValue({
      ok: true,
      data: { restored: true, safetyBackup: 'pre-restore-safety-latest.sqlite' },
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <SettingsBackup
        settings={settings}
        onSettingsUpdated={vi.fn()}
        onLockNow={vi.fn()}
      />
    );

    expect(await screen.findByText(/Only one automatic snapshot is kept/)).toBeInTheDocument();
    expect(await screen.findByText(/supermarket-pos-backup-latest\.sqlite/)).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Restore Backup' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Download Backup' }));
    await waitFor(() => expect(mockApi.backup.download).toHaveBeenCalledOnce());
    expect(mockApi.backup.create).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Restore Backup' }));
    expect(confirm).toHaveBeenCalled();
    expect(mockApi.backup.restore).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'Restore Backup' }));
    await waitFor(() => expect(mockApi.backup.restore).toHaveBeenCalledWith(
      backup.fileName
    ));

    vi.mocked(mockApi.backup.restoreFromFile).mockResolvedValue({
      ok: true,
      data: {
        restored: true,
        safetyBackup: 'pre-restore-safety-latest.sqlite',
      },
    });
    await user.click(screen.getByRole('button', { name: 'Restore from File' }));
    await waitFor(() => expect(mockApi.backup.restoreFromFile).toHaveBeenCalledOnce());
  });

  it('prevents downloading or restoring when no automatic snapshot exists', async () => {
    vi.mocked(mockApi.backup.list).mockResolvedValue({ ok: true, data: [] });
    render(
      <SettingsBackup
        settings={settings}
        onSettingsUpdated={vi.fn()}
        onLockNow={vi.fn()}
      />
    );

    expect(await screen.findByText('No automatic backup snapshot exists yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Backup' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Restore Backup' })).not.toBeInTheDocument();
  });
});
