import crypto from 'crypto';

export type AuthMode = 'production' | 'preview';

/**
 * Determines whether the server runs in isolated Preview/Demo Mode.
 *
 * Production safety guarantees:
 * - ALWAYS returns false when NODE_ENV === 'production'.
 * - Returns false whenever PostgreSQL connection settings (SQL_HOST and SQL_DB_NAME)
 *   are configured, unless PREVIEW_DEMO_MODE=true is explicitly set in non-production.
 * - Automatically activates in non-production preview environments (such as AI Studio Preview)
 *   where no local PostgreSQL server is configured.
 */
export function isPreviewMode(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false;
  }

  const explicitFlag = process.env.PREVIEW_DEMO_MODE?.trim().toLowerCase();
  if (explicitFlag === 'false' || explicitFlag === '0') {
    return false;
  }
  if (explicitFlag === 'true' || explicitFlag === '1') {
    return true;
  }

  const hasPostgresConfig = Boolean(
    process.env.DATABASE_URL?.trim() ||
      (process.env.SQL_HOST?.trim() && process.env.SQL_DB_NAME?.trim())
  );

  return !hasPostgresConfig;
}

export function getAuthMode(): AuthMode {
  return isPreviewMode() ? 'preview' : 'production';
}

export function getEnvPreviewAdminUsername(): string {
  const configured = process.env.PREVIEW_ADMIN_USERNAME?.trim().toLowerCase();
  if (configured && /^[a-z0-9._-]{3,32}$/.test(configured)) {
    return configured;
  }
  return 'demo.admin';
}

export function hasEnvPreviewAdminPassword(): boolean {
  const configured = process.env.PREVIEW_ADMIN_PASSWORD?.trim();
  return Boolean(configured && configured.length >= 12);
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function verifyEnvPreviewAdminCredentials(
  username: string,
  password: string
): boolean {
  const envPassword = process.env.PREVIEW_ADMIN_PASSWORD?.trim();
  if (!envPassword || envPassword.length < 12) {
    return false;
  }
  const expectedUsername = getEnvPreviewAdminUsername();
  const normalizedUsername = username.trim().toLowerCase();

  const usernameMatches = crypto.timingSafeEqual(
    sha256Digest(normalizedUsername),
    sha256Digest(expectedUsername)
  );
  const passwordMatches = crypto.timingSafeEqual(
    sha256Digest(password),
    sha256Digest(envPassword)
  );

  return usernameMatches && passwordMatches;
}
