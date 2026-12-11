import { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AlertCircle, Download, FileText } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatCurrencyExact,
  formatDate,
  formatStatusText,
} from '../lib/formatters';
import { calculateAssetDepreciation } from '../shared/depreciation';
import type {
  AssetDisposalDTO,
  AssetDTO,
  LookupsBundle,
  MaintenanceRecordDTO,
} from '../shared/types';

export function ReportsPage() {
  const { profile } = useAuth();
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecordDTO[]>([]);
  const [disposals, setDisposals] = useState<AssetDisposalDTO[]>([]);
  const [lookups, setLookups] = useState<LookupsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [deptFilter, setDeptFilter] = useState('all');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aData, mData, dData, lData] = await Promise.all([
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<MaintenanceRecordDTO[]>('/api/maintenance'),
        apiRequest<AssetDisposalDTO[]>('/api/disposals'),
        apiRequest<LookupsBundle>('/api/lookups'),
      ]);
      setAssets(aData);
      setMaintenance(mData);
      setDisposals(dData);
      setLookups(lData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const scopedAssets =
    deptFilter === 'all'
      ? assets
      : assets.filter((a) => String(a.departmentId) === deptFilter);

  const buildPdfHeader = (doc: jsPDF, title: string, subtitle: string) => {
    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text('AssetFlow — Enterprise Asset Management', 14, 16);

    doc.setFontSize(12);
    doc.setTextColor(79, 70, 229);
    doc.text(title, 14, 24);

    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${subtitle} | Generated: ${new Date().toLocaleString()} | By: ${
        profile?.email ?? 'Authorized User'
      }`,
      14,
      30
    );
  };

  const downloadAssetRegisterPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });
    const deptName =
      deptFilter === 'all'
        ? 'All Departments'
        : lookups?.departments.find((d) => String(d.id) === deptFilter)?.name ??
          'Filtered';

    buildPdfHeader(doc, 'Fixed Asset Register Report', `Scope: ${deptName}`);

    const totalCost = scopedAssets.reduce((sum, a) => sum + a.cost, 0);
    const totalQty = scopedAssets.reduce((sum, a) => sum + (a.quantity || 1), 0);

    autoTable(doc, {
      startY: 36,
      head: [
        [
          'Code',
          'Description',
          'Category',
          'Location',
          'Department',
          'User',
          'Purchase',
          'Expiry',
          'Qty',
          'Cost',
          'Discard / Status',
          'Remarks',
          'Vendor',
        ],
      ],
      body: scopedAssets.map((a) => [
        a.assetCode,
        a.description,
        a.categoryName,
        a.locationName,
        a.departmentName,
        a.assetUser || '—',
        formatDate(a.purchaseDate),
        formatDate(a.expiryDate),
        String(a.quantity || 1),
        formatCurrencyExact(a.cost),
        a.discardFlag ? 'Discard' : formatStatusText(a.status),
        a.remarks ?? '',
        a.vendor ?? '',
      ]),
      foot: [
        [
          'TOTAL',
          `${scopedAssets.length} Assets`,
          '',
          '',
          '',
          '',
          '',
          '',
          String(totalQty),
          formatCurrencyExact(totalCost),
          '',
          '',
          '',
        ],
      ],
      styles: { fontSize: 7 },
      headStyles: { fillColor: [15, 23, 42] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });

    doc.save(`AssetFlow_Register_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const downloadDepreciationPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });
    buildPdfHeader(
      doc,
      'Depreciation & Net Book Value Valuation Report',
      `Valuation Date: ${new Date().toISOString().split('T')[0]}`
    );

    let sumCost = 0;
    let sumAccum = 0;
    let sumBook = 0;

    const body = scopedAssets.map((a) => {
      const dep = calculateAssetDepreciation(
        a.cost,
        a.salvageValue,
        a.useDate,
        a.estimatedLifeYears,
        a.depreciationMethod
      );
      sumCost += dep.originalCost;
      sumAccum += dep.accumulatedDepreciation;
      sumBook += dep.currentBookValue;
      return [
        a.assetCode,
        a.description,
        formatStatusText(a.depreciationMethod),
        formatDate(a.useDate),
        `${a.estimatedLifeYears}y`,
        formatCurrencyExact(dep.originalCost),
        formatCurrencyExact(dep.annualDepreciation),
        formatCurrencyExact(dep.accumulatedDepreciation),
        formatCurrencyExact(dep.currentBookValue),
      ];
    });

    autoTable(doc, {
      startY: 36,
      head: [
        [
          'Code',
          'Description',
          'Method',
          'Use Date',
          'Life',
          'Cost',
          'Annual Dep.',
          'Accumulated',
          'Net Book Value',
        ],
      ],
      body,
      foot: [
        [
          'TOTAL',
          `${scopedAssets.length} Assets`,
          '',
          '',
          '',
          formatCurrencyExact(sumCost),
          '',
          formatCurrencyExact(sumAccum),
          formatCurrencyExact(sumBook),
        ],
      ],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [79, 70, 229] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });

    doc.save(`AssetFlow_Depreciation_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const downloadMaintenancePdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });
    buildPdfHeader(
      doc,
      'Preventive & Breakdown Maintenance Report',
      `Work Orders: ${maintenance.length}`
    );

    const totalCost = maintenance.reduce((s, m) => s + m.cost, 0);

    autoTable(doc, {
      startY: 36,
      head: [
        [
          'Asset Code',
          'Asset',
          'Type',
          'Work Order',
          'Scheduled',
          'Vendor',
          'Status',
          'Cost',
        ],
      ],
      body: maintenance.map((m) => [
        m.assetCode,
        m.assetDescription,
        m.maintenanceType.toUpperCase(),
        m.title,
        formatDate(m.scheduledDate),
        m.vendor ?? 'Internal',
        formatStatusText(m.status),
        formatCurrencyExact(m.cost),
      ]),
      foot: [
        [
          'TOTAL',
          `${maintenance.length} Work Orders`,
          '',
          '',
          '',
          '',
          '',
          formatCurrencyExact(totalCost),
        ],
      ],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [15, 23, 42] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });

    doc.save(`AssetFlow_Maintenance_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const downloadDisposalsPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });
    buildPdfHeader(
      doc,
      'Asset Disposals & Retirement Gain/Loss Report',
      `Disposed Units: ${disposals.length}`
    );

    const sumProceeds = disposals.reduce((s, d) => s + d.proceeds, 0);
    const sumGainLoss = disposals.reduce((s, d) => s + d.gainLoss, 0);

    autoTable(doc, {
      startY: 36,
      head: [
        [
          'Date',
          'Asset Code',
          'Asset',
          'Method',
          'Original Cost',
          'Book Value',
          'Proceeds',
          'Gain / Loss',
          'Reason',
        ],
      ],
      body: disposals.map((d) => [
        formatDate(d.disposalDate),
        d.assetCode,
        d.assetDescription,
        d.disposalType.toUpperCase(),
        formatCurrencyExact(d.originalCost),
        formatCurrencyExact(d.bookValueAtDisposal),
        formatCurrencyExact(d.proceeds),
        formatCurrencyExact(d.gainLoss),
        d.reason,
      ]),
      foot: [
        [
          'TOTAL',
          `${disposals.length} Disposals`,
          '',
          '',
          '',
          '',
          formatCurrencyExact(sumProceeds),
          formatCurrencyExact(sumGainLoss),
          '',
        ],
      ],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [15, 23, 42] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });

    doc.save(`AssetFlow_Disposals_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">PDF Reports</h2>
          <p className="text-sm text-slate-500">
            Generate formatted, audit-ready PDF reports directly from live PostgreSQL records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="reportDept" className="text-xs font-medium text-slate-600">
              Department Scope:
            </label>
            <select
              id="reportDept"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="all">All Departments</option>
              {lookups?.departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="mb-3 flex items-center gap-2 text-indigo-600">
              <FileText className="h-5 w-5" />
              <h3 className="text-base font-semibold text-slate-900">
                Asset Register Report
              </h3>
            </div>
            <p className="text-sm text-slate-600">
              Complete landscape asset inventory including category, location, department, custodian, cost, and current status ({scopedAssets.length} assets).
            </p>
          </div>
          <button
            type="button"
            disabled={loading || scopedAssets.length === 0}
            onClick={downloadAssetRegisterPdf}
            className="mt-5 inline-flex w-fit items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download Register PDF
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="mb-3 flex items-center gap-2 text-indigo-600">
              <FileText className="h-5 w-5" />
              <h3 className="text-base font-semibold text-slate-900">
                Depreciation Valuation Report
              </h3>
            </div>
            <p className="text-sm text-slate-600">
              Financial valuation schedule showing original cost, annual depreciation rate, accumulated depreciation, and net book value ({scopedAssets.length} assets).
            </p>
          </div>
          <button
            type="button"
            disabled={loading || scopedAssets.length === 0}
            onClick={downloadDepreciationPdf}
            className="mt-5 inline-flex w-fit items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download Depreciation PDF
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="mb-3 flex items-center gap-2 text-indigo-600">
              <FileText className="h-5 w-5" />
              <h3 className="text-base font-semibold text-slate-900">
                Maintenance & Breakdown Report
              </h3>
            </div>
            <p className="text-sm text-slate-600">
              Preventive servicing and breakdown repair ledger with vendor attribution and cumulative spend ({maintenance.length} work orders).
            </p>
          </div>
          <button
            type="button"
            disabled={loading || maintenance.length === 0}
            onClick={downloadMaintenancePdf}
            className="mt-5 inline-flex w-fit items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download Maintenance PDF
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="mb-3 flex items-center gap-2 text-indigo-600">
              <FileText className="h-5 w-5" />
              <h3 className="text-base font-semibold text-slate-900">
                Disposals & Gain/Loss Report
              </h3>
            </div>
            <p className="text-sm text-slate-600">
              Decommissioned asset summary detailing proceeds, book value at disposal, and realized gain/loss ({disposals.length} disposals).
            </p>
          </div>
          <button
            type="button"
            disabled={loading || disposals.length === 0}
            onClick={downloadDisposalsPdf}
            className="mt-5 inline-flex w-fit items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download Disposals PDF
          </button>
        </div>
      </div>
    </div>
  );
}
