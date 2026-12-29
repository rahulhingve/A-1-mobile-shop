import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Cloud,
  CloudOff,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Settings,
  Smartphone,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import {
  apiFetch,
  setAuthToken,
  subscribeNetworkActivity,
  type BootstrapResponseDTO,
  type DashboardStatsDTO,
  type InvoiceFullDTO,
  type SessionUser,
  type ShopSettingsDTO,
} from './lib/api';
import { clearAllMemoryCache, writeSwrCache } from './lib/cache';
import { flushOfflineOutbox, getPendingOutboxCount, loadOfflineCache } from './lib/offline';
import { useTheme, type ThemeMode } from './lib/theme';
import { TopProgressBar, useToast } from './components/UiPrimitives';
import { UpdateNotificationBanner, UpdateSettingsCard } from './components/UpdateCenter';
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
  const publicMatch = window.location.pathname.match(/^\/bill\/([^/]+)\/?$/);
  if (publicMatch?.[1]) {
    return <PublicBillPage token={publicMatch[1]} />;
  }

  return <AuthenticatedPosApp />;
};

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Night', icon: Moon },
  { id: 'system', label: 'Auto', icon: Monitor },
];

const AuthenticatedPosApp: React.FC = () => {
  const { mode: themeMode, resolvedTheme, setMode: setThemeMode, toggleQuickTheme } = useTheme();
  const toast = useToast();

  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [settings, setSettings] = useState<ShopSettingsDTO | null>(null);
  const [tab, setTab] = useState('dashboard');
  const [openInvoiceId, setOpenInvoiceId] = useState<string | null>(null);
  const [openFullInvoice, setOpenFullInvoice] = useState<InvoiceFullDTO | null>(null);
  const [showMoreDrawer, setShowMoreDrawer] = useState(false);

  // Offline-first connectivity, network activity & live realtime state
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingSync, setPendingSync] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [networkActive, setNetworkActive] = useState(false);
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

  useEffect(() => {
    return subscribeNetworkActivity((count) => setNetworkActive(count > 0));
  }, []);

  // Apply dynamic Shop Primary Color to entire app shell
  useEffect(() => {
    const color = settings?.primaryColor || '#1D4ED8';
    document.documentElement.style.setProperty('--brand', color);
  }, [settings?.primaryColor]);

  const refreshOutboxCount = useCallback(async () => {
    setPendingSync(await getPendingOutboxCount());
  }, []);

  const syncNow = useCallback(async () => {
    if (!navigator.onLine) {
      toast.info('Currently offline — changes will sync automatically when connected.');
      return;
    }
    setSyncing(true);
    try {
      const result = await flushOfflineOutbox();
      await refreshOutboxCount();
      if (result.synced > 0) {
        toast.success(`Synced ${result.synced} queued offline record${result.synced > 1 ? 's' : ''}.`);
      } else if (result.failed > 0) {
        toast.error(`${result.failed} offline record${result.failed > 1 ? 's' : ''} failed to sync — retry later.`);
      }
    } finally {
      setSyncing(false);
    }
  }, [refreshOutboxCount, toast]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      toast.info('Back online — syncing data...');
      void syncNow();
    };
    const onOffline = () => {
      setOnline(false);
      toast.info('Offline mode active — bills will queue locally.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    void refreshOutboxCount();
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncNow, refreshOutboxCount, toast]);

  // Single-hop bootstrap: replaces 4 sequential startup waterfalls with ONE fast request!
  const loadShopSession = useCallback(async () => {
    try {
      const boot = await apiFetch<BootstrapResponseDTO>('/api/session/bootstrap');
      setInitialized(boot.initialized);
      if (boot.user && boot.settings) {
        setUser(boot.user);
        setSettings(boot.settings);
        writeSwrCache('shop_settings', boot.settings);
        if (boot.dashboard) {
          writeSwrCache<DashboardStatsDTO>('dashboard_stats', boot.dashboard);
        }
      }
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
    setShowMoreDrawer(false);
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    clearAllMemoryCache();
    setUser(null);
    setTab('dashboard');
    toast.info('Signed out safely.');
  }

  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 dark:bg-[#090D16]">
        <TopProgressBar active />
        <div className="flex flex-col items-center gap-3.5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20">
            <Smartphone className="h-6 w-6 animate-pulse" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">Mobile Shop POS</div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Connecting workspace...</div>
          </div>
        </div>
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <>
        <TopProgressBar active={networkActive} />
        <SetupAndLogin
          initialized={initialized}
          onAuthenticated={async (loggedIn, initialSettings) => {
            setUser(loggedIn);
            setInitialized(true);
            if (initialSettings) {
              setSettings(initialSettings);
              writeSwrCache('shop_settings', initialSettings);
            } else {
              const sRes = await apiFetch<{ settings: ShopSettingsDTO }>('/api/settings');
              setSettings(sRes.settings);
              writeSwrCache('shop_settings', sRes.settings);
            }
          }}
        />
      </>
    );
  }

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
    { id: 'billing', label: 'New Bill', shortLabel: 'New Bill', icon: Receipt },
    { id: 'invoices', label: 'Bills & Print', shortLabel: 'Bills', icon: FileText },
    { id: 'inventory', label: 'Inventory', shortLabel: 'Stock', icon: Package },
    { id: 'khata', label: 'Udhar Khata', shortLabel: 'Udhar', icon: BookOpen },
    { id: 'repairs', label: 'Repairs', shortLabel: 'Repairs', icon: Wrench },
    ...(user.role === 'OWNER'
      ? [
          { id: 'reports', label: 'GSTR-1 & Audit', shortLabel: 'Reports', icon: BarChart3 },
          { id: 'settings', label: 'Settings & Staff', shortLabel: 'Settings', icon: Settings },
        ]
      : []),
  ];

  // HIG-compliant 4 primary tabs + "More" bottom sheet drawer for secondary/owner tools!
  const mobilePrimaryTabs = navItems.slice(0, 4);
  const mobileDrawerTabs = navItems.slice(4);
  const isMoreTabActive = mobileDrawerTabs.some((t) => t.id === tab);

  return (
    <div className="app-shell-print-reset flex min-h-screen bg-slate-50 text-slate-900 dark:bg-[#090D16] dark:text-slate-100">
      <TopProgressBar active={networkActive || syncing} />

      {/* Precision Slim Left Rail (Desktop) */}
      <aside className="no-print hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800/90 dark:bg-[#0E1525] lg:flex">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-4 dark:border-slate-800">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-black text-white shadow-sm"
            style={{ backgroundColor: settings.primaryColor }}
          >
            {settings.shopName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-950 dark:text-white">{settings.shopName}</div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {user.name} • {user.role}
            </div>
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
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition ${
                  active
                    ? 'badge-brand'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2.5 border-t border-slate-200 p-3 dark:border-slate-800">
          {/* Light / Night / Auto Theme Switcher */}
          <div
            role="group"
            aria-label="Theme mode"
            className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900/70"
          >
            {THEME_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = themeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setThemeMode(opt.id)}
                  className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-semibold transition ${
                    selected
                      ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => void syncNow()}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-1.5">
              {online ? (
                <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CloudOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              )}
              {online ? (pendingSync > 0 ? `${pendingSync} Pending Sync` : 'Online • Synced') : 'Offline Mode'}
            </span>
            <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-rose-50 hover:text-rose-700 dark:text-slate-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="app-shell-print-reset pb-safe-nav flex min-w-0 flex-1 flex-col lg:pb-0">
        {/* Safe-Area Protected Sticky Mobile Top Header */}
        <header className="no-print pt-safe sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#0E1525]/95 lg:hidden">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-black text-white shadow-sm"
                style={{ backgroundColor: settings.primaryColor }}
              >
                {settings.shopName.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold leading-tight text-slate-950 dark:text-white">
                  {settings.shopName}
                </div>
                <div className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                  {user.name} • {user.role}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void syncNow()}
                title={online ? 'Synced — tap to sync now' : 'Offline mode'}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 text-[10.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    online ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {syncing ? 'Syncing' : online ? (pendingSync > 0 ? `${pendingSync}` : 'Live') : 'Offline'}
              </button>

              <button
                type="button"
                onClick={toggleQuickTheme}
                aria-label="Toggle dark mode"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition active:scale-95 dark:border-slate-700 dark:bg-slate-800/80 dark:text-amber-300"
              >
                {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Automatic App Update Notification Banner (Stable / Development RC) */}
        <UpdateNotificationBanner />

        {/* Live Remote Print Toast Alert */}
        {livePrintAlert && (
          <div className="no-print mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 shadow-sm dark:border-blue-500/40 dark:bg-blue-950/60">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-blue-950 dark:text-blue-100">
              <Printer className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
              <span>
                Remote bill <strong className="font-mono-num">{livePrintAlert.invoiceNo}</strong> for{' '}
                <strong>{livePrintAlert.customerName}</strong> is ready to print!
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setOpenFullInvoice(null);
                  setOpenInvoiceId(livePrintAlert.invoiceId);
                  setTab('invoices');
                  setLivePrintAlert(null);
                }}
                className="btn-brand rounded-md px-3 py-1 text-xs font-bold"
              >
                Open &amp; Print
              </button>
              <button
                onClick={() => setLivePrintAlert(null)}
                className="text-xs text-blue-800 underline dark:text-blue-300"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="app-main-print-reset mx-auto w-full max-w-7xl flex-1 p-3.5 sm:p-6">
          {tab === 'dashboard' && <DashboardPage user={user} onNavigate={setTab} />}
          {tab === 'billing' && (
            <BillingPosPage
              settings={settings}
              online={online}
              relayedScan={relayedScan?.target === 'BILLING' ? relayedScan : null}
              onOutboxChanged={() => void refreshOutboxCount()}
              onInvoiceCreated={(id, full) => {
                setOpenFullInvoice(full ?? null);
                setOpenInvoiceId(full ? null : id);
                setTab('invoices');
              }}
            />
          )}
          {tab === 'invoices' && (
            <InvoicesAndPrintQueuePage
              user={user}
              initialOpenInvoiceId={openInvoiceId}
              initialOpenFullInvoice={openFullInvoice}
              onClearInitialInvoice={() => {
                setOpenInvoiceId(null);
                setOpenFullInvoice(null);
              }}
            />
          )}
          {tab === 'inventory' && (
            <InventoryPage
              user={user}
              relayedScan={relayedScan?.target === 'INVENTORY' ? relayedScan : null}
              onOpenInvoice={(id) => {
                setOpenFullInvoice(null);
                setOpenInvoiceId(id);
                setTab('invoices');
              }}
            />
          )}
          {tab === 'khata' && <KhataPage settings={settings} />}
          {tab === 'repairs' && <RepairsPage settings={settings} />}
          {tab === 'reports' && user.role === 'OWNER' && <ReportsPage />}
          {tab === 'settings' && user.role === 'OWNER' && (
            <SettingsPage
              settings={settings}
              onUpdated={(next) => {
                setSettings(next);
                writeSwrCache('shop_settings', next);
              }}
            />
          )}
        </main>
      </div>

      {/* HIG-Compliant 5-Item Mobile Bottom Navigation Bar (Zero Gesture-Bar Overlap!) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print pb-safe fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/95 bg-white/95 backdrop-blur-md dark:border-slate-800/95 dark:bg-[#0E1525]/95 lg:hidden"
      >
        <div className="grid grid-cols-5 px-1 py-1.5">
          {mobilePrimaryTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setShowMoreDrawer(false);
                  setTab(item.id);
                }}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10.5px] font-semibold transition ${
                  active
                    ? 'text-[var(--brand-text)]'
                    : 'text-slate-500 active:scale-95 dark:text-slate-400'
                }`}
              >
                <span
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                    active ? 'badge-brand' : ''
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setShowMoreDrawer((v) => !v)}
            aria-expanded={showMoreDrawer}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10.5px] font-semibold transition ${
              isMoreTabActive || showMoreDrawer
                ? 'text-[var(--brand-text)]'
                : 'text-slate-500 active:scale-95 dark:text-slate-400'
            }`}
          >
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                isMoreTabActive || showMoreDrawer ? 'badge-brand' : ''
              }`}
            >
              <Menu className="h-4 w-4" />
            </span>
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom-Sheet Drawer (Udhar, Repairs, Reports, Settings, Theme, Sign Out) */}
      {showMoreDrawer && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end bg-slate-950/50 backdrop-blur-[2px] lg:hidden"
          onClick={() => setShowMoreDrawer(false)}
        >
          <div
            role="dialog"
            aria-label="More navigation and tools"
            onClick={(e) => e.stopPropagation()}
            className="animate-pos-slide-up pb-safe w-full rounded-t-2xl border-t border-slate-200 bg-white px-4 pb-5 pt-3 shadow-2xl dark:border-slate-800 dark:bg-[#111827]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-slate-950 dark:text-white">{settings.shopName}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Signed in as {user.name} ({user.role})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreDrawer(false)}
                aria-label="Close menu"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {mobileDrawerTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setShowMoreDrawer(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left text-xs font-semibold transition ${
                      active
                        ? 'badge-brand'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 border-t border-slate-200 pt-3.5 dark:border-slate-800">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Appearance (Day / Night)
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900/70">
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setThemeMode(opt.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                        selected
                          ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3.5">
              <UpdateSettingsCard compact />
            </div>

            <div className="mt-3.5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void syncNow();
                  setShowMoreDrawer(false);
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {online ? 'Sync Now' : 'Offline Mode'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
