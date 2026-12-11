import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AssetClearDeleteModal,
  ClearAllAssetsButton,
  type AssetClearDeleteRequest,
} from '../components/AssetDeleteControls';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  downloadAssetSampleWorkbook,
  parseAssetSpreadsheet,
  type ParsedAssetImportRow,
} from '../lib/excelAssets';
import {
  formatCurrencyExact,
  formatDate,
  formatStatusText,
  getDaysDifference,
  todayIsoDate,
} from '../lib/formatters';
import {
  calculateAssetDepreciation,
  calculateExpiryDate,
  type DepreciationMethod,
} from '../shared/depreciation';
import type {
  AssetBillDTO,
  AssetDisposalDTO,
  AssetDTO,
  AssetStatus,
  AssetTransferDTO,
  LookupItem,
  LookupsBundle,
  MaintenanceRecordDTO,
} from '../shared/types';

interface AssetFormState {
  assetCode: string;
  description: string;
  categoryId: string;
  groupId: string;
  locationId: string;
  departmentId: string;
  assetUser: string;
  movement: string;
  purchaseDate: string;
  discardFlag: boolean;
  cost: string;
  useDate: string;
  estimatedLifeYears: string;
  expiryDate: string;
  quantity: string;
  remarks: string;
  salvageValue: string;
  depreciationMethod: DepreciationMethod;
  status: AssetStatus;
  serialNumber: string;
  vendor: string;
  notes: string;
}

interface AssetDetailBundle {
  asset: AssetDTO;
  transfers: AssetTransferDTO[];
  maintenance: MaintenanceRecordDTO[];
  disposal: AssetDisposalDTO | null;
  bills: AssetBillDTO[];
}

interface PendingBillPayload {
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';
  fileSize: number;
  dataUrl: string;
}

const MAX_BILL_BYTES = 5 * 1024 * 1024;
const BILL_ACCEPT_ATTR =
  '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp';

function inferBillMimeType(
  file: File
): PendingBillPayload['mimeType'] | null {
  if (
    file.type === 'application/pdf' ||
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp'
  ) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

function readBillFile(file: File): Promise<PendingBillPayload> {
  return new Promise((resolve, reject) => {
    const mimeType = inferBillMimeType(file);
    if (!mimeType) {
      reject(new Error('Only PDF, PNG, JPEG, or WEBP bill files are supported.'));
      return;
    }
    if (file.size <= 0 || file.size > MAX_BILL_BYTES) {
      reject(new Error('Bill file size must be between 1 byte and 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Failed to read selected bill file.'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      const base64Body = commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : '';
      const normalizedDataUrl = `data:${mimeType};base64,${base64Body}`;
      resolve({
        fileName: file.name,
        mimeType,
        fileSize: file.size,
        dataUrl: normalizedDataUrl,
      });
    };
    reader.onerror = () => {
      reject(new Error('Unable to read the selected bill file.'));
    };
    reader.readAsDataURL(file);
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function PdfPreviewFrame({ dataUrl, title }: { dataUrl: string; title: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let activeUrl: string | null = null;
    try {
      const base64 = dataUrl.split(',')[1] ?? '';
      const binary = window.atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      activeUrl = URL.createObjectURL(blob);
      setBlobUrl(activeUrl);
    } catch {
      setBlobUrl(null);
    }
    return () => {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [dataUrl]);

  if (!blobUrl) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
        Unable to render inline PDF preview. Use Download to open the file.
      </div>
    );
  }

  return (
    <iframe
      src={blobUrl}
      title={title}
      className="h-96 w-full rounded-lg border border-slate-200 bg-white"
    />
  );
}

const EMPTY_FORM: AssetFormState = {
  assetCode: '',
  description: '',
  categoryId: '',
  groupId: '',
  locationId: '',
  departmentId: '',
  assetUser: '',
  movement: '',
  purchaseDate: todayIsoDate(),
  discardFlag: false,
  cost: '0',
  useDate: todayIsoDate(),
  estimatedLifeYears: '0',
  expiryDate: '',
  quantity: '1',
  remarks: '',
  salvageValue: '0',
  depreciationMethod: 'straight_line',
  status: 'active',
  serialNumber: '',
  vendor: '',
  notes: '',
};

export function AssetRegisterPage() {
  const { canEdit, isAdmin, hasPermission } = useAuth();
  const canAddAsset = hasPermission('canAddAsset');
  const canEditAsset = hasPermission('canEditAsset');
  const canBulkImport = hasPermission('canBulkImport');
  const canUploadBills = hasPermission('canUploadBills');
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [lookups, setLookups] = useState<LookupsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | AssetStatus | 'expired'
  >('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formState, setFormState] = useState<AssetFormState>(EMPTY_FORM);
  const [assetCodeMode, setAssetCodeMode] = useState<'auto' | 'manual'>('auto');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Detail modal
  const [detailBundle, setDetailBundle] = useState<AssetDetailBundle | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Asset Bills (both in detail modal and add/edit form modal)
  const [uploadingBill, setUploadingBill] = useState(false);
  const [deletingBillId, setDeletingBillId] = useState<number | null>(null);
  const [billError, setBillError] = useState<string | null>(null);
  const [previewBillId, setPreviewBillId] = useState<number | null>(null);
  const [pendingBill, setPendingBill] = useState<PendingBillPayload | null>(null);
  const [editBills, setEditBills] = useState<AssetBillDTO[]>([]);
  const [editBillsLoading, setEditBillsLoading] = useState(false);
  const [billFormError, setBillFormError] = useState<string | null>(null);
  const [uploadingFormBill, setUploadingFormBill] = useState(false);
  const [previewFormBillId, setPreviewFormBillId] = useState<number | null>(null);

  // Delete / Clear modal & selection
  const [clearDeleteReq, setClearDeleteReq] =
    useState<AssetClearDeleteRequest | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Bulk Excel upload & preview modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkFileName, setBulkFileName] = useState<string | null>(null);
  const [bulkRows, setBulkRows] = useState<ParsedAssetImportRow[]>([]);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<{
    importedCount: number;
    skipped: Array<{ assetCode: string; reason: string }>;
  } | null>(null);

  // Inline quick-add inside asset form (Asset User, Category, Group, Location, Dept, Vendor)
  type InlineFieldKey =
    | 'asset_users'
    | 'categories'
    | 'groups'
    | 'locations'
    | 'departments'
    | 'vendors';

  const [inlineOpen, setInlineOpen] = useState<Partial<Record<InlineFieldKey, boolean>>>({});
  const [inlineName, setInlineName] = useState<Partial<Record<InlineFieldKey, string>>>({});
  const [inlineCode, setInlineCode] = useState<Partial<Record<InlineFieldKey, string>>>({});
  const [inlineExtra, setInlineExtra] = useState<Partial<Record<InlineFieldKey, string>>>({});
  const [inlineSaving, setInlineSaving] = useState<Partial<Record<InlineFieldKey, boolean>>>({});
  const [inlineError, setInlineError] = useState<Partial<Record<InlineFieldKey, string | null>>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [assetsData, lookupsData] = await Promise.all([
        apiRequest<AssetDTO[]>('/api/assets'),
        apiRequest<LookupsBundle>('/api/lookups'),
      ]);
      setAssets(assetsData);
      setLookups(lookupsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load asset register.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter === 'expired') {
        if (!a.expiryDate || getDaysDifference(a.expiryDate) >= 0) return false;
      } else if (statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && String(a.categoryId) !== categoryFilter) {
        return false;
      }
      if (departmentFilter !== 'all' && String(a.departmentId) !== departmentFilter) {
        return false;
      }
      if (locationFilter !== 'all' && String(a.locationId) !== locationFilter) {
        return false;
      }
      if (!q) return true;
      return (
        a.assetCode.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.assetUser.toLowerCase().includes(q) ||
        (a.movement ?? '').toLowerCase().includes(q) ||
        (a.remarks ?? '').toLowerCase().includes(q) ||
        (a.vendor ?? '').toLowerCase().includes(q) ||
        a.categoryName.toLowerCase().includes(q) ||
        a.locationName.toLowerCase().includes(q) ||
        a.departmentName.toLowerCase().includes(q) ||
        (a.serialNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [assets, search, statusFilter, categoryFilter, departmentFilter, locationFilter]);

  const vendorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of lookups?.vendors ?? []) {
      const trimmed = v.name.trim();
      if (trimmed && !map.has(trimmed.toLowerCase())) {
        map.set(trimmed.toLowerCase(), trimmed);
      }
    }
    const current = formState.vendor.trim();
    if (current && !map.has(current.toLowerCase())) {
      map.set(current.toLowerCase(), current);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [lookups?.vendors, formState.vendor]);

  const assetUserOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of lookups?.assetUsers ?? []) {
      const trimmed = u.name.trim();
      if (trimmed && !map.has(trimmed.toLowerCase())) {
        map.set(trimmed.toLowerCase(), trimmed);
      }
    }
    const current = formState.assetUser.trim();
    if (current && !map.has(current.toLowerCase())) {
      map.set(current.toLowerCase(), current);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [lookups?.assetUsers, formState.assetUser]);

  const isDuplicateAssetCode = useMemo(() => {
    const normalized = formState.assetCode.trim().toUpperCase();
    if (!normalized) return false;
    return assets.some(
      (a) =>
        a.id !== editingId &&
        a.assetCode.trim().toUpperCase() === normalized
    );
  }, [assets, editingId, formState.assetCode]);

  const resetInlineAdds = () => {
    setInlineOpen({});
    setInlineName({});
    setInlineCode({});
    setInlineExtra({});
    setInlineSaving({});
    setInlineError({});
  };

  const toggleInlineAdd = (field: InlineFieldKey, forceOpen?: boolean) => {
    setInlineOpen((prev) => ({
      ...prev,
      [field]: forceOpen !== undefined ? forceOpen : !prev[field],
    }));
    setInlineError((prev) => ({ ...prev, [field]: null }));
  };

  const generateNextAssetCode = useCallback(
    (
      categoryId: string,
      overrideCategory?: LookupItem,
      excludeAssetId: number | null = editingId
    ): string => {
      const usedCodes = new Set<string>();
      for (const asset of assets) {
        if (excludeAssetId !== null && asset.id === excludeAssetId) continue;
        const code = asset.assetCode.trim().toUpperCase();
        if (code) usedCodes.add(code);
      }
      for (const item of lookups?.assetCodes ?? []) {
        if (item.inUse) {
          const code = item.code.trim().toUpperCase();
          if (code) usedCodes.add(code);
        }
      }

      const selectedCat =
        overrideCategory ??
        lookups?.categories.find((c) => String(c.id) === categoryId);

      const catSlugSource =
        selectedCat?.code?.replace(/^CAT-/i, '') || selectedCat?.name || 'AST';
      const catSlug =
        catSlugSource
          .replace(/[^A-Z0-9]/gi, '')
          .toUpperCase()
          .slice(0, 6) || 'AST';

      let rootPrefix = 'GGHS/';
      for (const asset of assets) {
        const rootMatch = asset.assetCode
          .trim()
          .toUpperCase()
          .match(/^([A-Z0-9]+[/\-])/);
        if (rootMatch) {
          rootPrefix = rootMatch[1];
          break;
        }
      }

      let bestPrefix = `${rootPrefix}${catSlug}/`;
      let maxNum = 0;
      let padWidth = 0;

      // 1. Prefer existing assets in the same category to match its exact prefix & sequence
      if (categoryId) {
        for (const asset of assets) {
          if (String(asset.categoryId) !== categoryId) continue;
          const match = asset.assetCode
            .trim()
            .toUpperCase()
            .match(/^(.+?[/\-])(\d+)$/);
          if (match) {
            const prefix = match[1];
            const numStr = match[2];
            const num = Number(numStr);
            if (num > maxNum) {
              bestPrefix = prefix;
              maxNum = num;
              padWidth = numStr.startsWith('0') ? numStr.length : 0;
            }
          }
        }
      }

      // 2. Fallback: match category slug across existing asset/lookup codes
      if (maxNum === 0) {
        const knownCodes = [
          ...assets.map((a) => a.assetCode),
          ...(lookups?.assetCodes ?? []).map((c) => c.code),
        ];
        for (const rawCode of knownCodes) {
          const match = rawCode
            .trim()
            .toUpperCase()
            .match(/^(.+?[/\-])(\d+)$/);
          if (match) {
            const prefix = match[1];
            const numStr = match[2];
            const num = Number(numStr);
            if (prefix.includes(catSlug) && num > maxNum) {
              bestPrefix = prefix;
              maxNum = num;
              padWidth = numStr.startsWith('0') ? numStr.length : 0;
            }
          }
        }
      }

      let candidateNum = maxNum + 1;
      const formatCandidate = (n: number) =>
        `${bestPrefix}${padWidth > 1 ? String(n).padStart(padWidth, '0') : String(n)}`;

      let candidate = formatCandidate(candidateNum);
      while (usedCodes.has(candidate.toUpperCase())) {
        candidateNum += 1;
        candidate = formatCandidate(candidateNum);
      }

      return candidate;
    },
    [assets, editingId, lookups?.assetCodes, lookups?.categories]
  );

  const openCreateModal = () => {
    setEditingId(null);
    setAssetCodeMode('auto');
    setFormError(null);
    setPendingBill(null);
    setEditBills([]);
    setEditBillsLoading(false);
    setBillFormError(null);
    setPreviewFormBillId(null);
    resetInlineAdds();
    const defaultCat = lookups?.categories[0];
    const defaultCatId = defaultCat ? String(defaultCat.id) : '';
    const defaultLife = defaultCat?.defaultLifeYears ?? 0;
    const today = todayIsoDate();
    const autoCode = defaultCat
      ? generateNextAssetCode(defaultCatId, defaultCat, null)
      : '';
    setFormState({
      ...EMPTY_FORM,
      assetCode: autoCode,
      categoryId: defaultCatId,
      groupId: '',
      locationId: lookups?.locations[0] ? String(lookups.locations[0].id) : '',
      departmentId: lookups?.departments[0]
        ? String(lookups.departments[0].id)
        : '',
      estimatedLifeYears: String(defaultLife),
      expiryDate: defaultLife > 0 ? calculateExpiryDate(today, defaultLife) ?? '' : '',
    });
    setFormOpen(true);
  };

  const openEditModal = (asset: AssetDTO) => {
    setEditingId(asset.id);
    setAssetCodeMode('manual');
    setFormError(null);
    setPendingBill(null);
    setEditBills([]);
    setBillFormError(null);
    setPreviewFormBillId(null);
    resetInlineAdds();
    setFormState({
      assetCode: asset.assetCode,
      description: asset.description,
      categoryId: String(asset.categoryId),
      groupId: asset.groupId ? String(asset.groupId) : '',
      locationId: String(asset.locationId),
      departmentId: String(asset.departmentId),
      assetUser: asset.assetUser,
      movement: asset.movement ?? '',
      purchaseDate: asset.purchaseDate,
      discardFlag: asset.discardFlag,
      cost: String(asset.cost),
      useDate: asset.useDate,
      estimatedLifeYears: String(asset.estimatedLifeYears),
      expiryDate: asset.expiryDate ?? '',
      quantity: String(asset.quantity || 1),
      remarks: asset.remarks ?? '',
      salvageValue: String(asset.salvageValue),
      depreciationMethod: asset.depreciationMethod,
      status: asset.status,
      serialNumber: asset.serialNumber ?? '',
      vendor: asset.vendor ?? '',
      notes: asset.notes ?? '',
    });
    setFormOpen(true);

    setEditBillsLoading(true);
    void apiRequest<AssetDetailBundle>(`/api/assets/${asset.id}`)
      .then((detail) => {
        setEditBills(detail.bills);
        setPreviewFormBillId(detail.bills[0]?.id ?? null);
      })
      .catch((err) => {
        setBillFormError(
          err instanceof Error ? err.message : 'Unable to load existing bills.'
        );
      })
      .finally(() => {
        setEditBillsLoading(false);
      });
  };

  const handleQuickAddLookup = async (field: InlineFieldKey) => {
    const rawName = (inlineName[field] ?? '').trim();
    const rawCode = (inlineCode[field] ?? '').trim().toUpperCase();
    const rawExtra = (inlineExtra[field] ?? '').trim();

    if (rawName.length < 2) {
      setInlineError((prev) => ({
        ...prev,
        [field]: 'Name must be at least 2 characters.',
      }));
      return;
    }
    if (rawCode && rawCode.length < 2) {
      setInlineError((prev) => ({
        ...prev,
        [field]: 'Code must be at least 2 characters (or leave blank to auto-generate).',
      }));
      return;
    }

    setInlineError((prev) => ({ ...prev, [field]: null }));
    setInlineSaving((prev) => ({ ...prev, [field]: true }));

    try {
      const created = await apiRequest<LookupItem>(`/api/lookups/${field}`, {
        method: 'POST',
        body: JSON.stringify({
          name: rawName,
          code: rawCode || undefined,
          defaultLifeYears:
            field === 'categories' && rawExtra
              ? Math.max(1, Math.round(Number(rawExtra)))
              : undefined,
          categoryId:
            field === 'groups' && formState.categoryId
              ? Number(formState.categoryId)
              : undefined,
        }),
      });

      setLookups((prev) => {
        if (!prev) return prev;
        const mergeList = (list: LookupItem[]) => {
          const exists = list.some(
            (item) =>
              item.id === created.id ||
              item.name.toLowerCase() === created.name.toLowerCase()
          );
          const next = exists ? list : [...list, created];
          return [...next].sort((a, b) => a.name.localeCompare(b.name));
        };

        if (field === 'vendors') return { ...prev, vendors: mergeList(prev.vendors) };
        if (field === 'asset_users')
          return { ...prev, assetUsers: mergeList(prev.assetUsers) };
        if (field === 'categories')
          return { ...prev, categories: mergeList(prev.categories) };
        if (field === 'groups')
          return { ...prev, groups: mergeList(prev.groups) };
        if (field === 'locations')
          return { ...prev, locations: mergeList(prev.locations) };
        return { ...prev, departments: mergeList(prev.departments) };
      });

      if (field === 'vendors') {
        setFormState((s) => ({ ...s, vendor: created.name }));
      } else if (field === 'asset_users') {
        setFormState((s) => ({ ...s, assetUser: created.name }));
      } else if (field === 'categories') {
        const nextLife = created.defaultLifeYears ?? 5;
        const nextCatId = String(created.id);
        setFormState((s) => ({
          ...s,
          categoryId: nextCatId,
          assetCode:
            !editingId && assetCodeMode === 'auto'
              ? generateNextAssetCode(nextCatId, created, null)
              : s.assetCode,
          estimatedLifeYears: !editingId ? String(nextLife) : s.estimatedLifeYears,
          expiryDate: !editingId
            ? calculateExpiryDate(s.purchaseDate, nextLife) ?? s.expiryDate
            : s.expiryDate,
        }));
      } else if (field === 'groups') {
        setFormState((s) => ({ ...s, groupId: String(created.id) }));
      } else if (field === 'locations') {
        setFormState((s) => ({ ...s, locationId: String(created.id) }));
      } else if (field === 'departments') {
        setFormState((s) => ({ ...s, departmentId: String(created.id) }));
      }

      setInlineName((prev) => ({ ...prev, [field]: '' }));
      setInlineCode((prev) => ({ ...prev, [field]: '' }));
      setInlineExtra((prev) => ({ ...prev, [field]: '' }));
      setInlineOpen((prev) => ({ ...prev, [field]: false }));
    } catch (err) {
      setInlineError((prev) => ({
        ...prev,
        [field]: err instanceof Error ? err.message : 'Failed to add option.',
      }));
    } finally {
      setInlineSaving((prev) => ({ ...prev, [field]: false }));
    }
  };

  const openDetailModal = async (assetId: number) => {
    setDetailLoading(true);
    setDetailBundle(null);
    setBillError(null);
    setPreviewBillId(null);
    try {
      const detail = await apiRequest<AssetDetailBundle>(`/api/assets/${assetId}`);
      setDetailBundle(detail);
      setPreviewBillId(detail.bills[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load asset details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleUploadBillInDetail = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detailBundle) return;

    setBillError(null);
    setUploadingBill(true);
    try {
      const payload = await readBillFile(file);
      const created = await apiRequest<AssetBillDTO>(
        `/api/assets/${detailBundle.asset.id}/bills`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setDetailBundle((prev) =>
        prev
          ? {
              ...prev,
              bills: [created, ...prev.bills],
            }
          : prev
      );
      setPreviewBillId(created.id);
      setAssets((prev) =>
        prev.map((a) =>
          a.id === detailBundle.asset.id
            ? { ...a, billCount: (a.billCount ?? 0) + 1 }
            : a
        )
      );
    } catch (err) {
      setBillError(
        err instanceof Error ? err.message : 'Failed to upload asset bill.'
      );
    } finally {
      setUploadingBill(false);
    }
  };

  const handleDeleteBillInDetail = async (billId: number) => {
    if (!detailBundle) return;
    setBillError(null);
    setDeletingBillId(billId);
    try {
      await apiRequest(`/api/assets/${detailBundle.asset.id}/bills/${billId}`, {
        method: 'DELETE',
      });
      setDetailBundle((prev) => {
        if (!prev) return prev;
        const remaining = prev.bills.filter((b) => b.id !== billId);
        if (previewBillId === billId) {
          setPreviewBillId(remaining[0]?.id ?? null);
        }
        return { ...prev, bills: remaining };
      });
      setAssets((prev) =>
        prev.map((a) =>
          a.id === detailBundle.asset.id
            ? { ...a, billCount: Math.max(0, (a.billCount ?? 1) - 1) }
            : a
        )
      );
    } catch (err) {
      setBillError(
        err instanceof Error ? err.message : 'Failed to delete asset bill.'
      );
    } finally {
      setDeletingBillId(null);
    }
  };

  const handleFormBillSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBillFormError(null);
    try {
      const payload = await readBillFile(file);
      if (editingId) {
        setUploadingFormBill(true);
        const created = await apiRequest<AssetBillDTO>(
          `/api/assets/${editingId}/bills`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
        setEditBills((prev) => [created, ...prev]);
        setPreviewFormBillId(created.id);
        setAssets((prev) =>
          prev.map((a) =>
            a.id === editingId
              ? { ...a, billCount: (a.billCount ?? 0) + 1 }
              : a
          )
        );
      } else {
        setPendingBill(payload);
      }
    } catch (err) {
      setBillFormError(
        err instanceof Error ? err.message : 'Unable to attach asset bill.'
      );
    } finally {
      setUploadingFormBill(false);
    }
  };

  const handleDeleteBillInEditForm = async (billId: number) => {
    if (!editingId) return;
    setBillFormError(null);
    setDeletingBillId(billId);
    try {
      await apiRequest(`/api/assets/${editingId}/bills/${billId}`, {
        method: 'DELETE',
      });
      setEditBills((prev) => {
        const remaining = prev.filter((b) => b.id !== billId);
        if (previewFormBillId === billId) {
          setPreviewFormBillId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
      setAssets((prev) =>
        prev.map((a) =>
          a.id === editingId
            ? { ...a, billCount: Math.max(0, (a.billCount ?? 1) - 1) }
            : a
        )
      );
    } catch (err) {
      setBillFormError(
        err instanceof Error ? err.message : 'Failed to delete bill.'
      );
    } finally {
      setDeletingBillId(null);
    }
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const costNum = Number(formState.cost || 0);
    const salvageNum = Number(formState.salvageValue || 0);
    const lifeNum = Number(formState.estimatedLifeYears || 0);
    const qtyNum = Math.max(1, Math.round(Number(formState.quantity || 1)));

    const trimmedAssetCode = formState.assetCode.trim().toUpperCase();
    if (trimmedAssetCode.length < 2) {
      setFormError('Asset Code must be at least 2 characters.');
      return;
    }
    if (
      assets.some(
        (a) =>
          a.id !== editingId &&
          a.assetCode.trim().toUpperCase() === trimmedAssetCode
      )
    ) {
      setFormError(`Asset Code "${trimmedAssetCode}" is already in use.`);
      return;
    }
    if (!formState.categoryId || !formState.locationId || !formState.departmentId) {
      setFormError('Category, Asset Location, and Department are required.');
      return;
    }
    if (Number.isNaN(costNum) || costNum < 0) {
      setFormError('Cost must be a valid non-negative number (0 or greater).');
      return;
    }
    if (Number.isNaN(lifeNum) || lifeNum < 0) {
      setFormError('Estimated Life must be 0 or greater.');
      return;
    }
    if (salvageNum > costNum) {
      setFormError('Salvage Value cannot exceed acquisition Cost.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        assetCode: formState.assetCode.trim().toUpperCase(),
        description: formState.description.trim(),
        categoryId: Number(formState.categoryId),
        groupId: formState.groupId ? Number(formState.groupId) : null,
        locationId: Number(formState.locationId),
        departmentId: Number(formState.departmentId),
        assetUser: formState.assetUser.trim(),
        movement: formState.movement.trim() || null,
        purchaseDate: formState.purchaseDate,
        discardFlag: formState.discardFlag,
        cost: costNum,
        useDate: formState.useDate,
        estimatedLifeYears: lifeNum,
        expiryDate: formState.expiryDate.trim() || null,
        quantity: qtyNum,
        remarks: formState.remarks.trim() || null,
        salvageValue: salvageNum,
        depreciationMethod: formState.depreciationMethod,
        status: formState.discardFlag ? 'disposed' : formState.status,
        serialNumber: formState.serialNumber.trim() || null,
        vendor: formState.vendor.trim() || null,
        notes: formState.notes.trim() || null,
      };

      if (editingId) {
        await apiRequest(`/api/assets/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        const createdAsset = await apiRequest<AssetDTO>('/api/assets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (pendingBill) {
          await apiRequest<AssetBillDTO>(`/api/assets/${createdAsset.id}/bills`, {
            method: 'POST',
            body: JSON.stringify(pendingBill),
          });
        }
      }

      setPendingBill(null);
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save asset.');
    } finally {
      setSaving(false);
    }
  };

  const validBulkRows = useMemo(
    () => bulkRows.filter((r) => !r.error),
    [bulkRows]
  );

  const handleBulkExcelUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBulkError(null);
    setBulkResult(null);
    setBulkFileName(file.name);
    try {
      const mapped = await parseAssetSpreadsheet(file);
      if (mapped.length === 0) {
        setBulkRows([]);
        setBulkError('The selected spreadsheet contains no data rows.');
      } else {
        setBulkRows(mapped);
      }
      setBulkModalOpen(true);
    } catch (err) {
      setBulkRows([]);
      setBulkError(
        err instanceof Error ? err.message : 'Unable to parse spreadsheet.'
      );
      setBulkModalOpen(true);
    }
  };

  const handleConfirmBulkImport = async () => {
    if (validBulkRows.length === 0) return;
    setBulkImporting(true);
    setBulkProgress(null);
    setBulkError(null);

    const BATCH_SIZE = 500;
    const payloadRows = validBulkRows.map(
      ({ rowNum: _n, error: _e, ...rest }) => rest
    );
    let totalImported = 0;
    const allSkipped: Array<{ assetCode: string; reason: string }> = [];

    try {
      for (let i = 0; i < payloadRows.length; i += BATCH_SIZE) {
        const batch = payloadRows.slice(i, i + BATCH_SIZE);
        const end = Math.min(i + BATCH_SIZE, payloadRows.length);
        setBulkProgress(
          `Importing ${i + 1}–${end} of ${payloadRows.length}...`
        );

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

      setBulkResult({
        importedCount: totalImported,
        skipped: allSkipped,
      });
      setBulkRows([]);
      await loadData();
    } catch (err) {
      if (totalImported > 0) {
        await loadData();
      }
      setBulkError(
        err instanceof Error
          ? `${err.message}${
              totalImported > 0
                ? ` (${totalImported} assets imported before error.)`
                : ''
            }`
          : 'Bulk import failed.'
      );
    } finally {
      setBulkImporting(false);
      setBulkProgress(null);
    }
  };

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allFilteredSelected =
    filteredAssets.length > 0 &&
    filteredAssets.every((a) => selectedIdSet.has(a.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredAssets.map((a) => a.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const merged = new Set([
        ...selectedIds,
        ...filteredAssets.map((a) => a.id),
      ]);
      setSelectedIds(Array.from(merged));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const statusColorClass = (asset: AssetDTO) => {
    if (asset.discardFlag || asset.status === 'disposed' || asset.status === 'retired') {
      return 'text-rose-700 font-semibold';
    }
    if (asset.status === 'in_maintenance') return 'text-amber-700 font-semibold';
    return 'text-emerald-700 font-semibold';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Asset Register</h2>
          <p className="text-sm text-slate-500">
            Institutional fixed asset register with movement, discard status, expiry tracking, quantity, remarks, and vendor records.
          </p>
        </div>
        {(canAddAsset || isAdmin) && (
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <ClearAllAssetsButton
                count={assets.length}
                forceShow={
                  (lookups?.categories.length ?? 0) +
                    (lookups?.groups.length ?? 0) +
                    (lookups?.locations.length ?? 0) +
                    (lookups?.departments.length ?? 0) +
                    (lookups?.vendors.length ?? 0) +
                    (lookups?.assetUsers.length ?? 0) +
                    (lookups?.assetCodes.length ?? 0) >
                  0
                }
                onClick={() =>
                  setClearDeleteReq({
                    mode: 'clear_all',
                    totalCount: assets.length,
                  })
                }
              />
            )}
            {canAddAsset && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                Add Asset
              </button>
            )}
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

      {/* Search & Filter Toolbar */}
      <div className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-3.5 sm:space-y-4 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="relative w-full min-w-0 flex-1 lg:min-w-[220px] lg:max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, description, user, remarks, vendor..."
              className="min-h-[42px] w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="overflow-x-auto pb-0.5 sm:pb-0">
              <div className="inline-flex min-w-max items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    'all',
                    'active',
                    'in_maintenance',
                    'disposed',
                    'retired',
                    'expired',
                  ] as const
                ).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st === 'all'
                      ? 'All'
                      : st === 'expired'
                      ? 'Expired'
                      : formatStatusText(st)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={downloadAssetSampleWorkbook}
                title="Download sample 17-column Excel template for bulk asset upload"
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap sm:flex-none"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Sample Excel
              </button>
              {canBulkImport && (
                <label className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap sm:flex-none">
                  <Upload className="h-3.5 w-3.5" />
                  Bulk Upload Excel
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => void handleBulkExcelUpload(e)}
                    className="sr-only"
                  />
                </label>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <select
            aria-label="Filter by Category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="all">All Categories</option>
            {lookups?.categories.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="all">All Departments</option>
            {lookups?.departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Location"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="all">All Locations</option>
            {lookups?.locations.map((l) => (
              <option key={l.id} value={String(l.id)}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        {isAdmin && selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs">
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
                    label: 'Asset Register selection',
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
      </div>

      {/* Data Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : filteredAssets.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900">
              No assets match your current filters.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Adjust search criteria, import an Excel sheet, or register a new asset.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Touch Card View (smartphones) */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredAssets.map((asset) => {
                const isDiscarded =
                  asset.discardFlag ||
                  asset.status === 'disposed' ||
                  asset.status === 'retired';
                const isExpired =
                  !isDiscarded &&
                  Boolean(asset.expiryDate) &&
                  getDaysDifference(asset.expiryDate!) < 0;

                return (
                  <div
                    key={asset.id}
                    className={`space-y-2.5 p-3.5 ${
                      isDiscarded ? 'bg-rose-50/60' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2.5">
                        {isAdmin && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${asset.assetCode}`}
                            checked={selectedIdSet.has(asset.id)}
                            onChange={() => toggleSelectOne(asset.id)}
                            className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-semibold text-indigo-700">
                              {asset.assetCode}
                            </span>
                            {(asset.billCount ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => void openDetailModal(asset.id)}
                                className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700"
                              >
                                <Paperclip className="h-3 w-3" />
                                {asset.billCount}
                              </button>
                            )}
                          </div>
                          <p className="mt-0.5 text-sm font-medium text-slate-900">
                            {asset.description || '—'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-semibold ${statusColorClass(
                          asset
                        )}`}
                      >
                        {asset.discardFlag
                          ? 'Discard'
                          : formatStatusText(asset.status)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span>{asset.locationName}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span>{asset.departmentName}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span>{asset.categoryName}</span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="truncate">
                        User:{' '}
                        <span className="font-medium text-slate-700">
                          {asset.assetUser || '—'}
                        </span>
                      </div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatCurrencyExact(asset.cost)} · Qty {asset.quantity || 1}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isExpired
                            ? 'font-semibold text-rose-700'
                            : 'text-slate-500'
                        }`}
                      >
                        Exp: {formatDate(asset.expiryDate)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openDetailModal(asset.id)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </button>
                        {canEditAsset && (
                          <button
                            type="button"
                            onClick={() => openEditModal(asset)}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            aria-label={`Delete ${asset.assetCode}`}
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
                            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Full Data Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  {isAdmin && (
                    <th className="w-9 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all filtered assets"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAllFiltered}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                      />
                    </th>
                  )}
                  <th className="px-3 py-3 whitespace-nowrap">Asset Code</th>
                  <th className="px-3 py-3">Category / Group</th>
                  <th className="px-3 py-3">Location / Dept</th>
                  <th className="px-3 py-3 whitespace-nowrap">Asset User</th>
                  <th className="px-3 py-3">Description</th>
                  <th className="px-3 py-3 whitespace-nowrap">Purchase / Use Date</th>
                  <th className="px-3 py-3 whitespace-nowrap">Life / Expiry Date</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Qty</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Cost</th>
                  <th className="px-3 py-3 whitespace-nowrap">Discard / Status</th>
                  <th className="px-3 py-3 whitespace-nowrap">Remarks / Vendor</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAssets.map((asset) => {
                  const isDiscarded =
                    asset.discardFlag ||
                    asset.status === 'disposed' ||
                    asset.status === 'retired';
                  const isExpired =
                    !isDiscarded &&
                    Boolean(asset.expiryDate) &&
                    getDaysDifference(asset.expiryDate!) < 0;

                  return (
                    <tr
                      key={asset.id}
                      className={
                        isDiscarded
                          ? 'bg-rose-50/70 hover:bg-rose-50'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      {isAdmin && (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${asset.assetCode}`}
                            checked={selectedIdSet.has(asset.id)}
                            onChange={() => toggleSelectOne(asset.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                          />
                        </td>
                      )}
                      <td className="px-3 py-3 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{asset.assetCode}</span>
                          {(asset.billCount ?? 0) > 0 && (
                            <button
                              type="button"
                              title={`${asset.billCount} uploaded bill${
                                asset.billCount === 1 ? '' : 's'
                              } — click to view`}
                              onClick={() => void openDetailModal(asset.id)}
                              className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                            >
                              <Paperclip className="h-3 w-3" />
                              {asset.billCount}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {asset.categoryName}
                        </div>
                        <div className="text-slate-500">
                          {asset.groupName ?? '—'}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="text-slate-900">{asset.locationName}</div>
                        <div className="text-slate-500">{asset.departmentName}</div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="text-slate-800">
                          {asset.assetUser || '—'}
                        </div>
                        {asset.movement && (
                          <div className="max-w-[140px] truncate text-[11px] text-slate-500">
                            {asset.movement}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 max-w-[200px]">
                        <div className="truncate font-medium text-slate-900">
                          {asset.description || '—'}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        <div>{formatDate(asset.purchaseDate)}</div>
                        <div className="text-slate-400">{formatDate(asset.useDate)}</div>
                      </td>
                      <td className="px-3 py-3 font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-700">
                          {asset.estimatedLifeYears > 0
                            ? `${asset.estimatedLifeYears}y`
                            : '0'}
                        </div>
                        <div
                          className={
                            isExpired ? 'font-semibold text-rose-700' : 'text-slate-400'
                          }
                        >
                          {formatDate(asset.expiryDate)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {asset.quantity || 1}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrencyExact(asset.cost)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={statusColorClass(asset)}>
                          {asset.discardFlag
                            ? 'Discard'
                            : formatStatusText(asset.status)}
                        </span>
                      </td>
                      <td className="px-3 py-3 max-w-[160px] whitespace-nowrap">
                        <div className="truncate font-medium text-slate-700">
                          {asset.remarks ?? '—'}
                        </div>
                        <div className="truncate text-slate-400">
                          {asset.vendor ?? ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title="View asset details"
                            onClick={() => void openDetailModal(asset.id)}
                            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          {canEditAsset && (
                            <button
                              type="button"
                              title="Edit asset"
                              onClick={() => openEditModal(asset)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              title="Delete asset"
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
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Asset Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingId ? 'Edit Asset Record' : 'Register New Asset'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
                {formError}
              </div>
            )}

            {!editingId &&
              (lookups?.categories.length ?? 0) === 0 &&
              (lookups?.locations.length ?? 0) === 0 &&
              (lookups?.departments.length ?? 0) === 0 && (
                <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-900">
                  Register lookup data is completely empty. Use the{' '}
                  <strong>+ New Category</strong>, <strong>+ New Location</strong>, and{' '}
                  <strong>+ New Department</strong> buttons below to add fresh entries.
                </div>
              )}

            <form onSubmit={(e) => void handleSaveAsset(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Asset Code *
                    </label>
                    <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAssetCodeMode('auto');
                          setFormState((s) => ({
                            ...s,
                            assetCode: generateNextAssetCode(
                              s.categoryId,
                              undefined,
                              editingId
                            ),
                          }));
                        }}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                          assetCodeMode === 'auto'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Auto
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssetCodeMode('manual')}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                          assetCodeMode === 'manual'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Manual
                      </button>
                    </div>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={60}
                      value={formState.assetCode}
                      onChange={(e) => {
                        const nextVal = e.target.value.toUpperCase();
                        if (assetCodeMode === 'auto') {
                          setAssetCodeMode('manual');
                        }
                        setFormState((s) => ({ ...s, assetCode: nextVal }));
                      }}
                      placeholder="e.g. GGHS/CAM/65"
                      className={`w-full rounded-lg border px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:outline-none ${
                        isDuplicateAssetCode
                          ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500'
                          : assetCodeMode === 'auto'
                            ? 'border-indigo-200 bg-indigo-50/30 pr-9 focus:border-indigo-500'
                            : 'border-slate-300 bg-white focus:border-indigo-500'
                      }`}
                    />
                    {assetCodeMode === 'auto' && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormState((s) => ({
                            ...s,
                            assetCode: generateNextAssetCode(
                              s.categoryId,
                              undefined,
                              editingId
                            ),
                          }))
                        }
                        title="Regenerate next auto asset code"
                        className="absolute right-2 rounded p-1 text-indigo-600 hover:bg-indigo-100/70 hover:text-indigo-700"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {isDuplicateAssetCode ? (
                    <p className="mt-1 text-[11px] font-medium text-rose-600">
                      This asset code is already in use.
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {assetCodeMode === 'auto'
                        ? 'Auto-generated from category. Type anytime to edit manually.'
                        : 'Manual entry — click Auto to generate next code.'}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Asset User
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('asset_users')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.asset_users ? 'Close' : 'New User'}
                      </button>
                    )}
                  </div>
                  <select
                    value={formState.assetUser}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__ADD_NEW__') {
                        toggleInlineAdd('asset_users', true);
                        return;
                      }
                      setFormState((s) => ({ ...s, assetUser: val }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">Select asset user (optional)</option>
                    {assetUserOptions.map((userName) => (
                      <option key={userName} value={userName}>
                        {userName}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Asset User...</option>
                    )}
                  </select>
                  {inlineOpen.asset_users && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineName.asset_users ?? ''}
                          onChange={(e) =>
                            setInlineName((prev) => ({
                              ...prev,
                              asset_users: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleQuickAddLookup('asset_users');
                            }
                          }}
                          placeholder="e.g. Passage 2 or Security"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.asset_users)}
                          onClick={() => void handleQuickAddLookup('asset_users')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.asset_users ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, asset_users: false }));
                            setInlineName((prev) => ({ ...prev, asset_users: '' }));
                            setInlineError((prev) => ({ ...prev, asset_users: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.asset_users && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.asset_users}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={formState.quantity}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, quantity: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Asset Description
                </label>
                <input
                  type="text"
                  value={formState.description}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, description: e.target.value }))
                  }
                  placeholder="Optional — e.g. 3rd Floor NVR / LG TV / CHAIR"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Category *
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('categories')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.categories ? 'Close' : 'New Category'}
                      </button>
                    )}
                  </div>
                  <select
                    required
                    value={formState.categoryId}
                    onChange={(e) => {
                      const nextCatId = e.target.value;
                      if (nextCatId === '__ADD_NEW__') {
                        toggleInlineAdd('categories', true);
                        return;
                      }
                      setFormState((s) => ({
                        ...s,
                        categoryId: nextCatId,
                        assetCode:
                          !editingId && assetCodeMode === 'auto'
                            ? generateNextAssetCode(nextCatId, undefined, null)
                            : s.assetCode,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">Select category...</option>
                    {lookups?.categories.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Category...</option>
                    )}
                  </select>
                  {inlineOpen.categories && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                        <input
                          type="text"
                          value={inlineName.categories ?? ''}
                          onChange={(e) =>
                            setInlineName((prev) => ({
                              ...prev,
                              categories: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleQuickAddLookup('categories');
                            }
                          }}
                          placeholder="Category name *"
                          className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <input
                          type="number"
                          min="1"
                          value={inlineExtra.categories ?? ''}
                          onChange={(e) =>
                            setInlineExtra((prev) => ({
                              ...prev,
                              categories: e.target.value,
                            }))
                          }
                          placeholder="Life yrs (5)"
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineCode.categories ?? ''}
                          onChange={(e) =>
                            setInlineCode((prev) => ({
                              ...prev,
                              categories: e.target.value,
                            }))
                          }
                          placeholder="Code (optional, auto if blank)"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.categories)}
                          onClick={() => void handleQuickAddLookup('categories')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.categories ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, categories: false }));
                            setInlineName((prev) => ({ ...prev, categories: '' }));
                            setInlineCode((prev) => ({ ...prev, categories: '' }));
                            setInlineExtra((prev) => ({ ...prev, categories: '' }));
                            setInlineError((prev) => ({ ...prev, categories: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.categories && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.categories}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Asset Group
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('groups')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.groups ? 'Close' : 'New Group'}
                      </button>
                    )}
                  </div>
                  <select
                    value={formState.groupId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__ADD_NEW__') {
                        toggleInlineAdd('groups', true);
                        return;
                      }
                      setFormState((s) => ({ ...s, groupId: val }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">None</option>
                    {lookups?.groups.map((g) => (
                      <option key={g.id} value={String(g.id)}>
                        {g.name}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Asset Group...</option>
                    )}
                  </select>
                  {inlineOpen.groups && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <input
                        type="text"
                        value={inlineName.groups ?? ''}
                        onChange={(e) =>
                          setInlineName((prev) => ({
                            ...prev,
                            groups: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleQuickAddLookup('groups');
                          }
                        }}
                        placeholder="Group name *"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineCode.groups ?? ''}
                          onChange={(e) =>
                            setInlineCode((prev) => ({
                              ...prev,
                              groups: e.target.value,
                            }))
                          }
                          placeholder="Code (optional, auto if blank)"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.groups)}
                          onClick={() => void handleQuickAddLookup('groups')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.groups ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, groups: false }));
                            setInlineName((prev) => ({ ...prev, groups: '' }));
                            setInlineCode((prev) => ({ ...prev, groups: '' }));
                            setInlineError((prev) => ({ ...prev, groups: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.groups && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.groups}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Asset Location *
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('locations')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.locations ? 'Close' : 'New Location'}
                      </button>
                    )}
                  </div>
                  <select
                    required
                    value={formState.locationId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__ADD_NEW__') {
                        toggleInlineAdd('locations', true);
                        return;
                      }
                      setFormState((s) => ({ ...s, locationId: val }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">Select location...</option>
                    {lookups?.locations.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.name}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Location...</option>
                    )}
                  </select>
                  {inlineOpen.locations && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <input
                        type="text"
                        value={inlineName.locations ?? ''}
                        onChange={(e) =>
                          setInlineName((prev) => ({
                            ...prev,
                            locations: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleQuickAddLookup('locations');
                          }
                        }}
                        placeholder="Location name * (e.g. 4th Floor)"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineCode.locations ?? ''}
                          onChange={(e) =>
                            setInlineCode((prev) => ({
                              ...prev,
                              locations: e.target.value,
                            }))
                          }
                          placeholder="Code (optional, auto if blank)"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.locations)}
                          onClick={() => void handleQuickAddLookup('locations')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.locations ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, locations: false }));
                            setInlineName((prev) => ({ ...prev, locations: '' }));
                            setInlineCode((prev) => ({ ...prev, locations: '' }));
                            setInlineError((prev) => ({ ...prev, locations: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.locations && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.locations}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Department *
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('departments')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.departments ? 'Close' : 'New Department'}
                      </button>
                    )}
                  </div>
                  <select
                    required
                    value={formState.departmentId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__ADD_NEW__') {
                        toggleInlineAdd('departments', true);
                        return;
                      }
                      setFormState((s) => ({ ...s, departmentId: val }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">Select department...</option>
                    {lookups?.departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Department...</option>
                    )}
                  </select>
                  {inlineOpen.departments && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <input
                        type="text"
                        value={inlineName.departments ?? ''}
                        onChange={(e) =>
                          setInlineName((prev) => ({
                            ...prev,
                            departments: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleQuickAddLookup('departments');
                          }
                        }}
                        placeholder="Department name *"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineCode.departments ?? ''}
                          onChange={(e) =>
                            setInlineCode((prev) => ({
                              ...prev,
                              departments: e.target.value,
                            }))
                          }
                          placeholder="Code (optional, auto if blank)"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.departments)}
                          onClick={() => void handleQuickAddLookup('departments')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.departments ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, departments: false }));
                            setInlineName((prev) => ({ ...prev, departments: '' }));
                            setInlineCode((prev) => ({ ...prev, departments: '' }));
                            setInlineError((prev) => ({ ...prev, departments: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.departments && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.departments}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Purchase Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={formState.purchaseDate}
                    onChange={(e) => {
                      const nextPurchase = e.target.value;
                      const lifeNum = Number(formState.estimatedLifeYears || 0);
                      setFormState((s) => ({
                        ...s,
                        purchaseDate: nextPurchase,
                        expiryDate:
                          calculateExpiryDate(nextPurchase, lifeNum) ?? '',
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Use Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={formState.useDate}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, useDate: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Estimated Life (Yrs)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={formState.estimatedLifeYears}
                    onChange={(e) => {
                      const nextLife = e.target.value;
                      const lifeNum = Number(nextLife || 0);
                      setFormState((s) => ({
                        ...s,
                        estimatedLifeYears: nextLife,
                        expiryDate:
                          calculateExpiryDate(s.purchaseDate, lifeNum) ?? '',
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={formState.expiryDate}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, expiryDate: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Cost (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.cost}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, cost: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Salvage Value (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.salvageValue}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, salvageValue: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Depreciation Method
                  </label>
                  <select
                    value={formState.depreciationMethod}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        depreciationMethod: e.target.value as DepreciationMethod,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="straight_line">Straight-Line</option>
                    <option value="declining_balance">Declining Balance</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Movement
                  </label>
                  <input
                    type="text"
                    value={formState.movement}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, movement: e.target.value }))
                    }
                    placeholder="Movement / relocation note"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Remarks
                  </label>
                  <input
                    type="text"
                    value={formState.remarks}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, remarks: e.target.value }))
                    }
                    placeholder="e.g. BACKUP, IN STOCK, TV"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Vendor
                    </label>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleInlineAdd('vendors')}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <Plus className="h-3 w-3" />
                        {inlineOpen.vendors ? 'Close' : 'New Vendor'}
                      </button>
                    )}
                  </div>
                  <select
                    value={formState.vendor}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__ADD_NEW__') {
                        toggleInlineAdd('vendors', true);
                        return;
                      }
                      setFormState((s) => ({ ...s, vendor: val }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="">Select vendor (optional)</option>
                    {vendorOptions.map((vendorName) => (
                      <option key={vendorName} value={vendorName}>
                        {vendorName}
                      </option>
                    ))}
                    {canEdit && (
                      <option value="__ADD_NEW__">+ Add New Vendor...</option>
                    )}
                  </select>
                  {inlineOpen.vendors && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineName.vendors ?? ''}
                          onChange={(e) =>
                            setInlineName((prev) => ({
                              ...prev,
                              vendors: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleQuickAddLookup('vendors');
                            }
                          }}
                          placeholder="e.g. Soft-Link Computer"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={Boolean(inlineSaving.vendors)}
                          onClick={() => void handleQuickAddLookup('vendors')}
                          className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {inlineSaving.vendors ? '...' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineOpen((prev) => ({ ...prev, vendors: false }));
                            setInlineName((prev) => ({ ...prev, vendors: '' }));
                            setInlineError((prev) => ({ ...prev, vendors: null }));
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {inlineError.vendors && (
                        <p className="text-[11px] font-medium text-rose-700">
                          {inlineError.vendors}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Status
                  </label>
                  <select
                    value={formState.discardFlag ? 'disposed' : formState.status}
                    onChange={(e) => {
                      const next = e.target.value as AssetStatus;
                      setFormState((s) => ({
                        ...s,
                        status: next,
                        discardFlag: next === 'disposed' || next === 'retired',
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="in_maintenance">In Maintenance</option>
                    <option value="disposed">Discard / Disposed</option>
                    <option value="retired">Retired</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Serial Number
                  </label>
                  <input
                    type="text"
                    value={formState.serialNumber}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, serialNumber: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-rose-700">
                    <input
                      type="checkbox"
                      checked={formState.discardFlag}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          discardFlag: e.target.checked,
                          status: e.target.checked ? 'disposed' : 'active',
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-rose-600"
                    />
                    Mark as Discard
                  </label>
                </div>
              </div>

              {/* Asset Bill / Invoice Upload inside Add / Edit Modal */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Paperclip className="h-3.5 w-3.5 text-indigo-600" />
                      Asset Bill / Invoice
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Upload a purchase bill or invoice (PDF, PNG, JPEG, or WEBP, max 5 MB). It will appear whenever viewing this asset.
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingFormBill
                      ? 'Uploading...'
                      : editingId
                        ? 'Upload Bill'
                        : pendingBill
                          ? 'Replace Bill'
                          : 'Attach Bill'}
                    <input
                      type="file"
                      accept={BILL_ACCEPT_ATTR}
                      disabled={uploadingFormBill}
                      onChange={(e) => void handleFormBillSelected(e)}
                      className="sr-only"
                    />
                  </label>
                </div>

                {billFormError && (
                  <p className="mt-2 text-xs font-medium text-rose-700">
                    {billFormError}
                  </p>
                )}

                {!editingId && pendingBill && (
                  <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {pendingBill.fileName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatFileSize(pendingBill.fileSize)} · Ready to upload when asset is created
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingBill(null)}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Remove
                      </button>
                    </div>
                    {pendingBill.mimeType.startsWith('image/') && (
                      <img
                        src={pendingBill.dataUrl}
                        alt={pendingBill.fileName}
                        className="max-h-48 w-auto rounded border border-slate-200 object-contain"
                      />
                    )}
                  </div>
                )}

                {editingId && (
                  <div className="mt-3 space-y-2">
                    {editBillsLoading ? (
                      <p className="text-xs text-slate-500">Loading attached bills...</p>
                    ) : editBills.length === 0 ? (
                      <p className="text-xs text-slate-500">No bills uploaded for this asset yet.</p>
                    ) : (
                      editBills.map((bill) => {
                        const isPreviewing = previewFormBillId === bill.id;
                        return (
                          <div
                            key={bill.id}
                            className="rounded-lg border border-slate-200 bg-white p-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold text-slate-900">
                                    {bill.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {formatFileSize(bill.fileSize)} · Uploaded {formatDate(bill.createdAt)}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewFormBillId(isPreviewing ? null : bill.id)
                                  }
                                  className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  {isPreviewing ? 'Hide' : 'Preview'}
                                </button>
                                <a
                                  href={bill.dataUrl}
                                  download={bill.fileName}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Download className="h-3 w-3" />
                                  Download
                                </a>
                                <button
                                  type="button"
                                  disabled={deletingBillId === bill.id}
                                  onClick={() => void handleDeleteBillInEditForm(bill.id)}
                                  className="rounded border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                >
                                  {deletingBillId === bill.id ? '...' : 'Delete'}
                                </button>
                              </div>
                            </div>
                            {isPreviewing && (
                              <div className="mt-2 border-t border-slate-100 pt-2">
                                {bill.mimeType.startsWith('image/') ? (
                                  <img
                                    src={bill.dataUrl}
                                    alt={bill.fileName}
                                    className="max-h-72 w-auto rounded border border-slate-200 object-contain"
                                  />
                                ) : (
                                  <PdfPreviewFrame
                                    dataUrl={bill.dataUrl}
                                    title={bill.fileName}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Asset Detail Inspector Modal */}
      {(detailLoading || detailBundle) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            {detailLoading ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Loading asset history...
              </div>
            ) : detailBundle ? (
              <div className="space-y-6">
                <div className="flex items-start justify-between border-b border-slate-100 pb-4">
                  <div>
                    <div className="font-mono text-xs font-semibold text-indigo-700">
                      {detailBundle.asset.assetCode} ·{' '}
                      {detailBundle.asset.discardFlag
                        ? 'DISCARD'
                        : formatStatusText(detailBundle.asset.status)}
                    </div>
                    <h3 className="mt-1 text-lg font-semibold text-slate-900">
                      {detailBundle.asset.description}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = detailBundle.asset;
                          setDetailBundle(null);
                          setClearDeleteReq({
                            mode: 'single',
                            asset: {
                              id: target.id,
                              assetCode: target.assetCode,
                              description: target.description,
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Asset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDetailBundle(null)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                  <div>
                    <div className="text-xs text-slate-500">Category</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.categoryName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Asset Group</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.groupName ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Location</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.locationName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Department</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.departmentName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Asset User</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.assetUser || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Movement</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.movement ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Purchase / Use Date</div>
                    <div className="font-mono text-xs text-slate-900 tabular-nums">
                      {formatDate(detailBundle.asset.purchaseDate)} /{' '}
                      {formatDate(detailBundle.asset.useDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Life / Expiry Date</div>
                    <div className="font-mono text-xs text-slate-900 tabular-nums">
                      {detailBundle.asset.estimatedLifeYears}y /{' '}
                      {formatDate(detailBundle.asset.expiryDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Quantity / Cost</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {detailBundle.asset.quantity} ×{' '}
                      {formatCurrencyExact(detailBundle.asset.cost)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Net Book Value</div>
                    <div className="font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatCurrencyExact(
                        calculateAssetDepreciation(
                          detailBundle.asset.cost,
                          detailBundle.asset.salvageValue,
                          detailBundle.asset.useDate,
                          detailBundle.asset.estimatedLifeYears,
                          detailBundle.asset.depreciationMethod
                        ).currentBookValue
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Remarks</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.remarks ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Vendor</div>
                    <div className="font-medium text-slate-900">
                      {detailBundle.asset.vendor ?? '—'}
                    </div>
                  </div>
                </div>

                {/* Asset Bills / Invoices Section */}
                <div className="border-t border-slate-100 pt-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <Paperclip className="h-4 w-4 text-indigo-600" />
                        Asset Bills / Invoices ({detailBundle.bills.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Purchase bills and supporting invoices attached to this asset.
                      </p>
                    </div>
                    {(canUploadBills || canEditAsset || canAddAsset) && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingBill ? 'Uploading...' : 'Upload Bill (PDF / Image)'}
                        <input
                          type="file"
                          accept={BILL_ACCEPT_ATTR}
                          disabled={uploadingBill}
                          onChange={(e) => void handleUploadBillInDetail(e)}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>

                  {billError && (
                    <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {billError}
                    </div>
                  )}

                  {detailBundle.bills.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-center text-xs text-slate-500">
                      No bills uploaded for this asset yet.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {detailBundle.bills.map((bill) => {
                        const isPreviewing = previewBillId === bill.id;
                        return (
                          <div
                            key={bill.id}
                            className="rounded-lg border border-slate-200 bg-slate-50/50 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold text-slate-900">
                                    {bill.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {formatFileSize(bill.fileSize)} · Uploaded{' '}
                                    {formatDate(bill.createdAt)}
                                    {bill.uploadedByEmail
                                      ? ` by ${bill.uploadedByEmail}`
                                      : ''}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewBillId(isPreviewing ? null : bill.id)
                                  }
                                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  {isPreviewing ? 'Hide Bill' : 'View Bill'}
                                </button>
                                <a
                                  href={bill.dataUrl}
                                  download={bill.fileName}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  Download
                                </a>
                                {(canUploadBills || canEditAsset) && (
                                  <button
                                    type="button"
                                    disabled={deletingBillId === bill.id}
                                    onClick={() =>
                                      void handleDeleteBillInDetail(bill.id)
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    {deletingBillId === bill.id ? '...' : 'Delete'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {isPreviewing && (
                              <div className="mt-3 border-t border-slate-200 pt-3">
                                {bill.mimeType.startsWith('image/') ? (
                                  <img
                                    src={bill.dataUrl}
                                    alt={bill.fileName}
                                    className="max-h-[28rem] w-auto rounded-lg border border-slate-200 bg-white object-contain"
                                  />
                                ) : (
                                  <PdfPreviewFrame
                                    dataUrl={bill.dataUrl}
                                    title={bill.fileName}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <h4 className="mb-2 text-sm font-semibold text-slate-900">
                    Transfer History ({detailBundle.transfers.length})
                  </h4>
                  {detailBundle.transfers.length === 0 ? (
                    <p className="text-xs text-slate-500">No transfers recorded.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {detailBundle.transfers.map((t) => (
                        <div key={t.id} className="flex justify-between py-2">
                          <span>
                            {t.fromLocationName ?? 'Initial'} ({t.fromUser || '—'}) →{' '}
                            <strong>{t.toLocationName}</strong> ({t.toUser}) — {t.reason}
                          </span>
                          <span className="font-mono text-slate-400">
                            {formatDate(t.transferDate)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <h4 className="mb-2 text-sm font-semibold text-slate-900">
                    Maintenance Log ({detailBundle.maintenance.length})
                  </h4>
                  {detailBundle.maintenance.length === 0 ? (
                    <p className="text-xs text-slate-500">No maintenance records.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {detailBundle.maintenance.map((m) => (
                        <div key={m.id} className="flex justify-between py-2">
                          <span>
                            <strong className="capitalize">{m.maintenanceType}</strong>:{' '}
                            {m.title} ({formatStatusText(m.status)})
                          </span>
                          <span className="font-mono text-slate-600 tabular-nums">
                            {formatCurrencyExact(m.cost)} · {formatDate(m.scheduledDate)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {detailBundle.disposal && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-4 text-xs text-rose-900">
                    <div className="font-semibold">
                      Disposed ({detailBundle.disposal.disposalType.toUpperCase()}) on{' '}
                      {formatDate(detailBundle.disposal.disposalDate)}
                    </div>
                    <p className="mt-1">
                      Proceeds: {formatCurrencyExact(detailBundle.disposal.proceeds)} · Book
                      Value: {formatCurrencyExact(detailBundle.disposal.bookValueAtDisposal)} ·
                      Gain/Loss: {formatCurrencyExact(detailBundle.disposal.gainLoss)}
                    </p>
                    <p className="mt-1 text-rose-800">{detailBundle.disposal.reason}</p>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      <AssetClearDeleteModal
        request={clearDeleteReq}
        onClose={() => setClearDeleteReq(null)}
        onError={(msg) => setError(msg)}
        onCompleted={async () => {
          setSelectedIds([]);
          if (clearDeleteReq?.mode === 'clear_all') {
            setSearch('');
            setStatusFilter('all');
            setCategoryFilter('all');
            setDepartmentFilter('all');
            setLocationFilter('all');
            setFormOpen(false);
            setEditingId(null);
            setFormState(EMPTY_FORM);
            setPendingBill(null);
            setEditBills([]);
            resetInlineAdds();
          }
          await loadData();
        }}
      />

      {/* Bulk Excel Import Preview Modal */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                  <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
                  Bulk Asset Excel Import
                </h3>
                <p className="text-xs text-slate-500">
                  {bulkFileName
                    ? `File: ${bulkFileName} · `
                    : ''}
                  Missing Categories, Groups, Locations, Departments, and Vendors are created automatically.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadAssetSampleWorkbook}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-600" />
                  Download Sample
                </button>
                {canBulkImport && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                    <Upload className="h-3.5 w-3.5" />
                    Choose Another File
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => void handleBulkExcelUpload(e)}
                      className="sr-only"
                    />
                  </label>
                )}
                <button
                  type="button"
                  disabled={bulkImporting}
                  onClick={() => {
                    setBulkModalOpen(false);
                    setBulkRows([]);
                    setBulkError(null);
                    setBulkResult(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              {bulkError && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{bulkError}</span>
                </div>
              )}

              {bulkResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>
                      Imported {bulkResult.importedCount} asset
                      {bulkResult.importedCount === 1 ? '' : 's'} (
                      {bulkResult.skipped.length} skipped).
                    </span>
                  </div>
                  {bulkResult.skipped.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-emerald-800">
                      {bulkResult.skipped.slice(0, 20).map((s, i) => (
                        <li key={`${s.assetCode}-${i}`}>
                          {s.assetCode}: {s.reason}
                        </li>
                      ))}
                      {bulkResult.skipped.length > 20 && (
                        <li>
                          ...and {bulkResult.skipped.length - 20} more skipped rows.
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              {bulkRows.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="text-xs font-semibold text-slate-700">
                      Preview: {validBulkRows.length} valid / {bulkRows.length}{' '}
                      total rows
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Discard rows are highlighted in rose; invalid rows are highlighted in amber.
                    </div>
                  </div>
                  <div className="max-h-96 overflow-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                          <th className="px-3 py-2">Row</th>
                          <th className="px-3 py-2">Asset Code</th>
                          <th className="px-3 py-2">Description</th>
                          <th className="px-3 py-2">Category / Dept / Location</th>
                          <th className="px-3 py-2">Purchase Date</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2 text-right">Cost</th>
                          <th className="px-3 py-2">Validation</th>
                          <th className="px-3 py-2 text-right">Remove</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkRows.map((row) => (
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
                            <td className="px-3 py-2 font-mono text-slate-500">
                              #{row.rowNum}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                              {row.assetCode || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-800">
                              {row.description || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {row.category || '—'} · {row.department || '—'} ·{' '}
                              {row.location || '—'}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                              {formatDate(row.purchaseDate)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {row.quantity}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatCurrencyExact(row.cost)}
                            </td>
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
                                title={`Remove row #${row.rowNum}`}
                                onClick={() =>
                                  setBulkRows((prev) =>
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
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                disabled={bulkImporting}
                onClick={() => {
                  setBulkModalOpen(false);
                  setBulkRows([]);
                  setBulkError(null);
                  setBulkResult(null);
                }}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Close
              </button>
              {bulkRows.length > 0 && (
                <button
                  type="button"
                  disabled={bulkImporting || validBulkRows.length === 0}
                  onClick={() => void handleConfirmBulkImport()}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {bulkImporting
                    ? bulkProgress ?? 'Importing...'
                    : `Import ${validBulkRows.length} Valid Assets`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
