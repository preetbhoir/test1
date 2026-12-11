import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../lib/api';

export interface AssetDeleteTarget {
  id: number;
  assetCode: string;
  description?: string | null;
}

export type AssetClearDeleteRequest =
  | { mode: 'single'; asset: AssetDeleteTarget }
  | { mode: 'bulk'; ids: number[]; label?: string }
  | { mode: 'clear_all'; totalCount: number };

interface AssetClearDeleteModalProps {
  request: AssetClearDeleteRequest | null;
  onClose: () => void;
  onCompleted: (result: { deletedCount: number }) => void | Promise<void>;
  onError?: (message: string) => void;
}

export function AssetClearDeleteModal({
  request,
  onClose,
  onCompleted,
  onError,
}: AssetClearDeleteModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!request) return null;

  const title =
    request.mode === 'clear_all'
      ? 'Clear All Assets?'
      : request.mode === 'bulk'
      ? `Delete ${request.ids.length} Selected Assets?`
      : 'Delete Asset?';

  const confirmLabel =
    request.mode === 'clear_all'
      ? request.totalCount > 0
        ? `Clear All (${request.totalCount})`
        : 'Clear All Data'
      : request.mode === 'bulk'
      ? `Delete ${request.ids.length} Assets`
      : 'Delete Asset';

  const handleConfirm = async () => {
    setSubmitting(true);
    setLocalError(null);
    try {
      let deletedCount = 0;
      if (request.mode === 'single') {
        await apiRequest(`/api/assets/${request.asset.id}`, {
          method: 'DELETE',
        });
        deletedCount = 1;
      } else if (request.mode === 'bulk') {
        const res = await apiRequest<{ deletedCount: number }>(
          '/api/assets/bulk-delete',
          {
            method: 'POST',
            body: JSON.stringify({ ids: request.ids }),
          }
        );
        deletedCount = res.deletedCount;
      } else {
        const res = await apiRequest<{ deletedCount: number }>(
          '/api/assets/clear',
          {
            method: 'POST',
            body: JSON.stringify({ confirm: true }),
          }
        );
        deletedCount = res.deletedCount;
      }

      onClose();
      await onCompleted({ deletedCount });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to delete asset(s).';
      setLocalError(msg);
      if (onError) onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 text-sm text-slate-600">
          {request.mode === 'single' ? (
            <p>
              Are you sure you want to permanently delete{' '}
              <span className="font-mono font-semibold text-slate-900">
                {request.asset.assetCode}
              </span>
              {request.asset.description
                ? ` (${request.asset.description})`
                : ''}
              ? Any linked transfer, maintenance, and disposal history for this
              asset will also be removed and logged in the audit trail.
            </p>
          ) : request.mode === 'bulk' ? (
            <p>
              Permanently delete{' '}
              <strong className="text-slate-900">
                {request.ids.length} selected asset
                {request.ids.length === 1 ? '' : 's'}
              </strong>
              {request.label ? ` (${request.label})` : ''}? Linked transfers,
              maintenance logs, and disposal records for these assets will also
              be removed and recorded in the audit trail.
            </p>
          ) : (
            <p>
              This will permanently clear all{' '}
              <strong className="text-rose-700">
                {request.totalCount} asset
                {request.totalCount === 1 ? '' : 's'}
              </strong>{' '}
              from the register along with all linked transfers, maintenance
              logs, disposals, uploaded bills, and{' '}
              <strong className="text-slate-900">
                all Register New Asset lookup data
              </strong>{' '}
              (categories, groups, locations, departments, asset users, vendors,
              and asset codes). User accounts remain untouched. This action
              cannot be undone.
            </p>
          )}
        </div>

        {localError && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {localError}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            <Trash2 className="h-4 w-4" />
            {submitting ? 'Deleting...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ClearAllAssetsButton({
  count,
  onClick,
  disabled,
  forceShow,
}: {
  count: number;
  onClick: () => void;
  disabled?: boolean;
  forceShow?: boolean;
}) {
  if (count <= 0 && !forceShow) return null;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50 whitespace-nowrap"
    >
      <Trash2 className="h-3.5 w-3.5" />
      {count > 0 ? `Clear All Assets (${count})` : 'Clear Register Data'}
    </button>
  );
}
