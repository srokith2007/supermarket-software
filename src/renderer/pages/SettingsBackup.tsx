
import React, { useEffect, useState } from 'react';
import {
  Database,
  RotateCcw,
  Save,
  Lock,
  FileDown,
  Scale,
  RefreshCw,
} from 'lucide-react';
import { api, unwrap } from '../api';
import type {
  BackupInfo,
  StoreSettings,
  ScaleConfig,
  ScalePortInfo,
  ScaleReading,
} from '@shared/types';

const DEFAULT_SCALE_CONFIG: ScaleConfig = {
  enabled: false,
  path: '',
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  maxCapacityKg: 30,
  format: 'unit-suffix',
};

interface SettingsBackupProps {
  settings: StoreSettings;
  onSettingsUpdated: (next: StoreSettings) => void;
  onLockNow: () => void;
}

export const SettingsBackup: React.FC<SettingsBackupProps> = ({
  settings,
  onSettingsUpdated,
  onLockNow,
}) => {
  const [form, setForm] = useState<StoreSettings>(settings);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportingLogs, setExportingLogs] = useState(false);

  const [scalePorts, setScalePorts] = useState<ScalePortInfo[]>([]);
  const [scaleConfig, setScaleConfig] = useState<ScaleConfig>(
    settings.scaleConfig ?? DEFAULT_SCALE_CONFIG
  );
  const [scaleConnected, setScaleConnected] = useState(false);
  const [scaleReading, setScaleReading] = useState<ScaleReading | null>(null);
  const [scaleStatus, setScaleStatus] = useState('Disconnected');

  useEffect(() => {
    setForm(settings);
    setScaleConfig(settings.scaleConfig ?? DEFAULT_SCALE_CONFIG);
  }, [settings]);

  useEffect(() => {
    const unsubscribe = api.weighing.onReading((event) => {
      if (event.type === 'reading') {
        setScaleReading(event.reading);
      } else {
        setScaleStatus(event.status);
        setScaleConnected(event.connected);
        if (
          !event.connected ||
          event.status.startsWith('Invalid scale') ||
          event.status.startsWith('Scale error')
        ) {
          setScaleReading(null);
        }
      }
    });

    return unsubscribe;
  }, []);

  const loadBackups = async () => {
    try {
      setBackups(unwrap(await api.backup.list()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleScaleTest = async () => {
    if (!scaleConfig.path) {
      setError('Select a COM port first.');
      return;
    }

    setError(null);
    setScaleStatus('Testing serial output...');
    try {
      unwrap(await api.weighing.testConnection(scaleConfig));
      setScaleStatus('Test passed - valid scale data received.');
    } catch (e) {
      setScaleStatus('Test failed');
      setError((e as Error).message);
    }
  };

  const handleSaveScaleSettings = async () => {
    setError(null);
    setStatus(null);
    try {
      const updated = unwrap(await api.settings.update({ scaleConfig }));
      onSettingsUpdated(updated);
      setStatus('RS232 scale settings saved.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadScalePorts = async () => {
    setError(null);
    try {
      setScalePorts(unwrap(await api.weighing.listPorts()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleScaleConnect = async () => {
    if (!scaleConfig.enabled) {
      setError('Enable RS232 integration before connecting.');
      return;
    }

    if (!scaleConfig.path) {
      setError('Select a COM port first.');
      return;
    }

    setError(null);
    setScaleStatus('Connecting...');

    try {
      const result = unwrap(await api.weighing.connect(scaleConfig));
      setScaleConnected(result.connected);
      setScaleStatus(result.connected ? 'Connected - waiting for scale data' : 'Disconnected');
    } catch (e) {
      setScaleConnected(false);
      setScaleStatus('Connection failed');
      setError((e as Error).message);
    }
  };

  const handleScaleDisconnect = async () => {
    setError(null);

    try {
      unwrap(await api.weighing.disconnect());
      setScaleConnected(false);
      setScaleReading(null);
      setScaleStatus('Disconnected');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    void loadBackups();
    void loadScalePorts();

    void api.weighing.isConnected()
      .then((result) => {
        const connected = unwrap(result);
        setScaleConnected(connected);
        setScaleStatus(connected ? 'Connected' : 'Disconnected');
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);

    try {
      const updated = unwrap(await api.settings.update(form));
      onSettingsUpdated(updated);
      setStatus('Store settings saved.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleCreateBackup = async () => {
    setError(null);
    setStatus(null);

    try {
      const info = unwrap(await api.backup.create());
      setStatus(`Snapshot saved: ${info.fileName}`);
      await loadBackups();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleDownloadBackup = async () => {
    setError(null);
    setStatus(null);

    try {
      const result = unwrap(await api.backup.download());

      if (result.cancelled) return;

      if (result.downloaded && result.filePath) {
        setStatus(`Backup downloaded successfully: ${result.filePath}`);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleRestoreFromFile = async () => {
    const confirmed = window.confirm(
      'Restoring a backup will replace the current supermarket database. Continue?'
    );

    if (!confirmed) return;

    setError(null);
    setStatus(null);

    try {
      const result = unwrap(await api.backup.restoreFromFile());

      if (result.cancelled) return;

      setStatus(
        `Backup restored successfully. Safety backup: ${result.safetyBackup}`
      );

      const refreshedSettings = unwrap(await api.settings.get());
      onSettingsUpdated(refreshedSettings);
      await loadBackups();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleRestore = async (fileName: string) => {
    setError(null);
    setStatus(null);

    try {
      const res = unwrap(await api.backup.restore(fileName));
      setStatus(
        `Restored ${fileName} (safety snapshot created: ${res.safetyBackup}).`
      );

      const refreshedSettings = unwrap(await api.settings.get());
      onSettingsUpdated(refreshedSettings);
      await loadBackups();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleExportLogs = async () => {
    setError(null);
    setStatus(null);
    setExportingLogs(true);

    try {
      const result = unwrap(await api.logs.export());

      if (result.cancelled) return;

      if (result.exported && result.outputDirectory) {
        setStatus(`Diagnostic logs exported to: ${result.outputDirectory}`);
      } else {
        setStatus('Diagnostic log export completed.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExportingLogs(false);
    }
  };

  return (
    <div className="p-5 space-y-5 bg-slate-50 min-h-full">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-slate-900">Store Settings</h1>

        <button
          type="button"
          onClick={onLockNow}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
        >
          <Lock className="w-3.5 h-3.5" />
          Lock Counter
        </button>
      </div>

      {status && (
        <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 break-all">
          {status}
        </div>
      )}

      {error && (
        <div className="px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Store Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs"
      >
        <div className="font-bold text-sm text-slate-900">Store Configuration</div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-medium mb-1">Store Name</label>
            <input
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Phone</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
        </div>

        <div>
          <label className="block font-medium mb-1">Address Line 1</label>
          <input
            value={form.addressLine1}
            onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="block font-medium mb-1">City, State &amp; PIN</label>
            <input
              value={form.cityStatePin}
              onChange={(e) => setForm({ ...form, cityStatePin: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">State Code</label>
            <input
              value={form.stateCode}
              onChange={(e) => setForm({ ...form, stateCode: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-medium mb-1">Store GSTIN</label>
            <input
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Low Stock Alert Threshold</label>
            <input
              type="number"
              value={form.lowStockThreshold}
              onChange={(e) =>
                setForm({ ...form, lowStockThreshold: Number(e.target.value) })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-medium mb-1">UPI ID (VPA)</label>
            <input
              value={form.upiId}
              onChange={(e) => setForm({ ...form, upiId: e.target.value })}
              placeholder="shopname@okicici"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">UPI Payee Name</label>
            <input
              value={form.upiPayeeName}
              onChange={(e) => setForm({ ...form, upiPayeeName: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </form>

      {/* Weighing Scale */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-4 text-xs">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
          <Scale className="w-4 h-4 text-emerald-700" />
          Weighing Scale (RS232)
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Connection: {scaleStatus}
          </span>
          <span className={scaleConnected ? 'text-emerald-700' : 'text-slate-500'}>
            {scaleConnected ? 'Connected' : 'Not connected'}
          </span>
        </div>

        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={scaleConfig.enabled}
            disabled={scaleConnected}
            onChange={(e) =>
              setScaleConfig({ ...scaleConfig, enabled: e.target.checked })
            }
          />
          Enable optional RS232 scale integration
        </label>

        <div>
          <label className="block font-medium mb-1">COM Port</label>
          <div className="flex gap-2">
            <select
              aria-label="Scale COM port"
              value={scaleConfig.path}
              onChange={(e) => setScaleConfig({ ...scaleConfig, path: e.target.value })}
              className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">Select COM port</option>
              {scalePorts.map((port) => (
                <option key={port.path} value={port.path}>
                  {port.path}{port.manufacturer ? ` - ${port.manufacturer}` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadScalePorts}
              className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-100"
              title="Refresh ports"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium mb-1">Baud Rate</label>
            <select
              aria-label="Scale baud rate"
              value={scaleConfig.baudRate}
              onChange={(e) => setScaleConfig({ ...scaleConfig, baudRate: Number(e.target.value) })}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              {[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((rate) => (
                <option key={rate} value={rate}>{rate}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Data Bits</label>
            <select
              aria-label="Scale data bits"
              value={scaleConfig.dataBits}
              onChange={(e) => setScaleConfig({ ...scaleConfig, dataBits: Number(e.target.value) as 7 | 8 })}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value={7}>7</option>
              <option value={8}>8</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Stop Bits</label>
            <select
              aria-label="Scale stop bits"
              value={scaleConfig.stopBits}
              onChange={(e) => setScaleConfig({ ...scaleConfig, stopBits: Number(e.target.value) as 1 | 2 })}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Parity</label>
            <select
              aria-label="Scale parity"
              value={scaleConfig.parity}
              onChange={(e) => setScaleConfig({ ...scaleConfig, parity: e.target.value as ScaleConfig['parity'] })}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="none">None</option>
              <option value="even">Even</option>
              <option value="odd">Odd</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Maximum Capacity</label>
            <select
              aria-label="Scale maximum capacity"
              value={scaleConfig.maxCapacityKg}
              onChange={(e) => setScaleConfig({ ...scaleConfig, maxCapacityKg: Number(e.target.value) as 20 | 30 })}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value={20}>20 kg</option>
              <option value={30}>30 kg</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Output Format</label>
            <select
              aria-label="Scale output format"
              value={scaleConfig.format}
              onChange={(e) =>
                setScaleConfig({
                  ...scaleConfig,
                  format: e.target.value as ScaleConfig['format'],
                })
              }
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="unit-suffix">Number with g/kg suffix</option>
              <option value="status-prefixed">ST/US status-prefixed number</option>
            </select>
          </div>
        </div>

        <p className="text-amber-700">
          Supported lines: “750 g” or “0.750 kg”. The status format also accepts
          “ST,GS,0.750 kg” and “US,GS,0.750 kg”. Confirm your model's serial output
          and framing with its manufacturer; no vendor-specific protocol is assumed.
          Manual KG/gram entry remains available when this integration is off.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleScaleTest}
            disabled={!scaleConfig.path || scaleConnected}
            className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-50 font-semibold"
          >
            Test Connection
          </button>
          <button
            type="button"
            onClick={handleScaleConnect}
            disabled={!scaleConfig.enabled || !scaleConfig.path || scaleConnected}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold"
          >
            Connect Scale
          </button>
          <button
            type="button"
            onClick={handleScaleDisconnect}
            disabled={!scaleConnected}
            className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-50 font-semibold"
          >
            Disconnect
          </button>
          <button
            type="button"
            onClick={handleSaveScaleSettings}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
          >
            Save Scale Settings
          </button>
        </div>

        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1">
          <div className="font-semibold">Live Weight</div>
          {scaleReading ? (
            <>
              <div className="text-2xl font-bold tabular-nums">
                {scaleReading.weightKg.toFixed(3)} kg
              </div>
              <div className="text-slate-500">
                {scaleReading.weightGrams} g
              </div>
              <div className="text-amber-700">
                Stability: {scaleReading.stable ? 'Stable' : 'Not verified'}
              </div>
            </>
          ) : (
            <div className="text-slate-500">No scale reading received.</div>
          )}
        </div>
      </section>

      {/* SQLite Backups */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <Database className="w-4 h-4 text-emerald-700" />
            SQLite Backup Snapshots
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold"
            >
              <FileDown className="w-3.5 h-3.5 inline mr-1" />
              Download Backup
            </button>
            <button
              type="button"
              onClick={handleRestoreFromFile}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5 inline mr-1" />
              Restore from File
            </button>
            <button
              type="button"
              onClick={handleCreateBackup}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              Create Snapshot Now
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
          {backups.length === 0 ? (
            <p className="text-slate-500 py-3">No backup snapshots created yet.</p>
          ) : (
            backups.map((b) => (
              <div key={b.fileName} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-semibold truncate">{b.fileName}</div>
                  <div className="text-[10px] text-slate-400">
                    {(b.sizeBytes / 1024).toFixed(1)} KB • {b.createdAt.slice(0, 19).replace('T', ' ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRestore(b.fileName)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 font-medium shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Diagnostic Logs */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
          <FileDown className="w-4 h-4 text-emerald-700" />
          Diagnostic Logs
        </div>
        <p className="text-slate-500 leading-relaxed">
          Export application diagnostic logs when reporting bugs or troubleshooting
          problems. Logs are stored locally and do not include raw PIN values or
          payment details.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleExportLogs}
            disabled={exportingLogs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
          >
            <FileDown className="w-3.5 h-3.5" />
            {exportingLogs ? 'Exporting...' : 'Export Diagnostic Logs'}
          </button>
        </div>
      </section>
    </div>
  );
};
