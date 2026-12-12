import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { api, unwrap } from '../api';

interface PinLockProps {
  storeName: string;
  onUnlocked: () => void;
}

export const PinLock: React.FC<PinLockProps> = ({ storeName, onUnlocked }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = unwrap(await api.session.unlock(pin.trim()));
      if (res.unlocked) {
        setPin('');
        onUnlocked();
      }
    } catch (err) {
      setError((err as Error).message || 'Invalid PIN');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-900 flex items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl p-7">
        <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 mx-auto mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-bold text-center text-slate-900">{storeName}</h1>
        <p className="text-xs text-slate-500 text-center mt-1">
          Counter session locked. Enter your security PIN to resume billing.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Counter PIN</label>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••"
              className="w-full px-4 py-2.5 text-center text-lg tracking-[0.35em] font-mono rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
            />
          </div>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !pin.trim()}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? 'Verifying...' : 'Unlock Counter'}
          </button>
        </form>
      </div>
    </div>
  );
};
