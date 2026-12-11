import type { DepreciationMethod } from './depreciation.ts';

export type UserRole = 'admin' | 'manager' | 'viewer';
export type AssetStatus = 'active' | 'in_maintenance' | 'disposed' | 'retired';
export type MaintenanceType = 'preventive' | 'breakdown';
export type MaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type DisposalType = 'sold' | 'scrapped' | 'retired' | 'donated' | 'discarded';

export interface UserPermissions {
  canAddAsset: boolean;
  canEditAsset: boolean;
  canBulkImport: boolean;
  canUploadBills: boolean;
  canManageTransfers: boolean;
  canManageMaintenance: boolean;
  canManageDisposals: boolean;
  canExportData: boolean;
  canDeleteAsset: boolean;
}

export interface UserProfile {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  department: string | null;
  isActive: boolean;
  permissions: UserPermissions;
  createdAt: string;
  updatedAt: string;
}

export interface LookupItem {
  id: number;
  code: string;
  name: string;
  address?: string | null;
  defaultLifeYears?: number;
  categoryId?: number | null;
  inUse?: boolean;
}

export interface LookupsBundle {
  departments: LookupItem[];
  locations: LookupItem[];
  categories: LookupItem[];
  groups: LookupItem[];
  vendors: LookupItem[];
  assetUsers: LookupItem[];
  assetCodes: LookupItem[];
}

export interface AssetDTO {
  id: number;
  assetCode: string;
  description: string;
  categoryId: number;
  categoryName: string;
  categoryCode: string;
  groupId: number | null;
  groupName: string | null;
  locationId: number;
  locationName: string;
  locationCode: string;
  departmentId: number;
  departmentName: string;
  departmentCode: string;
  assetUser: string;
  movement: string | null;
  purchaseDate: string;
  discardFlag: boolean;
  cost: number;
  useDate: string;
  estimatedLifeYears: number;
  expiryDate: string | null;
  quantity: number;
  remarks: string | null;
  salvageValue: number;
  depreciationMethod: DepreciationMethod;
  status: AssetStatus;
  serialNumber: string | null;
  vendor: string | null;
  notes: string | null;
  billCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssetBillDTO {
  id: number;
  assetId: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
  uploadedByEmail: string | null;
  createdAt: string;
}

export interface AssetTransferDTO {
  id: number;
  assetId: number;
  assetCode: string;
  assetDescription: string;
  fromLocationId: number | null;
  fromLocationName: string | null;
  toLocationId: number;
  toLocationName: string;
  fromDepartmentId: number | null;
  fromDepartmentName: string | null;
  toDepartmentId: number;
  toDepartmentName: string;
  fromUser: string | null;
  toUser: string;
  transferDate: string;
  reason: string;
  approvedByEmail: string | null;
  createdAt: string;
}

export interface MaintenanceRecordDTO {
  id: number;
  assetId: number;
  assetCode: string;
  assetDescription: string;
  maintenanceType: MaintenanceType;
  title: string;
  description: string | null;
  scheduledDate: string;
  completedDate: string | null;
  nextDueDate: string | null;
  cost: number;
  vendor: string | null;
  status: MaintenanceStatus;
  performedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetDisposalDTO {
  id: number;
  assetId: number;
  assetCode: string;
  assetDescription: string;
  originalCost: number;
  disposalType: DisposalType;
  disposalDate: string;
  proceeds: number;
  bookValueAtDisposal: number;
  gainLoss: number;
  reason: string;
  approvedByEmail: string | null;
  createdAt: string;
}

export interface AuditLogDTO {
  id: number;
  entityType: string;
  entityId: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  summary: string;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  changedByUid: string | null;
  changedByEmail: string | null;
  createdAt: string;
}

export type VerificationStatus = 'verified' | 'location_mismatch';
export type AssetCondition = 'good' | 'fair' | 'damaged' | 'missing_label';
export type ScanSource = 'camera' | 'scanner' | 'manual';

export interface AssetVerificationDTO {
  id: number;
  assetId: number;
  assetCode: string;
  assetDescription: string;
  expectedLocationId: number;
  expectedLocationName: string;
  expectedDepartmentId: number;
  expectedDepartmentName: string;
  verifiedLocationId: number;
  verifiedLocationName: string;
  verifiedDepartmentId: number | null;
  verifiedDepartmentName: string | null;
  status: VerificationStatus;
  condition: AssetCondition;
  scannedVia: ScanSource;
  locationUpdated: boolean;
  notes: string | null;
  verifiedByEmail: string | null;
  verifiedAt: string;
}

export interface DashboardResponse {
  assets: AssetDTO[];
  maintenanceAlerts: MaintenanceRecordDTO[];
  recentAuditLogs: AuditLogDTO[];
}

export interface BackupCounts {
  assets: number;
  assetBills: number;
  assetTransfers: number;
  maintenanceRecords: number;
  assetDisposals: number;
  departments: number;
  locations: number;
  assetCategories: number;
  assetGroups: number;
  vendors: number;
  assetUsers: number;
  assetCodes: number;
  users: number;
  auditLogs: number;
}

export interface BackupSummaryDTO {
  counts: BackupCounts;
  totalRecords: number;
  lastBackupAt: string | null;
  lastBackupBy: string | null;
  lastRestoreAt: string | null;
  lastRestoreBy: string | null;
}

export interface SoftwareBackupFile {
  format: 'assetflow-backup';
  version: 1;
  exportedAt: string;
  exportedBy: string | null;
  checksum: string;
  counts: BackupCounts;
  data: {
    departments: Array<Record<string, unknown>>;
    locations: Array<Record<string, unknown>>;
    assetCategories: Array<Record<string, unknown>>;
    assetGroups: Array<Record<string, unknown>>;
    vendors: Array<Record<string, unknown>>;
    assetUsers: Array<Record<string, unknown>>;
    assetCodes: Array<Record<string, unknown>>;
    assets: Array<Record<string, unknown>>;
    assetBills: Array<Record<string, unknown>>;
    assetTransfers: Array<Record<string, unknown>>;
    maintenanceRecords: Array<Record<string, unknown>>;
    assetDisposals: Array<Record<string, unknown>>;
    users: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
  };
}

export interface BackupRestoreResultDTO {
  restoredAt: string;
  restoredUsers: boolean;
  counts: BackupCounts;
}

