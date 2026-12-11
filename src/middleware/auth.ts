
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { isPreviewMode } from '../preview/previewMode.ts';
import {
  findPreviewUserById,
  resolvePreviewUserByToken,
} from '../preview/previewStore.ts';
import {
  type PermissionKey,
  resolveUserPermissions,
} from '../shared/permissions.ts';
import type { UserPermissions, UserRole } from '../shared/types.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  department: string | null;
  isActive: boolean;
  permissions: UserPermissions;
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.get('authorization');
  if (!authHeader) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Strictly separate Preview/Demo authentication from Production PostgreSQL authentication
  if (isPreviewMode()) {
    let previewUser = null;

    const bearerToken = extractBearerToken(req);
    if (bearerToken) {
      previewUser = resolvePreviewUserByToken(bearerToken);
    }

    if (!previewUser && req.session?.userId && req.session.authMode === 'preview') {
      previewUser = findPreviewUserById(req.session.userId);
    }

    if (!previewUser || !previewUser.isActive) {
      if (req.session?.userId) {
        req.session.destroy(() => {});
      }
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    req.currentUser = {
      id: previewUser.id,
      uid: previewUser.uid,
      username: previewUser.username,
      email: previewUser.email,
      fullName: previewUser.fullName,
      role: previewUser.role,
      department: previewUser.department,
      isActive: previewUser.isActive,
      permissions: resolveUserPermissions(previewUser.role, previewUser.permissions),
    };

    next();
    return;
  }

  // Production / PostgreSQL path (unchanged): uses Express session cookie only
  const userId = req.session?.userId;

  if (!userId) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  // Explicitly reject preview-tagged sessions in production
  if (req.session.authMode === 'preview') {
    req.session.destroy(() => {});
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  try {
    const [dbUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!dbUser || !dbUser.isActive) {
      req.session.destroy(() => {});
      res.status(401).json({
        error: 'Your account is unavailable. Please contact an administrator.',
      });
      return;
    }

    const userRole = (dbUser.role as UserRole) || 'viewer';

    req.currentUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      username: dbUser.username,
      email: dbUser.email,
      fullName: dbUser.fullName,
      role: userRole,
      department: dbUser.department,
      isActive: dbUser.isActive,
      permissions: resolveUserPermissions(userRole, dbUser.permissions),
    };

    next();
  } catch (error) {
    console.error('Authentication session error:', error);
    res.status(500).json({ error: 'Unable to verify your login session.' });
  }
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const role = req.currentUser?.role;

    if (!role || !allowedRoles.includes(role)) {
      res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }

    next();
  };
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.currentUser;

    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (user.role === 'admin' || user.permissions[permission]) {
      next();
      return;
    }

    res.status(403).json({
      error: 'Access denied. You do not have permission for this action.',
    });
  };
}

export function requireAnyPermission(permissions: PermissionKey[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.currentUser;

    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (
      user.role === 'admin' ||
      permissions.some((perm) => Boolean(user.permissions[perm]))
    ) {
      next();
      return;
    }

    res.status(403).json({
      error: 'Access denied. You do not have permission for this action.',
    });
  };
}
