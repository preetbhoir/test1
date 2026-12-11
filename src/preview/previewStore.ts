import crypto from 'crypto';
import { compare, hash } from 'bcryptjs';
import {
  calculateAssetDepreciation,
  calculateExpiryDate,
  type DepreciationMethod,
} from '../shared/depreciation.ts';
import {
  ADMIN_PERMISSIONS,
  resolveUserPermissions,
} from '../shared/permissions.ts';
import type {
  AssetBillDTO,
  AssetDisposalDTO,
  AssetDTO,
  AssetStatus,
  AssetTransferDTO,
  AssetVerificationDTO,
  AuditLogDTO,
  BackupCounts,
  BackupRestoreResultDTO,
  BackupSummaryDTO,
  DashboardResponse,
  DisposalType,
  LookupItem,
  LookupsBundle,
  MaintenanceRecordDTO,
  MaintenanceStatus,
  MaintenanceType,
  SoftwareBackupFile,
  UserPermissions,
  UserProfile,
  UserRole,
  VerificationStatus,
} from '../shared/types.ts';
import type {
  ActorContext,
  AssetVerificationWriteInput,
  AssetWriteInput,
  BulkImportRow,
} from '../db/repository.ts';
import {
  getEnvPreviewAdminUsername,
  hasEnvPreviewAdminPassword,
  verifyEnvPreviewAdminCredentials,
} from './previewMode.ts';

export interface PreviewUserRecord {
  id: number;
  uid: string;
  username: string | null;
  passwordHash: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  department: string | null;
  isActive: boolean;
  permissions: UserPermissions;
  isPrimaryPreviewAdmin?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface InternalAsset {
  id: number;
  assetCode: string;
  description: string;
  categoryId: number;
  groupId: number | null;
  locationId: number;
  departmentId: number;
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
  createdAt: string;
  updatedAt: string;
}

interface InternalTransfer {
  id: number;
  assetId: number;
  fromLocationId: number | null;
  toLocationId: number;
  fromDepartmentId: number | null;
  toDepartmentId: number;
  fromUser: string | null;
  toUser: string;
  transferDate: string;
  reason: string;
  approvedByEmail: string | null;
  createdAt: string;
}

interface InternalMaintenance {
  id: number;
  assetId: number;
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

interface InternalDisposal {
  id: number;
  assetId: number;
  disposalType: DisposalType;
  disposalDate: string;
  proceeds: number;
  bookValueAtDisposal: number;
  gainLoss: number;
  reason: string;
  approvedByEmail: string | null;
  createdAt: string;
}

interface PreviewState {
  nextId: number;
  claimedAdmin: boolean;
  users: PreviewUserRecord[];
  departments: LookupItem[];
  locations: LookupItem[];
  categories: LookupItem[];
  groups: LookupItem[];
  vendors: LookupItem[];
  assetUsers: LookupItem[];
  assetCodes: LookupItem[];
  assets: InternalAsset[];
  bills: AssetBillDTO[];
  transfers: InternalTransfer[];
  maintenance: InternalMaintenance[];
  disposals: InternalDisposal[];
  auditLogs: AuditLogDTO[];
  lastBackupAt: string | null;
  lastBackupBy: string | null;
  lastRestoreAt: string | null;
  lastRestoreBy: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeCode(name: string, prefix: string, used: Set<string>): string {
  const slug =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 14) || prefix;
  let candidate = slug;
  let counter = 1;
  while (used.has(candidate.toUpperCase())) {
    counter += 1;
    candidate = `${slug.slice(0, 11)}-${counter}`;
  }
  used.add(candidate.toUpperCase());
  return candidate;
}

function createInitialState(): PreviewState {
  const created = nowIso();
  const primaryUsername = hasEnvPreviewAdminPassword()
    ? getEnvPreviewAdminUsername()
    : null;

  const primaryAdmin: PreviewUserRecord = {
    id: 1,
    uid: 'preview:admin',
    username: primaryUsername,
    passwordHash: null,
    email: 'admin@preview.assetflow.local',
    fullName: 'Preview Administrator',
    role: 'admin',
    department: 'IT & Asset Governance',
    isActive: true,
    permissions: { ...ADMIN_PERMISSIONS },
    isPrimaryPreviewAdmin: true,
    createdAt: created,
    updatedAt: created,
  };

  return {
    nextId: 100,
    claimedAdmin: false,
    users: [primaryAdmin],
    departments: [
      { id: 1, code: 'IT', name: 'Information Technology' },
      { id: 2, code: 'FIN', name: 'Finance & Accounting' },
      { id: 3, code: 'OPS', name: 'Plant Operations' },
      { id: 4, code: 'ADM', name: 'Administration' },
    ],
    locations: [
      { id: 1, code: 'HQ-FL2', name: 'Head Office — Floor 2', address: 'Main Corporate Campus' },
      { id: 2, code: 'DC-01', name: 'Primary Server Room', address: 'Head Office Wing B' },
      { id: 3, code: 'WH-01', name: 'Central Warehouse', address: 'Industrial Estate Plot 14' },
    ],
    categories: [
      { id: 1, code: 'COMP', name: 'Computers & Servers', defaultLifeYears: 5 },
      { id: 2, code: 'MACH', name: 'Plant & Machinery', defaultLifeYears: 10 },
      { id: 3, code: 'FURN', name: 'Office Furniture', defaultLifeYears: 8 },
      { id: 4, code: 'NET', name: 'Networking Equipment', defaultLifeYears: 6 },
    ],
    groups: [
      { id: 1, code: 'LAPTOP', name: 'Workstation Laptops', categoryId: 1 },
      { id: 2, code: 'RACK', name: 'Rack Servers', categoryId: 1 },
      { id: 3, code: 'HVAC', name: 'Precision Cooling', categoryId: 2 },
      { id: 4, code: 'DESK', name: 'Modular Workstations', categoryId: 3 },
    ],
    vendors: [
      { id: 1, code: 'DELL', name: 'Dell Enterprise Systems' },
      { id: 2, code: 'CISCO', name: 'Cisco India' },
      { id: 3, code: 'GODREJ', name: 'Godrej Interio' },
    ],
    assetUsers: [
      { id: 1, code: 'USR-01', name: 'Aarav Kulkarni' },
      { id: 2, code: 'USR-02', name: 'Meera Deshmukh' },
      { id: 3, code: 'USR-03', name: 'Rohan Nair' },
    ],
    assetCodes: [
      { id: 1, code: 'AF-IT-001', name: 'AF-IT-001' },
      { id: 2, code: 'AF-IT-002', name: 'AF-IT-002' },
      { id: 3, code: 'AF-OPS-003', name: 'AF-OPS-003' },
      { id: 4, code: 'AF-ADM-004', name: 'AF-ADM-004' },
    ],
    assets: [
      {
        id: 1,
        assetCode: 'AF-IT-001',
        description: 'Dell PowerEdge R750 Application Server',
        categoryId: 1,
        groupId: 2,
        locationId: 2,
        departmentId: 1,
        assetUser: 'Aarav Kulkarni',
        movement: 'Commissioned in Rack B2',
        purchaseDate: '2024-03-15',
        discardFlag: false,
        cost: 485000,
        useDate: '2024-04-01',
        estimatedLifeYears: 5,
        expiryDate: calculateExpiryDate('2024-04-01', 5),
        quantity: 1,
        remarks: 'Primary ERP host (Preview sample record)',
        salvageValue: 35000,
        depreciationMethod: 'straight_line',
        status: 'active',
        serialNumber: 'DPR750-2024-8841',
        vendor: 'Dell Enterprise Systems',
        notes: '3-year ProSupport warranty active.',
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 2,
        assetCode: 'AF-IT-002',
        description: 'Latitude 5540 Finance Workstation Bundle',
        categoryId: 1,
        groupId: 1,
        locationId: 1,
        departmentId: 2,
        assetUser: 'Meera Deshmukh',
        movement: 'Allocated to Finance Desk 4',
        purchaseDate: '2025-01-20',
        discardFlag: false,
        cost: 112000,
        useDate: '2025-02-01',
        estimatedLifeYears: 4,
        expiryDate: calculateExpiryDate('2025-02-01', 4),
        quantity: 1,
        remarks: 'Preview demo sample laptop',
        salvageValue: 10000,
        depreciationMethod: 'straight_line',
        status: 'active',
        serialNumber: 'LAT5540-2025-1029',
        vendor: 'Dell Enterprise Systems',
        notes: null,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 3,
        assetCode: 'AF-OPS-003',
        description: 'Industrial Precision Cooling Chiller Unit',
        categoryId: 2,
        groupId: 3,
        locationId: 2,
        departmentId: 3,
        assetUser: 'Rohan Nair',
        movement: 'Installed in Primary Server Room',
        purchaseDate: '2023-06-10',
        discardFlag: false,
        cost: 640000,
        useDate: '2023-07-01',
        estimatedLifeYears: 10,
        expiryDate: calculateExpiryDate('2023-07-01', 10),
        quantity: 1,
        remarks: 'Quarterly preventive inspection scheduled',
        salvageValue: 40000,
        depreciationMethod: 'declining_balance',
        status: 'in_maintenance',
        serialNumber: 'COOL-IND-9914',
        vendor: 'Cisco India',
        notes: 'Filter replacement scheduled.',
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 4,
        assetCode: 'AF-ADM-004',
        description: 'Executive Conference Table & Ergonomic Seating Set',
        categoryId: 3,
        groupId: 4,
        locationId: 1,
        departmentId: 4,
        assetUser: 'Meera Deshmukh',
        movement: 'Boardroom North',
        purchaseDate: '2022-09-05',
        discardFlag: false,
        cost: 185000,
        useDate: '2022-09-15',
        estimatedLifeYears: 8,
        expiryDate: calculateExpiryDate('2022-09-15', 8),
        quantity: 1,
        remarks: 'Preview sample furniture asset',
        salvageValue: 15000,
        depreciationMethod: 'straight_line',
        status: 'active',
        serialNumber: 'GDJ-CONF-2209',
        vendor: 'Godrej Interio',
        notes: null,
        createdAt: created,
        updatedAt: created,
      },
    ],
    bills: [],
    transfers: [
      {
        id: 1,
        assetId: 2,
        fromLocationId: 3,
        toLocationId: 1,
        fromDepartmentId: 1,
        toDepartmentId: 2,
        fromUser: 'Aarav Kulkarni',
        toUser: 'Meera Deshmukh',
        transferDate: '2025-02-05',
        reason: 'Issued to Finance team after initial IT imaging.',
        approvedByEmail: 'admin@preview.assetflow.local',
        createdAt: created,
      },
    ],
    maintenance: [
      {
        id: 1,
        assetId: 3,
        maintenanceType: 'preventive',
        title: 'Quarterly Condenser & Filter Service',
        description: 'Routine coolant pressure check and HEPA filter swap.',
        scheduledDate: '2026-12-10',
        completedDate: null,
        nextDueDate: '2027-03-10',
        cost: 14500,
        vendor: 'Precision Cooling Care',
        status: 'scheduled',
        performedBy: 'Rohan Nair',
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 2,
        assetId: 1,
        maintenanceType: 'preventive',
        title: 'Firmware & RAID Controller Health Audit',
        description: 'Verified redundant PSU failover and BIOS patches.',
        scheduledDate: '2026-10-15',
        completedDate: '2026-10-15',
        nextDueDate: '2027-04-15',
        cost: 0,
        vendor: 'Dell Enterprise Systems',
        status: 'completed',
        performedBy: 'Aarav Kulkarni',
        createdAt: created,
        updatedAt: created,
      },
    ],
    disposals: [],
    auditLogs: [
      {
        id: 1,
        entityType: 'system',
        entityId: 'preview-demo',
        action: 'INSERT',
        summary: 'Initialized isolated Preview Demo workspace (no production database connected).',
        oldData: null,
        newData: { mode: 'preview', sampleAssets: 4 },
        changedByUid: 'preview:system',
        changedByEmail: 'system@preview.assetflow.local',
        createdAt: created,
      },
    ],
    lastBackupAt: null,
    lastBackupBy: null,
    lastRestoreAt: null,
    lastRestoreBy: null,
  };
}

declare global {
  var _assetflowPreviewState: PreviewState | undefined;
}

function getState(): PreviewState {
  if (!global._assetflowPreviewState) {
    global._assetflowPreviewState = createInitialState();
  }
  return global._assetflowPreviewState;
}

function nextId(): number {
  const state = getState();
  state.nextId += 1;
  return state.nextId;
}

function addAudit(
  entityType: string,
  entityId: string,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
  summary: string,
  actor: ActorContext,
  oldData: Record<string, unknown> | null = null,
  newData: Record<string, unknown> | null = null
): void {
  const state = getState();
  state.auditLogs.unshift({
    id: nextId(),
    entityType,
    entityId,
    action,
    summary,
    oldData,
    newData,
    changedByUid: actor.uid,
    changedByEmail: actor.email,
    createdAt: nowIso(),
  });
}

function toUserProfile(u: PreviewUserRecord): UserProfile {
  return {
    id: u.id,
    uid: u.uid,
    username: u.username,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    department: u.department,
    isActive: u.isActive,
    permissions: resolveUserPermissions(u.role, u.permissions),
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function mapAsset(a: InternalAsset): AssetDTO {
  const state = getState();
  const cat = state.categories.find((c) => c.id === a.categoryId);
  const grp = a.groupId ? state.groups.find((g) => g.id === a.groupId) : null;
  const loc = state.locations.find((l) => l.id === a.locationId);
  const dept = state.departments.find((d) => d.id === a.departmentId);
  const billCount = state.bills.filter((b) => b.assetId === a.id).length;

  return {
    id: a.id,
    assetCode: a.assetCode,
    description: a.description,
    categoryId: a.categoryId,
    categoryName: cat?.name ?? 'Uncategorized',
    categoryCode: cat?.code ?? 'GEN',
    groupId: a.groupId,
    groupName: grp?.name ?? null,
    locationId: a.locationId,
    locationName: loc?.name ?? 'Unassigned',
    locationCode: loc?.code ?? 'LOC',
    departmentId: a.departmentId,
    departmentName: dept?.name ?? 'General',
    departmentCode: dept?.code ?? 'DEPT',
    assetUser: a.assetUser,
    movement: a.movement,
    purchaseDate: a.purchaseDate,
    discardFlag: a.discardFlag,
    cost: a.cost,
    useDate: a.useDate,
    estimatedLifeYears: a.estimatedLifeYears,
    expiryDate: a.expiryDate,
    quantity: a.quantity,
    remarks: a.remarks,
    salvageValue: a.salvageValue,
    depreciationMethod: a.depreciationMethod,
    status: a.status,
    serialNumber: a.serialNumber,
    vendor: a.vendor,
    notes: a.notes,
    billCount,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

// ---------- Preview Auth Helpers ----------

export function isPreviewAdminConfigured(): boolean {
  if (hasEnvPreviewAdminPassword()) {
    return true;
  }
  const state = getState();
  const primary = state.users.find((u) => u.isPrimaryPreviewAdmin);
  return Boolean(state.claimedAdmin && primary?.username && primary?.passwordHash);
}

export function getPreviewAdminUsernameHint(): string {
  if (hasEnvPreviewAdminPassword()) {
    return getEnvPreviewAdminUsername();
  }
  const state = getState();
  const primary = state.users.find((u) => u.isPrimaryPreviewAdmin);
  return primary?.username || getEnvPreviewAdminUsername();
}

export async function claimPreviewAdminAccount(input: {
  username: string;
  password: string;
  fullName?: string;
}): Promise<PreviewUserRecord> {
  if (hasEnvPreviewAdminPassword()) {
    throw new Error(
      'Preview administrator login is already configured via environment secrets.'
    );
  }

  const state = getState();
  if (state.claimedAdmin) {
    throw new Error('Preview administrator login has already been configured.');
  }

  const normalizedUsername = input.username.trim().toLowerCase();
  const existingConflict = state.users.find(
    (u) => !u.isPrimaryPreviewAdmin && u.username?.toLowerCase() === normalizedUsername
  );
  if (existingConflict) {
    throw new Error('That username is already in use.');
  }

  const passwordHash = await hash(input.password, 12);

  // Re-check after async hash to ensure one-time atomic claim
  if (state.claimedAdmin || hasEnvPreviewAdminPassword()) {
    throw new Error('Preview administrator login has already been configured.');
  }

  const primary = state.users.find((u) => u.isPrimaryPreviewAdmin);
  if (!primary) {
    throw new Error('Preview administrator record is unavailable.');
  }

  primary.username = normalizedUsername;
  primary.passwordHash = passwordHash;
  if (input.fullName?.trim()) {
    primary.fullName = input.fullName.trim();
  }
  primary.updatedAt = nowIso();
  state.claimedAdmin = true;

  addAudit(
    'users',
    String(primary.id),
    'UPDATE',
    `Preview administrator account (${primary.username}) claimed for preview testing.`,
    { uid: primary.uid, email: primary.email },
    null,
    { username: primary.username, role: primary.role, mode: 'preview' }
  );

  return primary;
}

export async function authenticatePreviewUser(
  username: string,
  password: string
): Promise<PreviewUserRecord | null> {
  const state = getState();
  const normalizedUsername = username.trim().toLowerCase();

  // Environment-configured preview admin password always overrides claimed fallback
  if (hasEnvPreviewAdminPassword()) {
    const primary = state.users.find((u) => u.isPrimaryPreviewAdmin);
    const envUsername = getEnvPreviewAdminUsername();
    if (primary && normalizedUsername === envUsername) {
      if (verifyEnvPreviewAdminCredentials(normalizedUsername, password)) {
        primary.username = envUsername;
        return primary.isActive ? primary : null;
      }
      return null;
    }
  }

  const matched = state.users.find(
    (u) => u.username && u.username.toLowerCase() === normalizedUsername
  );

  if (!matched || !matched.isActive || !matched.passwordHash) {
    return null;
  }

  const ok = await compare(password, matched.passwordHash);
  return ok ? matched : null;
}

export function findPreviewUserById(userId: number): PreviewUserRecord | null {
  const state = getState();
  const user = state.users.find((u) => u.id === userId);
  if (!user || !user.isActive) return null;
  if (user.isPrimaryPreviewAdmin && hasEnvPreviewAdminPassword()) {
    user.username = getEnvPreviewAdminUsername();
  }
  return user;
}

interface PreviewTokenEntry {
  userId: number;
  expiresAt: number;
}

const PREVIEW_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_PREVIEW_TOKENS = 200;

declare global {
  var _assetflowPreviewTokens: Map<string, PreviewTokenEntry> | undefined;
}

function getPreviewTokenStore(): Map<string, PreviewTokenEntry> {
  if (!global._assetflowPreviewTokens) {
    global._assetflowPreviewTokens = new Map<string, PreviewTokenEntry>();
  }
  return global._assetflowPreviewTokens;
}

function hashPreviewToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function pruneExpiredPreviewTokens(store: Map<string, PreviewTokenEntry>): void {
  const now = Date.now();
  for (const [tokenHash, entry] of store.entries()) {
    if (entry.expiresAt <= now) {
      store.delete(tokenHash);
    }
  }
}

export function issuePreviewSessionToken(userId: number): string {
  const store = getPreviewTokenStore();
  pruneExpiredPreviewTokens(store);

  if (store.size >= MAX_PREVIEW_TOKENS) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) {
      store.delete(oldestKey);
    }
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  store.set(hashPreviewToken(rawToken), {
    userId,
    expiresAt: Date.now() + PREVIEW_TOKEN_TTL_MS,
  });

  return rawToken;
}

export function resolvePreviewUserByToken(
  rawToken: string
): PreviewUserRecord | null {
  const trimmed = rawToken.trim();
  if (!/^[a-f0-9]{64}$/i.test(trimmed)) {
    return null;
  }

  const store = getPreviewTokenStore();
  const tokenHash = hashPreviewToken(trimmed);
  const entry = store.get(tokenHash);
  if (!entry) {
    return null;
  }

  if (entry.expiresAt <= Date.now()) {
    store.delete(tokenHash);
    return null;
  }

  const user = findPreviewUserById(entry.userId);
  if (!user) {
    store.delete(tokenHash);
    return null;
  }

  return user;
}

export function revokePreviewSessionToken(rawToken: string): void {
  const trimmed = rawToken.trim();
  if (!trimmed) return;
  const store = getPreviewTokenStore();
  store.delete(hashPreviewToken(trimmed));
}

export function revokeAllPreviewTokensForUser(userId: number): void {
  const store = getPreviewTokenStore();
  for (const [tokenHash, entry] of store.entries()) {
    if (entry.userId === userId) {
      store.delete(tokenHash);
    }
  }
}

export function recordPreviewAuthEvent(
  user: { id: number; uid: string; email: string },
  action: 'LOGIN' | 'LOGOUT',
  summary: string
): void {
  const state = getState();
  state.auditLogs.unshift({
    id: nextId(),
    entityType: 'user',
    entityId: String(user.id),
    action: action === 'LOGIN' ? 'INSERT' : 'UPDATE',
    summary: `[Preview] ${summary}`,
    oldData: null,
    newData: { event: action, mode: 'preview' },
    changedByUid: user.uid,
    changedByEmail: user.email,
    createdAt: nowIso(),
  });
}

// ---------- Repository Methods (Preview In-Memory) ----------

export async function getPreviewLookups(): Promise<LookupsBundle> {
  const state = getState();
  const usedDeptIds = new Set(state.assets.map((a) => a.departmentId));
  const usedLocIds = new Set(state.assets.map((a) => a.locationId));
  const usedCatIds = new Set(state.assets.map((a) => a.categoryId));
  const usedGrpIds = new Set(state.assets.map((a) => a.groupId).filter(Boolean));
  const usedVendors = new Set(state.assets.map((a) => a.vendor).filter(Boolean));
  const usedUsers = new Set(state.assets.map((a) => a.assetUser).filter(Boolean));
  const usedCodes = new Set(state.assets.map((a) => a.assetCode));

  return {
    departments: state.departments.map((d) => ({ ...d, inUse: usedDeptIds.has(d.id) })),
    locations: state.locations.map((l) => ({ ...l, inUse: usedLocIds.has(l.id) })),
    categories: state.categories.map((c) => ({ ...c, inUse: usedCatIds.has(c.id) })),
    groups: state.groups.map((g) => ({ ...g, inUse: usedGrpIds.has(g.id) })),
    vendors: state.vendors.map((v) => ({ ...v, inUse: usedVendors.has(v.name) })),
    assetUsers: state.assetUsers.map((u) => ({ ...u, inUse: usedUsers.has(u.name) })),
    assetCodes: state.assetCodes.map((c) => ({ ...c, inUse: usedCodes.has(c.name) })),
  };
}

export async function createPreviewLookup(
  type:
    | 'departments'
    | 'locations'
    | 'categories'
    | 'groups'
    | 'vendors'
    | 'asset_users'
    | 'asset_codes',
  input: {
    code?: string;
    name: string;
    address?: string | null;
    defaultLifeYears?: number;
    categoryId?: number | null;
  },
  actor: ActorContext
): Promise<LookupItem> {
  const state = getState();
  const cleanName = input.name.trim();
  const mapList: Record<typeof type, LookupItem[]> = {
    departments: state.departments,
    locations: state.locations,
    categories: state.categories,
    groups: state.groups,
    vendors: state.vendors,
    asset_users: state.assetUsers,
    asset_codes: state.assetCodes,
  };
  const list = mapList[type];
  if (list.some((item) => item.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`An entry named "${cleanName}" already exists.`);
  }
  const usedCodes = new Set(list.map((i) => i.code.toUpperCase()));
  const code =
    input.code?.trim().toUpperCase() ||
    makeCode(cleanName, type.slice(0, 3).toUpperCase(), usedCodes);

  const created: LookupItem = {
    id: nextId(),
    code,
    name: cleanName,
    ...(type === 'locations' ? { address: input.address ?? null } : {}),
    ...(type === 'categories'
      ? { defaultLifeYears: input.defaultLifeYears ?? 5 }
      : {}),
    ...(type === 'groups' ? { categoryId: input.categoryId ?? null } : {}),
  };
  list.push(created);

  addAudit(
    type,
    String(created.id),
    'INSERT',
    `Added ${type} entry "${created.name}" (${created.code}).`,
    actor,
    null,
    created as unknown as Record<string, unknown>
  );

  return created;
}

export async function listPreviewAssets(): Promise<AssetDTO[]> {
  const state = getState();
  return [...state.assets]
    .sort((a, b) => b.id - a.id)
    .map(mapAsset);
}

export async function getPreviewAssetDetails(assetId: number) {
  const state = getState();
  const row = state.assets.find((a) => a.id === assetId);
  if (!row) return null;

  const asset = mapAsset(row);
  const transfers: AssetTransferDTO[] = state.transfers
    .filter((t) => t.assetId === assetId)
    .sort((a, b) => b.id - a.id)
    .map((t) => ({
      id: t.id,
      assetId: t.assetId,
      assetCode: asset.assetCode,
      assetDescription: asset.description,
      fromLocationId: t.fromLocationId,
      fromLocationName: t.fromLocationId
        ? state.locations.find((l) => l.id === t.fromLocationId)?.name ?? null
        : null,
      toLocationId: t.toLocationId,
      toLocationName:
        state.locations.find((l) => l.id === t.toLocationId)?.name ?? 'Unknown',
      fromDepartmentId: t.fromDepartmentId,
      fromDepartmentName: t.fromDepartmentId
        ? state.departments.find((d) => d.id === t.fromDepartmentId)?.name ?? null
        : null,
      toDepartmentId: t.toDepartmentId,
      toDepartmentName:
        state.departments.find((d) => d.id === t.toDepartmentId)?.name ?? 'Unknown',
      fromUser: t.fromUser,
      toUser: t.toUser,
      transferDate: t.transferDate,
      reason: t.reason,
      approvedByEmail: t.approvedByEmail,
      createdAt: t.createdAt,
    }));

  const maintenance: MaintenanceRecordDTO[] = state.maintenance
    .filter((m) => m.assetId === assetId)
    .sort((a, b) => b.id - a.id)
    .map((m) => ({
      id: m.id,
      assetId: m.assetId,
      assetCode: asset.assetCode,
      assetDescription: asset.description,
      maintenanceType: m.maintenanceType,
      title: m.title,
      description: m.description,
      scheduledDate: m.scheduledDate,
      completedDate: m.completedDate,
      nextDueDate: m.nextDueDate,
      cost: m.cost,
      vendor: m.vendor,
      status: m.status,
      performedBy: m.performedBy,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    }));

  const rawDisposal = state.disposals.find((d) => d.assetId === assetId) ?? null;
  const disposal: AssetDisposalDTO | null = rawDisposal
    ? {
        id: rawDisposal.id,
        assetId: rawDisposal.assetId,
        assetCode: asset.assetCode,
        assetDescription: asset.description,
        originalCost: asset.cost,
        disposalType: rawDisposal.disposalType,
        disposalDate: rawDisposal.disposalDate,
        proceeds: rawDisposal.proceeds,
        bookValueAtDisposal: rawDisposal.bookValueAtDisposal,
        gainLoss: rawDisposal.gainLoss,
        reason: rawDisposal.reason,
        approvedByEmail: rawDisposal.approvedByEmail,
        createdAt: rawDisposal.createdAt,
      }
    : null;

  const bills = state.bills
    .filter((b) => b.assetId === assetId)
    .sort((a, b) => b.id - a.id);

  return { asset, transfers, maintenance, disposal, bills };
}

export async function createPreviewAsset(
  input: AssetWriteInput,
  actor: ActorContext
): Promise<AssetDTO> {
  const state = getState();
  const normalizedCode = input.assetCode.trim().toUpperCase();
  if (state.assets.some((a) => a.assetCode.toUpperCase() === normalizedCode)) {
    throw new Error(`Asset code "${normalizedCode}" already exists.`);
  }

  const now = nowIso();
  const created: InternalAsset = {
    id: nextId(),
    assetCode: normalizedCode,
    description: input.description.trim(),
    categoryId: input.categoryId,
    groupId: input.groupId ?? null,
    locationId: input.locationId,
    departmentId: input.departmentId,
    assetUser: input.assetUser.trim(),
    movement: input.movement?.trim() || null,
    purchaseDate: input.purchaseDate,
    discardFlag: Boolean(input.discardFlag),
    cost: Number(input.cost) || 0,
    useDate: input.useDate,
    estimatedLifeYears: Number(input.estimatedLifeYears) || 0,
    expiryDate:
      input.expiryDate ??
      calculateExpiryDate(input.useDate, Number(input.estimatedLifeYears) || 0),
    quantity: Math.max(1, Number(input.quantity) || 1),
    remarks: input.remarks?.trim() || null,
    salvageValue: Number(input.salvageValue) || 0,
    depreciationMethod: input.depreciationMethod ?? 'straight_line',
    status: input.discardFlag ? 'disposed' : input.status ?? 'active',
    serialNumber: input.serialNumber?.trim() || null,
    vendor: input.vendor?.trim() || null,
    notes: input.notes?.trim() || null,
    createdAt: now,
    updatedAt: now,
  };

  state.assets.push(created);
  addAudit(
    'assets',
    created.assetCode,
    'INSERT',
    `Registered asset ${created.assetCode} (${created.description}).`,
    actor,
    null,
    created as unknown as Record<string, unknown>
  );

  return mapAsset(created);
}

export async function updatePreviewAsset(
  assetId: number,
  input: AssetWriteInput,
  actor: ActorContext
): Promise<AssetDTO | null> {
  const state = getState();
  const existing = state.assets.find((a) => a.id === assetId);
  if (!existing) return null;

  const normalizedCode = input.assetCode.trim().toUpperCase();
  if (
    state.assets.some(
      (a) => a.id !== assetId && a.assetCode.toUpperCase() === normalizedCode
    )
  ) {
    throw new Error(`Asset code "${normalizedCode}" already exists.`);
  }

  const oldSnapshot = { ...existing };
  existing.assetCode = normalizedCode;
  existing.description = input.description.trim();
  existing.categoryId = input.categoryId;
  existing.groupId = input.groupId ?? null;
  existing.locationId = input.locationId;
  existing.departmentId = input.departmentId;
  existing.assetUser = input.assetUser.trim();
  existing.movement = input.movement?.trim() || null;
  existing.purchaseDate = input.purchaseDate;
  existing.discardFlag = Boolean(input.discardFlag);
  existing.cost = Number(input.cost) || 0;
  existing.useDate = input.useDate;
  existing.estimatedLifeYears = Number(input.estimatedLifeYears) || 0;
  existing.expiryDate =
    input.expiryDate ??
    calculateExpiryDate(input.useDate, Number(input.estimatedLifeYears) || 0);
  existing.quantity = Math.max(1, Number(input.quantity) || 1);
  existing.remarks = input.remarks?.trim() || null;
  existing.salvageValue = Number(input.salvageValue) || 0;
  existing.depreciationMethod = input.depreciationMethod ?? 'straight_line';
  existing.status = input.discardFlag ? 'disposed' : input.status ?? existing.status;
  existing.serialNumber = input.serialNumber?.trim() || null;
  existing.vendor = input.vendor?.trim() || null;
  existing.notes = input.notes?.trim() || null;
  existing.updatedAt = nowIso();

  addAudit(
    'assets',
    existing.assetCode,
    'UPDATE',
    `Updated asset ${existing.assetCode} (${existing.description}).`,
    actor,
    oldSnapshot as unknown as Record<string, unknown>,
    existing as unknown as Record<string, unknown>
  );

  return mapAsset(existing);
}

export async function deletePreviewAsset(
  assetId: number,
  actor: ActorContext
): Promise<boolean> {
  const state = getState();
  const idx = state.assets.findIndex((a) => a.id === assetId);
  if (idx === -1) return false;

  const [removed] = state.assets.splice(idx, 1);
  state.bills = state.bills.filter((b) => b.assetId !== assetId);
  state.transfers = state.transfers.filter((t) => t.assetId !== assetId);
  state.maintenance = state.maintenance.filter((m) => m.assetId !== assetId);
  state.disposals = state.disposals.filter((d) => d.assetId !== assetId);

  addAudit(
    'assets',
    removed.assetCode,
    'DELETE',
    `Deleted asset ${removed.assetCode} (${removed.description}).`,
    actor,
    removed as unknown as Record<string, unknown>
  );

  return true;
}

export async function bulkDeletePreviewAssets(
  assetIds: number[],
  actor: ActorContext
): Promise<{ deletedCount: number; deletedCodes: string[] }> {
  const state = getState();
  const idSet = new Set(assetIds.filter((id) => Number.isInteger(id) && id > 0));
  const targets = state.assets.filter((a) => idSet.has(a.id));
  if (targets.length === 0) {
    return { deletedCount: 0, deletedCodes: [] };
  }

  const deletedCodes = targets.map((a) => a.assetCode);
  state.assets = state.assets.filter((a) => !idSet.has(a.id));
  state.bills = state.bills.filter((b) => !idSet.has(b.assetId));
  state.transfers = state.transfers.filter((t) => !idSet.has(t.assetId));
  state.maintenance = state.maintenance.filter((m) => !idSet.has(m.assetId));
  state.disposals = state.disposals.filter((d) => !idSet.has(d.assetId));

  addAudit(
    'assets',
    `BULK-DELETE-${targets.length}`,
    'DELETE',
    `Bulk deleted ${targets.length} assets.`,
    actor,
    { deletedIds: Array.from(idSet), deletedCodes }
  );

  return { deletedCount: targets.length, deletedCodes };
}

export async function clearAllPreviewAssets(
  actor: ActorContext
): Promise<{ deletedCount: number; clearedLookupsCount: number }> {
  const state = getState();
  const count = state.assets.length;
  const clearedLookupsCount =
    state.assetCodes.length +
    state.assetUsers.length +
    state.vendors.length +
    state.groups.length +
    state.categories.length +
    state.locations.length +
    state.departments.length;

  state.assets = [];
  state.bills = [];
  state.transfers = [];
  state.maintenance = [];
  state.disposals = [];
  state.assetCodes = [];
  state.assetUsers = [];
  state.vendors = [];
  state.groups = [];
  state.categories = [];
  state.locations = [];
  state.departments = [];

  if (count > 0 || clearedLookupsCount > 0) {
    addAudit(
      'assets',
      'CLEAR-ALL',
      'DELETE',
      `Cleared all ${count} assets and ${clearedLookupsCount} register lookup entries from preview workspace.`,
      actor,
      { deletedCount: count, clearedLookupsCount }
    );
  }

  return { deletedCount: count, clearedLookupsCount };
}

export async function bulkImportPreviewAssets(
  rows: BulkImportRow[],
  actor: ActorContext
) {
  const state = getState();
  const skipped: Array<{ row: number; assetCode: string; reason: string }> = [];
  let importedCount = 0;

  const ensureLookup = (
    list: LookupItem[],
    name: string,
    prefix: string,
    extra?: Partial<LookupItem>
  ): number => {
    const clean = name.trim();
    const found = list.find(
      (i) =>
        i.name.toLowerCase() === clean.toLowerCase() ||
        i.code.toLowerCase() === clean.toLowerCase()
    );
    if (found) return found.id;
    const used = new Set(list.map((i) => i.code.toUpperCase()));
    const created: LookupItem = {
      id: nextId(),
      code: makeCode(clean, prefix, used),
      name: clean,
      ...extra,
    };
    list.push(created);
    return created.id;
  };

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const code = row.assetCode.trim().toUpperCase();
    if (state.assets.some((a) => a.assetCode.toUpperCase() === code)) {
      skipped.push({ row: i + 1, assetCode: code, reason: 'Duplicate asset code' });
      continue;
    }

    const categoryId = ensureLookup(state.categories, row.category, 'CAT', {
      defaultLifeYears: Math.max(1, Math.round(row.estimatedLifeYears || 5)),
    });
    const groupId = row.group?.trim()
      ? ensureLookup(state.groups, row.group, 'GRP', { categoryId })
      : null;
    const locationId = ensureLookup(state.locations, row.location, 'LOC');
    const departmentId = ensureLookup(state.departments, row.department, 'DEP');

    const now = nowIso();
    state.assets.push({
      id: nextId(),
      assetCode: code,
      description: row.description.trim(),
      categoryId,
      groupId,
      locationId,
      departmentId,
      assetUser: row.assetUser.trim(),
      movement: row.movement?.trim() || null,
      purchaseDate: row.purchaseDate,
      discardFlag: Boolean(row.discardFlag),
      cost: Number(row.cost) || 0,
      useDate: row.useDate,
      estimatedLifeYears: Number(row.estimatedLifeYears) || 0,
      expiryDate:
        row.expiryDate ??
        calculateExpiryDate(row.useDate, Number(row.estimatedLifeYears) || 0),
      quantity: Math.max(1, Number(row.quantity) || 1),
      remarks: row.remarks?.trim() || null,
      salvageValue: Number(row.salvageValue) || 0,
      depreciationMethod: row.depreciationMethod ?? 'straight_line',
      status: row.discardFlag ? 'disposed' : 'active',
      serialNumber: row.serialNumber?.trim() || null,
      vendor: row.vendor?.trim() || null,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
    importedCount += 1;
  }

  if (importedCount > 0) {
    addAudit(
      'assets',
      `BULK-${importedCount}`,
      'INSERT',
      `Imported ${importedCount} assets via Excel upload (${skipped.length} skipped).`,
      actor,
      null,
      { importedCount, skippedCount: skipped.length }
    );
  }

  return { importedCount, skipped };
}

export async function createPreviewAssetBill(
  assetId: number,
  input: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    dataUrl: string;
  },
  actor: ActorContext
): Promise<AssetBillDTO | null> {
  const state = getState();
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return null;

  const bill: AssetBillDTO = {
    id: nextId(),
    assetId,
    fileName: input.fileName.trim(),
    mimeType: input.mimeType,
    fileSize: input.fileSize,
    dataUrl: input.dataUrl,
    uploadedByEmail: actor.email,
    createdAt: nowIso(),
  };

  state.bills.push(bill);
  addAudit(
    'asset_bills',
    String(bill.id),
    'INSERT',
    `Attached bill "${bill.fileName}" to asset ${asset.assetCode}.`,
    actor
  );

  return bill;
}

export async function deletePreviewAssetBill(
  assetId: number,
  billId: number,
  actor: ActorContext
): Promise<boolean> {
  const state = getState();
  const idx = state.bills.findIndex(
    (b) => b.id === billId && b.assetId === assetId
  );
  if (idx === -1) return false;

  const [removed] = state.bills.splice(idx, 1);
  addAudit(
    'asset_bills',
    String(removed.id),
    'DELETE',
    `Removed bill "${removed.fileName}".`,
    actor
  );
  return true;
}

export async function listPreviewTransfers(): Promise<AssetTransferDTO[]> {
  const state = getState();
  return [...state.transfers]
    .sort((a, b) => b.id - a.id)
    .map((t) => {
      const asset = state.assets.find((a) => a.id === t.assetId);
      return {
        id: t.id,
        assetId: t.assetId,
        assetCode: asset?.assetCode ?? `#${t.assetId}`,
        assetDescription: asset?.description ?? 'Removed asset',
        fromLocationId: t.fromLocationId,
        fromLocationName: t.fromLocationId
          ? state.locations.find((l) => l.id === t.fromLocationId)?.name ?? null
          : null,
        toLocationId: t.toLocationId,
        toLocationName:
          state.locations.find((l) => l.id === t.toLocationId)?.name ?? 'Unknown',
        fromDepartmentId: t.fromDepartmentId,
        fromDepartmentName: t.fromDepartmentId
          ? state.departments.find((d) => d.id === t.fromDepartmentId)?.name ?? null
          : null,
        toDepartmentId: t.toDepartmentId,
        toDepartmentName:
          state.departments.find((d) => d.id === t.toDepartmentId)?.name ?? 'Unknown',
        fromUser: t.fromUser,
        toUser: t.toUser,
        transferDate: t.transferDate,
        reason: t.reason,
        approvedByEmail: t.approvedByEmail,
        createdAt: t.createdAt,
      };
    });
}

export async function createPreviewTransfer(
  input: {
    assetId: number;
    toLocationId: number;
    toDepartmentId: number;
    toUser: string;
    transferDate: string;
    reason: string;
  },
  actor: ActorContext
): Promise<AssetTransferDTO> {
  const state = getState();
  const asset = state.assets.find((a) => a.id === input.assetId);
  if (!asset) {
    throw new Error('Asset not found.');
  }

  const record: InternalTransfer = {
    id: nextId(),
    assetId: asset.id,
    fromLocationId: asset.locationId,
    toLocationId: input.toLocationId,
    fromDepartmentId: asset.departmentId,
    toDepartmentId: input.toDepartmentId,
    fromUser: asset.assetUser || null,
    toUser: input.toUser.trim(),
    transferDate: input.transferDate,
    reason: input.reason.trim(),
    approvedByEmail: actor.email,
    createdAt: nowIso(),
  };

  asset.locationId = input.toLocationId;
  asset.departmentId = input.toDepartmentId;
  asset.assetUser = input.toUser.trim();
  asset.updatedAt = nowIso();

  state.transfers.push(record);
  addAudit(
    'asset_transfers',
    String(record.id),
    'INSERT',
    `Transferred asset ${asset.assetCode} to ${record.toUser}.`,
    actor
  );

  const list = await listPreviewTransfers();
  return list.find((t) => t.id === record.id)!;
}

export async function listPreviewMaintenance(): Promise<MaintenanceRecordDTO[]> {
  const state = getState();
  return [...state.maintenance]
    .sort((a, b) => b.id - a.id)
    .map((m) => {
      const asset = state.assets.find((a) => a.id === m.assetId);
      return {
        id: m.id,
        assetId: m.assetId,
        assetCode: asset?.assetCode ?? `#${m.assetId}`,
        assetDescription: asset?.description ?? 'Removed asset',
        maintenanceType: m.maintenanceType,
        title: m.title,
        description: m.description,
        scheduledDate: m.scheduledDate,
        completedDate: m.completedDate,
        nextDueDate: m.nextDueDate,
        cost: m.cost,
        vendor: m.vendor,
        status: m.status,
        performedBy: m.performedBy,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      };
    });
}

export async function createPreviewMaintenance(
  input: {
    assetId: number;
    maintenanceType: MaintenanceType;
    title: string;
    description?: string | null;
    scheduledDate: string;
    nextDueDate?: string | null;
    cost: number;
    vendor?: string | null;
    status: MaintenanceStatus;
    performedBy?: string | null;
  },
  actor: ActorContext
): Promise<MaintenanceRecordDTO> {
  const state = getState();
  const asset = state.assets.find((a) => a.id === input.assetId);
  if (!asset) {
    throw new Error('Asset not found.');
  }

  const now = nowIso();
  const record: InternalMaintenance = {
    id: nextId(),
    assetId: asset.id,
    maintenanceType: input.maintenanceType,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    scheduledDate: input.scheduledDate,
    completedDate: input.status === 'completed' ? input.scheduledDate : null,
    nextDueDate: input.nextDueDate || null,
    cost: Number(input.cost) || 0,
    vendor: input.vendor?.trim() || null,
    status: input.status,
    performedBy: input.performedBy?.trim() || null,
    createdAt: now,
    updatedAt: now,
  };

  if (input.status === 'in_progress' || input.status === 'scheduled') {
    asset.status = 'in_maintenance';
    asset.updatedAt = now;
  }

  state.maintenance.push(record);
  addAudit(
    'maintenance_records',
    String(record.id),
    'INSERT',
    `Scheduled ${record.maintenanceType} maintenance "${record.title}" for ${asset.assetCode}.`,
    actor
  );

  const list = await listPreviewMaintenance();
  return list.find((m) => m.id === record.id)!;
}

export async function updatePreviewMaintenanceStatus(
  id: number,
  input: {
    status: MaintenanceStatus;
    completedDate?: string | null;
    cost?: number;
    performedBy?: string | null;
    nextDueDate?: string | null;
  },
  actor: ActorContext
): Promise<MaintenanceRecordDTO | null> {
  const state = getState();
  const record = state.maintenance.find((m) => m.id === id);
  if (!record) return null;

  record.status = input.status;
  if (input.completedDate !== undefined) record.completedDate = input.completedDate;
  if (input.cost !== undefined) record.cost = Number(input.cost) || 0;
  if (input.performedBy !== undefined) record.performedBy = input.performedBy;
  if (input.nextDueDate !== undefined) record.nextDueDate = input.nextDueDate;
  record.updatedAt = nowIso();

  const asset = state.assets.find((a) => a.id === record.assetId);
  if (asset) {
    if (input.status === 'completed' || input.status === 'cancelled') {
      const hasOtherOpen = state.maintenance.some(
        (m) =>
          m.assetId === asset.id &&
          m.id !== record.id &&
          (m.status === 'scheduled' || m.status === 'in_progress')
      );
      if (!hasOtherOpen && asset.status === 'in_maintenance') {
        asset.status = 'active';
      }
    } else if (asset.status === 'active') {
      asset.status = 'in_maintenance';
    }
    asset.updatedAt = nowIso();
  }

  addAudit(
    'maintenance_records',
    String(record.id),
    'UPDATE',
    `Updated maintenance "${record.title}" to ${record.status}.`,
    actor
  );

  const list = await listPreviewMaintenance();
  return list.find((m) => m.id === record.id) ?? null;
}

export async function listPreviewDisposals(): Promise<AssetDisposalDTO[]> {
  const state = getState();
  return [...state.disposals]
    .sort((a, b) => b.id - a.id)
    .map((d) => {
      const asset = state.assets.find((a) => a.id === d.assetId);
      return {
        id: d.id,
        assetId: d.assetId,
        assetCode: asset?.assetCode ?? `#${d.assetId}`,
        assetDescription: asset?.description ?? 'Removed asset',
        originalCost: asset?.cost ?? 0,
        disposalType: d.disposalType,
        disposalDate: d.disposalDate,
        proceeds: d.proceeds,
        bookValueAtDisposal: d.bookValueAtDisposal,
        gainLoss: d.gainLoss,
        reason: d.reason,
        approvedByEmail: d.approvedByEmail,
        createdAt: d.createdAt,
      };
    });
}

export async function createPreviewDisposal(
  input: {
    assetId: number;
    disposalType: DisposalType;
    disposalDate: string;
    proceeds: number;
    reason: string;
  },
  actor: ActorContext
): Promise<AssetDisposalDTO> {
  const state = getState();
  const asset = state.assets.find((a) => a.id === input.assetId);
  if (!asset) {
    throw new Error('Asset not found.');
  }
  if (state.disposals.some((d) => d.assetId === asset.id)) {
    throw new Error('This asset already has a disposal record.');
  }

  const dep = calculateAssetDepreciation(
    asset.cost,
    asset.salvageValue,
    asset.useDate,
    asset.estimatedLifeYears,
    asset.depreciationMethod,
    new Date(input.disposalDate)
  );
  const proceeds = Number(input.proceeds) || 0;
  const bookValueAtDisposal = dep.currentBookValue;
  const gainLoss = Number((proceeds - bookValueAtDisposal).toFixed(2));

  const record: InternalDisposal = {
    id: nextId(),
    assetId: asset.id,
    disposalType: input.disposalType,
    disposalDate: input.disposalDate,
    proceeds,
    bookValueAtDisposal,
    gainLoss,
    reason: input.reason.trim(),
    approvedByEmail: actor.email,
    createdAt: nowIso(),
  };

  asset.status = input.disposalType === 'retired' ? 'retired' : 'disposed';
  asset.discardFlag = true;
  asset.updatedAt = nowIso();
  state.disposals.push(record);

  addAudit(
    'asset_disposals',
    String(record.id),
    'INSERT',
    `Disposed asset ${asset.assetCode} (${record.disposalType}).`,
    actor
  );

  const list = await listPreviewDisposals();
  return list.find((d) => d.id === record.id)!;
}

export async function listPreviewUsers(): Promise<UserProfile[]> {
  const state = getState();
  return state.users.map(toUserProfile);
}

export async function createPreviewUserByAdmin(
  input: {
    username: string;
    passwordHash: string;
    email: string;
    fullName: string;
    role: UserRole;
    department?: string | null;
    isActive?: boolean;
    permissions?: Partial<UserPermissions> | null;
  },
  actor: ActorContext
): Promise<UserProfile> {
  const state = getState();
  const normalizedUsername = input.username.trim().toLowerCase();
  const normalizedEmail = input.email.trim().toLowerCase();

  if (state.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    throw new Error('A user with this email address already exists.');
  }
  if (
    state.users.some((u) => u.username?.toLowerCase() === normalizedUsername)
  ) {
    throw new Error('This username is already taken.');
  }

  const now = nowIso();
  const created: PreviewUserRecord = {
    id: nextId(),
    uid: `preview:${normalizedUsername}`,
    username: normalizedUsername,
    passwordHash: input.passwordHash,
    email: normalizedEmail,
    fullName: input.fullName.trim(),
    role: input.role,
    department: input.department?.trim() || null,
    isActive: input.isActive ?? true,
    permissions: resolveUserPermissions(input.role, input.permissions),
    createdAt: now,
    updatedAt: now,
  };

  state.users.push(created);
  addAudit(
    'users',
    String(created.id),
    'INSERT',
    `Admin created preview user ${created.username} (${created.role}).`,
    actor
  );

  return toUserProfile(created);
}

export async function updatePreviewUserAccess(
  targetUserId: number,
  input: {
    role: UserRole;
    fullName?: string;
    department?: string | null;
    isActive: boolean;
    permissions?: Partial<UserPermissions> | null;
  },
  actor: ActorContext
): Promise<UserProfile | null> {
  const state = getState();
  const target = state.users.find((u) => u.id === targetUserId);
  if (!target) return null;

  if (target.isPrimaryPreviewAdmin && (input.role !== 'admin' || !input.isActive)) {
    throw new Error('The primary preview administrator must remain an active Admin.');
  }

  target.role = input.role;
  if (input.fullName?.trim()) target.fullName = input.fullName.trim();
  if (input.department !== undefined) {
    target.department = input.department?.trim() || null;
  }
  target.isActive = input.isActive;
  target.permissions = resolveUserPermissions(input.role, input.permissions);
  target.updatedAt = nowIso();

  if (!target.isActive) {
    revokeAllPreviewTokensForUser(target.id);
  }

  addAudit(
    'users',
    String(target.id),
    'UPDATE',
    `Updated access for preview user ${target.email} (${target.role}).`,
    actor
  );

  return toUserProfile(target);
}

export async function deletePreviewUserByAdmin(
  targetUserId: number,
  actor: ActorContext
): Promise<boolean> {
  const state = getState();
  const idx = state.users.findIndex((u) => u.id === targetUserId);
  if (idx === -1) return false;

  const target = state.users[idx];
  if (target.isPrimaryPreviewAdmin) {
    throw new Error('Cannot delete the primary preview administrator account.');
  }

  state.users.splice(idx, 1);
  revokeAllPreviewTokensForUser(target.id);
  addAudit(
    'users',
    String(target.id),
    'DELETE',
    `Removed preview user ${target.email}.`,
    actor
  );
  return true;
}

export async function listPreviewAuditLogs(
  limitCount = 150
): Promise<AuditLogDTO[]> {
  const state = getState();
  return state.auditLogs.slice(0, limitCount);
}

export async function getPreviewDashboardData(): Promise<DashboardResponse> {
  const [assets, maintenance, recentAuditLogs] = await Promise.all([
    listPreviewAssets(),
    listPreviewMaintenance(),
    listPreviewAuditLogs(15),
  ]);

  const maintenanceAlerts = maintenance.filter(
    (m) => m.status === 'scheduled' || m.status === 'in_progress'
  );

  return { assets, maintenanceAlerts, recentAuditLogs };
}

function buildBackupCounts(): BackupCounts {
  const state = getState();
  return {
    assets: state.assets.length,
    assetBills: state.bills.length,
    assetTransfers: state.transfers.length,
    maintenanceRecords: state.maintenance.length,
    assetDisposals: state.disposals.length,
    departments: state.departments.length,
    locations: state.locations.length,
    assetCategories: state.categories.length,
    assetGroups: state.groups.length,
    vendors: state.vendors.length,
    assetUsers: state.assetUsers.length,
    assetCodes: state.assetCodes.length,
    users: state.users.length,
    auditLogs: state.auditLogs.length,
  };
}

export async function getPreviewBackupSummary(): Promise<BackupSummaryDTO> {
  const state = getState();
  const counts = buildBackupCounts();
  const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return {
    counts,
    totalRecords,
    lastBackupAt: state.lastBackupAt,
    lastBackupBy: state.lastBackupBy,
    lastRestoreAt: state.lastRestoreAt,
    lastRestoreBy: state.lastRestoreBy,
  };
}

export async function exportPreviewBackup(
  actor: ActorContext
): Promise<SoftwareBackupFile> {
  const state = getState();
  const counts = buildBackupCounts();
  const data: SoftwareBackupFile['data'] = {
    departments: state.departments.map((x) => ({ ...x })),
    locations: state.locations.map((x) => ({ ...x })),
    assetCategories: state.categories.map((x) => ({ ...x })),
    assetGroups: state.groups.map((x) => ({ ...x })),
    vendors: state.vendors.map((x) => ({ ...x })),
    assetUsers: state.assetUsers.map((x) => ({ ...x })),
    assetCodes: state.assetCodes.map((x) => ({ ...x })),
    assets: state.assets.map((x) => ({ ...x })),
    assetBills: state.bills.map((x) => ({ ...x })),
    assetTransfers: state.transfers.map((x) => ({ ...x })),
    maintenanceRecords: state.maintenance.map((x) => ({ ...x })),
    assetDisposals: state.disposals.map((x) => ({ ...x })),
    users: state.users.map((u) => ({ ...toUserProfile(u) })),
    auditLogs: state.auditLogs.map((x) => ({ ...x })),
  };

  const checksum = crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');

  const exportedAt = nowIso();
  state.lastBackupAt = exportedAt;
  state.lastBackupBy = actor.email;

  addAudit(
    'backup',
    'PREVIEW-EXPORT',
    'INSERT',
    'Exported preview workspace backup snapshot.',
    actor
  );

  return {
    format: 'assetflow-backup',
    version: 1,
    exportedAt,
    exportedBy: actor.email,
    checksum,
    counts,
    data,
  };
}

export async function restorePreviewBackup(
  _backupPayload: unknown,
  options: { restoreUsers: boolean },
  actor: ActorContext
): Promise<BackupRestoreResultDTO> {
  const state = getState();
  const restoredAt = nowIso();
  state.lastRestoreAt = restoredAt;
  state.lastRestoreBy = actor.email;

  addAudit(
    'backup',
    'PREVIEW-RESTORE',
    'UPDATE',
    'Validated backup restore in isolated Preview Mode (production data untouched).',
    actor
  );

  return {
    restoredAt,
    restoredUsers: options.restoreUsers,
    counts: buildBackupCounts(),
  };
}

export async function listPreviewVerifications(
  limitCount = 200
): Promise<AssetVerificationDTO[]> {
  const state = getState();
  return state.auditLogs
    .filter((log) => log.entityType === 'asset_verification')
    .slice(0, limitCount)
    .map((log) => {
      const data = log.newData ?? {};
      return {
        id: log.id,
        assetId: Number(data.assetId) || 0,
        assetCode:
          typeof data.assetCode === 'string' ? data.assetCode : log.entityId,
        assetDescription:
          typeof data.assetDescription === 'string'
            ? data.assetDescription
            : '',
        expectedLocationId: Number(data.expectedLocationId) || 0,
        expectedLocationName:
          typeof data.expectedLocationName === 'string'
            ? data.expectedLocationName
            : 'Unknown',
        expectedDepartmentId: Number(data.expectedDepartmentId) || 0,
        expectedDepartmentName:
          typeof data.expectedDepartmentName === 'string'
            ? data.expectedDepartmentName
            : 'Unknown',
        verifiedLocationId: Number(data.verifiedLocationId) || 0,
        verifiedLocationName:
          typeof data.verifiedLocationName === 'string'
            ? data.verifiedLocationName
            : 'Unknown',
        verifiedDepartmentId:
          typeof data.verifiedDepartmentId === 'number'
            ? data.verifiedDepartmentId
            : null,
        verifiedDepartmentName:
          typeof data.verifiedDepartmentName === 'string'
            ? data.verifiedDepartmentName
            : null,
        status:
          data.status === 'location_mismatch'
            ? 'location_mismatch'
            : 'verified',
        condition:
          data.condition === 'fair' ||
          data.condition === 'damaged' ||
          data.condition === 'missing_label'
            ? data.condition
            : 'good',
        scannedVia:
          data.scannedVia === 'camera' || data.scannedVia === 'scanner'
            ? data.scannedVia
            : 'manual',
        locationUpdated: Boolean(data.locationUpdated),
        notes: typeof data.notes === 'string' ? data.notes : null,
        verifiedByEmail: log.changedByEmail,
        verifiedAt: log.createdAt,
      };
    });
}

export async function createPreviewVerification(
  input: AssetVerificationWriteInput,
  actor: ActorContext
): Promise<AssetVerificationDTO> {
  const state = getState();
  const asset = state.assets.find((a) => a.id === input.assetId);
  if (!asset) {
    throw new Error('Asset not found.');
  }

  const verifiedLocation = state.locations.find(
    (l) => l.id === input.verifiedLocationId
  );
  if (!verifiedLocation) {
    throw new Error('Selected verification location does not exist.');
  }

  const verifiedDepartment = input.verifiedDepartmentId
    ? state.departments.find((d) => d.id === input.verifiedDepartmentId) ?? null
    : null;
  if (input.verifiedDepartmentId && !verifiedDepartment) {
    throw new Error('Selected verification department does not exist.');
  }

  const expectedLocationId = asset.locationId;
  const expectedLocationName =
    state.locations.find((l) => l.id === expectedLocationId)?.name ?? 'Unassigned';
  const expectedDepartmentId = asset.departmentId;
  const expectedDepartmentName =
    state.departments.find((d) => d.id === expectedDepartmentId)?.name ?? 'General';

  const locationDiffers = expectedLocationId !== verifiedLocation.id;
  const departmentDiffers = Boolean(
    verifiedDepartment && expectedDepartmentId !== verifiedDepartment.id
  );
  const status: VerificationStatus =
    locationDiffers || departmentDiffers ? 'location_mismatch' : 'verified';

  let locationUpdated = false;
  if (input.updateAssetLocation && (locationDiffers || departmentDiffers)) {
    const nextLocationId = verifiedLocation.id;
    const nextDepartmentId = verifiedDepartment?.id ?? asset.departmentId;
    const today = new Date().toISOString().split('T')[0];

    asset.locationId = nextLocationId;
    asset.departmentId = nextDepartmentId;
    asset.updatedAt = nowIso();

    state.transfers.push({
      id: nextId(),
      assetId: asset.id,
      fromLocationId: expectedLocationId,
      toLocationId: nextLocationId,
      fromDepartmentId: expectedDepartmentId,
      toDepartmentId: nextDepartmentId,
      fromUser: asset.assetUser || null,
      toUser: asset.assetUser || 'Verified On-Site',
      transferDate: today,
      reason:
        input.notes?.trim() ||
        `Location updated during physical scan verification (${expectedLocationName} → ${verifiedLocation.name}).`,
      approvedByEmail: actor.email,
      createdAt: nowIso(),
    });

    locationUpdated = true;
  }

  const cleanNotes = input.notes?.trim() || null;
  const payload = {
    assetId: asset.id,
    assetCode: asset.assetCode,
    assetDescription: asset.description,
    expectedLocationId,
    expectedLocationName,
    expectedDepartmentId,
    expectedDepartmentName,
    verifiedLocationId: verifiedLocation.id,
    verifiedLocationName: verifiedLocation.name,
    verifiedDepartmentId: verifiedDepartment?.id ?? null,
    verifiedDepartmentName: verifiedDepartment?.name ?? null,
    status,
    condition: input.condition,
    scannedVia: input.scannedVia,
    locationUpdated,
    notes: cleanNotes,
  };

  const summary =
    status === 'verified'
      ? `Verified ${asset.assetCode} at ${verifiedLocation.name} (condition: ${input.condition}).`
      : locationUpdated
        ? `Verified ${asset.assetCode} at ${verifiedLocation.name} (relocated from ${expectedLocationName}).`
        : `Location mismatch for ${asset.assetCode}: registered at ${expectedLocationName}, scanned at ${verifiedLocation.name}.`;

  const logId = nextId();
  const createdAt = nowIso();
  state.auditLogs.unshift({
    id: logId,
    entityType: 'asset_verification',
    entityId: asset.assetCode,
    action: 'INSERT',
    summary,
    oldData: {
      locationId: expectedLocationId,
      locationName: expectedLocationName,
      departmentId: expectedDepartmentId,
      departmentName: expectedDepartmentName,
    },
    newData: payload,
    changedByUid: actor.uid,
    changedByEmail: actor.email,
    createdAt,
  });

  return {
    id: logId,
    ...payload,
    verifiedByEmail: actor.email,
    verifiedAt: createdAt,
  };
}

export async function clearAllPreviewAuditLogs(): Promise<{
  deletedCount: number;
}> {
  const state = getState();
  const deletedCount = state.auditLogs.length;
  state.auditLogs = [];
  return { deletedCount };
}
