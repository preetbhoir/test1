import { count, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, users } from '../db/schema.ts';
import {
  getDefaultPermissionsForRole,
  resolveUserPermissions,
} from '../shared/permissions.ts';
import type { UserRole } from '../shared/types.ts';

const INITIAL_ADMIN_EMAIL = 'preetbhoir22@gmail.com';

export async function getOrCreateUser(
  uid: string,
  email: string,
  fullName?: string
) {
  try {
    const normalizedEmail = email.trim().toLowerCase();

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existing.length > 0) {
      const current = existing[0];
      const nextName = fullName?.trim() || current.fullName;
      if (
        current.email !== normalizedEmail ||
        (fullName && current.fullName !== nextName)
      ) {
        const updated = await db
          .update(users)
          .set({
            email: normalizedEmail,
            fullName: nextName,
            updatedAt: new Date(),
          })
          .where(eq(users.uid, uid))
          .returning();
        return updated[0];
      }
      return current;
    }

    // Check if an admin pre-added / invited this user by email
    const [invitedByEmail] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizedEmail}`)
      .limit(1);

    if (invitedByEmail) {
      const nextName =
        invitedByEmail.fullName?.trim() ||
        fullName?.trim() ||
        normalizedEmail.split('@')[0] ||
        'AssetFlow User';
      const [bound] = await db
        .update(users)
        .set({
          uid,
          email: normalizedEmail,
          fullName: nextName,
          updatedAt: new Date(),
        })
        .where(eq(users.id, invitedByEmail.id))
        .returning();

      await db.insert(auditLogs).values({
        entityType: 'users',
        entityId: String(bound.id),
        action: 'UPDATE',
        summary: `Pre-added user ${normalizedEmail} signed in and activated role '${bound.role}'.`,
        newData: {
          email: bound.email,
          role: bound.role,
          permissions: resolveUserPermissions(
            (bound.role as UserRole) || 'viewer',
            bound.permissions
          ),
        },
        changedByUid: uid,
        changedByEmail: normalizedEmail,
      });

      return bound;
    }

    const [{ total }] = await db.select({ total: count() }).from(users);
    const shouldBeAdmin =
      normalizedEmail === INITIAL_ADMIN_EMAIL.toLowerCase() || total === 0;

    const assignedRole: UserRole = shouldBeAdmin ? 'admin' : 'viewer';
    const defaultPermissions = getDefaultPermissionsForRole(assignedRole);
    const derivedName =
      fullName?.trim() || normalizedEmail.split('@')[0] || 'AssetFlow User';

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        fullName: derivedName,
        role: assignedRole,
        isActive: true,
        permissions: defaultPermissions,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          updatedAt: new Date(),
        },
      })
      .returning();

    await db.insert(auditLogs).values({
      entityType: 'users',
      entityId: String(inserted[0].id),
      action: 'INSERT',
      summary: `User ${normalizedEmail} registered with role '${inserted[0].role}'.`,
      newData: {
        email: inserted[0].email,
        fullName: inserted[0].fullName,
        role: inserted[0].role,
      },
      changedByUid: uid,
      changedByEmail: normalizedEmail,
    });

    return inserted[0];
  } catch (error) {
    console.error('Database error in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}
