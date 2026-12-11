import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate } from '../lib/formatters';
import {
  getDefaultPermissionsForRole,
  PERMISSION_DEFINITIONS,
  type PermissionKey,
  resolveUserPermissions,
} from '../shared/permissions';
import type { UserPermissions, UserProfile, UserRole } from '../shared/types';

function countEnabledOperationalPermissions(perms: UserPermissions): number {
  return PERMISSION_DEFINITIONS.filter(
    (def) => !def.adminOnly && Boolean(perms[def.key])
  ).length;
}

export function UsersPage() {
  const { profile, refreshProfile } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Add User Modal state
  const [addOpen, setAddOpen] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addFullName, setAddFullName] = useState('');
  const [addDepartment, setAddDepartment] = useState('');
  const [addRole, setAddRole] = useState<UserRole>('manager');
  const [addPermissions, setAddPermissions] = useState<UserPermissions>(() =>
    getDefaultPermissionsForRole('manager')
  );
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Edit Permissions Modal state
  const [permTarget, setPermTarget] = useState<UserProfile | null>(null);
  const [permRole, setPermRole] = useState<UserRole>('manager');
  const [permDepartment, setPermDepartment] = useState('');
  const [permActive, setPermActive] = useState(true);
  const [permState, setPermState] = useState<UserPermissions>(() =>
    getDefaultPermissionsForRole('manager')
  );
  const [permSaving, setPermSaving] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  // Remove user inline confirmation state
  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<UserProfile[]>('/api/users');
      setUsers(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load user directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const openAddModal = () => {
	  setAddUsername('');
setAddPassword('');
    setAddEmail('');
    setAddFullName('');
    setAddDepartment('');
    setAddRole('manager');
    setAddPermissions(getDefaultPermissionsForRole('manager'));
    setAddError(null);
    setAddOpen(true);
  };

  const handleAddRoleChange = (nextRole: UserRole) => {
    setAddRole(nextRole);
    setAddPermissions(getDefaultPermissionsForRole(nextRole));
  };

  const toggleAddPermission = (key: PermissionKey) => {
    if (addRole === 'admin' || key === 'canDeleteAsset') return;
    setAddPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
      canDeleteAsset: false,
    }));
  };

  const handleCreateUser = async (e: React.FormEvent) => {
	  if (addFullName.trim().length < 2) {
  setAddError('Full name must be at least 2 characters.');
  return;
}if (!/^[a-zA-Z0-9._-]{3,32}$/.test(addUsername.trim())) {
  setAddError('Username must be 3–32 characters and use only letters, numbers, dots, underscores or hyphens.');
  return;
}

if (addPassword.length < 12) {
  setAddError('Password must contain at least 12 characters.');
  return;
}
    e.preventDefault();
    setAddError(null);

    if (!addEmail.trim() || !addEmail.includes('@')) {
      setAddError('Please enter a valid email address.');
      return;
    }
    if (addFullName.trim().length < 2) {
      setAddError('Full name must be at least 2 characters.');
      return;
    }

    setAddSaving(true);
    try {
      const created = await apiRequest<UserProfile>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
			username: addUsername.trim().toLowerCase(),
password: addPassword,
          email: addEmail.trim().toLowerCase(),
          fullName: addFullName.trim(),
          department: addDepartment.trim() || null,
          role: addRole,
          isActive: true,
          permissions: resolveUserPermissions(addRole, addPermissions),
        }),
      });
      setAddOpen(false);
      setStatusMessage(
        `Created account ${created.username} (${created.role}). The user can now sign in with their username and password.`
      );
      await loadUsers();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to add user.');
    } finally {
      setAddSaving(false);
    }
  };

  const openPermissionsModal = (target: UserProfile) => {
    setPermTarget(target);
    setPermRole(target.role);
    setPermDepartment(target.department ?? '');
    setPermActive(target.isActive);
    setPermState(resolveUserPermissions(target.role, target.permissions));
    setPermError(null);
  };

  const handlePermRoleChange = (nextRole: UserRole) => {
    setPermRole(nextRole);
    setPermState(getDefaultPermissionsForRole(nextRole));
  };

  const toggleTargetPermission = (key: PermissionKey) => {
    if (permRole === 'admin' || key === 'canDeleteAsset') return;
    setPermState((prev) => ({
      ...prev,
      [key]: !prev[key],
      canDeleteAsset: false,
    }));
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget) return;
    setPermError(null);
    setPermSaving(true);

    try {
      await apiRequest<UserProfile>(`/api/users/${permTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: permRole,
          department: permDepartment.trim() || null,
          isActive: permActive,
          permissions: resolveUserPermissions(permRole, permState),
        }),
      });
      setStatusMessage(
        `Updated permissions for ${permTarget.email}.`
      );
      setPermTarget(null);
      await loadUsers();
      await refreshProfile();
    } catch (err) {
      setPermError(
        err instanceof Error ? err.message : 'Failed to update permissions.'
      );
    } finally {
      setPermSaving(false);
    }
  };

  const handleUpdateUserQuick = async (
    target: UserProfile,
    nextRole: UserRole,
    nextActive: boolean
  ) => {
    setError(null);
    setStatusMessage(null);
    const nextPermissions =
      nextRole === target.role
        ? resolveUserPermissions(nextRole, target.permissions)
        : getDefaultPermissionsForRole(nextRole);

    try {
      await apiRequest(`/api/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: nextRole,
          department: target.department,
          isActive: nextActive,
          permissions: nextPermissions,
        }),
      });
      setStatusMessage(
        `Updated access for ${target.email} (${
          nextRole === 'manager' ? 'User' : nextRole
        }, ${nextActive ? 'Active' : 'Deactivated'}).`
      );
      await loadUsers();
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeletingUser(true);
    setError(null);
    setStatusMessage(null);
    try {
      await apiRequest(`/api/users/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setStatusMessage(`Removed user ${deleteTarget.email}.`);
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove user.');
      setDeleteTarget(null);
    } finally {
      setDeletingUser(false);
    }
  };

  const operationalCountTotal = PERMISSION_DEFINITIONS.filter(
    (d) => !d.adminOnly
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            User & Permission Management
          </h2>
          <p className="text-sm text-slate-500">
            Add users, customize per-user permissions, and enforce Admin-only asset deletion.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          Add User
        </button>
      </div>

      {/* Role Matrix */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-indigo-700">
            <ShieldCheck className="h-4 w-4" />
            Admin
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            Full control: add users, manage permissions, add/edit assets, and permanently delete assets.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-sm font-semibold text-emerald-700">
            User (Standard / Manager)
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            Can add assets, upload bills, and use permissions enabled by Admin — cannot delete assets.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-sm font-semibold text-slate-700">
            Viewer (Custom / Read-Only)
          </div>
          <p className="mt-1.5 text-xs text-slate-600">
            Read-only by default; Admin can grant specific actions like Add Assets or Export individually.
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center">
            <Users className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-900">
              No user profiles found.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3 whitespace-nowrap">Joined</th>
                  <th className="px-4 py-3 whitespace-nowrap">Role</th>
                  <th className="px-4 py-3 whitespace-nowrap">Permissions</th>
                  <th className="px-4 py-3 whitespace-nowrap">Account Status</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = u.uid === profile?.uid;
                  
                  const resolvedPerms = resolveUserPermissions(
                    u.role,
                    u.permissions
                  );
                  const enabledOpsCount =
                    countEnabledOperationalPermissions(resolvedPerms);

                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>
                          {u.fullName}
                          {isSelf && (
                            <span className="ml-2 text-xs font-normal text-indigo-600">
                              (You)
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
  <span>Username: {u.username || 'Not assigned'}</span>
  {u.department && <span>· {u.department}</span>}
</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{u.email}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDate(u.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          aria-label={`Role for ${u.email}`}
                          disabled={isSelf}
                          value={u.role}
                          onChange={(e) =>
                            void handleUpdateUserQuick(
                              u,
                              e.target.value as UserRole,
                              u.isActive
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="admin">Admin</option>
                          <option value="manager">User (Manager)</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-600">
                            {u.role === 'admin'
                              ? 'Full Admin (incl. Delete)'
                              : `${enabledOpsCount}/${operationalCountTotal} enabled · No Delete`}
                          </span>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => openPermissionsModal(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              <SlidersHorizontal className="h-3 w-3" />
                              Manage
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() =>
                            void handleUpdateUserQuick(u, u.role, !u.isActive)
                          }
                          className={`rounded-lg border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            u.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                          }`}
                        >
                          {u.isActive ? 'Active' : 'Deactivated'}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {!isSelf && (
                          <button
                            type="button"
                            title={`Remove ${u.email}`}
                            onClick={() => setDeleteTarget(u)}
                            className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Add New User
                </h3>
                <p className="text-xs text-slate-500">
                  Create a username and password for the user, then configure their access permissions. Users can sign in immediately after account creation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {addError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleCreateUser} className="space-y-4">
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-700">
        Username *
      </label>
      <input
        type="text"
        required
        minLength={3}
        maxLength={32}
        value={addUsername}
        onChange={(e) => setAddUsername(e.target.value)}
        placeholder="e.g. rahul.sharma"
        autoComplete="off"
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
      />
    </div>
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-700">
        Initial Password *
      </label>
      <input
        type="password"
        required
        minLength={12}
        maxLength={128}
        value={addPassword}
        onChange={(e) => setAddPassword(e.target.value)}
        placeholder="Minimum 12 characters"
        autoComplete="new-password"
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
      />
    </div>
  </div>

  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={addEmail}
                    onChange={(e) => setAddEmail(e.target.value)}
                    placeholder="user@institution.edu"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={addFullName}
                    onChange={(e) => setAddFullName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Department (Optional)
                  </label>
                  <input
                    type="text"
                    value={addDepartment}
                    onChange={(e) => setAddDepartment(e.target.value)}
                    placeholder="e.g. IT Lab / Accounts"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Role Preset
                  </label>
                  <select
                    value={addRole}
                    onChange={(e) =>
                      handleAddRoleChange(e.target.value as UserRole)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="manager">
                      User (Can Add Assets, Cannot Delete)
                    </option>
                    <option value="viewer">Viewer (Custom / Read-Only)</option>
                    <option value="admin">Admin (Full Control)</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-800">
                    Permissions
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {addRole === 'admin'
                      ? 'Admins have all permissions enabled.'
                      : 'Toggle allowed actions for this user.'}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PERMISSION_DEFINITIONS.map((def) => {
                    const isDeletePerm = Boolean(def.adminOnly);
                    const locked = addRole === 'admin' || isDeletePerm;
                    const checked =
                      addRole === 'admin'
                        ? true
                        : isDeletePerm
                          ? false
                          : Boolean(addPermissions[def.key]);

                    return (
                      <label
                        key={def.key}
                        className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs ${
                          isDeletePerm && addRole !== 'admin'
                            ? 'border-rose-200 bg-rose-50/50 opacity-80'
                            : 'border-slate-200 bg-white'
                        } ${locked ? 'cursor-not-allowed' : 'cursor-pointer hover:border-indigo-300'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggleAddPermission(def.key)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            <span>{def.label}</span>
                            {isDeletePerm && addRole !== 'admin' && (
                              <Lock className="h-3 w-3 text-rose-600" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {def.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addSaving}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {addSaving ? 'Adding User...' : 'Add User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Permissions Modal */}
      {permTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Manage Permissions — {permTarget.fullName}
                </h3>
                <p className="text-xs text-slate-500">{permTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {permError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{permError}</span>
              </div>
            )}

            <form onSubmit={handleSavePermissions} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Role
                  </label>
                  <select
                    value={permRole}
                    onChange={(e) =>
                      handlePermRoleChange(e.target.value as UserRole)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="manager">User (Manager)</option>
                    <option value="viewer">Viewer</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Department
                  </label>
                  <input
                    type="text"
                    value={permDepartment}
                    onChange={(e) => setPermDepartment(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={permActive}
                      onChange={(e) => setPermActive(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Account Active
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-800">
                    Feature Permissions
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {permRole === 'admin'
                      ? 'Admins have full control including asset deletion.'
                      : 'Asset deletion is strictly blocked for non-admin users.'}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PERMISSION_DEFINITIONS.map((def) => {
                    const isDeletePerm = Boolean(def.adminOnly);
                    const locked = permRole === 'admin' || isDeletePerm;
                    const checked =
                      permRole === 'admin'
                        ? true
                        : isDeletePerm
                          ? false
                          : Boolean(permState[def.key]);

                    return (
                      <label
                        key={def.key}
                        className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs ${
                          isDeletePerm && permRole !== 'admin'
                            ? 'border-rose-200 bg-rose-50/50 opacity-80'
                            : 'border-slate-200 bg-white'
                        } ${locked ? 'cursor-not-allowed' : 'cursor-pointer hover:border-indigo-300'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggleTargetPermission(def.key)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            <span>{def.label}</span>
                            {isDeletePerm && permRole !== 'admin' && (
                              <Lock className="h-3 w-3 text-rose-600" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {def.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setPermTarget(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={permSaving}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {permSaving ? 'Saving...' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Remove User Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Remove User
            </h3>
            <p className="text-sm text-slate-600">
              Are you sure you want to remove{' '}
              <span className="font-semibold text-slate-900">
                {deleteTarget.fullName}
              </span>{' '}
              ({deleteTarget.email}) from AssetFlow?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deletingUser}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingUser}
                onClick={() => void handleDeleteUser()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingUser ? 'Removing...' : 'Remove User'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
