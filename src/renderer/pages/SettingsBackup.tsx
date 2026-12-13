
import React, { useEffect, useState } from 'react';
import {
  Database,
  Shield,
  RotateCcw,
  Save,
  Lock,
  FileDown,
} from 'lucide-react';
import { api, unwrap } from '../api';
import type { BackupInfo, StoreSettings } from '@shared/types';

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
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportingLogs, setExportingLogs] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadBackups = async () => {
    try {
      setBackups(unwrap(await api.backup.list()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    loadBackups();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);

    try {
      const updated = unwrap(await api.settings.update(form));
      onSettingsUpdated(updated);
      setStatus('Store & UPI settings saved.');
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

  const handleSetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);

    try {
      unwrap(await api.session.setPin(currentPin || null, newPin));
      setCurrentPin('');
      setNewPin('');

      const refreshedSettings = unwrap(await api.settings.get());
      onSettingsUpdated(refreshedSettings);
      setStatus('Counter PIN updated and enabled.');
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

      if (result.cancelled) {
        return;
      }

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
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Store Settings
          </h1>
          
        </div>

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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Store & UPI Form */}
        <form
          onSubmit={handleSaveSettings}
          className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs"
        >
          <div className="font-bold text-sm text-slate-900">
            Store &amp; UPI QR Configuration
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Store Name</label>
              <input
                value={form.storeName}
                onChange={(e) =>
                  setForm({ ...form, storeName: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Phone</label>
              <input
                value={form.phone}
                onChange={(e) =>
                  setForm({ ...form, phone: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium mb-1">Address Line 1</label>
            <input
              value={form.addressLine1}
              onChange={(e) =>
                setForm({ ...form, addressLine1: e.target.value })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block font-medium mb-1">
                City, State &amp; PIN
              </label>
              <input
                value={form.cityStatePin}
                onChange={(e) =>
                  setForm({ ...form, cityStatePin: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">State Code</label>
              <input
                value={form.stateCode}
                onChange={(e) =>
                  setForm({ ...form, stateCode: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Store GSTIN</label>
              <input
                value={form.gstin}
                onChange={(e) =>
                  setForm({ ...form, gstin: e.target.value.toUpperCase() })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">
                Low Stock Alert Threshold
              </label>
              <input
                type="number"
                value={form.lowStockThreshold}
                onChange={(e) =>
                  setForm({
                    ...form,
                    lowStockThreshold: Number(e.target.value),
                  })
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
                onChange={(e) =>
                  setForm({ ...form, upiId: e.target.value })
                }
                placeholder="shopname@okicici"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">
                UPI Payee Name
              </label>
              <input
                value={form.upiPayeeName}
                onChange={(e) =>
                  setForm({ ...form, upiPayeeName: e.target.value })
                }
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

        <div className="space-y-5">
          {/* PIN Security */}
          <form
            onSubmit={handleSetPin}
            className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs"
          >
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <Shield className="w-4 h-4 text-emerald-700" />
              Counter Security PIN
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">
                  Current PIN (if set)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">
                  New PIN (4–8 digits)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
              >
                Save PIN
              </button>
            </div>
          </form>

          {/* SQLite Backups */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <Database className="w-4 h-4 text-emerald-700" />
                SQLite Backup Snapshots
              </div>

             
<div className="flex flex-wrap justify-end gap-2">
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
                <p className="text-slate-500 py-3">
                  No backup snapshots created yet.
                </p>
              ) : (
                backups.map((b) => (
                  <div
                    key={b.fileName}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold truncate">
                        {b.fileName}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {(b.sizeBytes / 1024).toFixed(1)} KB •{' '}
                        {b.createdAt.slice(0, 19).replace('T', ' ')}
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
          </div>

          {/* Diagnostic Logs */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <FileDown className="w-4 h-4 text-emerald-700" />
              Diagnostic Logs
            </div>

            <p className="text-slate-500 leading-relaxed">
              Export application diagnostic logs when reporting bugs or
              troubleshooting problems. Logs are stored locally and do not
              include raw PIN values or payment details.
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
          </div>
        </div>
      </div>
    </div>
  );
};
