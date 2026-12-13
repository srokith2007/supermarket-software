import React, { useEffect, useState } from 'react';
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
import { PinLock } from './components/PinLock';
import { PosBilling } from './pages/PosBilling';
import { Dashboard } from './pages/Dashboard';
import { ProductsStock } from './pages/ProductsStock';
import { Purchases } from './pages/Purchases';
import { SalesHistory } from './pages/SalesHistory';
import { SettingsBackup } from './pages/SettingsBackup';
import type { StoreSettings } from '@shared/types';
import { Suppliers } from './pages/Suppliers';

type RouteKey = 'pos' | 'dashboard' | 'products' | 'suppliers' | 'purchases' | 'sales' | 'settings';

const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'Annai Super Mart',
  addressLine1: 'No. 42, Arcot Road, Kodambakkam',
  addressLine2: '',
  cityStatePin: 'Chennai, Tamil Nadu - 600024',
  gstin: '33AABCA1234F1Z5',
  stateCode: '33',
  phone: '+91 44 2480 1122',
  upiId: 'annaisupermart@okicici',
  upiPayeeName: 'Annai Super Mart',
  invoicePrefix: 'INV-',
  purchasePrefix: 'PUR-',
  lowStockThreshold: 10,
  pinEnabled: false,
};

export function App() {
  const [route, setRoute] = useState<RouteKey>('pos');
  const [unlocked, setUnlocked] = useState<boolean>(true);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [booted, setBooted] = useState<boolean>(false);

  const bootstrapSessionAndSettings = async () => {
    try {
      const [sess, st] = await Promise.all([api.session.status(), api.settings.get()]);
      const sessionData = unwrap(sess);
      const settingsData = unwrap(st);
      setUnlocked(!sessionData.pinRequired || sessionData.unlocked);
      setSettings(settingsData);
    } catch {
      setUnlocked(true);
    } finally {
      setBooted(true);
    }
  };

  useEffect(() => {
    bootstrapSessionAndSettings();
  }, []);

  const handleLock = async () => {
    try {
      unwrap(await api.session.lock());
      await bootstrapSessionAndSettings();
    } catch {
      // ignore
    }
  };

  if (!booted) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-900 text-slate-300 text-sm">
        Loading {DEFAULT_SETTINGS.storeName}...
      </div>
    );
  }

  if (!unlocked) {
    return (
      <PinLock
        storeName={settings.storeName}
        onUnlocked={() => {
          bootstrapSessionAndSettings();
        }}
      />
    );
  }

  const navItems: Array<{ key: RouteKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'pos', label: 'Billing', icon: ShoppingBag },
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'products', label: 'Inventory', icon: Package },
    { key: 'suppliers', label: 'Suppliers', icon: Users },
    { key: 'purchases', label: 'Purchases', icon: Truck },
    { key: 'sales', label: 'Sales', icon: History },
    { key: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-slate-50 text-slate-900">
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
          title="Lock Counter"
          className="w-12 py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <Lock className="w-4 h-4" />
          <span>Lock</span>
        </button>
      </aside>

    {/* Main Content Area */}
<main className="flex-1 min-w-0 overflow-y-auto">
  {route === 'pos' && <PosBilling settings={settings} />}
  {route === 'dashboard' && <Dashboard />}
  {route === 'products' && <ProductsStock />}
  {route === 'suppliers' && <Suppliers />}
  {route === 'purchases' && <Purchases />}
  {route === 'sales' && <SalesHistory settings={settings} />}
  {route === 'settings' && (
          <SettingsBackup
            settings={settings}
            onSettingsUpdated={setSettings}
            onLockNow={handleLock}
          />
        )}
      </main>
    </div>
  );
}

export default App;
