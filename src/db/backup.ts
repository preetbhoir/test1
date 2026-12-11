import crypto from 'crypto';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './index.ts';
import {
  assetBills,
  assetCategories,
  assetCodes,
  assetDisposals,
  assetGroups,
  assets,
  assetTransfers,
  assetUsers,
  auditLogs,
  departments,
  locations,
  maintenanceRecords,
  users,
  vendors,
} from './schema.ts';
import type {
  BackupCounts,
  BackupRestoreResultDTO,
  BackupSummaryDTO,
  SoftwareBackupFile,
  UserPermissions,
} from '../shared/types.ts';

export interface BackupActorContext {
  uid: string;
  email: string;
  fullName?: string;
}

const isoTimestampSchema = z
  .string()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid timestamp');

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid YYYY-MM-DD date');

const numericStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v))
  .refine((v) => /^-?\d+(\.\d+)?$/.test(v), 'Invalid numeric value');

const lookupRowSchema = z.object({
  id: z.number().int().positive(),
  code: z.string().min(1).max(120),
  name: z.string().min(1).max(250),
  createdAt: isoTimestampSchema,
});

const locationRowSchema = lookupRowSchema.extend({
  address: z.string().max(500).nullable().optional(),
});

const categoryRowSchema = lookupRowSchema.extend({
  defaultLifeYears: z.number().int().min(0).max(100),
});

const groupRowSchema = lookupRowSchema.extend({
  categoryId: z.number().int().positive().nullable().optional(),
});

const assetRowSchema = z.object({
  id: z.number().int().positive(),
  assetCode: z.string().min(1).max(120),
  description: z.string().max(500),
  categoryId: z.number().int().positive(),
  groupId: z.number().int().positive().nullable().optional(),
  locationId: z.number().int().positive(),
  departmentId: z.number().int().positive(),
  assetUser: z.string().max(250),
  movement: z.string().max(500).nullable().optional(),
  purchaseDate: dateOnlySchema,
  discardFlag: z.boolean(),
  cost: numericStringSchema,
  useDate: dateOnlySchema,
  estimatedLifeYears: numericStringSchema,
  expiryDate: dateOnlySchema.nullable().optional(),
  quantity: z.number().int().min(1).max(1000000),
  remarks: z.string().max(2000).nullable().optional(),
  salvageValue: numericStringSchema,
  depreciationMethod: z.enum(['straight_line', 'declining_balance']),
  status: z.enum(['active', 'in_maintenance', 'disposed', 'retired']),
  serialNumber: z.string().max(200).nullable().optional(),
  vendor: z.string().max(250).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
  createdByUid: z.string().max(200).nullable().optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

const assetBillRowSchema = z.object({
  id: z.number().int().positive(),
  assetId: z.number().int().positive(),
  fileName: z.string().min(1).max(255),
  mimeType: z.enum([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
  ]),
  fileSize: z.number().int().min(1).max(10 * 1024 * 1024),
  dataUrl: z
    .string()
    .min(20)
    .max(15 * 1024 * 1024)
    .refine(
      (val) =>
        /^data:(application\/pdf|image\/(png|jpeg|jpg|webp));base64,[A-Za-z0-9+/=]+$/.test(
          val
        ),
      'Invalid bill file encoding'
    ),
  uploadedByEmail: z.string().max(255).nullable().optional(),
  createdAt: isoTimestampSchema,
});

const assetTransferRowSchema = z.object({
  id: z.number().int().positive(),
  assetId: z.number().int().positive(),
  fromLocationId: z.number().int().positive().nullable().optional(),
  toLocationId: z.number().int().positive(),
  fromDepartmentId: z.number().int().positive().nullable().optional(),
  toDepartmentId: z.number().int().positive(),
  fromUser: z.string().max(250).nullable().optional(),
  toUser: z.string().max(250),
  transferDate: dateOnlySchema,
  reason: z.string().max(1000),
  approvedByEmail: z.string().max(255).nullable().optional(),
  createdByUid: z.string().max(200).nullable().optional(),
  createdAt: isoTimestampSchema,
});

const maintenanceRowSchema = z.object({
  id: z.number().int().positive(),
  assetId: z.number().int().positive(),
  maintenanceType: z.enum(['preventive', 'breakdown']),
  title: z.string().min(1).max(300),
  description: z.string().max(3000).nullable().optional(),
  scheduledDate: dateOnlySchema,
  completedDate: dateOnlySchema.nullable().optional(),
  nextDueDate: dateOnlySchema.nullable().optional(),
  cost: numericStringSchema,
  vendor: z.string().max(250).nullable().optional(),
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']),
  performedBy: z.string().max(250).nullable().optional(),
  createdByUid: z.string().max(200).nullable().optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

const disposalRowSchema = z.object({
  id: z.number().int().positive(),
  assetId: z.number().int().positive(),
  disposalType: z.enum(['sold', 'scrapped', 'retired', 'donated', 'discarded']),
  disposalDate: dateOnlySchema,
  proceeds: numericStringSchema,
  bookValueAtDisposal: numericStringSchema,
  gainLoss: numericStringSchema,
  reason: z.string().max(1000),
  approvedByEmail: z.string().max(255).nullable().optional(),
  createdByUid: z.string().max(200).nullable().optional(),
  createdAt: isoTimestampSchema,
});

const userRowSchema = z.object({
  id: z.number().int().positive(),
  uid: z.string().min(1).max(200),
  email: z.string().email().max(255),
  fullName: z.string().min(1).max(200),
  role: z.enum(['admin', 'manager', 'viewer']),
  department: z.string().max(200).nullable().optional(),
  isActive: z.boolean(),
  permissions: z.record(z.string(), z.boolean()).nullable().optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

const auditLogRowSchema = z.object({
  id: z.number().int().positive(),
  entityType: z.string().min(1).max(120),
  entityId: z.string().min(1).max(200),
  action: z.enum(['INSERT', 'UPDATE', 'DELETE']),
  summary: z.string().max(2000),
  oldData: z.record(z.string(), z.unknown()).nullable().optional(),
  newData: z.record(z.string(), z.unknown()).nullable().optional(),
  changedByUid: z.string().max(200).nullable().optional(),
  changedByEmail: z.string().max(255).nullable().optional(),
  createdAt: isoTimestampSchema,
});

export const backupFileSchema = z.object({
  format: z.literal('assetflow-backup'),
  version: z.literal(1),
  exportedAt: isoTimestampSchema,
  exportedBy: z.string().max(255).nullable().optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid SHA-256 checksum'),
  data: z.object({
    departments: z.array(lookupRowSchema),
    locations: z.array(locationRowSchema),
    assetCategories: z.array(categoryRowSchema),
    assetGroups: z.array(groupRowSchema),
    vendors: z.array(lookupRowSchema),
    assetUsers: z.array(lookupRowSchema),
    assetCodes: z.array(lookupRowSchema),
    assets: z.array(assetRowSchema),
    assetBills: z.array(assetBillRowSchema).default([]),
    assetTransfers: z.array(assetTransferRowSchema).default([]),
    maintenanceRecords: z.array(maintenanceRowSchema).default([]),
    assetDisposals: z.array(disposalRowSchema).default([]),
    users: z.array(userRowSchema).default([]),
    auditLogs: z.array(auditLogRowSchema).default([]),
  }),
});

export const backupRestoreRequestSchema = z.object({
  backup: backupFileSchema,
  restoreUsers: z.boolean().default(false),
});

function computeBackupChecksum(data: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

export async function getBackupSummary(): Promise<BackupSummaryDTO> {
  const [
    deptCount,
    locCount,
    catCount,
    grpCount,
    vendorCount,
    assetUserCount,
    assetCodeCount,
    assetCount,
    billCount,
    transferCount,
    maintCount,
    disposalCount,
    userCount,
    auditCount,
    backupEvents,
  ] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(departments),
    db.select({ count: sql<number>`count(*)::int` }).from(locations),
    db.select({ count: sql<number>`count(*)::int` }).from(assetCategories),
    db.select({ count: sql<number>`count(*)::int` }).from(assetGroups),
    db.select({ count: sql<number>`count(*)::int` }).from(vendors),
    db.select({ count: sql<number>`count(*)::int` }).from(assetUsers),
    db.select({ count: sql<number>`count(*)::int` }).from(assetCodes),
    db.select({ count: sql<number>`count(*)::int` }).from(assets),
    db.select({ count: sql<number>`count(*)::int` }).from(assetBills),
    db.select({ count: sql<number>`count(*)::int` }).from(assetTransfers),
    db.select({ count: sql<number>`count(*)::int` }).from(maintenanceRecords),
    db.select({ count: sql<number>`count(*)::int` }).from(assetDisposals),
    db.select({ count: sql<number>`count(*)::int` }).from(users),
    db.select({ count: sql<number>`count(*)::int` }).from(auditLogs),
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityType, 'system_backup'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(25),
  ]);

  const counts: BackupCounts = {
    assets: assetCount[0]?.count ?? 0,
    assetBills: billCount[0]?.count ?? 0,
    assetTransfers: transferCount[0]?.count ?? 0,
    maintenanceRecords: maintCount[0]?.count ?? 0,
    assetDisposals: disposalCount[0]?.count ?? 0,
    departments: deptCount[0]?.count ?? 0,
    locations: locCount[0]?.count ?? 0,
    assetCategories: catCount[0]?.count ?? 0,
    assetGroups: grpCount[0]?.count ?? 0,
    vendors: vendorCount[0]?.count ?? 0,
    assetUsers: assetUserCount[0]?.count ?? 0,
    assetCodes: assetCodeCount[0]?.count ?? 0,
    users: userCount[0]?.count ?? 0,
    auditLogs: auditCount[0]?.count ?? 0,
  };

  const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const lastExport = backupEvents.find((e) => e.entityId === 'BACKUP_EXPORT');
  const lastRestore = backupEvents.find((e) => e.entityId === 'BACKUP_RESTORE');

  return {
    counts,
    totalRecords,
    lastBackupAt: lastExport ? lastExport.createdAt.toISOString() : null,
    lastBackupBy: lastExport?.changedByEmail ?? null,
    lastRestoreAt: lastRestore ? lastRestore.createdAt.toISOString() : null,
    lastRestoreBy: lastRestore?.changedByEmail ?? null,
  };
}

export async function exportSoftwareBackup(
  actor: BackupActorContext
): Promise<SoftwareBackupFile> {
  const [
    deptRows,
    locRows,
    catRows,
    grpRows,
    vendorRows,
    assetUserRows,
    assetCodeRows,
    assetRows,
    billRows,
    transferRows,
    maintRows,
    disposalRows,
    userRows,
    auditRows,
  ] = await Promise.all([
    db.select().from(departments).orderBy(asc(departments.id)),
    db.select().from(locations).orderBy(asc(locations.id)),
    db.select().from(assetCategories).orderBy(asc(assetCategories.id)),
    db.select().from(assetGroups).orderBy(asc(assetGroups.id)),
    db.select().from(vendors).orderBy(asc(vendors.id)),
    db.select().from(assetUsers).orderBy(asc(assetUsers.id)),
    db.select().from(assetCodes).orderBy(asc(assetCodes.id)),
    db.select().from(assets).orderBy(asc(assets.id)),
    db.select().from(assetBills).orderBy(asc(assetBills.id)),
    db.select().from(assetTransfers).orderBy(asc(assetTransfers.id)),
    db.select().from(maintenanceRecords).orderBy(asc(maintenanceRecords.id)),
    db.select().from(assetDisposals).orderBy(asc(assetDisposals.id)),
    db.select().from(users).orderBy(asc(users.id)),
    db.select().from(auditLogs).orderBy(asc(auditLogs.id)),
  ]);

  const serializedData = {
    departments: deptRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    locations: locRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assetCategories: catRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assetGroups: grpRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    vendors: vendorRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assetUsers: assetUserRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assetCodes: assetCodeRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assets: assetRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    assetBills: billRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assetTransfers: transferRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    maintenanceRecords: maintRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    assetDisposals: disposalRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    users: userRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    auditLogs: auditRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
  };

  const counts: BackupCounts = {
    assets: serializedData.assets.length,
    assetBills: serializedData.assetBills.length,
    assetTransfers: serializedData.assetTransfers.length,
    maintenanceRecords: serializedData.maintenanceRecords.length,
    assetDisposals: serializedData.assetDisposals.length,
    departments: serializedData.departments.length,
    locations: serializedData.locations.length,
    assetCategories: serializedData.assetCategories.length,
    assetGroups: serializedData.assetGroups.length,
    vendors: serializedData.vendors.length,
    assetUsers: serializedData.assetUsers.length,
    assetCodes: serializedData.assetCodes.length,
    users: serializedData.users.length,
    auditLogs: serializedData.auditLogs.length,
  };

  const checksum = computeBackupChecksum(serializedData);
  const exportedAt = new Date().toISOString();

  await db.insert(auditLogs).values({
    entityType: 'system_backup',
    entityId: 'BACKUP_EXPORT',
    action: 'INSERT',
    summary: `Exported full software backup (${counts.assets} assets, ${counts.assetBills} bills, ${counts.assetTransfers} transfers, ${counts.maintenanceRecords} maintenance records).`,
    newData: { exportedAt, counts },
    changedByUid: actor.uid,
    changedByEmail: actor.email,
  });

  return {
    format: 'assetflow-backup',
    version: 1,
    exportedAt,
    exportedBy: actor.email,
    checksum,
    counts,
    data: serializedData,
  };
}

export async function restoreSoftwareBackup(
  rawBackup: unknown,
  options: { restoreUsers: boolean },
  actor: BackupActorContext
): Promise<BackupRestoreResultDTO> {
  // Verify raw integrity checksum BEFORE Zod transforms normalize defaults
  if (
    !rawBackup ||
    typeof rawBackup !== 'object' ||
    !('checksum' in rawBackup) ||
    !('data' in rawBackup) ||
    typeof (rawBackup as { checksum?: unknown }).checksum !== 'string'
  ) {
    throw new Error(
      'Backup file is missing its integrity checksum and cannot be restored.'
    );
  }

  const providedChecksum = (rawBackup as { checksum: string }).checksum;
  const expectedChecksum = computeBackupChecksum(
    (rawBackup as { data: unknown }).data
  );
  const providedBuf = Buffer.from(providedChecksum, 'utf8');
  const expectedBuf = Buffer.from(expectedChecksum, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new Error(
      'Backup file integrity check failed. The file may be corrupted or modified.'
    );
  }

  const parsed = backupFileSchema.safeParse(rawBackup);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const fieldPath = issue?.path?.join('.') || 'backup';
    throw new Error(
      `Invalid backup file format at "${fieldPath}": ${issue?.message ?? 'Validation failed.'}`
    );
  }

  const { data } = parsed.data;

  // Validate referential consistency in-memory before touching the database
  const deptIds = new Set(data.departments.map((r) => r.id));
  const locIds = new Set(data.locations.map((r) => r.id));
  const catIds = new Set(data.assetCategories.map((r) => r.id));
  const grpIds = new Set(data.assetGroups.map((r) => r.id));
  const assetIds = new Set(data.assets.map((r) => r.id));

  for (const a of data.assets) {
    if (!deptIds.has(a.departmentId)) {
      throw new Error(
        `Asset "${a.assetCode}" references missing department ID ${a.departmentId}.`
      );
    }
    if (!locIds.has(a.locationId)) {
      throw new Error(
        `Asset "${a.assetCode}" references missing location ID ${a.locationId}.`
      );
    }
    if (!catIds.has(a.categoryId)) {
      throw new Error(
        `Asset "${a.assetCode}" references missing category ID ${a.categoryId}.`
      );
    }
    if (a.groupId != null && !grpIds.has(a.groupId)) {
      throw new Error(
        `Asset "${a.assetCode}" references missing group ID ${a.groupId}.`
      );
    }
  }

  for (const bill of data.assetBills) {
    if (!assetIds.has(bill.assetId)) {
      throw new Error(
        `Bill "${bill.fileName}" references missing asset ID ${bill.assetId}.`
      );
    }
  }

  const restoredAt = new Date().toISOString();

  await db.transaction(async (tx) => {
    // Capture current signed-in admin record so restoring users can never lock out the admin
    const [currentAdminRow] = await tx
      .select()
      .from(users)
      .where(eq(users.uid, actor.uid))
      .limit(1);

    // 1. Delete existing rows in child-to-parent FK order
    await tx.delete(assetBills);
    await tx.delete(assetTransfers);
    await tx.delete(maintenanceRecords);
    await tx.delete(assetDisposals);
    await tx.delete(assets);
    await tx.delete(assetGroups);
    await tx.delete(assetCategories);
    await tx.delete(locations);
    await tx.delete(departments);
    await tx.delete(vendors);
    await tx.delete(assetUsers);
    await tx.delete(assetCodes);
    await tx.delete(auditLogs);
    if (options.restoreUsers && data.users.length > 0) {
      await tx.delete(users);
    }

    // 2. Insert parent lookup tables first
    for (const batch of chunkArray(data.departments, 200)) {
      await tx.insert(departments).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.locations, 200)) {
      await tx.insert(locations).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          address: r.address ?? null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.assetCategories, 200)) {
      await tx.insert(assetCategories).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          defaultLifeYears: r.defaultLifeYears,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.assetGroups, 200)) {
      await tx.insert(assetGroups).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          categoryId:
            r.categoryId != null && catIds.has(r.categoryId) ? r.categoryId : null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.vendors, 200)) {
      await tx.insert(vendors).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.assetUsers, 200)) {
      await tx.insert(assetUsers).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    for (const batch of chunkArray(data.assetCodes, 200)) {
      await tx.insert(assetCodes).values(
        batch.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    // 3. Insert assets
    for (const batch of chunkArray(data.assets, 150)) {
      await tx.insert(assets).values(
        batch.map((r) => ({
          id: r.id,
          assetCode: r.assetCode,
          description: r.description,
          categoryId: r.categoryId,
          groupId: r.groupId ?? null,
          locationId: r.locationId,
          departmentId: r.departmentId,
          assetUser: r.assetUser,
          movement: r.movement ?? null,
          purchaseDate: r.purchaseDate,
          discardFlag: r.discardFlag,
          cost: r.cost,
          useDate: r.useDate,
          estimatedLifeYears: r.estimatedLifeYears,
          expiryDate: r.expiryDate ?? null,
          quantity: r.quantity,
          remarks: r.remarks ?? null,
          salvageValue: r.salvageValue,
          depreciationMethod: r.depreciationMethod,
          status: r.status,
          serialNumber: r.serialNumber ?? null,
          vendor: r.vendor ?? null,
          notes: r.notes ?? null,
          createdByUid: r.createdByUid ?? null,
          createdAt: new Date(r.createdAt),
          updatedAt: new Date(r.updatedAt),
        }))
      );
    }

    // 4. Insert child asset tables
    for (const batch of chunkArray(data.assetBills, 15)) {
      await tx.insert(assetBills).values(
        batch.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          fileName: r.fileName,
          mimeType: r.mimeType,
          fileSize: r.fileSize,
          dataUrl: r.dataUrl,
          uploadedByEmail: r.uploadedByEmail ?? null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    const validTransfers = data.assetTransfers.filter(
      (r) =>
        assetIds.has(r.assetId) &&
        locIds.has(r.toLocationId) &&
        deptIds.has(r.toDepartmentId)
    );
    for (const batch of chunkArray(validTransfers, 150)) {
      await tx.insert(assetTransfers).values(
        batch.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          fromLocationId:
            r.fromLocationId != null && locIds.has(r.fromLocationId)
              ? r.fromLocationId
              : null,
          toLocationId: r.toLocationId,
          fromDepartmentId:
            r.fromDepartmentId != null && deptIds.has(r.fromDepartmentId)
              ? r.fromDepartmentId
              : null,
          toDepartmentId: r.toDepartmentId,
          fromUser: r.fromUser ?? null,
          toUser: r.toUser,
          transferDate: r.transferDate,
          reason: r.reason,
          approvedByEmail: r.approvedByEmail ?? null,
          createdByUid: r.createdByUid ?? null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    const validMaintenance = data.maintenanceRecords.filter((r) =>
      assetIds.has(r.assetId)
    );
    for (const batch of chunkArray(validMaintenance, 150)) {
      await tx.insert(maintenanceRecords).values(
        batch.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          maintenanceType: r.maintenanceType,
          title: r.title,
          description: r.description ?? null,
          scheduledDate: r.scheduledDate,
          completedDate: r.completedDate ?? null,
          nextDueDate: r.nextDueDate ?? null,
          cost: r.cost,
          vendor: r.vendor ?? null,
          status: r.status,
          performedBy: r.performedBy ?? null,
          createdByUid: r.createdByUid ?? null,
          createdAt: new Date(r.createdAt),
          updatedAt: new Date(r.updatedAt),
        }))
      );
    }

    const validDisposals = data.assetDisposals.filter((r) =>
      assetIds.has(r.assetId)
    );
    for (const batch of chunkArray(validDisposals, 150)) {
      await tx.insert(assetDisposals).values(
        batch.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          disposalType: r.disposalType,
          disposalDate: r.disposalDate,
          proceeds: r.proceeds,
          bookValueAtDisposal: r.bookValueAtDisposal,
          gainLoss: r.gainLoss,
          reason: r.reason,
          approvedByEmail: r.approvedByEmail ?? null,
          createdByUid: r.createdByUid ?? null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    // 5. Restore users (optional) while guaranteeing current signed-in admin access
    if (options.restoreUsers && data.users.length > 0) {
      for (const batch of chunkArray(data.users, 150)) {
        await tx.insert(users).values(
          batch.map((r) => ({
            id: r.id,
            uid: r.uid,
            email: r.email,
            fullName: r.fullName,
            role: r.role,
            department: r.department ?? null,
            isActive: r.isActive,
            permissions: (r.permissions as Partial<UserPermissions> | null) ?? null,
            createdAt: new Date(r.createdAt),
            updatedAt: new Date(r.updatedAt),
          }))
        );
      }

      // Ensure the restoring admin always retains active admin access
      const [restoredSelf] = await tx
        .select()
        .from(users)
        .where(eq(users.uid, actor.uid))
        .limit(1);

      if (restoredSelf) {
        if (restoredSelf.role !== 'admin' || !restoredSelf.isActive) {
          await tx
            .update(users)
            .set({ role: 'admin', isActive: true, updatedAt: new Date() })
            .where(eq(users.id, restoredSelf.id));
        }
      } else if (currentAdminRow) {
        await tx.insert(users).values({
          uid: currentAdminRow.uid,
          email: currentAdminRow.email,
          fullName: currentAdminRow.fullName,
          role: 'admin',
          department: currentAdminRow.department,
          isActive: true,
          permissions: currentAdminRow.permissions,
          createdAt: currentAdminRow.createdAt,
          updatedAt: new Date(),
        });
      }
    }

    // 6. Restore historical audit logs
    for (const batch of chunkArray(data.auditLogs, 200)) {
      await tx.insert(auditLogs).values(
        batch.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          action: r.action,
          summary: r.summary,
          oldData: r.oldData ?? null,
          newData: r.newData ?? null,
          changedByUid: r.changedByUid ?? null,
          changedByEmail: r.changedByEmail ?? null,
          createdAt: new Date(r.createdAt),
        }))
      );
    }

    // 7. Reset PostgreSQL serial sequences using static allowlisted queries
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('departments', 'id'), COALESCE((SELECT MAX(id) FROM departments), 1), (SELECT COUNT(*) > 0 FROM departments))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('locations', 'id'), COALESCE((SELECT MAX(id) FROM locations), 1), (SELECT COUNT(*) > 0 FROM locations))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_categories', 'id'), COALESCE((SELECT MAX(id) FROM asset_categories), 1), (SELECT COUNT(*) > 0 FROM asset_categories))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_groups', 'id'), COALESCE((SELECT MAX(id) FROM asset_groups), 1), (SELECT COUNT(*) > 0 FROM asset_groups))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('vendors', 'id'), COALESCE((SELECT MAX(id) FROM vendors), 1), (SELECT COUNT(*) > 0 FROM vendors))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_users', 'id'), COALESCE((SELECT MAX(id) FROM asset_users), 1), (SELECT COUNT(*) > 0 FROM asset_users))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_codes', 'id'), COALESCE((SELECT MAX(id) FROM asset_codes), 1), (SELECT COUNT(*) > 0 FROM asset_codes))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('assets', 'id'), COALESCE((SELECT MAX(id) FROM assets), 1), (SELECT COUNT(*) > 0 FROM assets))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_bills', 'id'), COALESCE((SELECT MAX(id) FROM asset_bills), 1), (SELECT COUNT(*) > 0 FROM asset_bills))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_transfers', 'id'), COALESCE((SELECT MAX(id) FROM asset_transfers), 1), (SELECT COUNT(*) > 0 FROM asset_transfers))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('maintenance_records', 'id'), COALESCE((SELECT MAX(id) FROM maintenance_records), 1), (SELECT COUNT(*) > 0 FROM maintenance_records))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('asset_disposals', 'id'), COALESCE((SELECT MAX(id) FROM asset_disposals), 1), (SELECT COUNT(*) > 0 FROM asset_disposals))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), (SELECT COUNT(*) > 0 FROM users))`
    );
    await tx.execute(
      sql`SELECT setval(pg_get_serial_sequence('audit_logs', 'id'), COALESCE((SELECT MAX(id) FROM audit_logs), 1), (SELECT COUNT(*) > 0 FROM audit_logs))`
    );

    // 8. Record the restore action in audit logs
    await tx.insert(auditLogs).values({
      entityType: 'system_backup',
      entityId: 'BACKUP_RESTORE',
      action: 'INSERT',
      summary: `Restored software backup from ${parsed.data.exportedAt} (${data.assets.length} assets, ${data.assetBills.length} bills, ${validTransfers.length} transfers, ${validMaintenance.length} maintenance records).`,
      newData: {
        sourceExportedAt: parsed.data.exportedAt,
        restoredUsers: options.restoreUsers,
        assetsCount: data.assets.length,
        billsCount: data.assetBills.length,
      },
      changedByUid: actor.uid,
      changedByEmail: actor.email,
    });
  });

  const summary = await getBackupSummary();

  return {
    restoredAt,
    restoredUsers: options.restoreUsers,
    counts: summary.counts,
  };
}
