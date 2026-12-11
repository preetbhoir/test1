import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeftRight, Plus, Trash2, X } from 'lucide-react';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, todayIsoDate } from '../lib/formatters';
import type { AssetDTO, AssetTransferDTO, LookupsBundle } from '../shared/types';

export function TransfersPage() {
  const { isAdmin, hasPermission } = useAuth();
  const canManageTransfers = hasPermission('canManageTransfers');
  const [transfers, setTransfers] = useState<AssetTransferDTO[]>([]);
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [lookups, setLookups] = useState<LookupsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [toLocationId, setToLocationId] = useState('');
  const [toDepartmentId, setToDepartmentId] = useState('');
  const [toUser, setToUser] = useState('');
  const [transferDate, setTransferDate] = useState(todayIsoDate());
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [trData, asData, lkData] = await Promise.all([
        apiRequest<AssetTransferDTO[]>('/api/transfers'),
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<LookupsBundle>('/api/lookups'),
      ]);
      setTransfers(trData);
      setAssets(asData.filter((a) => a.status !== 'disposed' && a.status !== 'retired'));
      setLookups(lkData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transfers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedAsset = assets.find((a) => String(a.id) === assetId);

  const openModal = () => {
    const first = assets[0];
    setAssetId(first ? String(first.id) : '');
    setToLocationId(first ? String(first.locationId) : String(lookups?.locations[0]?.id ?? ''));
    setToDepartmentId(
      first ? String(first.departmentId) : String(lookups?.departments[0]?.id ?? '')
    );
    setToUser('');
    setTransferDate(todayIsoDate());
    setReason('');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!assetId || !toLocationId || !toDepartmentId || !toUser.trim() || !reason.trim()) {
      setFormError('All transfer fields are required.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          assetId: Number(assetId),
          toLocationId: Number(toLocationId),
          toDepartmentId: Number(toDepartmentId),
          toUser: toUser.trim(),
          transferDate,
          reason: reason.trim(),
        }),
      });
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Asset Allocations & Transfers
          </h2>
          <p className="text-sm text-slate-500">
            Reassign custody, department ownership, and physical location with full chain-of-custody tracking.
          </p>
        </div>
        {canManageTransfers && (
          <button
            type="button"
            disabled={assets.length === 0}
            onClick={openModal}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            New Transfer
          </button>
        )}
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
        ) : transfers.length === 0 ? (
          <div className="p-10 text-center">
            <ArrowLeftRight className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-900">No transfers recorded yet.</p>
            <p className="mt-1 text-xs text-slate-500">
              Record a transfer to update an asset&apos;s custodian, department, or location.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="px-4 py-3 whitespace-nowrap">Asset</th>
                  <th className="px-4 py-3">From Location / Dept / User</th>
                  <th className="px-4 py-3">To Location / Dept / User</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3 whitespace-nowrap">Approved By</th>
                  {isAdmin && (
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDate(t.transferDate)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-indigo-700">
                        {t.assetCode}
                      </div>
                      <div className="max-w-[200px] truncate text-xs text-slate-600">
                        {t.assetDescription}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">
                        {t.fromLocationName ?? 'Initial'}
                      </div>
                      <div>
                        {t.fromDepartmentName ?? '—'} · {t.fromUser ?? '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-900">{t.toLocationName}</div>
                      <div>
                        {t.toDepartmentName} · <strong className="text-slate-900">{t.toUser}</strong>
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-[240px] text-xs text-slate-700">
                      {t.reason}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {t.approvedByEmail ?? '—'}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          title={`Delete asset ${t.assetCode}`}
                          onClick={() =>
                            setClearDeleteReq({
                              mode: 'single',
                              asset: {
                                id: t.assetId,
                                assetCode: t.assetCode,
                                description: t.assetDescription,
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
                Transfer Asset Custody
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
                  Select Asset *
                </label>
                <div className="flex items-center gap-2">
                  <select
                    required
                    value={assetId}
                    onChange={(e) => setAssetId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.assetCode} — {a.description}
                      </option>
                    ))}
                  </select>
                  {isAdmin && selectedAsset && (
                    <button
                      type="button"
                      title={`Delete asset ${selectedAsset.assetCode}`}
                      onClick={() => {
                        setModalOpen(false);
                        setClearDeleteReq({
                          mode: 'single',
                          asset: {
                            id: selectedAsset.id,
                            assetCode: selectedAsset.assetCode,
                            description: selectedAsset.description,
                          },
                        });
                      }}
                      className="shrink-0 rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-600 hover:bg-rose-100"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {selectedAsset && (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Current: {selectedAsset.locationName} · {selectedAsset.departmentName} ·{' '}
                    {selectedAsset.assetUser}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Destination Location *
                  </label>
                  <select
                    required
                    value={toLocationId}
                    onChange={(e) => setToLocationId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {lookups?.locations.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Destination Department *
                  </label>
                  <select
                    required
                    value={toDepartmentId}
                    onChange={(e) => setToDepartmentId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {lookups?.departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    New Asset User / Custodian *
                  </label>
                  <input
                    type="text"
                    required
                    value={toUser}
                    onChange={(e) => setToUser(e.target.value)}
                    placeholder="e.g. Ananya Iyer"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Transfer Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Reason / Authorization Notes *
                </label>
                <textarea
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Department reallocation or employee onboarding"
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
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {submitting ? 'Transferring...' : 'Confirm Transfer'}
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
