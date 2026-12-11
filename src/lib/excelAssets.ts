import * as XLSX from 'xlsx';
import { calculateExpiryDate } from '../shared/depreciation';

export interface ParsedAssetImportRow {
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

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(str);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3];
    if (
      Number(month) >= 1 &&
      Number(month) <= 12 &&
      Number(day) >= 1 &&
      Number(day) <= 31
    ) {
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

export function downloadAssetSampleWorkbook(): void {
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
      Cost: 35000,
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
  XLSX.writeFile(wb, 'AssetFlow_Sample_Bulk_Import.xlsx');
}

export async function parseAssetSpreadsheet(
  file: File
): Promise<ParsedAssetImportRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  if (!firstSheet) {
    throw new Error('Spreadsheet does not contain any readable sheets.');
  }

  const rawAll = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
    defval: '',
  });
  const raw = rawAll.filter((r) =>
    Object.values(r).some((v) => String(v ?? '').trim() !== '')
  );

  return raw.map((r, idx) => {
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
    const discardRaw = String(getField(r, ['Discard', 'discard']) ?? '')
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
    const quantity =
      Number.isNaN(qtyRaw) || qtyRaw < 1 ? 1 : Math.round(qtyRaw);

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
}
