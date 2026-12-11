import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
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
import {
  calculateAssetDepreciation,
  calculateExpiryDate,
  type DepreciationMethod,
} from '../shared/depreciation.ts';
import { resolveUserPermissions } from '../shared/permissions.ts';
import type {
  AssetBillDTO,
  AssetCondition,
  AssetDisposalDTO,
  AssetDTO,
  AssetStatus,
  AssetTransferDTO,
  AssetVerificationDTO,
  AuditLogDTO,
  DashboardResponse,
  DisposalType,
  LookupsBundle,
  MaintenanceRecordDTO,
  MaintenanceStatus,
  MaintenanceType,
  ScanSource,
  UserPermissions,
  UserProfile,
  UserRole,
  VerificationStatus,
} from '../shared/types.ts';

export interface ActorContext {
  uid: string;
  email: string;
}

function makeUniqueLookupCode(
  prefix: string,
  name: string,
  existingCodes: Set<string>
): string {
  const slug =
    name
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 14) || 'ITEM';
  let candidate = `${prefix}-${slug}`;
  let idx = 2;
  while (existingCodes.has(candidate.toUpperCase())) {
    candidate = `${prefix}-${slug.slice(0, 10)}-${idx}`;
    idx += 1;
  }
  existingCodes.add(candidate.toUpperCase());
  return candidate;
}

function mapAssetRow(
  row: typeof assets.$inferSelect,
  catMap: Map<number, typeof assetCategories.$inferSelect>,
  grpMap: Map<number, typeof assetGroups.$inferSelect>,
  locMap: Map<number, typeof locations.$inferSelect>,
  deptMap: Map<number, typeof departments.$inferSelect>,
  billCount = 0
): AssetDTO {
  const cat = catMap.get(row.categoryId);
  const grp = row.groupId ? grpMap.get(row.groupId) : undefined;
  const loc = locMap.get(row.locationId);
  const dept = deptMap.get(row.departmentId);

  return {
    id: row.id,
    assetCode: row.assetCode,
    description: row.description,
    categoryId: row.categoryId,
    categoryName: cat?.name ?? 'Uncategorized',
    categoryCode: cat?.code ?? '',
    groupId: row.groupId ?? null,
    groupName: grp?.name ?? null,
    locationId: row.locationId,
    locationName: loc?.name ?? 'Unknown',
    locationCode: loc?.code ?? '',
    departmentId: row.departmentId,
    departmentName: dept?.name ?? 'Unknown',
    departmentCode: dept?.code ?? '',
    assetUser: row.assetUser,
    movement: row.movement ?? null,
    purchaseDate: row.purchaseDate,
    discardFlag: row.discardFlag,
    cost: Number(row.cost),
    useDate: row.useDate,
    estimatedLifeYears: Number(row.estimatedLifeYears),
    expiryDate: row.expiryDate ?? null,
    quantity: row.quantity,
    remarks: row.remarks ?? null,
    salvageValue: Number(row.salvageValue),
    depreciationMethod: (row.depreciationMethod as DepreciationMethod) || 'straight_line',
    status: (row.status as AssetStatus) || 'active',
    serialNumber: row.serialNumber ?? null,
    vendor: row.vendor ?? null,
    notes: row.notes ?? null,
    billCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getLookups(): Promise<LookupsBundle> {
  try {
    const [
      deptRows,
      locRows,
      catRows,
      grpRows,
      vendorRows,
      assetUserRows,
      assetCodeRows,
      assetMetaRows,
    ] = await Promise.all([
      db.select().from(departments).orderBy(departments.name),
      db.select().from(locations).orderBy(locations.name),
      db.select().from(assetCategories).orderBy(assetCategories.name),
      db.select().from(assetGroups).orderBy(assetGroups.name),
      db.select().from(vendors).orderBy(vendors.name),
      db.select().from(assetUsers).orderBy(assetUsers.name),
      db.select().from(assetCodes).orderBy(assetCodes.code),
      db
        .select({
          vendor: assets.vendor,
          assetUser: assets.assetUser,
          assetCode: assets.assetCode,
        })
        .from(assets),
    ]);

    const vendorList = vendorRows.map((v) => ({
      id: v.id,
      code: v.code,
      name: v.name,
    }));
    const seenVendors = new Set(vendorList.map((v) => v.name.toLowerCase()));
    let syntheticVendorIdx = 1;

    const userList = assetUserRows.map((u) => ({
      id: u.id,
      code: u.code,
      name: u.name,
    }));
    const seenUsers = new Set(userList.map((u) => u.name.toLowerCase()));
    let syntheticUserIdx = 1;

    const usedAssetCodeSet = new Set<string>();
    for (const row of assetMetaRows) {
      const vName = row.vendor?.trim();
      if (vName && !seenVendors.has(vName.toLowerCase())) {
        seenVendors.add(vName.toLowerCase());
        vendorList.push({
          id: -syntheticVendorIdx,
          code: 'REG',
          name: vName,
        });
        syntheticVendorIdx += 1;
      }

      const uName = row.assetUser?.trim();
      if (uName && !seenUsers.has(uName.toLowerCase())) {
        seenUsers.add(uName.toLowerCase());
        userList.push({
          id: -syntheticUserIdx,
          code: 'REG',
          name: uName,
        });
        syntheticUserIdx += 1;
      }

      const codeVal = row.assetCode?.trim().toUpperCase();
      if (codeVal) {
        usedAssetCodeSet.add(codeVal);
      }
    }

    vendorList.sort((a, b) => a.name.localeCompare(b.name));
    userList.sort((a, b) => a.name.localeCompare(b.name));

    const codeList = assetCodeRows.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      inUse: usedAssetCodeSet.has(c.code.toUpperCase()),
    }));
    const seenCodes = new Set(codeList.map((c) => c.code.toUpperCase()));
    let syntheticCodeIdx = 1;
    for (const codeVal of usedAssetCodeSet) {
      if (!seenCodes.has(codeVal)) {
        seenCodes.add(codeVal);
        codeList.push({
          id: -syntheticCodeIdx,
          code: codeVal,
          name: codeVal,
          inUse: true,
        });
        syntheticCodeIdx += 1;
      }
    }
    codeList.sort((a, b) => {
      if (Boolean(a.inUse) !== Boolean(b.inUse)) {
        return a.inUse ? 1 : -1;
      }
      return a.code.localeCompare(b.code);
    });

    return {
      departments: deptRows.map((d) => ({ id: d.id, code: d.code, name: d.name })),
      locations: locRows.map((l) => ({
        id: l.id,
        code: l.code,
        name: l.name,
        address: l.address,
      })),
      categories: catRows.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        defaultLifeYears: c.defaultLifeYears,
      })),
      groups: grpRows.map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        categoryId: g.categoryId,
      })),
      vendors: vendorList,
      assetUsers: userList,
      assetCodes: codeList,
    };
  } catch (error) {
    console.error('Failed to fetch lookups:', error);
    throw new Error('Unable to load reference lookups.', { cause: error });
  }
}

export async function createLookup(
  type:
    | 'departments'
    | 'locations'
    | 'categories'
    | 'groups'
    | 'vendors'
    | 'asset_users'
    | 'asset_codes',
  payload: {
    code?: string;
    name: string;
    address?: string | null;
    defaultLifeYears?: number;
    categoryId?: number | null;
  },
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const trimmedName = payload.name.trim();
      const explicitCode = payload.code?.trim().toUpperCase() || '';
      let created: { id: number; code: string; name: string };

      if (type === 'departments') {
        const existing = await tx.select().from(departments);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((r) => r.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('DEPT', trimmedName, usedCodes);
        const [row] = await tx
          .insert(departments)
          .values({
            code: resolvedCode,
            name: trimmedName,
          })
          .returning();
        created = row;
      } else if (type === 'locations') {
        const existing = await tx.select().from(locations);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((r) => r.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('LOC', trimmedName, usedCodes);
        const [row] = await tx
          .insert(locations)
          .values({
            code: resolvedCode,
            name: trimmedName,
            address: payload.address?.trim() || null,
          })
          .returning();
        created = row;
      } else if (type === 'categories') {
        const existing = await tx.select().from(assetCategories);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((r) => r.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('CAT', trimmedName, usedCodes);
        const [row] = await tx
          .insert(assetCategories)
          .values({
            code: resolvedCode,
            name: trimmedName,
            defaultLifeYears: payload.defaultLifeYears ?? 5,
          })
          .returning();
        created = row;
      } else if (type === 'groups') {
        const existing = await tx.select().from(assetGroups);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((r) => r.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('GRP', trimmedName, usedCodes);
        const [row] = await tx
          .insert(assetGroups)
          .values({
            code: resolvedCode,
            name: trimmedName,
            categoryId: payload.categoryId ?? null,
          })
          .returning();
        created = row;
      } else if (type === 'vendors') {
        const existing = await tx.select().from(vendors);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((v) => v.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('VND', trimmedName, usedCodes);
        const [row] = await tx
          .insert(vendors)
          .values({
            code: resolvedCode,
            name: trimmedName,
          })
          .returning();
        created = row;
      } else if (type === 'asset_users') {
        const existing = await tx.select().from(assetUsers);
        const byName = existing.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (byName) return byName;
        const usedCodes = new Set(existing.map((u) => u.code.toUpperCase()));
        const resolvedCode =
          explicitCode || makeUniqueLookupCode('USR', trimmedName, usedCodes);
        const [row] = await tx
          .insert(assetUsers)
          .values({
            code: resolvedCode,
            name: trimmedName,
          })
          .returning();
        created = row;
      } else {
        const normalizedCode = (explicitCode || trimmedName).toUpperCase();
        const existingAsset = await tx
          .select({ id: assets.id })
          .from(assets)
          .where(eq(assets.assetCode, normalizedCode))
          .limit(1);
        if (existingAsset.length > 0) {
          throw new Error(
            `Asset code '${normalizedCode}' is already assigned to an existing asset.`
          );
        }
        const [existingCode] = await tx
          .select()
          .from(assetCodes)
          .where(eq(assetCodes.code, normalizedCode))
          .limit(1);
        if (existingCode) {
          return { ...existingCode, inUse: false };
        }
        const [row] = await tx
          .insert(assetCodes)
          .values({
            code: normalizedCode,
            name: normalizedCode,
          })
          .returning();
        created = row;
      }

      await tx.insert(auditLogs).values({
        entityType: 'lookups',
        entityId: `${type}:${created.id}`,
        action: 'INSERT',
        summary: `Added ${type} item '${created.name}' (${created.code}).`,
        newData: created as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return type === 'asset_codes' ? { ...created, inUse: false } : created;
    });
  } catch (error) {
    console.error('Failed to create lookup:', error);
    throw new Error(
      error instanceof Error && error.message.includes('already assigned')
        ? error.message
        : 'Failed to save reference entry. Ensure code and name are unique.',
      { cause: error }
    );
  }
}

export async function listAssets(): Promise<AssetDTO[]> {
  try {
    const [assetRows, deptRows, locRows, catRows, grpRows, billRows] =
      await Promise.all([
        db.select().from(assets).orderBy(desc(assets.createdAt), assets.assetCode),
        db.select().from(departments),
        db.select().from(locations),
        db.select().from(assetCategories),
        db.select().from(assetGroups),
        db.select({ assetId: assetBills.assetId }).from(assetBills),
      ]);

    const catMap = new Map(catRows.map((c) => [c.id, c]));
    const grpMap = new Map(grpRows.map((g) => [g.id, g]));
    const locMap = new Map(locRows.map((l) => [l.id, l]));
    const deptMap = new Map(deptRows.map((d) => [d.id, d]));
    const billCountMap = new Map<number, number>();
    for (const b of billRows) {
      billCountMap.set(b.assetId, (billCountMap.get(b.assetId) ?? 0) + 1);
    }

    return assetRows.map((row) =>
      mapAssetRow(
        row,
        catMap,
        grpMap,
        locMap,
        deptMap,
        billCountMap.get(row.id) ?? 0
      )
    );
  } catch (error) {
    console.error('Failed to list assets:', error);
    throw new Error('Unable to load asset register.', { cause: error });
  }
}

export async function getAssetDetails(assetId: number) {
  try {
    const [assetRow] = await db
      .select()
      .from(assets)
      .where(eq(assets.id, assetId))
      .limit(1);

    if (!assetRow) return null;

    const [
      deptRows,
      locRows,
      catRows,
      grpRows,
      transferRows,
      maintenanceRows,
      disposalRows,
      billRows,
    ] = await Promise.all([
      db.select().from(departments),
      db.select().from(locations),
      db.select().from(assetCategories),
      db.select().from(assetGroups),
      db
        .select()
        .from(assetTransfers)
        .where(eq(assetTransfers.assetId, assetId))
        .orderBy(desc(assetTransfers.transferDate), desc(assetTransfers.id)),
      db
        .select()
        .from(maintenanceRecords)
        .where(eq(maintenanceRecords.assetId, assetId))
        .orderBy(desc(maintenanceRecords.scheduledDate), desc(maintenanceRecords.id)),
      db
        .select()
        .from(assetDisposals)
        .where(eq(assetDisposals.assetId, assetId))
        .limit(1),
      db
        .select()
        .from(assetBills)
        .where(eq(assetBills.assetId, assetId))
        .orderBy(desc(assetBills.createdAt), desc(assetBills.id)),
    ]);

    const catMap = new Map(catRows.map((c) => [c.id, c]));
    const grpMap = new Map(grpRows.map((g) => [g.id, g]));
    const locMap = new Map(locRows.map((l) => [l.id, l]));
    const deptMap = new Map(deptRows.map((d) => [d.id, d]));

    const asset = mapAssetRow(
      assetRow,
      catMap,
      grpMap,
      locMap,
      deptMap,
      billRows.length
    );

    const transfers: AssetTransferDTO[] = transferRows.map((t) => ({
      id: t.id,
      assetId: t.assetId,
      assetCode: asset.assetCode,
      assetDescription: asset.description,
      fromLocationId: t.fromLocationId,
      fromLocationName: t.fromLocationId ? locMap.get(t.fromLocationId)?.name ?? null : null,
      toLocationId: t.toLocationId,
      toLocationName: locMap.get(t.toLocationId)?.name ?? 'Unknown',
      fromDepartmentId: t.fromDepartmentId,
      fromDepartmentName: t.fromDepartmentId
        ? deptMap.get(t.fromDepartmentId)?.name ?? null
        : null,
      toDepartmentId: t.toDepartmentId,
      toDepartmentName: deptMap.get(t.toDepartmentId)?.name ?? 'Unknown',
      fromUser: t.fromUser,
      toUser: t.toUser,
      transferDate: t.transferDate,
      reason: t.reason,
      approvedByEmail: t.approvedByEmail,
      createdAt: t.createdAt.toISOString(),
    }));

    const maintenance: MaintenanceRecordDTO[] = maintenanceRows.map((m) => ({
      id: m.id,
      assetId: m.assetId,
      assetCode: asset.assetCode,
      assetDescription: asset.description,
      maintenanceType: m.maintenanceType as MaintenanceType,
      title: m.title,
      description: m.description,
      scheduledDate: m.scheduledDate,
      completedDate: m.completedDate,
      nextDueDate: m.nextDueDate,
      cost: Number(m.cost),
      vendor: m.vendor,
      status: m.status as MaintenanceStatus,
      performedBy: m.performedBy,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    }));

    const disposal: AssetDisposalDTO | null = disposalRows[0]
      ? {
          id: disposalRows[0].id,
          assetId: disposalRows[0].assetId,
          assetCode: asset.assetCode,
          assetDescription: asset.description,
          originalCost: asset.cost,
          disposalType: disposalRows[0].disposalType as DisposalType,
          disposalDate: disposalRows[0].disposalDate,
          proceeds: Number(disposalRows[0].proceeds),
          bookValueAtDisposal: Number(disposalRows[0].bookValueAtDisposal),
          gainLoss: Number(disposalRows[0].gainLoss),
          reason: disposalRows[0].reason,
          approvedByEmail: disposalRows[0].approvedByEmail,
          createdAt: disposalRows[0].createdAt.toISOString(),
        }
      : null;

    const bills: AssetBillDTO[] = billRows.map((b) => ({
      id: b.id,
      assetId: b.assetId,
      fileName: b.fileName,
      mimeType: b.mimeType,
      fileSize: b.fileSize,
      dataUrl: b.dataUrl,
      uploadedByEmail: b.uploadedByEmail,
      createdAt: b.createdAt.toISOString(),
    }));

    return { asset, transfers, maintenance, disposal, bills };
  } catch (error) {
    console.error('Failed to fetch asset details:', error);
    throw new Error('Unable to load asset detail record.', { cause: error });
  }
}

export async function createAssetBill(
  assetId: number,
  input: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    dataUrl: string;
  },
  actor: ActorContext
): Promise<AssetBillDTO | null> {
  try {
    return await db.transaction(async (tx) => {
      const [assetRow] = await tx
        .select({ id: assets.id, assetCode: assets.assetCode })
        .from(assets)
        .where(eq(assets.id, assetId))
        .limit(1);

      if (!assetRow) {
        return null;
      }

      const [inserted] = await tx
        .insert(assetBills)
        .values({
          assetId,
          fileName: input.fileName.trim(),
          mimeType: input.mimeType,
          fileSize: input.fileSize,
          dataUrl: input.dataUrl,
          uploadedByEmail: actor.email,
        })
        .returning();

      await tx.insert(auditLogs).values({
        entityType: 'asset_bills',
        entityId: assetRow.assetCode,
        action: 'INSERT',
        summary: `Uploaded bill '${inserted.fileName}' for asset ${assetRow.assetCode}.`,
        newData: {
          billId: inserted.id,
          assetId,
          fileName: inserted.fileName,
          mimeType: inserted.mimeType,
          fileSize: inserted.fileSize,
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return {
        id: inserted.id,
        assetId: inserted.assetId,
        fileName: inserted.fileName,
        mimeType: inserted.mimeType,
        fileSize: inserted.fileSize,
        dataUrl: inserted.dataUrl,
        uploadedByEmail: inserted.uploadedByEmail,
        createdAt: inserted.createdAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('Failed to upload asset bill:', error);
    throw new Error('Unable to upload bill for this asset.', { cause: error });
  }
}

export async function deleteAssetBill(
  assetId: number,
  billId: number,
  actor: ActorContext
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(assetBills)
        .where(and(eq(assetBills.id, billId), eq(assetBills.assetId, assetId)))
        .limit(1);

      if (!existing) {
        return false;
      }

      const [assetRow] = await tx
        .select({ assetCode: assets.assetCode })
        .from(assets)
        .where(eq(assets.id, assetId))
        .limit(1);

      await tx.delete(assetBills).where(eq(assetBills.id, billId));

      await tx.insert(auditLogs).values({
        entityType: 'asset_bills',
        entityId: assetRow?.assetCode ?? String(assetId),
        action: 'DELETE',
        summary: `Removed bill '${existing.fileName}' from asset ${
          assetRow?.assetCode ?? assetId
        }.`,
        oldData: {
          billId: existing.id,
          assetId: existing.assetId,
          fileName: existing.fileName,
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return true;
    });
  } catch (error) {
    console.error('Failed to delete asset bill:', error);
    throw new Error('Unable to delete asset bill.', { cause: error });
  }
}

export interface AssetWriteInput {
  assetCode: string;
  description: string;
  categoryId: number;
  groupId: number | null;
  locationId: number;
  departmentId: number;
  assetUser: string;
  movement?: string | null;
  purchaseDate: string;
  discardFlag: boolean;
  cost: number;
  useDate: string;
  estimatedLifeYears: number;
  expiryDate?: string | null;
  quantity: number;
  remarks?: string | null;
  salvageValue: number;
  depreciationMethod: DepreciationMethod;
  status: AssetStatus;
  serialNumber?: string | null;
  vendor?: string | null;
  notes?: string | null;
}

export async function createAsset(input: AssetWriteInput, actor: ActorContext) {
  try {
    return await db.transaction(async (tx) => {
      const effectiveDiscard =
        input.discardFlag ||
        input.status === 'disposed' ||
        input.status === 'retired';
      const effectiveStatus: AssetStatus = effectiveDiscard
        ? input.status === 'retired'
          ? 'retired'
          : 'disposed'
        : input.status;
      const resolvedExpiry =
        input.expiryDate?.trim() ||
        calculateExpiryDate(input.purchaseDate, input.estimatedLifeYears);

      const [inserted] = await tx
        .insert(assets)
        .values({
          assetCode: input.assetCode.trim().toUpperCase(),
          description: input.description.trim(),
          categoryId: input.categoryId,
          groupId: input.groupId,
          locationId: input.locationId,
          departmentId: input.departmentId,
          assetUser: input.assetUser.trim(),
          movement: input.movement?.trim() || null,
          purchaseDate: input.purchaseDate,
          discardFlag: effectiveDiscard,
          cost: input.cost.toFixed(2),
          useDate: input.useDate,
          estimatedLifeYears: input.estimatedLifeYears.toFixed(2),
          expiryDate: resolvedExpiry,
          quantity: Math.max(1, Math.round(input.quantity || 1)),
          remarks: input.remarks?.trim() || null,
          salvageValue: input.salvageValue.toFixed(2),
          depreciationMethod: input.depreciationMethod,
          status: effectiveStatus,
          serialNumber: input.serialNumber?.trim() || null,
          vendor: input.vendor?.trim() || null,
          notes: input.notes?.trim() || null,
          createdByUid: actor.uid,
        })
        .returning();

      await tx.insert(auditLogs).values({
        entityType: 'assets',
        entityId: inserted.assetCode,
        action: 'INSERT',
        summary: `Created asset ${inserted.assetCode} (${inserted.description}).`,
        newData: inserted as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return inserted;
    });
  } catch (error) {
    console.error('Failed to create asset:', error);
    throw new Error(
      'Unable to create asset. Verify the Asset Code is unique and all references exist.',
      { cause: error }
    );
  }
}

export async function updateAsset(
  assetId: number,
  input: AssetWriteInput,
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, assetId))
        .limit(1);

      if (!existing) {
        return null;
      }

      const effectiveDiscard =
        input.discardFlag ||
        input.status === 'disposed' ||
        input.status === 'retired';
      const effectiveStatus: AssetStatus = effectiveDiscard
        ? input.status === 'retired'
          ? 'retired'
          : 'disposed'
        : input.status;
      const resolvedExpiry =
        input.expiryDate?.trim() ||
        calculateExpiryDate(input.purchaseDate, input.estimatedLifeYears);

      const [updated] = await tx
        .update(assets)
        .set({
          assetCode: input.assetCode.trim().toUpperCase(),
          description: input.description.trim(),
          categoryId: input.categoryId,
          groupId: input.groupId,
          locationId: input.locationId,
          departmentId: input.departmentId,
          assetUser: input.assetUser.trim(),
          movement: input.movement?.trim() || null,
          purchaseDate: input.purchaseDate,
          discardFlag: effectiveDiscard,
          cost: input.cost.toFixed(2),
          useDate: input.useDate,
          estimatedLifeYears: input.estimatedLifeYears.toFixed(2),
          expiryDate: resolvedExpiry,
          quantity: Math.max(1, Math.round(input.quantity || 1)),
          remarks: input.remarks?.trim() || null,
          salvageValue: input.salvageValue.toFixed(2),
          depreciationMethod: input.depreciationMethod,
          status: effectiveStatus,
          serialNumber: input.serialNumber?.trim() || null,
          vendor: input.vendor?.trim() || null,
          notes: input.notes?.trim() || null,
          updatedAt: new Date(),
        })
        .where(eq(assets.id, assetId))
        .returning();

      if (!effectiveDiscard) {
        await tx
          .delete(assetDisposals)
          .where(eq(assetDisposals.assetId, assetId));
      }

      await tx.insert(auditLogs).values({
        entityType: 'assets',
        entityId: updated.assetCode,
        action: 'UPDATE',
        summary: `Updated asset ${updated.assetCode} (${updated.description}).`,
        oldData: existing as unknown as Record<string, unknown>,
        newData: updated as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return updated;
    });
  } catch (error) {
    console.error('Failed to update asset:', error);
    throw new Error('Unable to update asset record.', { cause: error });
  }
}

export async function deleteAsset(assetId: number, actor: ActorContext) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, assetId))
        .limit(1);

      if (!existing) {
        return false;
      }

      await tx.delete(assets).where(eq(assets.id, assetId));

      await tx.insert(auditLogs).values({
        entityType: 'assets',
        entityId: existing.assetCode,
        action: 'DELETE',
        summary: `Deleted asset ${existing.assetCode} (${existing.description}).`,
        oldData: existing as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return true;
    });
  } catch (error) {
    console.error('Failed to delete asset:', error);
    throw new Error('Unable to delete asset record.', { cause: error });
  }
}

export async function bulkDeleteAssets(assetIds: number[], actor: ActorContext) {
  try {
    const uniqueIds = Array.from(
      new Set(assetIds.filter((id) => Number.isInteger(id) && id > 0))
    );
    if (uniqueIds.length === 0) {
      return { deletedCount: 0, deletedCodes: [] as string[] };
    }

    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: assets.id, assetCode: assets.assetCode })
        .from(assets)
        .where(inArray(assets.id, uniqueIds));

      if (existing.length === 0) {
        return { deletedCount: 0, deletedCodes: [] as string[] };
      }

      const idsToDelete = existing.map((a) => a.id);
      const deletedCodes = existing.map((a) => a.assetCode);

      await tx.delete(assets).where(inArray(assets.id, idsToDelete));

      const previewCodes = deletedCodes.slice(0, 10).join(', ');
      const suffix =
        deletedCodes.length > 10 ? ` (+${deletedCodes.length - 10} more)` : '';

      await tx.insert(auditLogs).values({
        entityType: 'assets',
        entityId: `BULK-DELETE-${existing.length}`,
        action: 'DELETE',
        summary: `Bulk deleted ${existing.length} assets: ${previewCodes}${suffix}.`,
        oldData: { deletedIds: idsToDelete, deletedCodes },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return { deletedCount: existing.length, deletedCodes };
    });
  } catch (error) {
    console.error('Failed to bulk delete assets:', error);
    throw new Error('Unable to delete selected assets.', { cause: error });
  }
}

export async function clearAllAssets(actor: ActorContext) {
  try {
    return await db.transaction(async (tx) => {
      const [
        existingAssets,
        existingCodes,
        existingUsers,
        existingVendors,
        existingGroups,
        existingCategories,
        existingLocations,
        existingDepartments,
      ] = await Promise.all([
        tx.select({ id: assets.id, assetCode: assets.assetCode }).from(assets),
        tx.select({ id: assetCodes.id }).from(assetCodes),
        tx.select({ id: assetUsers.id }).from(assetUsers),
        tx.select({ id: vendors.id }).from(vendors),
        tx.select({ id: assetGroups.id }).from(assetGroups),
        tx.select({ id: assetCategories.id }).from(assetCategories),
        tx.select({ id: locations.id }).from(locations),
        tx.select({ id: departments.id }).from(departments),
      ]);

      const clearedLookupsCount =
        existingCodes.length +
        existingUsers.length +
        existingVendors.length +
        existingGroups.length +
        existingCategories.length +
        existingLocations.length +
        existingDepartments.length;

      if (existingAssets.length === 0 && clearedLookupsCount === 0) {
        return { deletedCount: 0, clearedLookupsCount: 0 };
      }

      // Delete assets first (cascades bills, transfers, maintenance, disposals),
      // then clear all Register New Asset lookup tables in foreign-key order.
      await tx.delete(assets);
      await tx.delete(assetCodes);
      await tx.delete(assetUsers);
      await tx.delete(vendors);
      await tx.delete(assetGroups);
      await tx.delete(assetCategories);
      await tx.delete(locations);
      await tx.delete(departments);

      await tx.insert(auditLogs).values({
        entityType: 'assets',
        entityId: 'CLEAR-ALL',
        action: 'DELETE',
        summary: `Cleared all ${existingAssets.length} assets and ${clearedLookupsCount} register lookup entries (categories, groups, locations, departments, users, vendors, codes).`,
        oldData: {
          deletedCount: existingAssets.length,
          clearedLookupsCount,
          sampleCodes: existingAssets.slice(0, 20).map((a) => a.assetCode),
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return { deletedCount: existingAssets.length, clearedLookupsCount };
    });
  } catch (error) {
    console.error('Failed to clear all assets:', error);
    throw new Error('Unable to clear asset register.', { cause: error });
  }
}

export interface BulkImportRow {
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
  depreciationMethod: DepreciationMethod;
  serialNumber?: string;
  vendor?: string;
}

export async function bulkImportAssets(
  rows: BulkImportRow[],
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const [existingAssets, catRows, grpRows, locRows, deptRows] =
        await Promise.all([
          tx.select({ assetCode: assets.assetCode }).from(assets),
          tx.select().from(assetCategories),
          tx.select().from(assetGroups),
          tx.select().from(locations),
          tx.select().from(departments),
        ]);

      const existingCodes = new Set(
        existingAssets.map((a) => a.assetCode.toUpperCase())
      );

      const catByNameOrCode = new Map<string, number>();
      const usedCatCodes = new Set<string>();
      for (const c of catRows) {
        catByNameOrCode.set(c.name.toLowerCase(), c.id);
        catByNameOrCode.set(c.code.toLowerCase(), c.id);
        usedCatCodes.add(c.code.toUpperCase());
      }

      const grpByNameOrCode = new Map<string, number>();
      const usedGrpCodes = new Set<string>();
      for (const g of grpRows) {
        grpByNameOrCode.set(g.name.toLowerCase(), g.id);
        grpByNameOrCode.set(g.code.toLowerCase(), g.id);
        usedGrpCodes.add(g.code.toUpperCase());
      }

      const locByNameOrCode = new Map<string, number>();
      const usedLocCodes = new Set<string>();
      for (const l of locRows) {
        locByNameOrCode.set(l.name.toLowerCase(), l.id);
        locByNameOrCode.set(l.code.toLowerCase(), l.id);
        usedLocCodes.add(l.code.toUpperCase());
      }

      const deptByNameOrCode = new Map<string, number>();
      const usedDeptCodes = new Set<string>();
      for (const d of deptRows) {
        deptByNameOrCode.set(d.name.toLowerCase(), d.id);
        deptByNameOrCode.set(d.code.toLowerCase(), d.id);
        usedDeptCodes.add(d.code.toUpperCase());
      }

      let importedCount = 0;
      const skipped: Array<{ assetCode: string; reason: string }> = [];
      const rowsToInsert: Array<typeof assets.$inferInsert> = [];

      for (const row of rows) {
        const normalizedCode = row.assetCode.trim().toUpperCase();
        if (existingCodes.has(normalizedCode)) {
          skipped.push({
            assetCode: normalizedCode,
            reason: 'Asset Code already exists in register.',
          });
          continue;
        }

        const catName = row.category.trim();
        let categoryId = catByNameOrCode.get(catName.toLowerCase());
        if (!categoryId) {
          const code = makeUniqueLookupCode('CAT', catName, usedCatCodes);
          const [newCat] = await tx
            .insert(assetCategories)
            .values({
              code,
              name: catName,
              defaultLifeYears: Math.max(1, Math.round(row.estimatedLifeYears || 5)),
            })
            .onConflictDoNothing()
            .returning();
          if (newCat) {
            categoryId = newCat.id;
            catByNameOrCode.set(newCat.name.toLowerCase(), newCat.id);
          } else {
            const [fallback] = await tx
              .select()
              .from(assetCategories)
              .where(eq(assetCategories.name, catName))
              .limit(1);
            categoryId = fallback?.id;
          }
        }

        let groupId: number | null = null;
        if (row.group && row.group.trim()) {
          const grpName = row.group.trim();
          groupId = grpByNameOrCode.get(grpName.toLowerCase()) ?? null;
          if (!groupId) {
            const code = makeUniqueLookupCode('GRP', grpName, usedGrpCodes);
            const [newGrp] = await tx
              .insert(assetGroups)
              .values({
                code,
                name: grpName,
                categoryId: categoryId ?? null,
              })
              .onConflictDoNothing()
              .returning();
            if (newGrp) {
              groupId = newGrp.id;
              grpByNameOrCode.set(newGrp.name.toLowerCase(), newGrp.id);
            } else {
              const [fallback] = await tx
                .select()
                .from(assetGroups)
                .where(eq(assetGroups.name, grpName))
                .limit(1);
              groupId = fallback?.id ?? null;
            }
          }
        }

        const locName = row.location.trim();
        let locationId = locByNameOrCode.get(locName.toLowerCase());
        if (!locationId) {
          const code = makeUniqueLookupCode('LOC', locName, usedLocCodes);
          const [newLoc] = await tx
            .insert(locations)
            .values({ code, name: locName })
            .onConflictDoNothing()
            .returning();
          if (newLoc) {
            locationId = newLoc.id;
            locByNameOrCode.set(newLoc.name.toLowerCase(), newLoc.id);
          } else {
            const [fallback] = await tx
              .select()
              .from(locations)
              .where(eq(locations.name, locName))
              .limit(1);
            locationId = fallback?.id;
          }
        }

        const deptName = row.department.trim();
        let departmentId = deptByNameOrCode.get(deptName.toLowerCase());
        if (!departmentId) {
          const code = makeUniqueLookupCode('DEPT', deptName, usedDeptCodes);
          const [newDept] = await tx
            .insert(departments)
            .values({ code, name: deptName })
            .onConflictDoNothing()
            .returning();
          if (newDept) {
            departmentId = newDept.id;
            deptByNameOrCode.set(newDept.name.toLowerCase(), newDept.id);
          } else {
            const [fallback] = await tx
              .select()
              .from(departments)
              .where(eq(departments.name, deptName))
              .limit(1);
            departmentId = fallback?.id;
          }
        }

        if (!categoryId || !locationId || !departmentId) {
          skipped.push({
            assetCode: normalizedCode,
            reason: 'Could not resolve category, location, or department.',
          });
          continue;
        }

        const resolvedExpiry =
          row.expiryDate?.trim() ||
          calculateExpiryDate(row.purchaseDate, row.estimatedLifeYears);
        const effectiveStatus: AssetStatus = row.discardFlag
          ? 'disposed'
          : 'active';

        rowsToInsert.push({
          assetCode: normalizedCode,
          description: row.description.trim(),
          categoryId,
          groupId,
          locationId,
          departmentId,
          assetUser: row.assetUser.trim(),
          movement: row.movement?.trim() || null,
          purchaseDate: row.purchaseDate,
          discardFlag: row.discardFlag,
          cost: row.cost.toFixed(2),
          useDate: row.useDate,
          estimatedLifeYears: row.estimatedLifeYears.toFixed(2),
          expiryDate: resolvedExpiry,
          quantity: Math.max(1, Math.round(row.quantity || 1)),
          remarks: row.remarks?.trim() || null,
          salvageValue: row.salvageValue.toFixed(2),
          depreciationMethod: row.depreciationMethod,
          status: effectiveStatus,
          serialNumber: row.serialNumber?.trim() || null,
          vendor: row.vendor?.trim() || null,
          createdByUid: actor.uid,
        });

        existingCodes.add(normalizedCode);
        importedCount += 1;
      }

      const INSERT_CHUNK_SIZE = 250;
      for (let i = 0; i < rowsToInsert.length; i += INSERT_CHUNK_SIZE) {
        await tx
          .insert(assets)
          .values(rowsToInsert.slice(i, i + INSERT_CHUNK_SIZE));
      }

      if (importedCount > 0) {
        await tx.insert(auditLogs).values({
          entityType: 'assets',
          entityId: `BULK-${importedCount}`,
          action: 'INSERT',
          summary: `Imported ${importedCount} assets via Excel upload (${skipped.length} skipped).`,
          newData: { importedCount, skippedCount: skipped.length },
          changedByUid: actor.uid,
          changedByEmail: actor.email,
        });
      }

      return { importedCount, skipped };
    });
  } catch (error) {
    console.error('Bulk import failed:', error);
    throw new Error('Excel import failed while saving records.', {
      cause: error,
    });
  }
}

export async function listTransfers(): Promise<AssetTransferDTO[]> {
  try {
    const [transferRows, assetRows, locRows, deptRows] = await Promise.all([
      db
        .select()
        .from(assetTransfers)
        .orderBy(desc(assetTransfers.transferDate), desc(assetTransfers.id)),
      db.select().from(assets),
      db.select().from(locations),
      db.select().from(departments),
    ]);

    const assetMap = new Map(assetRows.map((a) => [a.id, a]));
    const locMap = new Map(locRows.map((l) => [l.id, l]));
    const deptMap = new Map(deptRows.map((d) => [d.id, d]));

    return transferRows.map((t) => {
      const a = assetMap.get(t.assetId);
      return {
        id: t.id,
        assetId: t.assetId,
        assetCode: a?.assetCode ?? 'UNKNOWN',
        assetDescription: a?.description ?? '',
        fromLocationId: t.fromLocationId,
        fromLocationName: t.fromLocationId
          ? locMap.get(t.fromLocationId)?.name ?? null
          : null,
        toLocationId: t.toLocationId,
        toLocationName: locMap.get(t.toLocationId)?.name ?? 'Unknown',
        fromDepartmentId: t.fromDepartmentId,
        fromDepartmentName: t.fromDepartmentId
          ? deptMap.get(t.fromDepartmentId)?.name ?? null
          : null,
        toDepartmentId: t.toDepartmentId,
        toDepartmentName: deptMap.get(t.toDepartmentId)?.name ?? 'Unknown',
        fromUser: t.fromUser,
        toUser: t.toUser,
        transferDate: t.transferDate,
        reason: t.reason,
        approvedByEmail: t.approvedByEmail,
        createdAt: t.createdAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('Failed to list transfers:', error);
    throw new Error('Unable to load transfer history.', { cause: error });
  }
}

export async function createTransfer(
  input: {
    assetId: number;
    toLocationId: number;
    toDepartmentId: number;
    toUser: string;
    transferDate: string;
    reason: string;
  },
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const [asset] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, input.assetId))
        .limit(1);

      if (!asset) {
        throw new Error('Asset not found.');
      }
      if (asset.status === 'disposed' || asset.status === 'retired') {
        throw new Error('Cannot transfer a disposed or retired asset.');
      }

      const [toLoc] = await tx
        .select()
        .from(locations)
        .where(eq(locations.id, input.toLocationId))
        .limit(1);

      const [transfer] = await tx
        .insert(assetTransfers)
        .values({
          assetId: asset.id,
          fromLocationId: asset.locationId,
          toLocationId: input.toLocationId,
          fromDepartmentId: asset.departmentId,
          toDepartmentId: input.toDepartmentId,
          fromUser: asset.assetUser,
          toUser: input.toUser.trim(),
          transferDate: input.transferDate,
          reason: input.reason.trim(),
          approvedByEmail: actor.email,
          createdByUid: actor.uid,
        })
        .returning();

      await tx
        .update(assets)
        .set({
          locationId: input.toLocationId,
          departmentId: input.toDepartmentId,
          assetUser: input.toUser.trim(),
          movement: `Transferred to ${toLoc?.name ?? 'New Location'} (${input.transferDate})`,
          updatedAt: new Date(),
        })
        .where(eq(assets.id, asset.id));

      await tx.insert(auditLogs).values({
        entityType: 'asset_transfers',
        entityId: asset.assetCode,
        action: 'INSERT',
        summary: `Transferred ${asset.assetCode} from '${asset.assetUser || 'Unassigned'}' to '${input.toUser.trim()}'.`,
        oldData: {
          locationId: asset.locationId,
          departmentId: asset.departmentId,
          assetUser: asset.assetUser,
        },
        newData: {
          locationId: input.toLocationId,
          departmentId: input.toDepartmentId,
          assetUser: input.toUser.trim(),
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return transfer;
    });
  } catch (error) {
    console.error('Failed to execute transfer:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to complete asset transfer.',
      { cause: error }
    );
  }
}

export async function listMaintenance(): Promise<MaintenanceRecordDTO[]> {
  try {
    const [rows, assetRows] = await Promise.all([
      db
        .select()
        .from(maintenanceRecords)
        .orderBy(desc(maintenanceRecords.scheduledDate), desc(maintenanceRecords.id)),
      db.select().from(assets),
    ]);

    const assetMap = new Map(assetRows.map((a) => [a.id, a]));
    return rows.map((m) => {
      const a = assetMap.get(m.assetId);
      return {
        id: m.id,
        assetId: m.assetId,
        assetCode: a?.assetCode ?? 'UNKNOWN',
        assetDescription: a?.description ?? '',
        maintenanceType: m.maintenanceType as MaintenanceType,
        title: m.title,
        description: m.description,
        scheduledDate: m.scheduledDate,
        completedDate: m.completedDate,
        nextDueDate: m.nextDueDate,
        cost: Number(m.cost),
        vendor: m.vendor,
        status: m.status as MaintenanceStatus,
        performedBy: m.performedBy,
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('Failed to list maintenance records:', error);
    throw new Error('Unable to load maintenance log.', { cause: error });
  }
}

export async function createMaintenance(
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
) {
  try {
    return await db.transaction(async (tx) => {
      const [asset] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, input.assetId))
        .limit(1);

      if (!asset) {
        throw new Error('Selected asset not found.');
      }
      if (asset.status === 'disposed' || asset.status === 'retired') {
        throw new Error('Cannot schedule maintenance for a disposed or retired asset.');
      }

      const [record] = await tx
        .insert(maintenanceRecords)
        .values({
          assetId: asset.id,
          maintenanceType: input.maintenanceType,
          title: input.title.trim(),
          description: input.description?.trim() || null,
          scheduledDate: input.scheduledDate,
          completedDate:
            input.status === 'completed'
              ? new Date().toISOString().split('T')[0]
              : null,
          nextDueDate: input.nextDueDate || null,
          cost: input.cost.toFixed(2),
          vendor: input.vendor?.trim() || null,
          status: input.status,
          performedBy: input.performedBy?.trim() || null,
          createdByUid: actor.uid,
        })
        .returning();

      if (input.status === 'in_progress') {
        await tx
          .update(assets)
          .set({ status: 'in_maintenance', updatedAt: new Date() })
          .where(eq(assets.id, asset.id));
      }

      await tx.insert(auditLogs).values({
        entityType: 'maintenance_records',
        entityId: asset.assetCode,
        action: 'INSERT',
        summary: `Logged ${input.maintenanceType} maintenance '${record.title}' for ${asset.assetCode}.`,
        newData: record as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return record;
    });
  } catch (error) {
    console.error('Failed to create maintenance record:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to save maintenance work order.',
      { cause: error }
    );
  }
}

export async function updateMaintenanceStatus(
  id: number,
  input: {
    status: MaintenanceStatus;
    completedDate?: string | null;
    cost?: number;
    performedBy?: string | null;
    nextDueDate?: string | null;
  },
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(maintenanceRecords)
        .where(eq(maintenanceRecords.id, id))
        .limit(1);

      if (!existing) return null;

      const [asset] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, existing.assetId))
        .limit(1);

      const completedDate =
        input.status === 'completed'
          ? input.completedDate || new Date().toISOString().split('T')[0]
          : input.completedDate ?? existing.completedDate;

      const [updated] = await tx
        .update(maintenanceRecords)
        .set({
          status: input.status,
          completedDate,
          cost: input.cost !== undefined ? input.cost.toFixed(2) : existing.cost,
          performedBy:
            input.performedBy !== undefined
              ? input.performedBy?.trim() || null
              : existing.performedBy,
          nextDueDate:
            input.nextDueDate !== undefined
              ? input.nextDueDate || null
              : existing.nextDueDate,
          updatedAt: new Date(),
        })
        .where(eq(maintenanceRecords.id, id))
        .returning();

      if (asset && asset.status !== 'disposed' && asset.status !== 'retired') {
        if (input.status === 'in_progress') {
          await tx
            .update(assets)
            .set({ status: 'in_maintenance', updatedAt: new Date() })
            .where(eq(assets.id, asset.id));
        } else if (input.status === 'completed' || input.status === 'cancelled') {
          const openInProgress = await tx
            .select()
            .from(maintenanceRecords)
            .where(
              and(
                eq(maintenanceRecords.assetId, asset.id),
                eq(maintenanceRecords.status, 'in_progress')
              )
            );
          if (openInProgress.length === 0) {
            await tx
              .update(assets)
              .set({ status: 'active', updatedAt: new Date() })
              .where(eq(assets.id, asset.id));
          }
        }
      }

      await tx.insert(auditLogs).values({
        entityType: 'maintenance_records',
        entityId: asset?.assetCode ?? String(id),
        action: 'UPDATE',
        summary: `Updated maintenance '${updated.title}' status from ${existing.status} to ${updated.status}.`,
        oldData: existing as unknown as Record<string, unknown>,
        newData: updated as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return updated;
    });
  } catch (error) {
    console.error('Failed to update maintenance:', error);
    throw new Error('Unable to update maintenance status.', { cause: error });
  }
}

export async function listDisposals(): Promise<AssetDisposalDTO[]> {
  try {
    const [disposalRows, assetRows] = await Promise.all([
      db
        .select()
        .from(assetDisposals)
        .orderBy(desc(assetDisposals.disposalDate), desc(assetDisposals.id)),
      db.select().from(assets),
    ]);

    const disposalByAssetId = new Map(disposalRows.map((d) => [d.assetId, d]));
    const combined: AssetDisposalDTO[] = [];

    for (const a of assetRows) {
      const isDisposedOrDiscarded =
        a.discardFlag || a.status === 'disposed' || a.status === 'retired';
      if (!isDisposedOrDiscarded) continue;

      const d = disposalByAssetId.get(a.id);
      if (d) {
        combined.push({
          id: d.id,
          assetId: d.assetId,
          assetCode: a.assetCode,
          assetDescription: a.description,
          originalCost: Number(a.cost),
          disposalType: d.disposalType as DisposalType,
          disposalDate: d.disposalDate,
          proceeds: Number(d.proceeds),
          bookValueAtDisposal: Number(d.bookValueAtDisposal),
          gainLoss: Number(d.gainLoss),
          reason: d.reason,
          approvedByEmail: d.approvedByEmail,
          createdAt: d.createdAt.toISOString(),
        });
      } else {
        const disposalDate = a.updatedAt.toISOString().slice(0, 10);
        const dep = calculateAssetDepreciation(
          Number(a.cost),
          Number(a.salvageValue),
          a.useDate,
          Number(a.estimatedLifeYears),
          (a.depreciationMethod as DepreciationMethod) || 'straight_line',
          new Date(disposalDate)
        );
        const bookValue = dep.currentBookValue;
        const gainLoss = Number((0 - bookValue).toFixed(2));
        combined.push({
          id: -a.id,
          assetId: a.id,
          assetCode: a.assetCode,
          assetDescription: a.description,
          originalCost: Number(a.cost),
          disposalType: a.status === 'retired' ? 'retired' : 'discarded',
          disposalDate,
          proceeds: 0,
          bookValueAtDisposal: bookValue,
          gainLoss,
          reason:
            a.remarks?.trim() ||
            a.movement?.trim() ||
            (a.status === 'retired'
              ? 'Marked retired in Asset Register'
              : 'Marked discarded in Asset Register'),
          approvedByEmail: null,
          createdAt: a.updatedAt.toISOString(),
        });
      }
    }

    combined.sort(
      (a, b) =>
        b.disposalDate.localeCompare(a.disposalDate) ||
        a.assetCode.localeCompare(b.assetCode)
    );

    return combined;
  } catch (error) {
    console.error('Failed to list disposals:', error);
    throw new Error('Unable to load asset disposal records.', { cause: error });
  }
}

export async function createDisposal(
  input: {
    assetId: number;
    disposalType: DisposalType;
    disposalDate: string;
    proceeds: number;
    reason: string;
  },
  actor: ActorContext
) {
  try {
    return await db.transaction(async (tx) => {
      const [asset] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, input.assetId))
        .limit(1);

      if (!asset) {
        throw new Error('Asset not found.');
      }
      if (
        asset.discardFlag ||
        asset.status === 'disposed' ||
        asset.status === 'retired'
      ) {
        throw new Error('This asset has already been disposed or retired.');
      }

      const dep = calculateAssetDepreciation(
        Number(asset.cost),
        Number(asset.salvageValue),
        asset.useDate,
        Number(asset.estimatedLifeYears),
        (asset.depreciationMethod as DepreciationMethod) || 'straight_line',
        new Date(input.disposalDate)
      );

      const proceeds = Math.max(0, Number(input.proceeds) || 0);
      const bookValue = dep.currentBookValue;
      const gainLoss = Number((proceeds - bookValue).toFixed(2));
      const nextStatus: AssetStatus =
        input.disposalType === 'retired' ? 'retired' : 'disposed';

      const [disposal] = await tx
        .insert(assetDisposals)
        .values({
          assetId: asset.id,
          disposalType: input.disposalType,
          disposalDate: input.disposalDate,
          proceeds: proceeds.toFixed(2),
          bookValueAtDisposal: bookValue.toFixed(2),
          gainLoss: gainLoss.toFixed(2),
          reason: input.reason.trim(),
          approvedByEmail: actor.email,
          createdByUid: actor.uid,
        })
        .returning();

      await tx
        .update(assets)
        .set({ status: nextStatus, discardFlag: true, updatedAt: new Date() })
        .where(eq(assets.id, asset.id));

      await tx.insert(auditLogs).values({
        entityType: 'asset_disposals',
        entityId: asset.assetCode,
        action: 'INSERT',
        summary: `Disposed ${asset.assetCode} (${input.disposalType}) with proceeds $${proceeds.toFixed(2)} and gain/loss $${gainLoss.toFixed(2)}.`,
        newData: disposal as unknown as Record<string, unknown>,
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return disposal;
    });
  } catch (error) {
    console.error('Failed to dispose asset:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to process asset disposal.',
      { cause: error }
    );
  }
}

function mapUserRow(u: typeof users.$inferSelect): UserProfile {
  const role = (u.role as UserRole) || 'viewer';
  return {
    id: u.id,
uid: u.uid,
username: u.username,
email: u.email,
    fullName: u.fullName,
    role,
    department: u.department,
    isActive: u.isActive,
    permissions: resolveUserPermissions(role, u.permissions),
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

export async function listUsers(): Promise<UserProfile[]> {
  try {
    const rows = await db
      .select()
      .from(users)
      .orderBy(desc(users.createdAt), users.email);

    return rows.map(mapUserRow);
  } catch (error) {
    console.error('Failed to list users:', error);
    throw new Error('Unable to load user directory.', { cause: error });
  }
}

export async function createUserByAdmin(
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
  try {
    const normalizedUsername = input.username.trim().toLowerCase();
    const normalizedEmail = input.email.trim().toLowerCase();
    const cleanName = input.fullName.trim();

    const resolvedPermissions = resolveUserPermissions(
      input.role,
      input.permissions
    );

    return await db.transaction(async (tx) => {
      const [existingEmail] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${normalizedEmail}`)
        .limit(1);

      if (existingEmail) {
        throw new Error('A user with this email address already exists.');
      }

      const [existingUsername] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.username}) = ${normalizedUsername}`)
        .limit(1);

      if (existingUsername) {
        throw new Error('This username is already taken.');
      }

      const [created] = await tx
        .insert(users)
        .values({
          uid: `local:${normalizedUsername}`,
          username: normalizedUsername,
          passwordHash: input.passwordHash,
          email: normalizedEmail,
          fullName: cleanName,
          role: input.role,
          department: input.department?.trim() || null,
          isActive: input.isActive ?? true,
          permissions: resolvedPermissions,
        })
        .returning();

      await tx.insert(auditLogs).values({
        entityType: 'users',
        entityId: String(created.id),
        action: 'INSERT',
        summary: `Admin created user ${created.username} (${created.role}).`,
        newData: {
          username: created.username,
          email: created.email,
          fullName: created.fullName,
          role: created.role,
          department: created.department,
          permissions: resolvedPermissions,
          isActive: created.isActive,
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return mapUserRow(created);
    });
  } catch (error) {
    console.error('Failed to create user:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to add user.',
      { cause: error }
    );
  }
}


export async function updateUserAccess(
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
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);

      if (!existing) return null;

      if (existing.uid === actor.uid && (!input.isActive || input.role !== 'admin')) {
        throw new Error(
          'You cannot demote or deactivate your own active Admin account.'
        );
      }

      const nextPermissions = resolveUserPermissions(
        input.role,
        input.permissions !== undefined ? input.permissions : existing.permissions
      );

      const [updated] = await tx
        .update(users)
        .set({
          role: input.role,
          fullName: input.fullName?.trim() || existing.fullName,
          department: input.department?.trim() || null,
          isActive: input.isActive,
          permissions: nextPermissions,
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetUserId))
        .returning();

      await tx.insert(auditLogs).values({
        entityType: 'users',
        entityId: updated.email,
        action: 'UPDATE',
        summary: `Updated user ${updated.email}: role='${updated.role}', active=${updated.isActive}.`,
        oldData: {
          role: existing.role,
          department: existing.department,
          isActive: existing.isActive,
          permissions: resolveUserPermissions(
            (existing.role as UserRole) || 'viewer',
            existing.permissions
          ),
        },
        newData: {
          role: updated.role,
          department: updated.department,
          isActive: updated.isActive,
          permissions: nextPermissions,
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return mapUserRow(updated);
    });
  } catch (error) {
    console.error('Failed to update user access:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to update user permissions.',
      { cause: error }
    );
  }
}

export async function deleteUserByAdmin(
  targetUserId: number,
  actor: ActorContext
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);

      if (!existing) return false;

      if (existing.uid === actor.uid) {
        throw new Error('You cannot remove your own active Admin account.');
      }

      await tx.delete(users).where(eq(users.id, targetUserId));

      await tx.insert(auditLogs).values({
        entityType: 'users',
        entityId: existing.email,
        action: 'DELETE',
        summary: `Removed user ${existing.email} (${existing.role}).`,
        oldData: {
          email: existing.email,
          fullName: existing.fullName,
          role: existing.role,
        },
        changedByUid: actor.uid,
        changedByEmail: actor.email,
      });

      return true;
    });
  } catch (error) {
    console.error('Failed to remove user:', error);
    throw new Error(
      error instanceof Error ? error.message : 'Unable to remove user.',
      { cause: error }
    );
  }
}

export async function listAuditLogs(limitCount = 150): Promise<AuditLogDTO[]> {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limitCount);

    return rows.map((r) => ({
      id: r.id,
      entityType: r.entityType,
      entityId: r.entityId,
      action: (r.action as 'INSERT' | 'UPDATE' | 'DELETE') || 'UPDATE',
      summary: r.summary,
      oldData: (r.oldData as Record<string, unknown> | null) ?? null,
      newData: (r.newData as Record<string, unknown> | null) ?? null,
      changedByUid: r.changedByUid,
      changedByEmail: r.changedByEmail,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed to load audit logs:', error);
    throw new Error('Unable to load audit trail.', { cause: error });
  }
}

export async function getDashboardData(): Promise<DashboardResponse> {
  try {
    const upcomingCutoff = new Date();
    upcomingCutoff.setDate(upcomingCutoff.getDate() + 14);
    const cutoffIso = upcomingCutoff.toISOString().split('T')[0];

    const [allAssets, alertRows, recentAudit] = await Promise.all([
      listAssets(),
      db
        .select()
        .from(maintenanceRecords)
        .where(
          and(
            inArray(maintenanceRecords.status, ['scheduled', 'in_progress']),
            lte(maintenanceRecords.scheduledDate, cutoffIso)
          )
        )
        .orderBy(maintenanceRecords.scheduledDate)
        .limit(8),
      listAuditLogs(8),
    ]);

    const assetMap = new Map(allAssets.map((a) => [a.id, a]));
    const maintenanceAlerts: MaintenanceRecordDTO[] = alertRows.map((m) => {
      const a = assetMap.get(m.assetId);
      return {
        id: m.id,
        assetId: m.assetId,
        assetCode: a?.assetCode ?? 'ASSET',
        assetDescription: a?.description ?? '',
        maintenanceType: m.maintenanceType as MaintenanceType,
        title: m.title,
        description: m.description,
        scheduledDate: m.scheduledDate,
        completedDate: m.completedDate,
        nextDueDate: m.nextDueDate,
        cost: Number(m.cost),
        vendor: m.vendor,
        status: m.status as MaintenanceStatus,
        performedBy: m.performedBy,
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      };
    });

    return {
      assets: allAssets,
      maintenanceAlerts,
      recentAuditLogs: recentAudit,
    };
  } catch (error) {
    console.error('Failed to assemble dashboard data:', error);
    throw new Error('Unable to load dashboard metrics.', { cause: error });
  }
}

export interface AssetVerificationWriteInput {
  assetId: number;
  verifiedLocationId: number;
  verifiedDepartmentId?: number | null;
  condition: AssetCondition;
  scannedVia: ScanSource;
  notes?: string | null;
  updateAssetLocation?: boolean;
}

function parseVerificationLog(row: {
  id: number;
  entityId: string;
  newData: unknown;
  changedByEmail: string | null;
  createdAt: Date | string;
}): AssetVerificationDTO | null {
  const data = row.newData as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') return null;

  const assetId = Number(data.assetId);
  if (!Number.isInteger(assetId) || assetId <= 0) return null;

  return {
    id: row.id,
    assetId,
    assetCode:
      typeof data.assetCode === 'string' ? data.assetCode : row.entityId,
    assetDescription:
      typeof data.assetDescription === 'string' ? data.assetDescription : '',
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
      data.status === 'location_mismatch' ? 'location_mismatch' : 'verified',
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
    verifiedByEmail: row.changedByEmail,
    verifiedAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
  };
}

export async function listVerifications(
  limitCount = 200
): Promise<AssetVerificationDTO[]> {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityType, 'asset_verification'))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limitCount);

    return rows
      .map(parseVerificationLog)
      .filter((item): item is AssetVerificationDTO => item !== null);
  } catch (error) {
    console.error('Failed to load asset verifications:', error);
    throw new Error('Unable to load verification history.', { cause: error });
  }
}

export async function createVerification(
  input: AssetVerificationWriteInput,
  actor: ActorContext
): Promise<AssetVerificationDTO> {
  try {
    return await db.transaction(async (tx) => {
      const [assetRow] = await tx
        .select()
        .from(assets)
        .where(eq(assets.id, input.assetId))
        .limit(1);

      if (!assetRow) {
        throw new Error('Asset not found.');
      }

      const [locRows, deptRows] = await Promise.all([
        tx.select().from(locations),
        tx.select().from(departments),
      ]);

      const locMap = new Map(locRows.map((l) => [l.id, l]));
      const deptMap = new Map(deptRows.map((d) => [d.id, d]));

      const verifiedLocation = locMap.get(input.verifiedLocationId);
      if (!verifiedLocation) {
        throw new Error('Selected verification location does not exist.');
      }

      const verifiedDepartment = input.verifiedDepartmentId
        ? deptMap.get(input.verifiedDepartmentId) ?? null
        : null;
      if (input.verifiedDepartmentId && !verifiedDepartment) {
        throw new Error('Selected verification department does not exist.');
      }

      const expectedLocationName =
        locMap.get(assetRow.locationId)?.name ?? 'Unassigned';
      const expectedDepartmentName =
        deptMap.get(assetRow.departmentId)?.name ?? 'General';

      const locationDiffers = assetRow.locationId !== verifiedLocation.id;
      const departmentDiffers = Boolean(
        verifiedDepartment && assetRow.departmentId !== verifiedDepartment.id
      );

      const status: VerificationStatus =
        locationDiffers || departmentDiffers ? 'location_mismatch' : 'verified';

      let locationUpdated = false;
      if (input.updateAssetLocation && (locationDiffers || departmentDiffers)) {
        const nextLocationId = verifiedLocation.id;
        const nextDepartmentId = verifiedDepartment?.id ?? assetRow.departmentId;
        const today = new Date().toISOString().split('T')[0];

        await tx
          .update(assets)
          .set({
            locationId: nextLocationId,
            departmentId: nextDepartmentId,
            updatedAt: new Date(),
          })
          .where(eq(assets.id, assetRow.id));

        await tx.insert(assetTransfers).values({
          assetId: assetRow.id,
          fromLocationId: assetRow.locationId,
          toLocationId: nextLocationId,
          fromDepartmentId: assetRow.departmentId,
          toDepartmentId: nextDepartmentId,
          fromUser: assetRow.assetUser || null,
          toUser: assetRow.assetUser || 'Verified On-Site',
          transferDate: today,
          reason:
            input.notes?.trim() ||
            `Location updated during physical scan verification (${expectedLocationName} → ${verifiedLocation.name}).`,
          approvedByEmail: actor.email,
          createdByUid: actor.uid,
        });

        locationUpdated = true;
      }

      const cleanNotes = input.notes?.trim() || null;
      const payload = {
        assetId: assetRow.id,
        assetCode: assetRow.assetCode,
        assetDescription: assetRow.description,
        expectedLocationId: assetRow.locationId,
        expectedLocationName,
        expectedDepartmentId: assetRow.departmentId,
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
          ? `Verified ${assetRow.assetCode} at ${verifiedLocation.name} (condition: ${input.condition}).`
          : locationUpdated
            ? `Verified ${assetRow.assetCode} at ${verifiedLocation.name} (relocated from ${expectedLocationName}).`
            : `Location mismatch for ${assetRow.assetCode}: registered at ${expectedLocationName}, scanned at ${verifiedLocation.name}.`;

      const [createdLog] = await tx
        .insert(auditLogs)
        .values({
          entityType: 'asset_verification',
          entityId: assetRow.assetCode,
          action: 'INSERT',
          summary,
          oldData: {
            locationId: assetRow.locationId,
            locationName: expectedLocationName,
            departmentId: assetRow.departmentId,
            departmentName: expectedDepartmentName,
          },
          newData: payload,
          changedByUid: actor.uid,
          changedByEmail: actor.email,
        })
        .returning();

      return parseVerificationLog(createdLog)!;
    });
  } catch (error) {
    console.error('Failed to record asset verification:', error);
    throw new Error(
      error instanceof Error
        ? error.message
        : 'Unable to save asset verification.',
      { cause: error }
    );
  }
}

export async function clearAllAuditLogs(): Promise<{ deletedCount: number }> {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs);

      if (existing.length === 0) {
        return { deletedCount: 0 };
      }

      await tx.delete(auditLogs);
      return { deletedCount: existing.length };
    });
  } catch (error) {
    console.error('Failed to clear audit history:', error);
    throw new Error('Unable to clear audit history.', { cause: error });
  }
}
