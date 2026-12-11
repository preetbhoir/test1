
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  apiRequest,
  clearPreviewAuthToken,
  setPreviewAuthToken,
} from '../lib/api';
import {
  type PermissionKey,
  resolveUserPermissions,
  VIEWER_DEFAULT_PERMISSIONS,
} from '../shared/permissions';
import type {
  UserPermissions,
  UserProfile,
  UserRole,
} from '../shared/types';

export type AuthMode = 'production' | 'preview';

interface AuthModeResponse {
  mode: AuthMode;
  previewAdminConfigured: boolean;
  previewUsernameHint?: string;
}

interface AuthContextValue {
  profile: UserProfile | null;
  role: UserRole | null;
  permissions: UserPermissions;
  loading: boolean;
  authError: string | null;
  authMode: AuthMode;
  previewAdminConfigured: boolean;
  previewUsernameHint: string;
  isAdmin: boolean;
  canEdit: boolean;
  hasPermission: (key: PermissionKey) => boolean;
  signInWithPassword: (username: string, password: string) => Promise<void>;
  setupPreviewAdmin: (
    username: string,
    password: string,
    fullName?: string
  ) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('production');
  const [previewAdminConfigured, setPreviewAdminConfigured] = useState(true);
  const [previewUsernameHint, setPreviewUsernameHint] = useState('demo.admin');

  const refreshAuthMode = useCallback(async () => {
    try {
      const modeInfo = await apiRequest<AuthModeResponse>('/api/auth/mode');
      setAuthMode(modeInfo.mode === 'preview' ? 'preview' : 'production');
      setPreviewAdminConfigured(Boolean(modeInfo.previewAdminConfigured));
      if (modeInfo.previewUsernameHint) {
        setPreviewUsernameHint(modeInfo.previewUsernameHint);
      }
    } catch {
      setAuthMode('production');
      setPreviewAdminConfigured(true);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const me = await apiRequest<UserProfile>('/api/me');
      setProfile(me);
      setAuthError(null);
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    async function checkSession() {
      const [modeResult, meResult] = await Promise.allSettled([
        apiRequest<AuthModeResponse>('/api/auth/mode'),
        apiRequest<UserProfile>('/api/me'),
      ]);

      if (!mounted) return;

      if (modeResult.status === 'fulfilled') {
        const info = modeResult.value;
        setAuthMode(info.mode === 'preview' ? 'preview' : 'production');
        setPreviewAdminConfigured(Boolean(info.previewAdminConfigured));
        if (info.previewUsernameHint) {
          setPreviewUsernameHint(info.previewUsernameHint);
        }
      }

      if (meResult.status === 'fulfilled') {
        setProfile(meResult.value);
        setAuthError(null);
      } else {
        setProfile(null);
      }

      setLoading(false);
    }

    void checkSession();

    return () => {
      mounted = false;
    };
  }, []);

  const signInWithPassword = useCallback(
    async (username: string, password: string) => {
      setAuthError(null);

      try {
        const result = await apiRequest<{ ok: boolean; previewToken?: string }>(
          '/api/login',
          {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          }
        );

        if (typeof result.previewToken === 'string' && result.previewToken) {
          setPreviewAuthToken(result.previewToken);
        }

        const me = await apiRequest<UserProfile>('/api/me');
        setProfile(me);
        setAuthError(null);
      } catch (error) {
        clearPreviewAuthToken();
        const message =
          error instanceof Error ? error.message : 'Unable to sign in.';
        setAuthError(message);
        throw error;
      }
    },
    []
  );

  const setupPreviewAdmin = useCallback(
    async (username: string, password: string, fullName?: string) => {
      setAuthError(null);

      try {
        const result = await apiRequest<{ ok: boolean; previewToken?: string }>(
          '/api/preview/setup-admin',
          {
            method: 'POST',
            body: JSON.stringify({
              username,
              password,
              ...(fullName?.trim() ? { fullName: fullName.trim() } : {}),
            }),
          }
        );

        if (typeof result.previewToken === 'string' && result.previewToken) {
          setPreviewAuthToken(result.previewToken);
        }

        setPreviewAdminConfigured(true);
        setPreviewUsernameHint(username.trim().toLowerCase());
        const me = await apiRequest<UserProfile>('/api/me');
        setProfile(me);
        setAuthError(null);
      } catch (error) {
        clearPreviewAuthToken();
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to configure preview administrator.';
        setAuthError(message);
        await refreshAuthMode();
        throw error;
      }
    },
    [refreshAuthMode]
  );

  const signOut = useCallback(async () => {
    try {
      await apiRequest('/api/logout', { method: 'POST' });
    } finally {
      clearPreviewAuthToken();
      setProfile(null);
      setAuthError(null);
      await refreshAuthMode();
    }
  }, [refreshAuthMode]);

  const role: UserRole | null = profile?.role ?? null;
  const isAdmin = role === 'admin';

  const permissions: UserPermissions = profile
    ? resolveUserPermissions(profile.role, profile.permissions)
    : VIEWER_DEFAULT_PERMISSIONS;

  const hasPermission = useCallback(
    (key: PermissionKey) => {
      if (isAdmin) return true;
      if (key === 'canDeleteAsset') return false;
      return Boolean(permissions[key]);
    },
    [isAdmin, permissions]
  );

  const canEdit =
    isAdmin || permissions.canAddAsset || permissions.canEditAsset;

  return (
    <AuthContext.Provider
      value={{
        profile,
        role,
        permissions,
        loading,
        authError,
        authMode,
        previewAdminConfigured,
        previewUsernameHint,
        isAdmin,
        canEdit,
        hasPermission,
        signInWithPassword,
        setupPreviewAdmin,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);

  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }

  return ctx;
}
