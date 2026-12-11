import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveX,
  ArrowRight,
  Boxes,
  CheckCircle2,
  IndianRupee,
  RefreshCw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
  ClearAllAssetsButton,
} from '../components/AssetDeleteControls';
import type { AppRoute } from '../components/Layout';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, getDaysDifference } from '../lib/formatters';
import { calculateAssetDepreciation } from '../shared/depreciation';
import type { DashboardResponse } from '../shared/types';

const CHART_COLORS = [
  '#4f46e5',
  '#0284c7',
  '#16a34a',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0d9488',
  '#db2777',
  '#65a30d',
  '#ea580c',
];

function formatCompactInr(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (safe === 0) return '₹0';
  if (safe >= 10_000_000) {
    const cr = safe / 10_000_000;
    return `₹${cr.toFixed(cr >= 10 ? 1 : 2).replace(/\.?0+$/, '')}Cr`;
  }
  if (safe >= 100_000) {
    const lakh = safe / 100_000;
    return `₹${lakh.toFixed(lakh >= 10 ? 1 : 2).replace(/\.?0+$/, '')}L`;
  }
  if (safe >= 1_000) {
    const k = safe / 1_000;
    return `₹${k.toFixed(k >= 10 ? 0 : 1).replace(/\.?0+$/, '')}K`;
  }
  return `₹${Math.round(safe).toLocaleString('en-IN')}`;
}

interface DashboardPageProps {
  onNavigate: (route: AppRoute) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DashboardResponse>('/api/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const metrics = useMemo(() => {
    const assets = data?.assets ?? [];
    const alerts = data?.maintenanceAlerts ?? [];

    let totalCost = 0;
    let totalBookValue = 0;
    let totalQuantity = 0;
    let activeCount = 0;
    let inMaintenanceCount = 0;
    let disposedCount = 0;
    let expiredOrExpiringCount = 0;

    const categoryMap = new Map<string, { name: string; count: number; value: number }>();
    const floorMap = new Map<string, { name: string; value: number; count: number }>();
    const locationMap = new Map<
      string,
      { name: string; count: number; activeCount: number; discardCount: number; value: number }
    >();
    const expiringAssets: Array<{
      id: number;
      assetCode: string;
      description: string;
      expiryDate: string;
      daysLeft: number;
    }> = [];

    for (const asset of assets) {
      const qty = asset.quantity || 1;
      totalQuantity += qty;
      const isDisposed =
        asset.discardFlag ||
        asset.status === 'disposed' ||
        asset.status === 'retired';

      if (isDisposed) {
        disposedCount += 1;
      } else {
        if (asset.status === 'active') activeCount += 1;
        if (asset.status === 'in_maintenance') inMaintenanceCount += 1;
        totalCost += asset.cost;
        const dep = calculateAssetDepreciation(
          asset.cost,
          asset.salvageValue,
          asset.useDate,
          asset.estimatedLifeYears,
          asset.depreciationMethod
        );
        totalBookValue += dep.currentBookValue;

        const floorName = asset.locationName?.trim() || 'Unassigned';
        const floorEntry = floorMap.get(floorName) ?? {
          name: floorName,
          value: 0,
          count: 0,
        };
        floorEntry.value += asset.cost;
        floorEntry.count += qty;
        floorMap.set(floorName, floorEntry);

        if (asset.expiryDate) {
          const daysLeft = getDaysDifference(asset.expiryDate);
          if (daysLeft <= 30) {
            expiredOrExpiringCount += 1;
            expiringAssets.push({
              id: asset.id,
              assetCode: asset.assetCode,
              description: asset.description,
              expiryDate: asset.expiryDate,
              daysLeft,
            });
          }
        }
      }

      const catEntry = categoryMap.get(asset.categoryName) ?? {
        name: asset.categoryName,
        count: 0,
        value: 0,
      };
      catEntry.count += qty;
      catEntry.value += asset.cost;
      categoryMap.set(asset.categoryName, catEntry);

      const locEntry = locationMap.get(asset.locationName) ?? {
        name: asset.locationName,
        count: 0,
        activeCount: 0,
        discardCount: 0,
        value: 0,
      };
      locEntry.count += qty;
      if (isDisposed) locEntry.discardCount += qty;
      else locEntry.activeCount += qty;
      locEntry.value += asset.cost;
      locationMap.set(asset.locationName, locEntry);
    }

    expiringAssets.sort((a, b) => a.daysLeft - b.daysLeft);

    const byFloor = Array.from(floorMap.values()).sort(
      (a, b) => b.value - a.value || b.count - a.count || a.name.localeCompare(b.name)
    );
    const floorAssetTotal = byFloor.reduce((sum, item) => sum + item.value, 0);

    return {
      totalAssets: assets.length,
      totalQuantity,
      totalCost,
      totalBookValue,
      activeCount,
      inMaintenanceCount,
      disposedCount,
      alertsCount: alerts.length,
      expiredOrExpiringCount,
      expiringAssets: expiringAssets.slice(0, 6),
      byCategory: Array.from(categoryMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      byFloor,
      floorAssetTotal,
      byLocation: Array.from(locationMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
    };
  }, [data]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-32 animate-pulse rounded-2xl border border-slate-200/80 bg-white p-5"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6">
          <div className="h-96 animate-pulse rounded-2xl border border-slate-200/80 bg-white" />
          <div className="h-96 animate-pulse rounded-2xl border border-slate-200/80 bg-white" />
        </div>
      </div>
    );
  }

  const totalCategoryUnits = metrics.byCategory.reduce(
    (sum, item) => sum + item.count,
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-4 py-4 text-white shadow-md sm:px-6 sm:py-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
            Portfolio Overview
          </h2>
          <p className="text-xs text-slate-300 sm:text-sm">
            Live asset valuation, operational health, expiry tracking, and maintenance alerts.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-2.5">
          {isAdmin && (
            <ClearAllAssetsButton
              count={metrics.totalAssets}
              onClick={() =>
                setClearDeleteReq({
                  mode: 'clear_all',
                  totalCount: metrics.totalAssets,
                })
              }
            />
          )}
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm font-medium text-slate-100 transition-all duration-150 hover:border-sky-400/50 hover:bg-slate-800 hover:text-white whitespace-nowrap sm:flex-none"
          >
            <RefreshCw className="h-4 w-4 text-sky-300" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('assets')}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition-all duration-150 hover:bg-sky-300 whitespace-nowrap sm:flex-none"
          >
            Open Register
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* 5 Summary KPI Cards — Dark & Bright Contrast Pair */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
        <button
          type="button"
          onClick={() => onNavigate('assets')}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-3.5 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:p-5"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Total Assets</span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white sm:h-9 sm:w-9">
              <Boxes className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 font-mono text-xl font-semibold leading-tight tracking-tight text-slate-900 tabular-nums sm:mt-3 sm:text-[26px]">
            {metrics.totalAssets}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums sm:text-xs">
            {metrics.totalQuantity} total units registered
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('depreciation')}
          className="group flex flex-col justify-between rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-3.5 text-left text-white shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:border-sky-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 sm:p-5"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">
              Asset Value (Cost)
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 text-emerald-300 transition-colors group-hover:bg-emerald-400 group-hover:text-slate-950 sm:h-9 sm:w-9">
              <IndianRupee className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 truncate font-mono text-lg font-semibold leading-tight tracking-tight text-white tabular-nums sm:mt-3 sm:text-[26px]">
            {formatCurrency(metrics.totalCost)}
          </div>
          <p className="mt-1.5 truncate text-[11px] text-slate-300 tabular-nums sm:text-xs">
            Net Book{' '}
            <span className="font-mono font-semibold text-emerald-300">
              {formatCurrency(metrics.totalBookValue)}
            </span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('assets')}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-3.5 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:p-5"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Active Assets</span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 transition-colors group-hover:bg-sky-500 group-hover:text-white sm:h-9 sm:w-9">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 font-mono text-xl font-semibold leading-tight tracking-tight text-slate-900 tabular-nums sm:mt-3 sm:text-[26px]">
            {metrics.activeCount}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums sm:text-xs">
            {metrics.inMaintenanceCount} in maintenance · {metrics.expiredOrExpiringCount} expiring
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('disposals')}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-3.5 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 sm:p-5"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">
              Discarded &amp; Disposed
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 transition-colors group-hover:bg-rose-600 group-hover:text-white sm:h-9 sm:w-9">
              <ArchiveX className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 font-mono text-xl font-semibold leading-tight tracking-tight text-rose-700 tabular-nums sm:mt-3 sm:text-[26px]">
            {metrics.disposedCount}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 sm:text-xs">
            Marked Discard or retired
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('maintenance')}
          className="group col-span-2 flex flex-col justify-between rounded-2xl border border-amber-300/80 bg-gradient-to-br from-amber-50 via-white to-amber-50/40 p-3.5 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:p-5 xl:col-span-1"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-amber-900">
              Maintenance Alerts
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 transition-colors group-hover:bg-amber-500 group-hover:text-white sm:h-9 sm:w-9">
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 font-mono text-xl font-semibold leading-tight tracking-tight text-amber-950 tabular-nums sm:mt-3 sm:text-[26px]">
            {metrics.alertsCount}
          </div>
          <p className="mt-1.5 text-[11px] text-amber-800/90 sm:text-xs">
            Due within 14 days or active
          </p>
        </button>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6">
        <div className="flex flex-col rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                Floor-wise Asset Value
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Original acquisition cost across operational floors &amp; locations · Ranked highest to lowest
              </p>
            </div>
            {metrics.byFloor.length > 0 && (
              <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-right text-white">
                <div className="text-[11px] font-medium text-slate-300">
                  Total Floor Value
                </div>
                <div className="font-mono text-sm font-semibold text-sky-300 tabular-nums">
                  {formatCurrency(metrics.floorAssetTotal)}
                </div>
              </div>
            )}
          </div>
          <div className="h-64 w-full sm:h-80">
            {metrics.byFloor.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No floor-wise asset data available.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.byFloor}
                  margin={{ top: 24, right: 16, left: 4, bottom: 20 }}
                >
                  <defs>
                    <linearGradient id="floorValueBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0ea5e9" />
                      <stop offset="100%" stopColor="#4f46e5" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    stroke="#e2e8f0"
                  />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                    interval={0}
                    angle={-10}
                    textAnchor="end"
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v: number) => formatCompactInr(v)}
                    domain={[
                      0,
                      (dataMax: number) =>
                        dataMax > 0 ? Math.ceil(dataMax * 1.15) : 100,
                    ]}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(14, 165, 233, 0.08)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const item = payload[0]?.payload as
                        | { name: string; value: number; count: number }
                        | undefined;
                      if (!item) return null;
                      const share =
                        metrics.totalCost > 0
                          ? ((item.value / metrics.totalCost) * 100).toFixed(1)
                          : '0.0';
                      return (
                        <div className="rounded-xl border border-slate-700 bg-slate-950/95 px-3.5 py-2.5 text-white shadow-xl backdrop-blur-sm">
                          <div className="text-xs font-semibold text-white">
                            {item.name}
                          </div>
                          <div className="mt-1.5 flex items-baseline justify-between gap-4 text-xs">
                            <span className="text-slate-400">Acquisition Cost</span>
                            <span className="font-mono font-semibold text-sky-300 tabular-nums">
                              {formatCurrency(item.value)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-baseline justify-between gap-4 text-[11px] text-slate-300 tabular-nums">
                            <span>{item.count} operational units</span>
                            <span>{share}% of total</span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="value"
                    name="Acquisition Cost"
                    fill="url(#floorValueBar)"
                    radius={[7, 7, 0, 0]}
                    maxBarSize={56}
                  >
                    <LabelList
                      dataKey="value"
                      position="top"
                      offset={8}
                      formatter={(val) => formatCompactInr(Number(val ?? 0))}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        fill: '#0f172a',
                        fontFamily:
                          '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                Top 10 Categories by Asset Units
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Quantity distribution across top 10 registered categories
              </p>
            </div>
            {totalCategoryUnits > 0 && (
              <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-right text-white">
                <div className="text-[11px] font-medium text-slate-300">
                  Top 10 Total Units
                </div>
                <div className="font-mono text-sm font-semibold text-sky-300 tabular-nums">
                  {totalCategoryUnits.toLocaleString('en-IN')}
                </div>
              </div>
            )}
          </div>

          {metrics.byCategory.length === 0 ? (
            <div className="flex h-72 items-center justify-center text-sm text-slate-400">
              No category data available.
            </div>
          ) : (
            <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
              <div className="h-72 w-full lg:col-span-6">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={metrics.byCategory}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={64}
                      outerRadius={108}
                      paddingAngle={2}
                      stroke="#ffffff"
                      strokeWidth={2}
                    >
                      {metrics.byCategory.map((entry, idx) => (
                        <Cell
                          key={entry.name}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const item = payload[0]?.payload as
                          | { name: string; count: number; value: number }
                          | undefined;
                        if (!item) return null;
                        const share =
                          totalCategoryUnits > 0
                            ? ((item.count / totalCategoryUnits) * 100).toFixed(1)
                            : '0.0';
                        return (
                          <div className="rounded-xl border border-slate-700 bg-slate-950/95 px-3.5 py-2.5 text-white shadow-xl backdrop-blur-sm">
                            <div className="text-xs font-semibold text-white">
                              {item.name}
                            </div>
                            <div className="mt-1 flex items-baseline justify-between gap-4 text-xs">
                              <span className="text-slate-400">Units</span>
                              <span className="font-mono font-semibold text-sky-300 tabular-nums">
                                {item.count.toLocaleString('en-IN')} ({share}%)
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-baseline justify-between gap-4 text-[11px] text-slate-300 tabular-nums">
                              <span>Valuation</span>
                              <span className="font-mono font-medium text-emerald-300">
                                {formatCurrency(item.value)}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="divide-y divide-slate-100 lg:col-span-6">
                {metrics.byCategory.map((item, idx) => {
                  const share =
                    totalCategoryUnits > 0
                      ? ((item.count / totalCategoryUnits) * 100).toFixed(1)
                      : '0.0';
                  return (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{
                            backgroundColor:
                              CHART_COLORS[idx % CHART_COLORS.length],
                          }}
                        />
                        <span className="truncate font-medium text-slate-700">
                          {item.name}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                        <span className="font-semibold text-slate-900">
                          {item.count.toLocaleString('en-IN')}
                        </span>
                        <span className="w-11 text-right text-[11px] text-slate-400">
                          {share}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-6">
          <div className="mb-5 border-b border-slate-100 pb-4">
            <h3 className="text-base font-semibold tracking-tight text-slate-900">
              Top 10 Locations by Asset Units
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Operational vs. discarded unit count across top 10 locations
            </p>
          </div>
          <div className="h-64 w-full sm:h-80">
            {metrics.byLocation.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No location asset data available.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.byLocation}
                  margin={{ top: 12, right: 16, left: 4, bottom: 20 }}
                >
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    stroke="#e2e8f0"
                  />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                    interval={0}
                    angle={-10}
                    textAnchor="end"
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(15, 23, 42, 0.05)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const item = payload[0]?.payload as
                        | {
                            name: string;
                            activeCount: number;
                            discardCount: number;
                            count: number;
                          }
                        | undefined;
                      if (!item) return null;
                      return (
                        <div className="rounded-xl border border-slate-700 bg-slate-950/95 px-3.5 py-2.5 text-white shadow-xl backdrop-blur-sm">
                          <div className="text-xs font-semibold text-white">
                            {item.name}
                          </div>
                          <div className="mt-1.5 flex items-baseline justify-between gap-4 text-xs">
                            <span className="text-slate-400">Active / Operational</span>
                            <span className="font-mono font-semibold text-sky-300 tabular-nums">
                              {item.activeCount.toLocaleString('en-IN')}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-baseline justify-between gap-4 text-xs">
                            <span className="text-slate-400">Discard / Disposed</span>
                            <span className="font-mono font-semibold text-rose-400 tabular-nums">
                              {item.discardCount.toLocaleString('en-IN')}
                            </span>
                          </div>
                          <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-slate-800 pt-1 text-[11px] text-slate-300 tabular-nums">
                            <span>Total units</span>
                            <span className="font-mono font-semibold text-white">
                              {item.count.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                  <Bar
                    dataKey="activeCount"
                    name="Active / Operational Units"
                    stackId="loc"
                    fill="#0ea5e9"
                    maxBarSize={56}
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="discardCount"
                    name="Discard / Disposed Units"
                    stackId="loc"
                    fill="#f43f5e"
                    maxBarSize={56}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      <AssetClearDeleteModal
        request={clearDeleteReq}
        onClose={() => setClearDeleteReq(null)}
        onError={(msg) => setError(msg)}
        onCompleted={loadDashboard}
      />
    </div>
  );
}
