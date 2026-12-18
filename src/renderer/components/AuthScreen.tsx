import React, { useState } from 'react';
import { api, unwrap } from '../api';
import type { AuthStatus } from '@shared/types';

const input = 'w-full px-3 py-2 rounded-lg border border-slate-300 text-sm';
const button = 'w-full py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50';

export function AuthScreen({ status, onDone }: { status: AuthStatus; onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '', currentPin: '', code: '' });
  const [recovering, setRecovering] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const setup = status.needsSetup;
  const choosing = setup || recovering;

  const field = (key: keyof typeof form, label: string, type = 'text') => (
    <label className="block text-xs font-medium text-slate-700">
      {label}
      <input className={input} type={type} required value={form[key]}
        minLength={type === 'password' && choosing ? 8 : undefined}
        maxLength={type === 'password' ? 128 : undefined}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    if (choosing && (form.password.length < 8 || form.password.length > 128)) {
      return setMessage('Password must be 8 to 128 characters.');
    }
    if (choosing && form.password !== form.confirm) return setMessage('Passwords do not match.');
    setBusy(true);
    try {
      if (setup) {
        setCodes(unwrap(await api.auth.setupOwner(form)).recoveryCodes);
      } else if (recovering) {
        unwrap(await api.auth.recover(form.email, form.code, form.password));
        setRecovering(false);
        setMessage('Password changed. Sign in with the new password.');
      } else {
        unwrap(await api.auth.login(form.email, form.password));
        await onDone();
      }
      setForm((f) => ({ ...f, password: '', confirm: '', code: '', currentPin: '' }));
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] overflow-y-auto bg-slate-900 flex p-6">
      <div className="m-auto w-full max-w-sm rounded-2xl bg-white p-6 space-y-3">
        {codes ? (
          <>
            <h1 className="font-bold">Save your recovery codes</h1>
            <p className="text-xs text-slate-600">
              Write these down and keep them away from the counter. Each works once, and they are not shown again.
            </p>
            <pre className="text-sm bg-slate-100 rounded-lg p-3 select-all">{codes.join('\n')}</pre>
            <button className={button} onClick={() => { setCodes(null); void onDone(); }}>
              I have saved them
            </button>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <h1 className="font-bold text-center">
              {setup ? 'Create the Owner account' : recovering ? 'Reset password' : 'Sign in'}
            </h1>
            {setup && field('name', 'Your name')}
            {field('email', 'Email', 'email')}
            {recovering && field('code', 'Recovery code')}
            {field('password', choosing ? 'New password (8 to 128 characters)' : 'Password', 'password')}
            {choosing && field('confirm', 'Repeat password', 'password')}
            {setup && status.pinRequired && field('currentPin', 'Current counter PIN', 'password')}
            {message && <p className="text-xs text-red-700">{message}</p>}
            <button className={button} disabled={busy}>{busy ? 'Please wait...' : 'Continue'}</button>
            {!setup && (
              <button type="button" className="w-full text-xs text-slate-500 underline"
                onClick={() => { setRecovering(!recovering); setMessage(''); }}>
                {recovering ? 'Back to sign in' : 'Owner: forgot password?'}
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
