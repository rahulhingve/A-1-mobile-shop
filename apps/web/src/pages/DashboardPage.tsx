import React, { useEffect, useState } from 'react';
import { formatINR } from '@pos/shared';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CreditCard,
  IndianRupee,
  Printer,
  Receipt,
  Smartphone,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { apiFetch, type SessionUser } from '../lib/api';

interface DashboardStats {
  todaySalesPaise: number;
  todayInvoicesCount: number;
  todayCashPaise: number;
  todayUpiPaise: number;
  totalUdharOutstandingPaise: number;
  inStockMobiles: number;
  lowStockAccessories: number;
  openRepairs: number;
  pendingRemotePrints: number;
  ownerMetrics?: {
    totalNetProfitPaise: number;
    stockCostValuationPaise: number;
  };
}

interface Props {
  user: SessionUser;
  onNavigate: (tab: string) => void;
}

export const DashboardPage: React.FC<Props> = ({ user, onNavigate }) => {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<{ stats: DashboardStats }>('/api/reports/dashboard')
      .then((res) => {
        if (active) setStats(res.stats);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading || !stats) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Daily Operations Overview</h2>
          <p className="text-xs text-slate-500">
            Signed in as <strong className="text-slate-700">{user.name}</strong> ({user.role})
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onNavigate('billing')}
            className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
          >
            <Receipt className="h-4 w-4" />
            New Sale Bill
          </button>
          <button
            onClick={() => onNavigate('inventory')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Smartphone className="h-4 w-4" />
            Add Stock
          </button>
        </div>
      </div>

      {/* Live Remote Print Alert Banner */}
      {stats.pendingRemotePrints > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Printer className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-amber-950">
                {stats.pendingRemotePrints} Remote Bill{stats.pendingRemotePrints > 1 ? 's' : ''} Waiting in Shop Print Queue
              </div>
              <div className="text-xs text-amber-800">Open Print Queue to print directly on the shop printer.</div>
            </div>
          </div>
          <button
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
          >
            Open Print Queue <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Today&apos;s Sales ({stats.todayInvoicesCount} bills)</span>
            <IndianRupee className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-slate-950">{formatINR(stats.todaySalesPaise)}</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Today&apos;s Cash / UPI</span>
            <Banknote className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono-num text-lg font-bold text-emerald-700">{formatINR(stats.todayCashPaise)}</div>
          <div className="mt-0.5 flex items-center gap-1 font-mono-num text-xs text-slate-500">
            <CreditCard className="h-3 w-3" /> UPI: {formatINR(stats.todayUpiPaise)}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('khata')}
          className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-amber-300"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Udhar Khata</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-amber-700">
            {formatINR(stats.totalUdharOutstandingPaise)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">View customer balances →</div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Shop Stock &amp; Repairs</span>
            <Wrench className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-4">
            <div>
              <div className="font-mono-num text-2xl font-bold text-slate-950">{stats.inStockMobiles}</div>
              <div className="text-[11px] text-slate-500">Mobiles</div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-bold text-slate-950">{stats.openRepairs}</div>
              <div className="text-[11px] text-slate-500">Open Repairs</div>
            </div>
            <div>
              <div
                className={`font-mono-num text-2xl font-bold ${
                  stats.lowStockAccessories > 0 ? 'text-rose-600' : 'text-slate-950'
                }`}
              >
                {stats.lowStockAccessories}
              </div>
              <div className="text-[11px] text-slate-500">Low Acc.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Owner-Only Financial Intelligence Panel (Physically stripped from API for STAFF) */}
      {stats.ownerMetrics && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">Owner Profit &amp; Stock Valuation</h3>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
              Owner Only
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
              <div className="text-xs font-medium text-slate-500">Cumulative Net Profit (Selling − Purchase − Discounts)</div>
              <div className="mt-1 font-mono-num text-2xl font-extrabold text-emerald-700">
                {formatINR(stats.ownerMetrics.totalNetProfitPaise)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
              <div className="text-xs font-medium text-slate-500">Current In-Stock Inventory Valuation (At Cost)</div>
              <div className="mt-1 font-mono-num text-2xl font-extrabold text-slate-900">
                {formatINR(stats.ownerMetrics.stockCostValuationPaise)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
