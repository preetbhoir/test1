import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { compare, hash } from 'bcryptjs';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { eq, sql } from 'drizzle-orm';
import { createPool, db } from './src/db/index.ts';
import { users, auditLogs } from './src/db/schema.ts';
import * as pgRepo from './src/db/repository.ts';
import * as pgBackup from './src/db/backup.ts';
import { getAuthMode, isPreviewMode } from './src/preview/previewMode.ts';
import * as previewRepo from './src/preview/previewStore.ts';
import {
  type AuthRequest,
  extractBearerToken,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  requireRole,
} from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const previewMode = isPreviewMode();

const {
  bulkDeleteAssets,
  bulkImportAssets,
  clearAllAssets,
  clearAllAuditLogs,
  createAsset,
  createAssetBill,
  createDisposal,
  createLookup,
  createMaintenance,
  createTransfer,
  createUserByAdmin,
  createVerification,
  deleteAsset,
  deleteAssetBill,
  deleteUserByAdmin,
  getAssetDetails,
  getDashboardData,
  getLookups,
  listAssets,
  listAuditLogs,
  listDisposals,
  listMaintenance,
  listTransfers,
  listUsers,
  listVerifications,
  updateAsset,
  updateMaintenanceStatus,
  updateUserAccess,
} = previewMode
  ? {
      bulkDeleteAssets: previewRepo.bulkDeletePreviewAssets,
      bulkImportAssets: previewRepo.bulkImportPreviewAssets,
      clearAllAssets: previewRepo.clearAllPreviewAssets,
      clearAllAuditLogs: previewRepo.clearAllPreviewAuditLogs,
      createAsset: previewRepo.createPreviewAsset,
      createAssetBill: previewRepo.createPreviewAssetBill,
      createDisposal: previewRepo.createPreviewDisposal,
      createLookup: previewRepo.createPreviewLookup,
      createMaintenance: previewRepo.createPreviewMaintenance,
      createTransfer: previewRepo.createPreviewTransfer,
      createUserByAdmin: previewRepo.createPreviewUserByAdmin,
      createVerification: previewRepo.createPreviewVerification,
      deleteAsset: previewRepo.deletePreviewAsset,
      deleteAssetBill: previewRepo.deletePreviewAssetBill,
      deleteUserByAdmin: previewRepo.deletePreviewUserByAdmin,
      getAssetDetails: previewRepo.getPreviewAssetDetails,
      getDashboardData: previewRepo.getPreviewDashboardData,
      getLookups: previewRepo.getPreviewLookups,
      listAssets: previewRepo.listPreviewAssets,
      listAuditLogs: previewRepo.listPreviewAuditLogs,
      listDisposals: previewRepo.listPreviewDisposals,
      listMaintenance: previewRepo.listPreviewMaintenance,
      listTransfers: previewRepo.listPreviewTransfers,
      listUsers: previewRepo.listPreviewUsers,
      listVerifications: previewRepo.listPreviewVerifications,
      updateAsset: previewRepo.updatePreviewAsset,
      updateMaintenanceStatus: previewRepo.updatePreviewMaintenanceStatus,
      updateUserAccess: previewRepo.updatePreviewUserAccess,
    }
  : pgRepo;

const { exportSoftwareBackup, getBackupSummary, restoreSoftwareBackup } =
  previewMode
    ? {
        exportSoftwareBackup: previewRepo.exportPreviewBackup,
        getBackupSummary: previewRepo.getPreviewBackupSummary,
        restoreSoftwareBackup: previewRepo.restorePreviewBackup,
      }
    : pgBackup;

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

app.use('/api/backup/restore', express.json({ limit: '50mb' }));
app.use(express.json({ limit: '15mb' }));

const sessionStore = previewMode
  ? new session.MemoryStore()
  : new (connectPgSimple(session))({
      pool: createPool(),
      tableName: 'user_sessions',
      createTableIfMissing: true,
    });

const sessionSecret =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

app.use(
  helmet({
    contentSecurityPolicy: false,
    frameguard: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  session({
    store: sessionStore,
    secret: sessionSecret,
    name: 'assetflow.sid',
    proxy: true,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: 'auto',
      sameSite: 'lax',
      maxAge: 8 * 60 * 60 * 1000,
    },
  })
);

function configureSessionCookie(req: express.Request): void {
  if (req.secure && req.session?.cookie) {
    const cookie = req.session.cookie as session.Cookie & {
      partitioned?: boolean;
    };
    cookie.secure = true;
    cookie.sameSite = 'none';
    cookie.partitioned = true;
  }
}

app.use((req, _res, next) => {
  configureSessionCookie(req);
  next();
});

app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.get('origin');
    const host = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hasCustomHeader = Boolean(req.get('x-requested-with'));

    if (origin) {
      try {
        const originHost = new URL(origin).host.toLowerCase();
        if (originHost !== host) {
          res.status(403).json({ error: 'Cross-origin request rejected.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    } else if (!hasCustomHeader) {
      res.status(403).json({ error: 'Missing required request header.' });
      return;
    }
  }
  next();
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: 'Too many login attempts. Please try again after 15 minutes.',
  },
});
const assetSchema = z.object({
  assetCode: z.string().trim().min(2, 'Asset Code is required').max(60),
  description: z.string().trim().max(250).default(''),
  categoryId: z.coerce.number().int().positive(),
  groupId: z.coerce.number().int().positive().nullable().optional(),
  locationId: z.coerce.number().int().positive(),
  departmentId: z.coerce.number().int().positive(),
  assetUser: z.string().trim().max(120).default(''),
  movement: z.string().trim().max(250).nullable().optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid Purchase Date'),
  discardFlag: z.boolean().default(false),
  cost: z.coerce.number().min(0, 'Cost must be >= 0').default(0),
  useDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid Use Date'),
  estimatedLifeYears: z.coerce
    .number()
    .min(0, 'Estimated life must be >= 0')
    .max(100)
    .default(0),
  expiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  quantity: z.coerce.number().int().min(1).max(100000).default(1),
  remarks: z.string().trim().max(500).nullable().optional(),
  salvageValue: z.coerce.number().min(0).default(0),
  depreciationMethod: z
    .enum(['straight_line', 'declining_balance'])
    .default('straight_line'),
  status: z
    .enum(['active', 'in_maintenance', 'disposed', 'retired'])
    .default('active'),
  serialNumber: z.string().max(120).nullable().optional(),
  vendor: z.string().max(120).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const bulkImportSchema = z.object({
  rows: z
    .array(
      z.object({
        assetCode: z.string().trim().min(2).max(60),
        description: z.string().trim().min(1).max(250),
        category: z.string().trim().min(1).max(120),
        group: z.string().trim().max(120).optional(),
        location: z.string().trim().min(1).max(120),
        department: z.string().trim().min(1).max(150),
        movement: z.string().trim().max(250).optional(),
        assetUser: z.string().trim().max(150).default(''),
        purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        discardFlag: z.boolean().default(false),
        cost: z.coerce.number().min(0).default(0),
        useDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        estimatedLifeYears: z.coerce.number().min(0).max(100).default(0),
        expiryDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        quantity: z.coerce.number().int().min(1).max(100000).default(1),
        remarks: z.string().trim().max(500).optional(),
        salvageValue: z.coerce.number().min(0).default(0),
        depreciationMethod: z
          .enum(['straight_line', 'declining_balance'])
          .default('straight_line'),
        serialNumber: z.string().max(120).optional(),
        vendor: z.string().max(120).optional(),
      })
    )
    .min(1)
    .max(5000),
});

const bulkDeleteSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(20000),
});

const clearAssetsSchema = z.object({
  confirm: z.literal(true),
});

const billUploadSchema = z.object({
  fileName: z.string().trim().min(1, 'File name is required').max(180),
  mimeType: z.enum([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
  ]),
  fileSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(5 * 1024 * 1024, 'Bill file size must be 5 MB or less'),
  dataUrl: z
    .string()
    .regex(
      /^data:(application\/pdf|image\/(png|jpeg|webp));base64,[A-Za-z0-9+/=]+$/,
      'Only valid PDF, PNG, JPEG, or WEBP files are supported.'
    )
    .max(7_500_000, 'Encoded bill file exceeds maximum allowed size.'),
});

const lookupSchema = z.object({
  code: z.string().trim().max(60).optional(),
  name: z.string().trim().min(2, 'Name is required').max(120),
  address: z.string().trim().max(200).nullable().optional(),
  defaultLifeYears: z.coerce.number().int().positive().max(100).optional(),
  categoryId: z.coerce.number().int().positive().nullable().optional(),
});

const transferSchema = z.object({
  assetId: z.coerce.number().int().positive(),
  toLocationId: z.coerce.number().int().positive(),
  toDepartmentId: z.coerce.number().int().positive(),
  toUser: z.string().trim().min(1, 'Recipient user is required').max(120),
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3, 'Transfer reason is required').max(500),
});

const maintenanceSchema = z.object({
  assetId: z.coerce.number().int().positive(),
  maintenanceType: z.enum(['preventive', 'breakdown']),
  title: z.string().trim().min(2).max(180),
  description: z.string().max(1000).nullable().optional(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nextDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  cost: z.coerce.number().min(0).default(0),
  vendor: z.string().max(120).nullable().optional(),
  status: z
    .enum(['scheduled', 'in_progress', 'completed', 'cancelled'])
    .default('scheduled'),
  performedBy: z.string().max(120).nullable().optional(),
});

const maintenancePatchSchema = z.object({
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']),
  completedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  cost: z.coerce.number().min(0).optional(),
  performedBy: z.string().max(120).nullable().optional(),
  nextDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

const disposalSchema = z.object({
  assetId: z.coerce.number().int().positive(),
  disposalType: z.enum(['sold', 'scrapped', 'retired', 'donated']),
  disposalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  proceeds: z.coerce.number().min(0).default(0),
  reason: z.string().trim().min(3, 'Disposal justification is required').max(500),
});

const userPermissionsSchema = z
  .object({
    canAddAsset: z.boolean().optional(),
    canEditAsset: z.boolean().optional(),
    canBulkImport: z.boolean().optional(),
    canUploadBills: z.boolean().optional(),
    canManageTransfers: z.boolean().optional(),
    canManageMaintenance: z.boolean().optional(),
    canManageDisposals: z.boolean().optional(),
    canExportData: z.boolean().optional(),
    canDeleteAsset: z.boolean().optional(),
  })
  .optional();

const userCreateSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must contain at least 3 characters')
    .max(32, 'Username must not exceed 32 characters')
    .regex(/^[a-z0-9._-]+$/, 'Username can contain letters, numbers, dots, underscores and hyphens'),
  password: z
    .string()
    .min(12, 'Password must contain at least 12 characters')
    .max(128, 'Password is too long'),
  email: z.string().trim().email('Valid email address is required').max(180),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  role: z.enum(['admin', 'manager', 'viewer']).default('manager'),
  department: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().default(true),
  permissions: userPermissionsSchema,
});
const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(32)
    .regex(/^[a-z0-9._-]+$/),
  password: z.string().min(1).max(128),
});
const userUpdateSchema = z.object({
  role: z.enum(['admin', 'manager', 'viewer']),
  fullName: z.string().trim().min(2).max(120).optional(),
  department: z.string().max(120).nullable().optional(),
  isActive: z.boolean(),
  permissions: userPermissionsSchema,
});

function getActor(req: AuthRequest) {
  return {
    uid: req.currentUser!.uid,
    email: req.currentUser!.email,
  };
}

const previewAdminSetupSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must contain at least 3 characters')
    .max(32, 'Username must not exceed 32 characters')
    .regex(
      /^[a-z0-9._-]+$/,
      'Username can contain letters, numbers, dots, underscores and hyphens'
    ),
  password: z
    .string()
    .min(12, 'Password must contain at least 12 characters')
    .max(128, 'Password is too long'),
  fullName: z.string().trim().min(2).max(120).optional(),
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: getAuthMode() });
});

// Public authentication mode metadata (strictly separates Preview vs Production)
app.get('/api/auth/mode', (_req, res) => {
  if (!previewMode) {
    res.json({
      mode: 'production',
      previewAdminConfigured: true,
    });
    return;
  }

  res.json({
    mode: 'preview',
    previewAdminConfigured: previewRepo.isPreviewAdminConfigured(),
    previewUsernameHint: previewRepo.getPreviewAdminUsernameHint(),
  });
});

// One-time Preview Demo Admin setup (strictly unavailable in production)
app.post('/api/preview/setup-admin', loginLimiter, async (req, res) => {
  if (!previewMode) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }

  if (previewRepo.isPreviewAdminConfigured()) {
    res.status(409).json({
      error: 'Preview administrator login is already configured. Please sign in.',
    });
    return;
  }

  const parsed = previewAdminSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid administrator credentials.',
    });
    return;
  }

  try {
    const admin = await previewRepo.claimPreviewAdminAccount(parsed.data);

    await new Promise<void>((resolve, reject) => {
      req.session.regenerate((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    configureSessionCookie(req);
    req.session.userId = admin.id;
    req.session.authMode = 'preview';

    await new Promise<void>((resolve, reject) => {
      req.session.save((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    previewRepo.recordPreviewAuthEvent(
      admin,
      'LOGIN',
      'Preview administrator initialized and signed in'
    );

    const previewToken = previewRepo.issuePreviewSessionToken(admin.id);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, previewToken });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Unable to configure preview administrator.';
    const status = message.toLowerCase().includes('already') ? 409 : 400;
    res.status(status).json({ error: message });
  }
});

// Username and password login
app.post('/api/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid username or password.' });
    return;
  }

  // Isolated Preview/Demo authentication path (never touches PostgreSQL)
  if (previewMode) {
    if (!previewRepo.isPreviewAdminConfigured()) {
      res.status(409).json({
        error: 'Create the preview administrator login first to enter Preview Mode.',
      });
      return;
    }

    try {
      const previewUser = await previewRepo.authenticatePreviewUser(
        parsed.data.username,
        parsed.data.password
      );

      if (!previewUser) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      await new Promise<void>((resolve, reject) => {
        req.session.regenerate((error) => {
          if (error) reject(error);
          else resolve();
        });
      });

      configureSessionCookie(req);
      req.session.userId = previewUser.id;
      req.session.authMode = 'preview';

      await new Promise<void>((resolve, reject) => {
        req.session.save((error) => {
          if (error) reject(error);
          else resolve();
        });
      });

      previewRepo.recordPreviewAuthEvent(
        previewUser,
        'LOGIN',
        'Preview user signed in'
      );

      const previewToken = previewRepo.issuePreviewSessionToken(previewUser.id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, previewToken });
    } catch (error) {
      console.error('Preview login error:', error);
      res.status(500).json({ error: 'Unable to sign in. Please try again.' });
    }
    return;
  }

  // Production PostgreSQL authentication path (unchanged)
  try {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, parsed.data.username))
      .limit(1);

    if (
      !user ||
      !user.passwordHash ||
      !user.isActive ||
      !(await compare(parsed.data.password, user.passwordHash))
    ) {
      res.status(401).json({
        error: 'Invalid username or password.',
      });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      req.session.regenerate((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    configureSessionCookie(req);

    req.session.userId = user.id;
    req.session.authMode = 'production';

    await new Promise<void>((resolve, reject) => {
      req.session.save((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    await db.insert(auditLogs).values({
      entityType: 'user',
      entityId: String(user.id),
      action: 'LOGIN',
      summary: 'User signed in',
      changedByUid: user.uid,
      changedByEmail: user.email,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Unable to sign in. Please try again.' });
  }
});

// User logout
app.post('/api/logout', requireAuth, async (req: AuthRequest, res) => {
  const user = req.currentUser!;

  try {
    if (previewMode) {
      const bearerToken = extractBearerToken(req);
      if (bearerToken) {
        previewRepo.revokePreviewSessionToken(bearerToken);
      }
      previewRepo.recordPreviewAuthEvent(user, 'LOGOUT', 'Preview user signed out');
    } else {
      await db.insert(auditLogs).values({
        entityType: 'user',
        entityId: String(user.id),
        action: 'LOGOUT',
        summary: 'User signed out',
        changedByUid: user.uid,
        changedByEmail: user.email,
      });
    }

    req.session.destroy((error) => {
      if (error) {
        console.error('Logout error:', error);
        res.status(500).json({ error: 'Unable to sign out.' });
        return;
      }

      res.clearCookie('assetflow.sid', {
        httpOnly: true,
        secure: req.secure,
        sameSite: req.secure ? 'none' : 'lax',
        ...(req.secure ? { partitioned: true } : {}),
      });

      res.json({ ok: true });
    });
  } catch (error) {
    console.error('Logout audit error:', error);
    res.status(500).json({ error: 'Unable to sign out.' });
  }
});
// Current authenticated user profile
app.get('/api/me', requireAuth, (req: AuthRequest, res) => {
  res.json(req.currentUser);
});

// Dashboard summary
app.get('/api/dashboard', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await getDashboardData();
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load dashboard.',
    });
  }
});

// Lookups
app.get('/api/lookups', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const lookups = await getLookups();
    res.json(lookups);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load lookups.',
    });
  }
});

app.post(
  '/api/lookups/:type',
  requireAuth,
  requireAnyPermission(['canAddAsset', 'canEditAsset']),
  async (req: AuthRequest, res) => {
    const type = req.params.type;
    if (
      type !== 'departments' &&
      type !== 'locations' &&
      type !== 'categories' &&
      type !== 'groups' &&
      type !== 'vendors' &&
      type !== 'asset_users' &&
      type !== 'asset_codes'
    ) {
      res.status(400).json({ error: 'Invalid lookup category.' });
      return;
    }
    const parsed = lookupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid lookup payload.',
      });
      return;
    }
    if (parsed.data.code && parsed.data.code.length > 0 && parsed.data.code.length < 2) {
      res.status(400).json({ error: 'Code must be at least 2 characters.' });
      return;
    }
    try {
      const created = await createLookup(type, parsed.data, getActor(req));
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to create lookup.',
      });
    }
  }
);

// Assets CRUD & Import
app.get('/api/assets', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listAssets();
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load assets.',
    });
  }
});

app.get('/api/assets/:id', requireAuth, async (req: AuthRequest, res) => {
  const assetId = Number(req.params.id);
  if (!Number.isInteger(assetId) || assetId <= 0) {
    res.status(400).json({ error: 'Invalid asset ID.' });
    return;
  }
  try {
    const detail = await getAssetDetails(assetId);
    if (!detail) {
      res.status(404).json({ error: 'Asset not found.' });
      return;
    }
    res.json(detail);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load asset details.',
    });
  }
});

app.post(
  '/api/assets',
  requireAuth,
  requirePermission('canAddAsset'),
  async (req: AuthRequest, res) => {
    const parsed = assetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid asset fields.',
      });
      return;
    }
    try {
      const created = await createAsset(
        {
          ...parsed.data,
          groupId: parsed.data.groupId ?? null,
        },
        getActor(req)
      );
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to create asset.',
      });
    }
  }
);

app.post(
  '/api/assets/import',
  requireAuth,
  requirePermission('canBulkImport'),
  async (req: AuthRequest, res) => {
    const parsed = bulkImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid spreadsheet import rows.',
      });
      return;
    }
    try {
      const summary = await bulkImportAssets(parsed.data.rows, getActor(req));
      res.status(201).json(summary);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Import failed.',
      });
    }
  }
);

app.put(
  '/api/assets/:id',
  requireAuth,
  requirePermission('canEditAsset'),
  async (req: AuthRequest, res) => {
    const assetId = Number(req.params.id);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      res.status(400).json({ error: 'Invalid asset ID.' });
      return;
    }
    const parsed = assetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid asset update payload.',
      });
      return;
    }
    try {
      const updated = await updateAsset(
        assetId,
        {
          ...parsed.data,
          groupId: parsed.data.groupId ?? null,
        },
        getActor(req)
      );
      if (!updated) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      res.json(updated);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to update asset.',
      });
    }
  }
);

app.post(
  '/api/assets/:id/bills',
  requireAuth,
  requireAnyPermission(['canUploadBills', 'canAddAsset', 'canEditAsset']),
  async (req: AuthRequest, res) => {
    const assetId = Number(req.params.id);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      res.status(400).json({ error: 'Invalid asset ID.' });
      return;
    }
    const parsed = billUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid bill file payload.',
      });
      return;
    }
    try {
      const created = await createAssetBill(assetId, parsed.data, getActor(req));
      if (!created) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to upload bill.',
      });
    }
  }
);

app.delete(
  '/api/assets/:id/bills/:billId',
  requireAuth,
  requireAnyPermission(['canUploadBills', 'canEditAsset']),
  async (req: AuthRequest, res) => {
    const assetId = Number(req.params.id);
    const billId = Number(req.params.billId);
    if (
      !Number.isInteger(assetId) ||
      assetId <= 0 ||
      !Number.isInteger(billId) ||
      billId <= 0
    ) {
      res.status(400).json({ error: 'Invalid asset or bill ID.' });
      return;
    }
    try {
      const removed = await deleteAssetBill(assetId, billId, getActor(req));
      if (!removed) {
        res.status(404).json({ error: 'Bill not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to delete bill.',
      });
    }
  }
);

app.post(
  '/api/assets/bulk-delete',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const parsed = bulkDeleteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid asset IDs provided.',
      });
      return;
    }
    try {
      const result = await bulkDeleteAssets(parsed.data.ids, getActor(req));
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error ? error.message : 'Failed to delete selected assets.',
      });
    }
  }
);

app.post(
  '/api/assets/clear',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const parsed = clearAssetsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Confirmation is required to clear all assets.' });
      return;
    }
    try {
      const result = await clearAllAssets(getActor(req));
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to clear assets.',
      });
    }
  }
);

app.delete(
  '/api/assets/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const assetId = Number(req.params.id);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      res.status(400).json({ error: 'Invalid asset ID.' });
      return;
    }
    try {
      const deleted = await deleteAsset(assetId, getActor(req));
      if (!deleted) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to delete asset.',
      });
    }
  }
);

// Transfers
app.get('/api/transfers', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listTransfers();
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load transfers.',
    });
  }
});

app.post(
  '/api/transfers',
  requireAuth,
  requirePermission('canManageTransfers'),
  async (req: AuthRequest, res) => {
    const parsed = transferSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid transfer payload.',
      });
      return;
    }
    try {
      const created = await createTransfer(parsed.data, getActor(req));
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Transfer failed.',
      });
    }
  }
);

// Maintenance
app.get('/api/maintenance', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listMaintenance();
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load maintenance.',
    });
  }
});

app.post(
  '/api/maintenance',
  requireAuth,
  requirePermission('canManageMaintenance'),
  async (req: AuthRequest, res) => {
    const parsed = maintenanceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid maintenance payload.',
      });
      return;
    }
    try {
      const created = await createMaintenance(parsed.data, getActor(req));
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to schedule maintenance.',
      });
    }
  }
);

app.patch(
  '/api/maintenance/:id',
  requireAuth,
  requirePermission('canManageMaintenance'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid maintenance record ID.' });
      return;
    }
    const parsed = maintenancePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid maintenance update.',
      });
      return;
    }
    try {
      const updated = await updateMaintenanceStatus(id, parsed.data, getActor(req));
      if (!updated) {
        res.status(404).json({ error: 'Maintenance record not found.' });
        return;
      }
      res.json(updated);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to update maintenance.',
      });
    }
  }
);

// Disposals
app.get('/api/disposals', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listDisposals();
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load disposals.',
    });
  }
});

app.post(
  '/api/disposals',
  requireAuth,
  requirePermission('canManageDisposals'),
  async (req: AuthRequest, res) => {
    const parsed = disposalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid disposal payload.',
      });
      return;
    }
    try {
      const created = await createDisposal(parsed.data, getActor(req));
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to dispose asset.',
      });
    }
  }
);

// User Management (Admin only)
app.get(
  '/api/users',
  requireAuth,
  requireRole(['admin']),
  async (_req: AuthRequest, res) => {
    try {
      const data = await listUsers();
      res.json(data);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load users.',
      });
    }
  }
);

app.post(
  '/api/users',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const parsed = userCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid user creation payload.',
      });
      return;
    }
    try {
      const passwordHash = await hash(parsed.data.password, 12);
const { password, ...userData } = parsed.data;

const created = await createUserByAdmin(
  { ...userData, passwordHash },
  getActor(req)
);
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to add user.',
      });
    }
  }
);

app.patch(
  '/api/users/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const parsed = userUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid user update payload.',
      });
      return;
    }
    try {
      const updated = await updateUserAccess(id, parsed.data, getActor(req));
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json(updated);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to update user.',
      });
    }
  }
);

app.delete(
  '/api/users/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    try {
      const removed = await deleteUserByAdmin(id, getActor(req));
      if (!removed) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to remove user.',
      });
    }
  }
);

// Software Backup & Restore (Admin only)
app.get(
  '/api/backup/summary',
  requireAuth,
  requireRole(['admin']),
  async (_req: AuthRequest, res) => {
    try {
      const summary = await getBackupSummary();
      res.json(summary);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to load backup summary.',
      });
    }
  }
);

app.get(
  '/api/backup/export',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const backup = await exportSoftwareBackup(getActor(req));
      res.setHeader('Cache-Control', 'no-store');
      res.json(backup);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to generate software backup.',
      });
    }
  }
);

app.post(
  '/api/backup/restore',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const body = req.body as {
      backup?: unknown;
      restoreUsers?: unknown;
    } | null;

    if (!body || typeof body !== 'object' || !body.backup) {
      res.status(400).json({ error: 'Missing backup file payload.' });
      return;
    }

    const restoreUsers = body.restoreUsers === true;

    try {
      const result = await restoreSoftwareBackup(
        body.backup,
        { restoreUsers },
        getActor(req)
      );
      res.json(result);
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to restore backup file.',
      });
    }
  }
);

// Scan & Physical Location Verifications
const verificationSchema = z.object({
  assetId: z.coerce.number().int().positive(),
  verifiedLocationId: z.coerce.number().int().positive(),
  verifiedDepartmentId: z.coerce.number().int().positive().nullable().optional(),
  condition: z.enum(['good', 'fair', 'damaged', 'missing_label']).default('good'),
  scannedVia: z.enum(['camera', 'scanner', 'manual']).default('manual'),
  notes: z.string().trim().max(500).nullable().optional(),
  updateAssetLocation: z.boolean().default(false),
});

app.get('/api/verifications', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listVerifications(200);
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Failed to load asset verifications.',
    });
  }
});

app.post('/api/verifications', requireAuth, async (req: AuthRequest, res) => {
  const parsed = verificationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error:
        parsed.error.issues[0]?.message ?? 'Invalid verification payload.',
    });
    return;
  }

  const user = req.currentUser!;
  if (parsed.data.updateAssetLocation) {
    const canRelocate =
      user.role === 'admin' ||
      Boolean(user.permissions.canManageTransfers) ||
      Boolean(user.permissions.canEditAsset);
    if (!canRelocate) {
      res.status(403).json({
        error:
          'Access denied. You do not have permission to update asset locations.',
      });
      return;
    }
  }

  try {
    const created = await createVerification(parsed.data, getActor(req));
    res.status(201).json(created);
  } catch (error) {
    res.status(400).json({
      error:
        error instanceof Error
          ? error.message
          : 'Failed to record asset verification.',
    });
  }
});

// Audit Logs
app.get('/api/audit-logs', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const data = await listAuditLogs(200);
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load audit logs.',
    });
  }
});

const clearAuditLogsSchema = z.object({
  confirm: z.literal(true),
});

app.post(
  '/api/audit-logs/clear',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    const parsed = clearAuditLogsSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Confirmation is required to clear audit history.' });
      return;
    }
    try {
      const result = await clearAllAuditLogs();
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to clear audit history.',
      });
    }
  }
);

// Vite / Static Frontend Serving
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AssetFlow server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

export default app;
