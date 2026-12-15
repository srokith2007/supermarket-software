import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import type { AuthUser } from '@shared/types';

const input = 'px-3 py-2 rounded-lg border border-slate-300 text-sm';
const button = 'px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold';
const EMPTY = { name: '', email: '', password: '' };

export function Employees() {
  const [list, setList] = useState<AuthUser[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [message, setMessage] = useState('');

  const load = async () => setList(unwrap(await api.employees.list()));
  useEffect(() => { load().catch((e) => setMessage(e.message)); }, []);

  const run = async (action: () => Promise<void>, done: string) => {
    try {
      await action();
      await load();
      setMessage(done);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  return (
    <div className="p-4 space-y-4 max-w-3xl">
      <h1 className="text-lg font-bold">Employees</h1>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        void run(async () => { unwrap(await api.employees.create(form)); setForm(EMPTY); }, 'Employee created.');
      }}>
        {(['name', 'email', 'password'] as const).map((key) => (
          <input key={key} className={input} required placeholder={key}
            type={key === 'name' ? 'text' : key} value={form[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
        ))}
        <button className={button}>Add employee</button>
      </form>
      {message && <p className="text-xs text-slate-700">{message}</p>}
      {list.map((u) => (
        <div key={u.id} className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-3">
          <div className="flex-1 min-w-[180px] text-sm">
            <b>{u.name}</b> {!u.isActive && <span className="text-red-600">(inactive)</span>}
            <div className="text-xs text-slate-500">{u.email}</div>
          </div>
          <input className={input} type="password" placeholder="New password" value={passwords[u.id] ?? ''}
            onChange={(e) => setPasswords({ ...passwords, [u.id]: e.target.value })} />
          <button className={button} onClick={() => run(async () => {
            unwrap(await api.employees.update(u.id, { password: passwords[u.id] ?? '' }));
            setPasswords({ ...passwords, [u.id]: '' });
          }, 'Password changed.')}>Change</button>
          <button className={button} onClick={() => run(async () => {
            unwrap(await api.employees.update(u.id, { isActive: !u.isActive }));
          }, 'Updated.')}>{u.isActive ? 'Deactivate' : 'Activate'}</button>
        </div>
      ))}
    </div>
  );
}
