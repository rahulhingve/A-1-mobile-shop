import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Cloud,
  CloudOff,
  FileText,
  LayoutDashboard,
  LogOut,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Settings,
  Wrench,
} from 'lucide-react';
import { apiFetch, setAuthToken, type SessionUser, type ShopSettingsDTO } from './lib/api';
import { flushOfflineOutbox, getPendingOutboxCount, loadOfflineCache, saveOfflineCache } from './lib/offline';
import { SetupAndLogin } from './pages/SetupAndLogin';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { BillingPosPage } from './pages/BillingPosPage';
import { InvoicesAndPrintQueuePage } from './pages/InvoicesAndPrintQueuePage';
import { KhataPage, RepairsPage } from './pages/KhataAndRepairsPages';
import { ReportsPage, SettingsPage } from './pages/SettingsAndReportsPages';
import { PublicBillPage } from './pages/PublicBillPage';

export const App: React.FC = () => {
  // Public standalone customer WhatsApp bill route: /bill/:token
  const publicMatch = window.location.pathname.match(/^\/bill\/([^/]+)$/);
  if (publicMatch?.[1]) {
    return <PublicBillPage token={publicMatch[1]} />;
  }

  return <AuthenticatedPosApp />;
};

const AuthenticatedPosApp: React.FC = () => {
  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [settings, setSettings] = useState<ShopSettingsDTO | null>(null);
  const [tab, setTab] = useState('dashboard');
  const [openInvoiceId, setOpenInvoiceId] = useState<string | null>(null);

  // Offline-first connectivity & sync state
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingSync, setPendingSync] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [livePrintAlert, setLivePrintAlert] = useState<{ invoiceNo: string; customerName: string; invoiceId: string } | null>(
    null,
  );
  const [relayedScan, setRelayedScan] = useState<{
    imeis: string[];
    serialNo: string | null;
    rawCode: string;
    target: 'INVENTORY' | 'BILLING';
    scannedByName: string;
    seq: number;
  } | null>(null);

  // Apply dynamic Shop Primary Color to entire app shell!
  useEffect(() => {
    const color = settings?.primaryColor || '#1D4ED8';
    document.documentElement.style.setProperty('--brand', color);
  }, [settings?.primaryColor]);

  const refreshOutboxCount = useCallback(async () => {
    setPendingSync(await getPendingOutboxCount());
  }, []);

  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return;
    setSyncing(true);
    try {
      await flushOfflineOutbox();
      await refreshOutboxCount();
    } finally {
      setSyncing(false);
    }
  }, [refreshOutboxCount]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void syncNow();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    void refreshOutboxCount();
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncNow, refreshOutboxCount]);

  const loadShopSession = useCallback(async () => {
    try {
      const setup = await apiFetch<{ initialized: boolean }>('/api/setup/status');
      setInitialized(setup.initialized);
      if (!setup.initialized) {
        setBooting(false);
        return;
      }
      const me = await apiFetch<{ user: SessionUser }>('/api/auth/me');
      setUser(me.user);
      const sRes = await apiFetch<{ settings: ShopSettingsDTO }>('/api/settings');
      setSettings(sRes.settings);
      await saveOfflineCache('shop_settings', sRes.settings);
    } catch {
      const cached = await loadOfflineCache<ShopSettingsDTO>('shop_settings');
      if (cached) setSettings(cached);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void loadShopSession();
  }, [loadShopSession]);

  // Live Realtime Listener (Pusher Channels in Cloud Production -> Local SSE fallback in Dev)
  useEffect(() => {
    if (!user) return;
    const pusherKey = (import.meta.env.VITE_PUSHER_KEY as string | undefined)?.trim();
    const pusherCluster = (import.meta.env.VITE_PUSHER_CLUSTER as string | undefined)?.trim() || 'ap2';

    const onPrintEvent = (data: { invoiceNo: string; customerName: string; invoiceId: string }) => {
      setLivePrintAlert(data);
    };
    const onScanEvent = (data: {
      imeis: string[];
      serialNo: string | null;
      rawCode: string;
      target: 'INVENTORY' | 'BILLING';
      scannedByName: string;
    }) => {
      setRelayedScan({ ...data, seq: Date.now() });
      setTab(data.target === 'INVENTORY' ? 'inventory' : 'billing');
    };

    if (pusherKey) {
      let cleanupPusher: (() => void) | null = null;
      void import('pusher-js')
        .then(({ default: Pusher }) => {
          const client = new Pusher(pusherKey, { cluster: pusherCluster, forceTLS: true });
          const ch = client.subscribe('shop-print-queue');
          ch.bind('print_job.created', (raw: string | Record<string, unknown>) => {
            try {
              const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
              onPrintEvent(d as { invoiceNo: string; customerName: string; invoiceId: string });
            } catch {
              // Ignore malformed payload
            }
          });
          ch.bind('scan.imei', (raw: string | Record<string, unknown>) => {
            try {
              const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
              onScanEvent(
                d as {
                  imeis: string[];
                  serialNo: string | null;
                  rawCode: string;
                  target: 'INVENTORY' | 'BILLING';
                  scannedByName: string;
                },
              );
            } catch {
              // Ignore malformed payload
            }
          });
          cleanupPusher = () => {
            ch.unbind_all();
            client.unsubscribe('shop-print-queue');
            client.disconnect();
          };
        })
        .catch(() => {});
      return () => {
        cleanupPusher?.();
      };
    }

    let es: EventSource | null = null;
    try {
      const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';
      es = new EventSource(`${apiBase}/api/print-queue/stream`, { withCredentials: true });
      es.addEventListener('print_job.created', (ev) => {
        try {
          onPrintEvent(JSON.parse((ev as MessageEvent).data));
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('scan.imei', (ev) => {
        try {
          onScanEvent(JSON.parse((ev as MessageEvent).data));
        } catch {
          // Ignore malformed event
        }
      });
    } catch {
      // Fallback when offline
    }
    return () => {
      es?.close();
    };
  }, [user]);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setTab('dashboard');
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs font-medium text-slate-500">
        Loading POS workspace...
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <SetupAndLogin
        initialized={initialized}
        onAuthenticated={async (loggedIn) => {
          setUser(loggedIn);
          setInitialized(true);
          const sRes = await apiFetch<{ settings: ShopSettingsDTO }>('/api/settings');
          setSettings(sRes.settings);
        }}
      />
    );
  }

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'billing', label: 'New Bill', icon: Receipt },
    { id: 'invoices', label: 'Bills & Print', icon: FileText },
    { id: 'inventory', label: 'Inventory', icon: Package },
    { id: 'khata', label: 'Udhar Khata', icon: BookOpen },
    { id: 'repairs', label: 'Repairs', icon: Wrench },
    ...(user.role === 'OWNER'
      ? [
          { id: 'reports', label: 'GSTR-1 & Audit', icon: BarChart3 },
          { id: 'settings', label: 'Settings', icon: Settings },
        ]
      : []),
  ];

  return (
    <div className="app-shell-print-reset flex min-h-screen bg-slate-50 text-slate-900">
      {/* Precision Slim Left Rail (Desktop) */}
      <aside className="no-print hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-4">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-black text-white"
            style={{ backgroundColor: settings.primaryColor }}
          >
            {settings.shopName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-950">{settings.shopName}</div>
            <div className="truncate text-[11px] text-slate-500">{user.name} • {user.role}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'badge-brand'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-slate-200 p-3">
          <button
            onClick={() => void syncNow()}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            <span className="inline-flex items-center gap-1.5">
              {online ? <Cloud className="h-3.5 w-3.5 text-emerald-600" /> : <CloudOff className="h-3.5 w-3.5 text-amber-600" />}
              {online ? (pendingSync > 0 ? `${pendingSync} Pending Sync` : 'Online • Synced') : 'Offline Mode'}
            </span>
            <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="app-shell-print-reset flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        {/* Mobile Top Bar */}
        <header className="no-print flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <div className="flex items-center gap-2">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-md text-[10px] font-black text-white"
              style={{ backgroundColor: settings.primaryColor }}
            >
              {settings.shopName.slice(0, 2).toUpperCase()}
            </div>
            <span className="text-sm font-bold text-slate-950">{settings.shopName}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10px] font-semibold">
              {online ? <Cloud className="h-3 w-3 text-emerald-600" /> : <CloudOff className="h-3 w-3 text-amber-600" />}
              {online ? 'Synced' : 'Offline'}
            </span>
            <button onClick={handleLogout} className="rounded p-1 text-slate-500 hover:text-rose-600">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Live Remote Print Toast Alert */}
        {livePrintAlert && (
          <div className="no-print mx-4 mt-4 flex items-center justify-between rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-blue-950">
              <Printer className="h-4 w-4 text-blue-700" />
              <span>
                Remote bill <strong className="font-mono-num">{livePrintAlert.invoiceNo}</strong> for{' '}
                <strong>{livePrintAlert.customerName}</strong> is ready to print!
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setOpenInvoiceId(livePrintAlert.invoiceId);
                  setTab('invoices');
                  setLivePrintAlert(null);
                }}
                className="btn-brand rounded-md px-3 py-1 text-xs font-bold"
              >
                Open &amp; Print
              </button>
              <button onClick={() => setLivePrintAlert(null)} className="text-xs text-blue-800 underline">
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="app-main-print-reset mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {tab === 'dashboard' && <DashboardPage user={user} onNavigate={setTab} />}
          {tab === 'billing' && (
            <BillingPosPage
              settings={settings}
              online={online}
              relayedScan={relayedScan?.target === 'BILLING' ? relayedScan : null}
              onOutboxChanged={() => void refreshOutboxCount()}
              onInvoiceCreated={(id) => {
                setOpenInvoiceId(id);
                setTab('invoices');
              }}
            />
          )}
          {tab === 'invoices' && (
            <InvoicesAndPrintQueuePage
              user={user}
              initialOpenInvoiceId={openInvoiceId}
              onClearInitialInvoice={() => setOpenInvoiceId(null)}
            />
          )}
          {tab === 'inventory' && (
            <InventoryPage user={user} relayedScan={relayedScan?.target === 'INVENTORY' ? relayedScan : null} />
          )}
          {tab === 'khata' && <KhataPage settings={settings} />}
          {tab === 'repairs' && <RepairsPage settings={settings} />}
          {tab === 'reports' && user.role === 'OWNER' && <ReportsPage />}
          {tab === 'settings' && user.role === 'OWNER' && (
            <SettingsPage settings={settings} onUpdated={(next) => setSettings(next)} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Ergonomic for Android APK!) */}
      <nav className="no-print fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-slate-200 bg-white py-1.5 lg:hidden">
        {navItems.slice(0, 6).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] font-semibold ${
                active ? 'text-blue-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label.split(' ')[0]}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
