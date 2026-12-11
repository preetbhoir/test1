import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArchiveX, Plus, Trash2, X } from 'lucide-react';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatCurrencyExact,
  formatDate,
  todayIsoDate,
} from '../lib/formatters';
import { calculateAssetDepreciation } from '../shared/depreciation';
import type { AssetDisposalDTO, AssetDTO, DisposalType } from '../shared/types';

export function DisposalsPage() {
  const { isAdmin, hasPermission } = useAuth();
  const canManageDisposals = hasPermission('canManageDisposals');
  const [disposals, setDisposals] = useState<AssetDisposalDTO[]>([]);
  const [eligibleAssets, setEligibleAssets] = useState<AssetDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [disposalType, setDisposalType] = useState<DisposalType>('retired');
  const [disposalDate, setDisposalDate] = useState(todayIsoDate());
  const [proceeds, setProceeds] = useState('0');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dData, aData] = await Promise.all([
        apiRequest<AssetDisposalDTO[]>('/api/disposals'),
        apiRequest<AssetDTO[]>('/api/assets'),
      ]);
      setDisposals(dData);
      setEligibleAssets(
        aData.filter(
          (a) => !a.discardFlag && a.status !== 'disposed' && a.status !== 'retired'
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load disposals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedAsset = eligibleAssets.find((a) => String(a.id) === assetId);

  const livePreview = useMemo(() => {
    if (!selectedAsset) return null;
    const dep = calculateAssetDepreciation(
      selectedAsset.cost,
      selectedAsset.salvageValue,
      selectedAsset.useDate,
      selectedAsset.estimatedLifeYears,
      selectedAsset.depreciationMethod,
      new Date(disposalDate)
    );
    const numProceeds = Math.max(0, Number(proceeds) || 0);
    return {
      bookValue: dep.currentBookValue,
      gainLoss: Number((numProceeds - dep.currentBookValue).toFixed(2)),
    };
  }, [selectedAsset, disposalDate, proceeds]);

  const totals = useMemo(() => {
    return disposals.reduce(
      (acc, d) => {
        acc.proceeds += d.proceeds;
        acc.gainLoss += d.gainLoss;
        return acc;
      },
      { proceeds: 0, gainLoss: 0 }
    );
  }, [disposals]);

  const openModal = () => {
    setAssetId(eligibleAssets[0] ? String(eligibleAssets[0].id) : '');
    setDisposalType('retired');
    setDisposalDate(todayIsoDate());
    setProceeds('0');
    setReason('');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!assetId || !reason.trim()) {
      setFormError('Asset and disposal justification are required.');
      return;
    }
    const numProceeds = Number(proceeds || 0);
    if (Number.isNaN(numProceeds) || numProceeds < 0) {
      setFormError('Proceeds must be a non-negative number.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/disposals', {
        method: 'POST',
        body: JSON.stringify({
          assetId: Number(assetId),
          disposalType,
          disposalDate,
          proceeds: numProceeds,
          reason: reason.trim(),
        }),
      });
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to process disposal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Asset Disposals & Retirement
          </h2>
          <p className="text-sm text-slate-500">
            Decommission, sell, scrap, or donate end-of-life assets with automatic book-value gain/loss accounting.
          </p>
        </div>
        {canManageDisposals && (
          <button
            type="button"
            disabled={eligibleAssets.length === 0}
            onClick={openModal}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Record Disposal
          </button>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Discarded &amp; Disposed</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {disposals.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Salvage Proceeds</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatCurrencyExact(totals.proceeds)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Net Gain / (Loss)</div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              totals.gainLoss >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatCurrencyExact(totals.gainLoss)}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : disposals.length === 0 ? (
          <div className="p-10 text-center">
            <ArchiveX className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-900">No asset disposals recorded.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="px-4 py-3 whitespace-nowrap">Asset</th>
                  <th className="px-4 py-3 whitespace-nowrap">Method</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Original Cost</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Book Value</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Proceeds</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Gain / Loss</th>
                  <th className="px-4 py-3">Reason</th>
                  {isAdmin && (
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {disposals.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDate(d.disposalDate)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-indigo-700">
                        {d.assetCode}
                      </div>
                      <div className="max-w-[200px] truncate text-xs text-slate-600">
                        {d.assetDescription}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium capitalize text-slate-700 whitespace-nowrap">
                      {d.disposalType}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {formatCurrencyExact(d.originalCost)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {formatCurrencyExact(d.bookValueAtDisposal)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCurrencyExact(d.proceeds)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        d.gainLoss >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatCurrencyExact(d.gainLoss)}
                    </td>
                    <td className="px-4 py-3 max-w-[240px] text-xs text-slate-600">
                      {d.reason}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          title={`Delete asset ${d.assetCode}`}
                          onClick={() =>
                            setClearDeleteReq({
                              mode: 'single',
                              asset: {
                                id: d.assetId,
                                assetCode: d.assetCode,
                                description: d.assetDescription,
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-lg font-semibold text-slate-900">
                Retire / Dispose Asset
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {formError}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Asset to Decommission *
                </label>
                <select
                  required
                  value={assetId}
                  onChange={(e) => setAssetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {eligibleAssets.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.assetCode} — {a.description}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Disposal Method *
                  </label>
                  <select
                    value={disposalType}
                    onChange={(e) =>
                      setDisposalType(e.target.value as DisposalType)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="retired">Retired</option>
                    <option value="sold">Sold</option>
                    <option value="scrapped">Scrapped</option>
                    <option value="donated">Donated</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Disposal Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={disposalDate}
                    onChange={(e) => setDisposalDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Sale Proceeds (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={proceeds}
                    onChange={(e) => setProceeds(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              {livePreview && (
                <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div>
                    <div className="text-slate-500">Book Value on Disposal Date</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {formatCurrencyExact(livePreview.bookValue)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Projected Gain / (Loss)</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        livePreview.gainLoss >= 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {formatCurrencyExact(livePreview.gainLoss)}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Justification / Buyer / Scrap Reference *
                </label>
                <textarea
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  {submitting ? 'Processing...' : 'Confirm Disposal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <AssetClearDeleteModal
        request={clearDeleteReq}
        onClose={() => setClearDeleteReq(null)}
        onError={(msg) => setError(msg)}
        onCompleted={loadData}
      />
    </div>
  );
}
