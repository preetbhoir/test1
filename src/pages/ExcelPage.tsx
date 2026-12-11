import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AssetClearDeleteModal,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate } from '../lib/formatters';
import { calculateExpiryDate } from '../shared/depreciation';
import type { AssetDTO, MaintenanceRecordDTO } from '../shared/types';

interface ParsedImportRow {
  rowNum: number;
  assetCode: string;
  description: string;
  category: string;
  group?: string;
  location: string;
  department: string;
  movement?: string;
  assetUser: string;
  purchaseDate: string;
  discardFlag: boolean;
  cost: number;
  useDate: string;
  estimatedLifeYears: number;
  expiryDate?: string;
  quantity: number;
  remarks?: string;
  salvageValue: number;
  depreciationMethod: 'straight_line' | 'declining_balance';
  serialNumber?: string;
  vendor?: string;
  error?: string;
}

/**
 * Parses Excel serial numbers, dd-mm-yyyy, dd/mm/yyyy, and yyyy-mm-dd cleanly into YYYY-MM-DD.
 */
function normalizeExcelDate(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    const d = XLSX.SSF.parse_date_code(val);
    if (d) {
      const mm = String(d.m).padStart(2, '0');
      const dd = String(d.d).padStart(2, '0');
      return `${d.y}-${mm}-${dd}`;
    }
  }
  const str = String(val).trim();
  if (!str) return '';

  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(str);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3];
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return '';
}

function getField(row: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(row);
  for (const c of candidates) {
    if (row[c] !== undefined) return row[c];
    const match = keys.find(
      (k) => k.trim().toLowerCase() === c.trim().toLowerCase()
    );
    if (match !== undefined) return row[match];
  }
  return undefined;
}

function parseCostValue(val: unknown): number {
  if (typeof val === 'number') return Number.isNaN(val) || val < 0 ? 0 : val;
  const raw = String(val ?? '').trim();
  if (!raw || raw.includes('#')) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  const num = Number(cleaned);
  return Number.isNaN(num) || num < 0 ? 0 : num;
}

export function ExcelPage() {
  const { isAdmin, hasPermission } = useAuth();
  const canBulkImport = hasPermission('canBulkImport');
  const canExportData = hasPermission('canExportData');
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecordDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);
  const [showRegisteredAssets, setShowRegisteredAssets] = useState(false);

  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    importedCount: number;
    skipped: Array<{ assetCode: string; reason: string }>;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [aData, mData] = await Promise.all([
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<MaintenanceRecordDTO[]>('/api/maintenance'),
      ]);
      setAssets(aData);
      setMaintenance(mData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load export data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDownloadTemplate = () => {
    const sample = [
      {
        Category: 'Camera',
        'Asset Group': 'CCTV',
        'Asset Location': '3rd Floor',
        Department: 'Passage 2',
        Movement: '',
        'Asset User': 'Passage 2',
        'Asset Code': 'GGHS/CAM/20',
        'Asset Description': '3rd Floor NVR',
        'Purchase Date(dd/mm/yyyy)': '01-04-2023',
        Discard: 'Discard',
        Cost: 0,
        'Use Date(dd/mm/yyyy)': '01-04-2023',
        'Estimated Life': 0,
        'Expiry Date(dd/mm/yyyy)': '',
        Quantity: 1,
        Remarks: 'DISCART',
        Vendor: '',
      },
      {
        Category: 'CPU',
        'Asset Group': 'Computer',
        'Asset Location': 'Ground Floor',
        Department: 'PP-Staff Room(G-06)',
        Movement: '',
        'Asset User': 'PP-Staff Room(G-06)',
        'Asset Code': 'GGHS/CPU/1',
        'Asset Description': 'GGHS-PP1',
        'Purchase Date(dd/mm/yyyy)': '20-07-2023',
        Discard: '',
        Cost: 0,
        'Use Date(dd/mm/yyyy)': '20-07-2023',
        'Estimated Life': 5,
        'Expiry Date(dd/mm/yyyy)': '19-07-2028',
        Quantity: 1,
        Remarks: '',
        Vendor: 'Soft-Link Computer',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'AssetImportTemplate');
    XLSX.writeFile(wb, 'AssetFlow_Import_Template.xlsx');
  };

  const handleExportAssets = () => {
    const rows = assets.map((a) => ({
      Category: a.categoryName,
      'Asset Group': a.groupName ?? '',
      'Asset Location': a.locationName,
      Department: a.departmentName,
      Movement: a.movement ?? '',
      'Asset User': a.assetUser,
      'Asset Code': a.assetCode,
      'Asset Description': a.description,
      'Purchase Date(dd/mm/yyyy)': formatDate(a.purchaseDate),
      Discard: a.discardFlag ? 'Discard' : '',
      Cost: a.cost,
      'Use Date(dd/mm/yyyy)': formatDate(a.useDate),
      'Estimated Life': a.estimatedLifeYears,
      'Expiry Date(dd/mm/yyyy)': a.expiryDate ? formatDate(a.expiryDate) : '',
      Quantity: a.quantity || 1,
      Remarks: a.remarks ?? '',
      Vendor: a.vendor ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'AssetRegister');
    XLSX.writeFile(
      wb,
      `AssetFlow_Register_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const handleExportMaintenance = () => {
    const rows = maintenance.map((m) => ({
      'Asset Code': m.assetCode,
      Asset: m.assetDescription,
      Type: m.maintenanceType,
      'Work Order': m.title,
      'Scheduled Date': formatDate(m.scheduledDate),
      'Completed Date': m.completedDate ? formatDate(m.completedDate) : '',
      Status: m.status,
      Cost: m.cost,
      Vendor: m.vendor ?? '',
      'Performed By': m.performedBy ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Maintenance');
    XLSX.writeFile(
      wb,
      `AssetFlow_Maintenance_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setImportResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawAll = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
        defval: '',
      });
      const raw = rawAll.filter((r) =>
        Object.values(r).some((v) => String(v ?? '').trim() !== '')
      );

      const mapped: ParsedImportRow[] = raw.map((r, idx) => {
        const assetCode = String(
          getField(r, ['Asset Code', 'assetCode']) ?? ''
        ).trim();
        const description = String(
          getField(r, ['Asset Description', 'Description', 'description']) ?? ''
        ).trim();
        const category = String(
          getField(r, ['Category', 'category']) ?? ''
        ).trim();
        const group =
          String(getField(r, ['Asset Group', 'Group', 'group']) ?? '').trim() ||
          undefined;
        const location = String(
          getField(r, ['Asset Location', 'Location', 'location']) ?? ''
        ).trim();
        const department = String(
          getField(r, ['Department', 'department']) ?? ''
        ).trim();
        const movement =
          String(getField(r, ['Movement', 'movement']) ?? '').trim() || undefined;
        const assetUser = String(
          getField(r, ['Asset User', 'User', 'assetUser']) ?? ''
        ).trim();
        const purchaseDate = normalizeExcelDate(
          getField(r, [
            'Purchase Date(dd/mm/yyyy)',
            'Purchase Date',
            'purchaseDate',
          ])
        );
        const discardRaw = String(
          getField(r, ['Discard', 'discard']) ?? ''
        )
          .trim()
          .toLowerCase();
        const discardFlag =
          discardRaw === 'discard' ||
          discardRaw === 'yes' ||
          discardRaw === 'true' ||
          discardRaw === '1';

        const cost = parseCostValue(getField(r, ['Cost', 'cost']));
        const useDate =
          normalizeExcelDate(
            getField(r, ['Use Date(dd/mm/yyyy)', 'Use Date', 'useDate'])
          ) || purchaseDate;

        const lifeRaw = getField(r, ['Estimated Life', 'estimatedLifeYears']);
        const estimatedLifeYears =
          lifeRaw === '' || lifeRaw === undefined
            ? 0
            : Math.max(0, Number(lifeRaw) || 0);

        const explicitExpiry = normalizeExcelDate(
          getField(r, [
            'Expiry Date(dd/mm/yyyy)',
            'Expiry Date',
            'expiryDate',
          ])
        );
        const expiryDate =
          explicitExpiry ||
          calculateExpiryDate(purchaseDate, estimatedLifeYears) ||
          undefined;

        const qtyRaw = Number(getField(r, ['Quantity', 'Qty', 'quantity']) ?? 1);
        const quantity = Number.isNaN(qtyRaw) || qtyRaw < 1 ? 1 : Math.round(qtyRaw);

        const remarks =
          String(getField(r, ['Remarks', 'remarks']) ?? '').trim() || undefined;
        const vendor =
          String(getField(r, ['Vendor', 'vendor']) ?? '').trim() || undefined;
        const serialNumber =
          String(getField(r, ['Serial Number', 'serialNumber']) ?? '').trim() ||
          undefined;
        const salvageValue = parseCostValue(
          getField(r, ['Salvage Value', 'salvageValue'])
        );
        const methodRaw = String(
          getField(r, ['Depreciation Method', 'depreciationMethod']) ??
            'straight_line'
        ).trim();
        const depreciationMethod =
          methodRaw === 'declining_balance'
            ? 'declining_balance'
            : 'straight_line';

        let rowError: string | undefined;
        if (!assetCode) rowError = 'Missing Asset Code';
        else if (!description) rowError = 'Missing Asset Description';
        else if (!category || !location || !department)
          rowError = 'Missing Category, Location, or Department';
        else if (!purchaseDate || !useDate)
          rowError = 'Invalid Purchase Date or Use Date';

        return {
          rowNum: idx + 2,
          assetCode,
          description,
          category,
          group,
          location,
          department,
          movement,
          assetUser,
          purchaseDate,
          discardFlag,
          cost,
          useDate,
          estimatedLifeYears,
          expiryDate,
          quantity,
          remarks,
          salvageValue,
          depreciationMethod,
          serialNumber,
          vendor,
          error: rowError,
        };
      });

      setParsedRows(mapped);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
    } finally {
      e.target.value = '';
    }
  };

  const validRows = parsedRows.filter((r) => !r.error);

  const handleConfirmImport = async () => {
    if (validRows.length === 0) return;
    setImporting(true);
    setImportProgress(null);
    setError(null);

    const BATCH_SIZE = 500;
    const payloadRows = validRows.map(({ rowNum: _n, error: _e, ...rest }) => rest);
    let totalImported = 0;
    const allSkipped: Array<{ assetCode: string; reason: string }> = [];

    try {
      for (let i = 0; i < payloadRows.length; i += BATCH_SIZE) {
        const batch = payloadRows.slice(i, i + BATCH_SIZE);
        const end = Math.min(i + BATCH_SIZE, payloadRows.length);
        setImportProgress(`Importing ${i + 1}–${end} of ${payloadRows.length}...`);

        const res = await apiRequest<{
          importedCount: number;
          skipped: Array<{ assetCode: string; reason: string }>;
        }>('/api/assets/import', {
          method: 'POST',
          body: JSON.stringify({ rows: batch }),
        });

        totalImported += res.importedCount;
        allSkipped.push(...res.skipped);
      }

      setImportResult({
        importedCount: totalImported,
        skipped: allSkipped,
      });
      setParsedRows([]);
      await loadData();
    } catch (err) {
      if (totalImported > 0) {
        await loadData();
      }
      setError(
        err instanceof Error
          ? `${err.message}${
              totalImported > 0
                ? ` (${totalImported} assets imported before error.)`
                : ''
            }`
          : 'Import failed.'
      );
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">
          Excel Import & Export
        </h2>
        <p className="text-sm text-slate-500">
          Supports your exact 17-column register format (including dd/mm/yyyy dates, Estimated Life 0, Discard markers, Expiry Date, Quantity, Remarks, and Vendor).
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {importResult && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>
              Imported {importResult.importedCount} assets ({importResult.skipped.length} skipped).
            </span>
          </div>
          {importResult.skipped.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs text-emerald-800">
              {importResult.skipped.map((s) => (
                <li key={s.assetCode}>
                  {s.assetCode}: {s.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Export & Import Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Download className="h-5 w-5 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-900">
              Export Workbooks (.xlsx)
            </h3>
          </div>
          <p className="text-sm text-slate-600">
            Export the full 17-column Asset Register (with dd-mm-yyyy dates, Discard, Expiry Date, Quantity, Remarks, and Vendor) or Maintenance Log.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            {canExportData ? (
              <>
                <button
                  type="button"
                  disabled={loading || assets.length === 0}
                  onClick={handleExportAssets}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Export Asset Register ({assets.length})
                </button>
                <button
                  type="button"
                  disabled={loading || maintenance.length === 0}
                  onClick={handleExportMaintenance}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Maintenance ({maintenance.length})
                </button>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Export permission is disabled for your account. Contact an Admin to enable workbook exports.
              </p>
            )}
            {isAdmin && assets.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRegisteredAssets((prev) => !prev)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {showRegisteredAssets
                  ? 'Hide Registered Assets'
                  : `Manage / Delete Assets (${assets.length})`}
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Upload className="h-5 w-5 text-indigo-600" />
              <h3 className="text-base font-semibold text-slate-900">
                Bulk Import Spreadsheet
              </h3>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="text-xs font-semibold text-indigo-600 hover:underline"
            >
              Download 17-Column Template
            </button>
          </div>
          <p className="text-sm text-slate-600">
            Upload your `.xlsx`, `.xls`, or `.csv` file. Missing Categories, Groups, Locations, and Departments are created automatically.
          </p>
          {canBulkImport ? (
            <label className="flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm font-medium text-slate-700 hover:border-indigo-400 hover:bg-indigo-50/40">
              <span>Choose Excel (.xlsx / .xls / .csv) File</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleFileUpload(e)}
                className="hidden"
              />
            </label>
          ) : (
            <p className="text-xs text-slate-500">
              Bulk Excel import is not enabled for your account. Contact an Admin to grant Bulk Import permission.
            </p>
          )}
        </div>
      </div>

      {/* Preview Table */}
      {parsedRows.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Import Preview ({validRows.length} valid / {parsedRows.length} total rows)
              </h3>
              <p className="text-xs text-slate-500">
                Rows flagged as Discard are highlighted in red for quick review.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setParsedRows([])}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={importing || validRows.length === 0}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {importing
                  ? importProgress ?? 'Importing...'
                  : `Commit ${validRows.length} Valid Assets`}
              </button>
            </div>
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-3 py-2.5">Row</th>
                  <th className="px-3 py-2.5">Asset Code</th>
                  <th className="px-3 py-2.5">Description</th>
                  <th className="px-3 py-2.5">Category / Dept / Location</th>
                  <th className="px-3 py-2.5">Purchase / Use</th>
                  <th className="px-3 py-2.5">Life / Expiry</th>
                  <th className="px-3 py-2.5">Discard</th>
                  <th className="px-3 py-2.5 text-right">Qty</th>
                  <th className="px-3 py-2.5 text-right">Cost</th>
                  <th className="px-3 py-2.5">Remarks</th>
                  <th className="px-3 py-2.5">Validation</th>
                  <th className="px-3 py-2.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {parsedRows.map((row) => (
                  <tr
                    key={row.rowNum}
                    className={
                      row.error
                        ? 'bg-amber-50/70'
                        : row.discardFlag
                        ? 'bg-rose-50/70'
                        : ''
                    }
                  >
                    <td className="px-3 py-2 font-mono text-slate-500">#{row.rowNum}</td>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                      {row.assetCode || '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{row.description || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {row.category} · {row.department} · {row.location}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDate(row.purchaseDate)}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {row.estimatedLifeYears}y · {formatDate(row.expiryDate)}
                    </td>
                    <td className="px-3 py-2 font-semibold text-rose-700">
                      {row.discardFlag ? 'Discard' : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {row.quantity}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      ₹{row.cost.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.remarks ?? '—'}</td>
                    <td className="px-3 py-2 font-medium">
                      {row.error ? (
                        <span className="text-rose-700">{row.error}</span>
                      ) : (
                        <span className="text-emerald-700">Ready</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        title={`Remove row #${row.rowNum} from preview`}
                        onClick={() =>
                          setParsedRows((prev) =>
                            prev.filter((item) => item.rowNum !== row.rowNum)
                          )
                        }
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Existing Registered Assets Quick Delete / Clear Table */}
      {isAdmin && showRegisteredAssets && assets.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Registered Assets ({assets.length})
              </h3>
              <p className="text-xs text-slate-500">
                Delete individual existing assets before importing a fresh Excel file.
              </p>
            </div>
          </div>
          <div className="max-h-80 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-3 py-2.5">Asset Code</th>
                  <th className="px-3 py-2.5">Description</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Department</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assets.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                      {a.assetCode}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{a.description}</td>
                    <td className="px-3 py-2 text-slate-600">{a.categoryName}</td>
                    <td className="px-3 py-2 text-slate-600">{a.departmentName}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        title={`Delete asset ${a.assetCode}`}
                        onClick={() =>
                          setClearDeleteReq({
                            mode: 'single',
                            asset: {
                              id: a.id,
                              assetCode: a.assetCode,
                              description: a.description,
                            },
                          })
                        }
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
