import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate } from '../lib/formatters';
import type { AuditLogDTO } from '../shared/types';

type AuditTab = 'logs' | 'admin';

export function AuditPage() {
  const { isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<AuditTab>('logs');
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingAudit, setClearingAudit] = useState(false);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<AuditLogDTO[]>('/api/audit-logs');
      setLogs(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load audit logs.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const entityTypes = useMemo(() => {
    return Array.from(new Set(logs.map((l) => l.entityType))).sort();
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (entityFilter !== 'all' && l.entityType !== entityFilter) return false;
      if (actionFilter !== 'all' && l.action !== actionFilter) return false;
      if (!q) return true;
      return (
        l.summary.toLowerCase().includes(q) ||
        l.entityId.toLowerCase().includes(q) ||
        (l.changedByEmail ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, search, entityFilter, actionFilter]);

  const auditStats = useMemo(() => {
    let inserts = 0;
    let updates = 0;
    let deletes = 0;
    for (const log of logs) {
      if (log.action === 'INSERT') inserts += 1;
      else if (log.action === 'UPDATE') updates += 1;
      else if (log.action === 'DELETE') deletes += 1;
    }
    return {
      total: logs.length,
      inserts,
      updates,
      deletes,
    };
  }, [logs]);

  const handleClearAllAuditHistory = async () => {
    setClearingAudit(true);
    setError(null);
    setStatusMessage(null);
    try {
      const result = await apiRequest<{ deletedCount: number }>(
        '/api/audit-logs/clear',
        {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        }
      );
      setConfirmClearOpen(false);
      setExpandedId(null);
      setSearch('');
      setEntityFilter('all');
      setActionFilter('all');
      await loadLogs();
      setStatusMessage(
        result.deletedCount > 0
          ? `Cleared ${result.deletedCount} audit history ${
              result.deletedCount === 1 ? 'entry' : 'entries'
            }.`
          : 'Audit history is already empty.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to clear audit history.'
      );
    } finally {
      setClearingAudit(false);
    }
  };

  const effectiveTab: AuditTab = isAdmin ? activeTab : 'logs';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Audit History</h2>
          <p className="text-sm text-slate-500">
            Log of asset additions, edits, transfers, maintenance transitions, disposals, verifications, and role changes.
          </p>
        </div>

        {isAdmin && (
          <div
            role="tablist"
            aria-label="Audit History sections"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'logs'}
              onClick={() => setActiveTab('logs')}
              className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                effectiveTab === 'logs'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Audit Log ({logs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'admin'}
              onClick={() => setActiveTab('admin')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                effectiveTab === 'admin'
                  ? 'bg-white text-rose-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Admin Controls
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {effectiveTab === 'logs' ? (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search summary, asset code, or user email..."
                className="min-h-[42px] w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm"
              />
            </div>

            <select
              aria-label="Filter by Entity Type"
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="all">All Modules</option>
              {entityTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Action"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="all">All Actions</option>
              <option value="INSERT">INSERT</option>
              <option value="UPDATE">UPDATE</option>
              <option value="DELETE">DELETE</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {loading ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-10 animate-pulse rounded bg-slate-100"
                  />
                ))}
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-10 text-center">
                <History className="mx-auto mb-2 h-6 w-6 text-slate-400" />
                <p className="text-sm font-medium text-slate-900">
                  No audit entries found.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredLogs.map((log) => {
                  const isExpanded = expandedId === log.id;
                  const actionClass =
                    log.action === 'INSERT'
                      ? 'text-emerald-700'
                      : log.action === 'UPDATE'
                      ? 'text-sky-700'
                      : 'text-rose-700';

                  return (
                    <div key={log.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedId(isExpanded ? null : log.id)
                        }
                        className="flex w-full items-start justify-between gap-4 px-4 py-3.5 text-left hover:bg-slate-50 sm:px-5"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="mt-0.5 text-slate-400">
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`font-mono font-semibold ${actionClass}`}
                              >
                                {log.action}
                              </span>
                              <span
                                className="text-slate-300"
                                aria-hidden="true"
                              >
                                ·
                              </span>
                              <span className="font-mono text-slate-600">
                                {log.entityType}
                              </span>
                              <span
                                className="text-slate-300"
                                aria-hidden="true"
                              >
                                ·
                              </span>
                              <span className="font-mono font-medium text-indigo-700">
                                {log.entityId}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm text-slate-900">
                              {log.summary}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              Actor: {log.changedByEmail ?? 'System'}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-slate-400 tabular-nums">
                          {formatDate(log.createdAt)}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 bg-slate-50 px-5 py-4 text-xs sm:px-12 md:grid-cols-2">
                          <div>
                            <div className="mb-1 font-semibold text-slate-700">
                              Previous State
                            </div>
                            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-700">
                              {log.oldData
                                ? JSON.stringify(log.oldData, null, 2)
                                : 'None (New record)'}
                            </pre>
                          </div>
                          <div>
                            <div className="mb-1 font-semibold text-slate-700">
                              New State
                            </div>
                            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-700">
                              {log.newData
                                ? JSON.stringify(log.newData, null, 2)
                                : 'None (Deleted record)'}
                            </pre>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                Total Audit Records
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {auditStats.total}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                INSERT Events
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                {auditStats.inserts}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                UPDATE Events
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-sky-700 tabular-nums">
                {auditStats.updates}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                DELETE Events
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-rose-700 tabular-nums">
                {auditStats.deletes}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-rose-200 bg-white p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Clear All Audit History
                  </h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Permanently delete all recorded audit log entries across all
                    modules (including asset, transfer, maintenance, disposal,
                    and verification logs). Assets, lookup tables, and user
                    accounts are not affected.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={loading || clearingAudit || logs.length === 0}
                onClick={() => setConfirmClearOpen(true)}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="h-4 w-4" />
                Clear All Audit History ({logs.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Clearing All Audit History */}
      {confirmClearOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-audit-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h3
                  id="clear-audit-title"
                  className="text-base font-semibold text-slate-900"
                >
                  Clear All Audit History?
                </h3>
              </div>
              <button
                type="button"
                disabled={clearingAudit}
                aria-label="Close dialog"
                onClick={() => setConfirmClearOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-sm text-slate-600">
              This will permanently delete all{' '}
              <strong className="text-rose-700">
                {logs.length} audit history{' '}
                {logs.length === 1 ? 'record' : 'records'}
              </strong>{' '}
              from the database. This action cannot be undone.
            </p>

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={clearingAudit}
                onClick={() => setConfirmClearOpen(false)}
                className="min-h-[42px] rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingAudit}
                onClick={() => void handleClearAllAuditHistory()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                {clearingAudit ? 'Clearing...' : 'Confirm Clear All'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
