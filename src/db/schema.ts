import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { UserPermissions } from '../shared/types.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  role: text('role').notNull().default('viewer'),
  department: text('department'),
  isActive: boolean('is_active').notNull().default(true),
  permissions: jsonb('permissions').$type<Partial<UserPermissions>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const locations = pgTable('locations', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  address: text('address'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetCategories = pgTable('asset_categories', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  defaultLifeYears: integer('default_life_years').notNull().default(5),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetGroups = pgTable('asset_groups', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  categoryId: integer('category_id').references(() => assetCategories.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const vendors = pgTable('vendors', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetUsers = pgTable('asset_users', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetCodes = pgTable('asset_codes', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assets = pgTable('assets', {
  id: serial('id').primaryKey(),
  assetCode: text('asset_code').notNull().unique(),
  description: text('description').notNull(),
  categoryId: integer('category_id')
    .references(() => assetCategories.id, { onDelete: 'restrict' })
    .notNull(),
  groupId: integer('group_id').references(() => assetGroups.id, {
    onDelete: 'set null',
  }),
  locationId: integer('location_id')
    .references(() => locations.id, { onDelete: 'restrict' })
    .notNull(),
  departmentId: integer('department_id')
    .references(() => departments.id, { onDelete: 'restrict' })
    .notNull(),
  assetUser: text('asset_user').notNull().default(''),
  movement: text('movement'),
  purchaseDate: text('purchase_date').notNull(),
  discardFlag: boolean('discard_flag').notNull().default(false),
  cost: numeric('cost', { precision: 14, scale: 2 }).notNull().default('0'),
  useDate: text('use_date').notNull(),
  estimatedLifeYears: numeric('estimated_life_years', {
    precision: 5,
    scale: 2,
  })
    .notNull()
    .default('0'),
  expiryDate: text('expiry_date'),
  quantity: integer('quantity').notNull().default(1),
  remarks: text('remarks'),
  salvageValue: numeric('salvage_value', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  depreciationMethod: text('depreciation_method')
    .notNull()
    .default('straight_line'), // 'straight_line' | 'declining_balance'
  status: text('status').notNull().default('active'), // 'active' | 'in_maintenance' | 'disposed' | 'retired'
  serialNumber: text('serial_number'),
  vendor: text('vendor'),
  notes: text('notes'),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const assetBills = pgTable('asset_bills', {
  id: serial('id').primaryKey(),
  assetId: integer('asset_id')
    .references(() => assets.id, { onDelete: 'cascade' })
    .notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  dataUrl: text('data_url').notNull(),
  uploadedByEmail: text('uploaded_by_email'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetTransfers = pgTable('asset_transfers', {
  id: serial('id').primaryKey(),
  assetId: integer('asset_id')
    .references(() => assets.id, { onDelete: 'cascade' })
    .notNull(),
  fromLocationId: integer('from_location_id').references(() => locations.id, {
    onDelete: 'set null',
  }),
  toLocationId: integer('to_location_id')
    .references(() => locations.id, { onDelete: 'restrict' })
    .notNull(),
  fromDepartmentId: integer('from_department_id').references(
    () => departments.id,
    { onDelete: 'set null' }
  ),
  toDepartmentId: integer('to_department_id')
    .references(() => departments.id, { onDelete: 'restrict' })
    .notNull(),
  fromUser: text('from_user'),
  toUser: text('to_user').notNull(),
  transferDate: text('transfer_date').notNull(),
  reason: text('reason').notNull(),
  approvedByEmail: text('approved_by_email'),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const maintenanceRecords = pgTable('maintenance_records', {
  id: serial('id').primaryKey(),
  assetId: integer('asset_id')
    .references(() => assets.id, { onDelete: 'cascade' })
    .notNull(),
  maintenanceType: text('maintenance_type').notNull(), // 'preventive' | 'breakdown'
  title: text('title').notNull(),
  description: text('description'),
  scheduledDate: text('scheduled_date').notNull(),
  completedDate: text('completed_date'),
  nextDueDate: text('next_due_date'),
  cost: numeric('cost', { precision: 14, scale: 2 }).notNull().default('0'),
  vendor: text('vendor'),
  status: text('status').notNull().default('scheduled'), // 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  performedBy: text('performed_by'),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const assetDisposals = pgTable('asset_disposals', {
  id: serial('id').primaryKey(),
  assetId: integer('asset_id')
    .references(() => assets.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  disposalType: text('disposal_type').notNull(), // 'sold' | 'scrapped' | 'retired' | 'donated'
  disposalDate: text('disposal_date').notNull(),
  proceeds: numeric('proceeds', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  bookValueAtDisposal: numeric('book_value_at_disposal', {
    precision: 14,
    scale: 2,
  })
    .notNull()
    .default('0'),
  gainLoss: numeric('gain_loss', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  reason: text('reason').notNull(),
  approvedByEmail: text('approved_by_email'),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(), // 'INSERT' | 'UPDATE' | 'DELETE'
  summary: text('summary').notNull(),
  oldData: jsonb('old_data'),
  newData: jsonb('new_data'),
  changedByUid: text('changed_by_uid'),
  changedByEmail: text('changed_by_email'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const assetCategoriesRelations = relations(assetCategories, ({ many }) => ({
  groups: many(assetGroups),
  assets: many(assets),
}));

export const assetGroupsRelations = relations(assetGroups, ({ one, many }) => ({
  category: one(assetCategories, {
    fields: [assetGroups.categoryId],
    references: [assetCategories.id],
  }),
  assets: many(assets),
}));

export const assetsRelations = relations(assets, ({ one, many }) => ({
  category: one(assetCategories, {
    fields: [assets.categoryId],
    references: [assetCategories.id],
  }),
  group: one(assetGroups, {
    fields: [assets.groupId],
    references: [assetGroups.id],
  }),
  location: one(locations, {
    fields: [assets.locationId],
    references: [locations.id],
  }),
  department: one(departments, {
    fields: [assets.departmentId],
    references: [departments.id],
  }),
  transfers: many(assetTransfers),
  maintenanceRecords: many(maintenanceRecords),
  disposal: one(assetDisposals),
  bills: many(assetBills),
}));

export const assetBillsRelations = relations(assetBills, ({ one }) => ({
  asset: one(assets, {
    fields: [assetBills.assetId],
    references: [assets.id],
  }),
}));

export const assetTransfersRelations = relations(assetTransfers, ({ one }) => ({
  asset: one(assets, {
    fields: [assetTransfers.assetId],
    references: [assets.id],
  }),
  fromLocation: one(locations, {
    fields: [assetTransfers.fromLocationId],
    references: [locations.id],
  }),
  toLocation: one(locations, {
    fields: [assetTransfers.toLocationId],
    references: [locations.id],
  }),
  fromDepartment: one(departments, {
    fields: [assetTransfers.fromDepartmentId],
    references: [departments.id],
  }),
  toDepartment: one(departments, {
    fields: [assetTransfers.toDepartmentId],
    references: [departments.id],
  }),
}));

export const maintenanceRecordsRelations = relations(
  maintenanceRecords,
  ({ one }) => ({
    asset: one(assets, {
      fields: [maintenanceRecords.assetId],
      references: [assets.id],
    }),
  })
);

export const assetDisposalsRelations = relations(assetDisposals, ({ one }) => ({
  asset: one(assets, {
    fields: [assetDisposals.assetId],
    references: [assets.id],
  }),
}));
