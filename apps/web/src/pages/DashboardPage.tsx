import React, { useCallback, useEffect, useState } from 'react';
import { formatINR } from '@pos/shared';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CreditCard,
  IndianRupee,
  Printer,
  Receipt,
  RefreshCw,
  Smartphone,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { apiFetch, type DashboardStatsDTO, type SessionUser } from '../lib/api';
import { getMemoryCache, readSwrCache, writeSwrCache } from '../lib/cache';
import { DashboardSkeleton } from '../components/UiPrimitives';

interface Props {
  user: SessionUser;
  onNavigate: (tab: string) => void;
}

export const DashboardPage: React.FC<Props> = ({ user, onNavigate }) => {
  const [stats, setStats] = useState<DashboardStatsDTO | null>(() => getMemoryCache<DashboardStatsDTO>('dashboard_stats'));
  const [loading, setLoading] = useState(() => !getMemoryCache<DashboardStatsDTO>('dashboard_stats'));
  const [refreshing, setRefreshing] = useState(false);

  const fetchStats = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await apiFetch<{ stats: DashboardStatsDTO }>('/api/reports/dashboard');
      setStats(res.stats);
      writeSwrCache('dashboard_stats', res.stats);
    } catch {
      const cached = await readSwrCache<DashboardStatsDTO>('dashboard_stats');
      if (cached) setStats(cached);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!stats) {
      void readSwrCache<DashboardStatsDTO>('dashboard_stats').then((cached) => {
        if (active && cached) {
          setStats(cached);
          setLoading(false);
        }
      });
    }
    void fetchStats(false);
    return () => {
      active = false;
    };
  }, [fetchStats]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !stats) {
    return <DashboardSkeleton />;
  }

  const s: DashboardStatsDTO = stats ?? {
    todaySalesPaise: 0,
    todayInvoicesCount: 0,
    todayCashPaise: 0,
    todayUpiPaise: 0,
    totalUdharOutstandingPaise: 0,
    inStockMobiles: 0,
    lowStockAccessories: 0,
    openRepairs: 0,
    pendingRemotePrints: 0,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Daily Operations Overview</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Signed in as <strong className="text-slate-700 dark:text-slate-200">{user.name}</strong> ({user.role})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm"
          >
            <Receipt className="h-4 w-4" />
            New Sale Bill
          </button>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Smartphone className="h-4 w-4" />
            Add Stock
          </button>
          <button
            type="button"
            onClick={() => void fetchStats(true)}
            disabled={refreshing}
            aria-label="Refresh overview"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Remote Print Alert Banner */}
      {s.pendingRemotePrints > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-500/40 dark:bg-amber-950/50">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-300">
              <Printer className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-amber-950 dark:text-amber-100">
                {s.pendingRemotePrints} Remote Bill{s.pendingRemotePrints > 1 ? 's' : ''} Waiting in Shop Print Queue
              </div>
              <div className="text-xs text-amber-800 dark:text-amber-300">
                Open Print Queue to print directly on the shop printer.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500"
          >
            Open Print Queue <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Sales ({s.todayInvoicesCount} bills)</span>
            <IndianRupee className="h-4 w-4 text-slate-400 dark:text-slate-500" />
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-slate-950 dark:text-white">
            {formatINR(s.todaySalesPaise)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Cash / UPI</span>
            <Banknote className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 font-mono-num text-lg font-bold text-emerald-700 dark:text-emerald-400">
            {formatINR(s.todayCashPaise)}
          </div>
          <div className="mt-0.5 flex items-center gap-1 font-mono-num text-xs text-slate-500 dark:text-slate-400">
            <CreditCard className="h-3 w-3" /> UPI: {formatINR(s.todayUpiPaise)}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('khata')}
          className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-amber-300 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-amber-500/50"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Pending Udhar Khata</span>
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-amber-700 dark:text-amber-400">
            {formatINR(s.totalUdharOutstandingPaise)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">View customer balances →</div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Shop Stock &amp; Repairs</span>
            <Wrench className="h-4 w-4 text-slate-400 dark:text-slate-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-4">
            <div>
              <div className="font-mono-num text-2xl font-bold text-slate-950 dark:text-white">{s.inStockMobiles}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Mobiles</div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-bold text-slate-950 dark:text-white">{s.openRepairs}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Open Repairs</div>
            </div>
            <div>
              <div
                className={`font-mono-num text-2xl font-bold ${
                  s.lowStockAccessories > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-950 dark:text-white'
                }`}
              >
                {s.lowStockAccessories}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Low Acc.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Owner-Only Financial Intelligence Panel (Physically stripped from API for STAFF) */}
      {s.ownerMetrics && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Owner Profit &amp; Stock Valuation</h3>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Owner Only
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Cumulative Net Profit (Selling − Purchase − Discounts)
              </div>
              <div className="mt-1 font-mono-num text-2xl font-extrabold text-emerald-700 dark:text-emerald-400">
                {formatINR(s.ownerMetrics.totalNetProfitPaise)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Current In-Stock Inventory Valuation (At Cost)
              </div>
              <div className="mt-1 font-mono-num text-2xl font-extrabold text-slate-900 dark:text-white">
                {formatINR(s.ownerMetrics.stockCostValuationPaise)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
