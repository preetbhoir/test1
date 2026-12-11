import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Trash2, Wrench, X } from 'lucide-react';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatCurrencyExact,
  formatDate,
  formatStatusText,
  getDaysDifference,
  todayIsoDate,
} from '../lib/formatters';
import type {
  AssetDTO,
  MaintenanceRecordDTO,
  MaintenanceStatus,
  MaintenanceType,
} from '../shared/types';

export function MaintenancePage() {
  const { isAdmin, hasPermission } = useAuth();
  const canManageMaintenance = hasPermission('canManageMaintenance');
  const [records, setRecords] = useState<MaintenanceRecordDTO[]>([]);
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);

  const [typeFilter, setTypeFilter] = useState<'all' | MaintenanceType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | MaintenanceStatus>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [maintenanceType, setMaintenanceType] = useState<MaintenanceType>('preventive');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [scheduledDate, setScheduledDate] = useState(todayIsoDate());
  const [nextDueDate, setNextDueDate] = useState('');
  const [cost, setCost] = useState('0');
  const [vendor, setVendor] = useState('');
  const [performedBy, setPerformedBy] = useState('');
  const [status, setStatus] = useState<MaintenanceStatus>('scheduled');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mData, aData] = await Promise.all([
        apiRequest<MaintenanceRecordDTO[]>('/api/maintenance'),
        apiRequest<AssetDTO[]>('/api/assets'),
      ]);
      setRecords(mData);
      setAssets(aData.filter((a) => a.status !== 'disposed' && a.status !== 'retired'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load maintenance data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (typeFilter !== 'all' && r.maintenanceType !== typeFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });
  }, [records, typeFilter, statusFilter]);

  const summary = useMemo(() => {
    let preventiveCost = 0;
    let breakdownCost = 0;
    let openCount = 0;
    let overdueCount = 0;

    for (const r of records) {
      if (r.maintenanceType === 'preventive') preventiveCost += r.cost;
      else breakdownCost += r.cost;

      if (r.status === 'scheduled' || r.status === 'in_progress') {
        openCount += 1;
        if (r.status === 'scheduled' && getDaysDifference(r.scheduledDate) < 0) {
          overdueCount += 1;
        }
      }
    }

    return {
      totalCost: preventiveCost + breakdownCost,
      preventiveCost,
      breakdownCost,
      openCount,
      overdueCount,
    };
  }, [records]);

  const openModal = () => {
    setAssetId(assets[0] ? String(assets[0].id) : '');
    setMaintenanceType('preventive');
    setTitle('');
    setDescription('');
    setScheduledDate(todayIsoDate());
    setNextDueDate('');
    setCost('0');
    setVendor('');
    setPerformedBy('');
    setStatus('scheduled');
    setFormError(null);
    setModalOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!assetId || !title.trim()) {
      setFormError('Asset and work order title are required.');
      return;
    }
    const numCost = Number(cost || 0);
    if (Number.isNaN(numCost) || numCost < 0) {
      setFormError('Cost must be a non-negative number.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          assetId: Number(assetId),
          maintenanceType,
          title: title.trim(),
          description: description.trim() || null,
          scheduledDate,
          nextDueDate: nextDueDate || null,
          cost: numCost,
          vendor: vendor.trim() || null,
          status,
          performedBy: performedBy.trim() || null,
        }),
      });
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create work order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: number, nextStatus: MaintenanceStatus) => {
    try {
      await apiRequest(`/api/maintenance/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Preventive & Breakdown Maintenance
          </h2>
          <p className="text-sm text-slate-500">
            Schedule recurring preventive servicing, track emergency breakdowns, and monitor repair costs.
          </p>
        </div>
        {canManageMaintenance && (
          <button
            type="button"
            disabled={assets.length === 0}
            onClick={openModal}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Log Work Order
          </button>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Open Work Orders</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.openCount}
          </div>
          <div className="mt-1 text-xs text-rose-700">
            {summary.overdueCount} overdue
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Maintenance Spend</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatCurrencyExact(summary.totalCost)}
          </div>
          <div className="mt-1 text-xs text-slate-500">All recorded orders</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Preventive Spend</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatCurrencyExact(summary.preventiveCost)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Scheduled upkeep</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Breakdown Spend</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatCurrencyExact(summary.breakdownCost)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Unplanned repairs</div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['all', 'preventive', 'breakdown'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                typeFilter === t
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t === 'all' ? 'All Types' : t}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['all', 'scheduled', 'in_progress', 'completed', 'cancelled'] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'All Statuses' : formatStatusText(st)}
              </button>
            )
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-10 text-center">
            <Wrench className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-900">
              No maintenance work orders match these filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 whitespace-nowrap">Asset</th>
                  <th className="px-4 py-3 whitespace-nowrap">Type</th>
                  <th className="px-4 py-3">Work Order</th>
                  <th className="px-4 py-3 whitespace-nowrap">Scheduled</th>
                  <th className="px-4 py-3 whitespace-nowrap">Vendor / Tech</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Cost</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  {(canManageMaintenance || isAdmin) && (
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((m) => {
                  const days = getDaysDifference(m.scheduledDate);
                  const isOverdue = m.status === 'scheduled' && days < 0;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-semibold text-indigo-700">
                          {m.assetCode}
                        </div>
                        <div className="max-w-[180px] truncate text-xs text-slate-500">
                          {m.assetDescription}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium capitalize text-slate-700 whitespace-nowrap">
                        {m.maintenanceType}
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="truncate font-medium text-slate-900">
                          {m.title}
                        </div>
                        {m.description && (
                          <div className="truncate text-xs text-slate-500">
                            {m.description}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        <div className={isOverdue ? 'font-semibold text-rose-700' : 'text-slate-700'}>
                          {formatDate(m.scheduledDate)}
                        </div>
                        {isOverdue && (
                          <div className="text-[11px] text-rose-600">
                            Overdue {Math.abs(days)}d
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        <div>{m.vendor ?? 'Internal'}</div>
                        <div className="text-slate-400">{m.performedBy ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(m.cost)}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            m.status === 'completed'
                              ? 'text-emerald-700'
                              : m.status === 'in_progress'
                              ? 'text-sky-700'
                              : m.status === 'cancelled'
                              ? 'text-slate-500'
                              : isOverdue
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }
                        >
                          {formatStatusText(m.status)}
                        </span>
                      </td>
                      {(canManageMaintenance || isAdmin) && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canManageMaintenance && (
                              <select
                                aria-label={`Change status for ${m.title}`}
                                value={m.status}
                                onChange={(e) =>
                                  void handleStatusChange(
                                    m.id,
                                    e.target.value as MaintenanceStatus
                                  )
                                }
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                              >
                                <option value="scheduled">Scheduled</option>
                                <option value="in_progress">In Progress</option>
                                <option value="completed">Completed</option>
                                <option value="cancelled">Cancelled</option>
                              </select>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                title={`Delete asset ${m.assetCode}`}
                                onClick={() =>
                                  setClearDeleteReq({
                                    mode: 'single',
                                    asset: {
                                      id: m.assetId,
                                      assetCode: m.assetCode,
                                      description: m.assetDescription,
                                    },
                                  })
                                }
                                className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-lg font-semibold text-slate-900">
                Schedule / Log Maintenance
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

            <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Asset *
                </label>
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
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Maintenance Type *
                  </label>
                  <select
                    value={maintenanceType}
                    onChange={(e) =>
                      setMaintenanceType(e.target.value as MaintenanceType)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="preventive">Preventive</option>
                    <option value="breakdown">Breakdown</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Initial Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as MaintenanceStatus)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="scheduled">Scheduled</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Work Order Title *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Annual calibration & filter replacement"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Description / Scope
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Scheduled Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Next Due Date
                  </label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Estimated Cost (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Service Vendor
                  </label>
                  <input
                    type="text"
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Technician / Lead
                  </label>
                  <input
                    type="text"
                    value={performedBy}
                    onChange={(e) => setPerformedBy(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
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
                  {submitting ? 'Saving...' : 'Create Work Order'}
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
