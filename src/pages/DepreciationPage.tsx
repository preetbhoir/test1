import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Calculator, Trash2 } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatCurrency,
  formatCurrencyExact,
  formatDate,
  formatStatusText,
} from '../lib/formatters';
import {
  calculateAssetDepreciation,
  generateDepreciationSchedule,
} from '../shared/depreciation';
import type { AssetDTO } from '../shared/types';

export function DepreciationPage() {
  const { isAdmin } = useAuth();
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);
  const [asOfDate, setAsOfDate] = useState(() => new Date().toISOString().split('T')[0]);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<AssetDTO[]>('/api/assets');
      setAssets(data);
      if (data.length > 0 && selectedAssetId === null) {
        setSelectedAssetId(data[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load depreciation data.');
    } finally {
      setLoading(false);
    }
  }, [selectedAssetId]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const valuationRows = useMemo(() => {
    const refDate = new Date(asOfDate);
    return assets.map((asset) => {
      const dep = calculateAssetDepreciation(
        asset.cost,
        asset.salvageValue,
        asset.useDate,
        asset.estimatedLifeYears,
        asset.depreciationMethod,
        refDate
      );
      return { asset, dep };
    });
  }, [assets, asOfDate]);

  const portfolioTotals = useMemo(() => {
    return valuationRows.reduce(
      (acc, row) => {
        if (row.asset.status === 'disposed' || row.asset.status === 'retired') {
          return acc;
        }
        acc.originalCost += row.dep.originalCost;
        acc.accumulated += row.dep.accumulatedDepreciation;
        acc.bookValue += row.dep.currentBookValue;
        acc.annualRunRate += row.dep.annualDepreciation;
        return acc;
      },
      { originalCost: 0, accumulated: 0, bookValue: 0, annualRunRate: 0 }
    );
  }, [valuationRows]);

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null;

  const schedule = useMemo(() => {
    if (!selectedAsset) return [];
    return generateDepreciationSchedule(
      selectedAsset.cost,
      selectedAsset.salvageValue,
      selectedAsset.useDate,
      selectedAsset.estimatedLifeYears,
      selectedAsset.depreciationMethod
    );
  }, [selectedAsset]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Depreciation & Valuation Engine
          </h2>
          <p className="text-sm text-slate-500">
            Straight-line and declining-balance depreciation schedules computed as of any valuation date.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="asOfDate" className="text-xs font-medium text-slate-600">
              Valuation As Of:
            </label>
            <input
              id="asOfDate"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Portfolio Totals */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Gross Operational Cost</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatCurrencyExact(portfolioTotals.originalCost)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Accumulated Depreciation</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatCurrencyExact(portfolioTotals.accumulated)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Net Book Value</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatCurrencyExact(portfolioTotals.bookValue)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Annual Depreciation Rate</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-indigo-700 tabular-nums">
            {formatCurrencyExact(portfolioTotals.annualRunRate)}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Bulk Selection Bar */}
      {isAdmin && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2.5 text-xs">
          <span className="font-semibold text-rose-900">
            {selectedIds.length} asset{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Clear Selection
            </button>
            <button
              type="button"
              onClick={() =>
                setClearDeleteReq({
                  mode: 'bulk',
                  ids: selectedIds,
                  label: 'Depreciation valuation selection',
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected
            </button>
          </div>
        </div>
      )}

      {/* Register Valuation Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : valuationRows.length === 0 ? (
          <div className="p-10 text-center">
            <Calculator className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-900">No assets to calculate.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  {isAdmin && (
                    <th className="w-9 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all assets"
                        checked={
                          assets.length > 0 &&
                          assets.every((a) => selectedIds.includes(a.id))
                        }
                        onChange={() =>
                          setSelectedIds(
                            assets.length > 0 &&
                              assets.every((a) => selectedIds.includes(a.id))
                              ? []
                              : assets.map((a) => a.id)
                          )
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                      />
                    </th>
                  )}
                  <th className="px-4 py-3 whitespace-nowrap">Asset Code</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 whitespace-nowrap">Method</th>
                  <th className="px-4 py-3 whitespace-nowrap">Use Date / Life</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Cost</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Salvage</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Annual Dep.</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Accumulated</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Net Book Value</th>
                  {isAdmin && (
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {valuationRows.map(({ asset, dep }) => {
                  const isSelected = selectedAsset?.id === asset.id;
                  const isChecked = selectedIds.includes(asset.id);
                  return (
                    <tr
                      key={asset.id}
                      onClick={() => setSelectedAssetId(asset.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {isAdmin && (
                        <td
                          className="px-3 py-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${asset.assetCode}`}
                            checked={isChecked}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(asset.id)
                                  ? prev.filter((id) => id !== asset.id)
                                  : [...prev, asset.id]
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                          />
                        </td>
                      )}
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700 whitespace-nowrap">
                        {asset.assetCode}
                      </td>
                      <td className="px-4 py-3 max-w-[220px] truncate font-medium text-slate-900">
                        {asset.description}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        {formatStatusText(asset.depreciationMethod)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDate(asset.useDate)} · {asset.estimatedLifeYears}y
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(dep.originalCost)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(dep.salvageValue)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(dep.annualDepreciation)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-700 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(dep.accumulatedDepreciation)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(dep.currentBookValue)}
                      </td>
                      {isAdmin && (
                        <td
                          className="px-4 py-3 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            title={`Delete asset ${asset.assetCode}`}
                            onClick={() =>
                              setClearDeleteReq({
                                mode: 'single',
                                asset: {
                                  id: asset.id,
                                  assetCode: asset.assetCode,
                                  description: asset.description,
                                },
                              })
                            }
                            className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Multi-Year Amortization Schedule Inspector */}
      {selectedAsset && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Book Value Curve: {selectedAsset.assetCode}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedAsset.description} ({formatStatusText(selectedAsset.depreciationMethod)})
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() =>
                    setClearDeleteReq({
                      mode: 'single',
                      asset: {
                        id: selectedAsset.id,
                        assetCode: selectedAsset.assetCode,
                        description: selectedAsset.description,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Asset
                </button>
              )}
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={schedule} margin={{ top: 8, right: 16, left: 4, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="calendarYear" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v: number) => `₹${Math.round(v / 1000)}k`}
                  />
                  <Tooltip formatter={(val) => formatCurrency(Number(val ?? 0))} />
                  <Area
                    type="monotone"
                    dataKey="closingBookValue"
                    name="Closing Book Value"
                    stroke="#4f46e5"
                    fill="#e0e7ff"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                Annual Depreciation Schedule
              </h3>
              <p className="text-xs text-slate-500">
                Click any row in the valuation table above to inspect its multi-year schedule.
              </p>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-4 py-2.5">Year</th>
                    <th className="px-4 py-2.5 text-right">Opening</th>
                    <th className="px-4 py-2.5 text-right">Expense</th>
                    <th className="px-4 py-2.5 text-right">Accumulated</th>
                    <th className="px-4 py-2.5 text-right">Closing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {schedule.map((row) => (
                    <tr key={row.yearNumber}>
                      <td className="px-4 py-2 text-slate-700">
                        Y{row.yearNumber} ({row.calendarYear})
                      </td>
                      <td className="px-4 py-2 text-right text-slate-600">
                        {formatCurrencyExact(row.openingBookValue)}
                      </td>
                      <td className="px-4 py-2 text-right text-amber-700">
                        {formatCurrencyExact(row.depreciationExpense)}
                      </td>
                      <td className="px-4 py-2 text-right text-slate-600">
                        {formatCurrencyExact(row.accumulatedDepreciation)}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-slate-900">
                        {formatCurrencyExact(row.closingBookValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <AssetClearDeleteModal
        request={clearDeleteReq}
        onClose={() => setClearDeleteReq(null)}
        onError={(msg) => setError(msg)}
        onCompleted={async () => {
          setSelectedIds([]);
          setSelectedAssetId(null);
          await loadAssets();
        }}
      />
    </div>
  );
}
