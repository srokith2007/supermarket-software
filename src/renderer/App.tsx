import React, { useEffect, useRef, useState } from 'react';
import {
  ShoppingBag,
  LayoutDashboard,
  Package,
  Truck,
  Users,
  History,
  Settings,
  Lock,
} from 'lucide-react';
import { api, unwrap } from './api';
import { AuthScreen } from './components/AuthScreen';
import { Employees } from './pages/Employees';
import { PosBilling } from './pages/PosBilling';
import { Dashboard } from './pages/Dashboard';
import { ProductsStock } from './pages/ProductsStock';
import { Purchases } from './pages/Purchases';
import { SalesHistory } from './pages/SalesHistory';
import { SettingsBackup } from './pages/SettingsBackup';
import type { AuthStatus, AuthUser, StoreSettings } from '@shared/types';
import { Suppliers } from './pages/Suppliers';

type RouteKey = 'pos' | 'dashboard' | 'products' | 'suppliers' | 'purchases' | 'sales' | 'employees' | 'settings';

const DEFAULT_SETTINGS: StoreSettings = {
  storeName: '',
  addressLine1: '',
  addressLine2: '',
  cityStatePin: '',
  gstin: '',
  stateCode: '',
  phone: '',
  invoicePrefix: 'INV-',
  purchasePrefix: 'PUR-',
  lowStockThreshold: 10,
  pinEnabled: false,
};


export function App() {
  const [route, setRoute] = useState<RouteKey>('pos');
  const [status, setStatus] = useState<AuthStatus | null>(null);
  // Stays mounted while locked, so the same user gets their cart back.
  const [shown, setShown] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [unknownBarcodeToAdd, setUnknownBarcodeToAdd] = useState<string | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  const shownId = useRef<number | null>(null);
  const locked = !status?.user;

  const refresh = async () => {
    const next = unwrap(await api.auth.status());
    if (next.user) {
      if (next.user.id !== shownId.current) {
        shownId.current = next.user.id;
        setRoute('pos');
        const storeSettings = unwrap(await api.settings.get());
        setSettings(storeSettings);
        if (
          next.user.role === 'OWNER' &&
          (!storeSettings.storeName.trim() ||
            !storeSettings.addressLine1.trim() ||
            !storeSettings.cityStatePin.trim() ||
            !storeSettings.stateCode.trim())
        ) {
          setRoute('settings');
        }
      }
      setShown(next.user);
    }
    setStatus(next);
  };

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    shell.current?.toggleAttribute('inert', locked);
  }, [locked, shown]);

  useEffect(() => {
    if (!status?.user || status.user.role !== 'OWNER') {
      setUnknownBarcodeToAdd(null);
    }
  }, [status?.user]);

  const handleLock = async () => {
    await api.auth.logout();
    await refresh();
  };

  if (!status) return <div className="h-screen bg-slate-900" />;

  const navItems = [
    { key: 'pos', label: 'Billing', icon: ShoppingBag },
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'products', label: 'Inventory', icon: Package },
    { key: 'suppliers', label: 'Suppliers', icon: Users },
    { key: 'purchases', label: 'Purchases', icon: Truck },
    { key: 'sales', label: 'Sales', icon: History },
    { key: 'employees', label: 'Staff', icon: Users },
    { key: 'settings', label: 'Settings', icon: Settings },
  ].filter((item) => shown?.role === 'OWNER' || item.key === 'pos') as Array<{
    key: RouteKey; label: string; icon: React.ComponentType<{ className?: string }>;
  }>;

  return (
    <>
    {locked && <AuthScreen status={status} onDone={refresh} />}
    {shown && (
    <div key={shown.id} ref={shell} className="h-screen w-screen flex overflow-hidden bg-slate-50 text-slate-900">
      {/* 72px Left Navigation Rail */}
      <aside className="w-[72px] shrink-0 bg-slate-900 text-slate-300 flex flex-col items-center justify-between py-3 select-none">
        <div className="flex flex-col items-center gap-2 w-full px-1.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center shadow-sm mb-2">
            {settings.storeName.slice(0, 2).toUpperCase()}
          </div>

          {navItems.map(({ key, label, icon: Icon }) => {
            const active = route === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setRoute(key)}
                className={`w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleLock}
          title={`Sign out ${shown.name}`}
          className="w-12 py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <Lock className="w-4 h-4" />
          <span>Sign out</span>
        </button>
      </aside>

    {/* Main Content Area */}
<main className="flex-1 min-w-0 overflow-y-auto">
  {route === 'pos' && (
    <PosBilling
      settings={settings}
      isActive={!unknownBarcodeToAdd || !status?.user}
      onAddUnknownBarcode={
        shown.role === 'OWNER' ? setUnknownBarcodeToAdd : undefined
      }
    />
  )}
  {route === 'dashboard' && <Dashboard />}
  {route === 'products' && <ProductsStock />}
  {route === 'suppliers' && <Suppliers />}
  {route === 'purchases' && <Purchases />}
  {route === 'sales' && <SalesHistory settings={settings} />}
  {route === 'employees' && <Employees />}
  {route === 'settings' && (
          <SettingsBackup
            settings={settings}
            onSettingsUpdated={setSettings}
            onLockNow={handleLock}
          />
        )}
      </main>
      {unknownBarcodeToAdd && status?.user?.role === 'OWNER' && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
    <div className="text-sm font-semibold text-slate-800">
      Add scanned barcode: <span className="font-mono">{unknownBarcodeToAdd}</span>
    </div>
    <button
      type="button"
      onClick={() => setUnknownBarcodeToAdd(null)}
      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100"
    >
      Return to Billing
    </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
    <ProductsStock initialBarcode={unknownBarcodeToAdd} />
          </div>
        </div>
      )}
    </div>
    )}
    </>
  );
}

export default App;
