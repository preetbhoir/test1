import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileJson,
  HardDrive,
  Paperclip,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/formatters';
import type {
  BackupCounts,
  BackupRestoreResultDTO,
  BackupSummaryDTO,
  SoftwareBackupFile,
} from '../shared/types';

interface ParsedBackupPreview {
  fileName: string;
  fileSizeBytes: number;
  exportedAt: string;
  exportedBy: string | null;
  hasChecksum: boolean;
  counts: BackupCounts;
  rawObject: SoftwareBackupFile;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function buildBackupFilename(isoDate: string): string {
  const safe = isoDate.replace(/[:.]/g, '-').slice(0, 19);
  return `assetflow-backup-${safe}.json`;
}

function extractCounts(backup: SoftwareBackupFile): BackupCounts {
  const d = backup.data;
  return {
    assets: Array.isArray(d.assets) ? d.assets.length : 0,
    assetBills: Array.isArray(d.assetBills) ? d.assetBills.length : 0,
    assetTransfers: Array.isArray(d.assetTransfers) ? d.assetTransfers.length : 0,
    maintenanceRecords: Array.isArray(d.maintenanceRecords)
      ? d.maintenanceRecords.length
      : 0,
    assetDisposals: Array.isArray(d.assetDisposals) ? d.assetDisposals.length : 0,
    departments: Array.isArray(d.departments) ? d.departments.length : 0,
    locations: Array.isArray(d.locations) ? d.locations.length : 0,
    assetCategories: Array.isArray(d.assetCategories) ? d.assetCategories.length : 0,
    assetGroups: Array.isArray(d.assetGroups) ? d.assetGroups.length : 0,
    vendors: Array.isArray(d.vendors) ? d.vendors.length : 0,
    assetUsers: Array.isArray(d.assetUsers) ? d.assetUsers.length : 0,
    assetCodes: Array.isArray(d.assetCodes) ? d.assetCodes.length : 0,
    users: Array.isArray(d.users) ? d.users.length : 0,
    auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs.length : 0,
  };
}

export function BackupPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [summary, setSummary] = useState<BackupSummaryDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  const [preview, setPreview] = useState<ParsedBackupPreview | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [restoreUsers, setRestoreUsers] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] =
    useState<BackupRestoreResultDTO | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<BackupSummaryDTO>('/api/backup/summary');
      setSummary(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load backup status.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleDownloadBackup = async () => {
    setExporting(true);
    setError(null);
    setExportSuccess(null);
    try {
      const backup = await apiRequest<SoftwareBackupFile>('/api/backup/export');
      const jsonString = JSON.stringify(backup, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const fileName = buildBackupFilename(backup.exportedAt);

      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setExportSuccess(
        `Backup downloaded (${fileName}, ${formatFileSize(blob.size)}) with ${backup.counts.assets} assets and ${backup.counts.assetBills} uploaded bills.`
      );
      await loadSummary();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to export software backup.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleBackupFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFileError(null);
    setRestoreResult(null);
    setConfirmText('');

    if (!file.name.toLowerCase().endsWith('.json')) {
      setFileError('Please select a valid AssetFlow .json backup file.');
      setPreview(null);
      return;
    }

    if (file.size > 48 * 1024 * 1024) {
      setFileError('Backup file exceeds the 48 MB upload limit.');
      setPreview(null);
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<SoftwareBackupFile>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        parsed.format !== 'assetflow-backup' ||
        parsed.version !== 1 ||
        !parsed.data ||
        typeof parsed.data !== 'object'
      ) {
        setFileError(
          'This file is not a recognized AssetFlow software backup file.'
        );
        setPreview(null);
        return;
      }

      const fullBackup = parsed as SoftwareBackupFile;
      setPreview({
        fileName: file.name,
        fileSizeBytes: file.size,
        exportedAt: fullBackup.exportedAt,
        exportedBy: fullBackup.exportedBy ?? null,
        hasChecksum: Boolean(fullBackup.checksum),
        counts: extractCounts(fullBackup),
        rawObject: fullBackup,
      });
    } catch {
      setFileError(
        'Could not parse backup file. Ensure the file is valid, unmodified JSON.'
      );
      setPreview(null);
    }
  };

  const clearSelectedBackup = () => {
    setPreview(null);
    setFileError(null);
    setConfirmText('');
    setRestoreUsers(false);
  };

  const handleRestoreBackup = async () => {
    if (!preview) return;
    if (confirmText.trim().toUpperCase() !== 'RESTORE') {
      setFileError('Type RESTORE in the confirmation field to proceed.');
      return;
    }

    setRestoring(true);
    setFileError(null);
    setRestoreResult(null);
    setError(null);

    try {
      const result = await apiRequest<BackupRestoreResultDTO>(
        '/api/backup/restore',
        {
          method: 'POST',
          body: JSON.stringify({
            backup: preview.rawObject,
            restoreUsers,
          }),
        }
      );
      setRestoreResult(result);
      setPreview(null);
      setConfirmText('');
      setRestoreUsers(false);
      await loadSummary();
    } catch (err) {
      setFileError(
        err instanceof Error
          ? err.message
          : 'Restore failed. Existing software data was not changed.'
      );
    } finally {
      setRestoring(false);
    }
  };

  const totalLookups = summary
    ? summary.counts.departments +
      summary.counts.locations +
      summary.counts.assetCategories +
      summary.counts.assetGroups +
      summary.counts.vendors +
      summary.counts.assetUsers +
      summary.counts.assetCodes
    : 0;

  const totalLifecycle = summary
    ? summary.counts.assetTransfers +
      summary.counts.maintenanceRecords +
      summary.counts.assetDisposals
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Software Backup &amp; Data Recovery
          </h2>
          <p className="text-sm text-slate-500">
            Download a complete snapshot of all software records and uploaded bills, or restore from a saved backup file after data loss.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSummary()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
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

      {exportSuccess && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{exportSuccess}</span>
        </div>
      )}

      {restoreResult && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Software backup restored successfully</span>
          </div>
          <p className="mt-1 text-xs text-emerald-800">
            Restored {restoreResult.counts.assets} assets,{' '}
            {restoreResult.counts.assetBills} uploaded bills,{' '}
            {restoreResult.counts.assetTransfers} transfers,{' '}
            {restoreResult.counts.maintenanceRecords} maintenance records, and{' '}
            {restoreResult.counts.assetDisposals} disposals on{' '}
            {formatDateTime(restoreResult.restoredAt)}.
            {restoreResult.restoredUsers
              ? ' User accounts and permissions were also restored (your admin access was preserved).'
              : ' Current user accounts and permissions were kept unchanged.'}
          </p>
        </div>
      )}

      {/* Live Snapshot Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Registered Assets</span>
            <HardDrive className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : (summary?.counts.assets ?? 0)}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading ? '' : `${totalLookups} master lookup entries`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Uploaded Bills &amp; Invoices</span>
            <Paperclip className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : (summary?.counts.assetBills ?? 0)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Embedded inside the backup snapshot
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Lifecycle &amp; Audit Records</span>
            <DatabaseBackup className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : totalLifecycle}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading
              ? ''
              : `${summary?.counts.auditLogs ?? 0} audit log entries · ${summary?.counts.users ?? 0} users`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Last Backup Activity</span>
            <ShieldCheck className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-sm font-semibold text-slate-900">
            {loading
              ? 'Loading...'
              : summary?.lastBackupAt
                ? formatDateTime(summary.lastBackupAt)
                : 'No backup downloaded yet'}
          </div>
          <p className="mt-1 truncate text-xs text-slate-500">
            {summary?.lastRestoreAt
              ? `Last restore: ${formatDateTime(summary.lastRestoreAt)}`
              : summary?.lastBackupBy
                ? `By ${summary.lastBackupBy}`
                : 'Download a backup regularly for safety'}
          </p>
        </div>
      </div>

      {/* Main Backup & Restore Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Export / Download Backup */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Download className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Download Software Backup
                </h3>
                <p className="text-xs text-slate-500">
                  Save a full, verifiable recovery file to your computer or cloud drive.
                </p>
              </div>
            </div>

            <div className="mt-5 rounded-lg border border-slate-100 bg-slate-50 p-4">
              <div className="text-xs font-semibold text-slate-700">
                Included in every backup file:
              </div>
              <ul className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  All assets &amp; depreciation settings ({summary?.counts.assets ?? 0})
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  Uploaded purchase bills &amp; PDFs ({summary?.counts.assetBills ?? 0})
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  Floors/Locations &amp; Departments ({(summary?.counts.locations ?? 0) + (summary?.counts.departments ?? 0)})
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  Categories, Groups &amp; Vendors ({(summary?.counts.assetCategories ?? 0) + (summary?.counts.assetGroups ?? 0) + (summary?.counts.vendors ?? 0)})
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  Transfers, Maintenance &amp; Disposals ({totalLifecycle})
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  Users, Permissions &amp; Audit History
                </li>
              </ul>
            </div>

            <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-3 text-xs text-indigo-900">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <span>
                Each export is sealed with a SHA-256 integrity checksum so corrupted or incomplete files are automatically detected before restore.
              </span>
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={exporting || loading}
              onClick={() => void handleDownloadBackup()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {exporting
                ? 'Preparing Complete Backup...'
                : 'Download Complete Backup (.json)'}
            </button>
          </div>
        </div>

        {/* Upload / Restore Backup */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                <RotateCcw className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Upload &amp; Restore Backup
                </h3>
                <p className="text-xs text-slate-500">
                  Recover all software data from a previously downloaded AssetFlow backup file.
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Restoring replaces current assets, bills, lookups, transfers, maintenance, disposals, and audit logs inside a single atomic transaction. Download a fresh backup first if you want a fallback copy.
              </span>
            </div>

            {fileError && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{fileError}</span>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleBackupFileSelected(e)}
              className="sr-only"
            />

            {!preview ? (
              <div className="mt-4 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-6 text-center">
                <FileJson className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  Select an AssetFlow backup file (.json)
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  You will review the backup contents before anything is restored.
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Choose Backup File
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <FileJson className="h-4 w-4 shrink-0 text-indigo-600" />
                        <span className="truncate">{preview.fileName}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {formatFileSize(preview.fileSizeBytes)} · Exported{' '}
                        {formatDateTime(preview.exportedAt)}
                        {preview.exportedBy ? ` by ${preview.exportedBy}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearSelectedBackup}
                      aria-label="Remove selected backup file"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200 pt-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-slate-500">Assets: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.assets}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Bills: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.assetBills}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Floors/Locs: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.locations}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Depts: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.departments}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Transfers: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.assetTransfers}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Maintenance: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.maintenanceRecords}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Disposals: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.assetDisposals}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Users: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.users}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Audit Logs: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {preview.counts.auditLogs}
                      </span>
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={restoreUsers}
                    onChange={(e) => setRestoreUsers(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      Also restore User Accounts &amp; Permissions
                    </strong>{' '}
                    ({preview.counts.users} users in backup). Your current Admin account is always kept active so you cannot be locked out.
                  </span>
                </label>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Type <span className="font-mono font-semibold text-rose-700">RESTORE</span> to confirm replacing current data
                  </label>
                  <input
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="RESTORE"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase tracking-wider focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {preview && (
            <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={restoring}
                onClick={clearSelectedBackup}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  restoring || confirmText.trim().toUpperCase() !== 'RESTORE'
                }
                onClick={() => void handleRestoreBackup()}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" />
                {restoring ? 'Restoring Data...' : 'Restore Backup Now'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
