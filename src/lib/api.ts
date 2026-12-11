
// In-memory Preview Mode Bearer token only (never persisted to localStorage/sessionStorage)
let previewBearerToken: string | null = null;

export function setPreviewAuthToken(token: string | null): void {
  previewBearerToken = token && token.trim() ? token.trim() : null;
}

export function clearPreviewAuthToken(): void {
  previewBearerToken = null;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (previewBearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${previewBearerToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && previewBearerToken) {
    previewBearerToken = null;
  }

  const text = await response.text();
  let parsed: Record<string, unknown> | null = null;

  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const message =
      (parsed && typeof parsed.error === 'string' && parsed.error) ||
      `Request failed (${response.status})`;
    throw new Error(message);
  }

  return (parsed as unknown as T) ?? ({} as T);
}
