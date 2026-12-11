import type { UserPermissions, UserRole } from './types.ts';

export type PermissionKey = keyof UserPermissions;

export const ADMIN_PERMISSIONS: UserPermissions = {
  canAddAsset: true,
  canEditAsset: true,
  canBulkImport: true,
  canUploadBills: true,
  canManageTransfers: true,
  canManageMaintenance: true,
  canManageDisposals: true,
  canExportData: true,
  canDeleteAsset: true,
};

export const MANAGER_DEFAULT_PERMISSIONS: UserPermissions = {
  canAddAsset: true,
  canEditAsset: true,
  canBulkImport: true,
  canUploadBills: true,
  canManageTransfers: true,
  canManageMaintenance: true,
  canManageDisposals: true,
  canExportData: true,
  canDeleteAsset: false,
};

export const VIEWER_DEFAULT_PERMISSIONS: UserPermissions = {
  canAddAsset: false,
  canEditAsset: false,
  canBulkImport: false,
  canUploadBills: false,
  canManageTransfers: false,
  canManageMaintenance: false,
  canManageDisposals: false,
  canExportData: true,
  canDeleteAsset: false,
};

export function getDefaultPermissionsForRole(role: UserRole): UserPermissions {
  if (role === 'admin') return { ...ADMIN_PERMISSIONS };
  if (role === 'manager') return { ...MANAGER_DEFAULT_PERMISSIONS };
  return { ...VIEWER_DEFAULT_PERMISSIONS };
}

/**
 * Resolves effective user permissions.
 * - Admins always have full permissions including asset deletion.
 * - Non-admin users can NEVER delete assets (canDeleteAsset is strictly false).
 */
export function resolveUserPermissions(
  role: UserRole,
  stored?: Partial<UserPermissions> | null
): UserPermissions {
  if (role === 'admin') {
    return { ...ADMIN_PERMISSIONS };
  }
  const base = getDefaultPermissionsForRole(role);
  if (!stored || typeof stored !== 'object') {
    return base;
  }
  return {
    canAddAsset:
      typeof stored.canAddAsset === 'boolean' ? stored.canAddAsset : base.canAddAsset,
    canEditAsset:
      typeof stored.canEditAsset === 'boolean' ? stored.canEditAsset : base.canEditAsset,
    canBulkImport:
      typeof stored.canBulkImport === 'boolean' ? stored.canBulkImport : base.canBulkImport,
    canUploadBills:
      typeof stored.canUploadBills === 'boolean' ? stored.canUploadBills : base.canUploadBills,
    canManageTransfers:
      typeof stored.canManageTransfers === 'boolean'
        ? stored.canManageTransfers
        : base.canManageTransfers,
    canManageMaintenance:
      typeof stored.canManageMaintenance === 'boolean'
        ? stored.canManageMaintenance
        : base.canManageMaintenance,
    canManageDisposals:
      typeof stored.canManageDisposals === 'boolean'
        ? stored.canManageDisposals
        : base.canManageDisposals,
    canExportData:
      typeof stored.canExportData === 'boolean' ? stored.canExportData : base.canExportData,
    canDeleteAsset: false,
  };
}

export const PERMISSION_DEFINITIONS: Array<{
  key: PermissionKey;
  label: string;
  description: string;
  adminOnly?: boolean;
}> = [
  {
    key: 'canAddAsset',
    label: 'Add Assets',
    description: 'Create new asset records and add dropdown options.',
  },
  {
    key: 'canEditAsset',
    label: 'Edit Assets',
    description: 'Update asset details and metadata.',
  },
  {
    key: 'canBulkImport',
    label: 'Bulk Excel Import',
    description: 'Upload spreadsheets to import assets in bulk.',
  },
  {
    key: 'canUploadBills',
    label: 'Upload & Manage Bills',
    description: 'Attach or remove purchase bills/invoices on assets.',
  },
  {
    key: 'canManageTransfers',
    label: 'Transfers & Allocations',
    description: 'Record asset location, department, and user transfers.',
  },
  {
    key: 'canManageMaintenance',
    label: 'Maintenance',
    description: 'Schedule maintenance and update work orders.',
  },
  {
    key: 'canManageDisposals',
    label: 'Disposals & Retirement',
    description: 'Process asset disposal or retirement entries.',
  },
  {
    key: 'canExportData',
    label: 'Export Workbooks',
    description: 'Export Excel workbooks from the import/export workspace.',
  },
  {
    key: 'canDeleteAsset',
    label: 'Delete Assets',
    description: 'Permanently delete or clear assets (Admin only).',
    adminOnly: true,
  },
];
