import { auth } from './firebase';

export interface ApiErrorResponse {
  success?: boolean;
  error?: {
    code: string;
    message: string;
    correlationId?: string;
    details?: any;
  };
}

export class ApiError extends Error {
  public code: string;
  public statusCode: number;
  public correlationId?: string;
  public details?: any;

  constructor(statusCode: number, code: string, message: string, correlationId?: string, details?: any) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.correlationId = correlationId;
    this.details = details;
  }
}

/** Read the readable CSRF cookie (the HttpOnly session cookie is never readable). */
function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const cookies = document.cookie ? document.cookie.split(';') : [];
  let legacy: string | null = null;
  for (const part of cookies) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (name === 'brandzy_csrf' || name === 'talos_csrf') {
      let decoded: string;
      try {
        decoded = decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        decoded = part.slice(idx + 1).trim();
      }
      if (name === 'brandzy_csrf') return decoded;
      legacy = decoded;
    }
  }
  return legacy;
}

/**
 * Centralized Brandzy API client — cookie-session edition.
 *
 * Native sessions travel in the HttpOnly `brandzy_session` cookie (set by the
 * server on login/register/exchange, sent automatically via
 * `credentials: include`). State-changing requests echo the readable
 * `brandzy_csrf` cookie back in `X-CSRF-Token`.
 *
 * No application bearer token is stored in localStorage. An explicit `token`
 * may still be passed for the single Firebase bootstrap call
 * (`/api/auth/me` before the exchange completes); everything else uses cookies.
 */
export async function apiClient<T = any>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token: explicitToken, headers: customHeaders, ...fetchOptions } = options;

  const method = (fetchOptions.method || 'GET').toUpperCase();

  // Ensure path is properly prefixed with /api
  const url = path.startsWith('/api') ? path : `/api${path.startsWith('/') ? path : `/${path}`}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': `web_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    ...((customHeaders as Record<string, string>) || {}),
  };

  // Attach X-Organization-Id if available and not already specified
  if (typeof window !== 'undefined' && !headers['X-Organization-Id']) {
    try {
      const activeOrgId = localStorage.getItem('brandzy_active_org_id');
      if (activeOrgId) {
        headers['X-Organization-Id'] = activeOrgId;
      }
    } catch {
      // ignore storage access error
    }
  }

  // Double-submit CSRF for cookie-authenticated mutations.
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !headers['X-CSRF-Token']) {
    const csrf = readCsrfCookie();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  // Explicit token: only the Firebase bootstrap path uses this now.
  if (explicitToken) {
    headers['Authorization'] = `Bearer ${explicitToken}`;
  } else if (typeof window !== 'undefined' && (auth as any)?.currentUser && url === '/api/auth/me') {
    // Transitional Firebase bootstrap: before the cookie exchange completes,
    // /api/auth/me may still be called with the Firebase ID token directly.
    try {
      const idToken = await (auth as any).currentUser.getIdToken();
      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
    } catch {
      // ignore token fetch failure
    }
  }

  let response = await fetch(url, {
    ...fetchOptions,
    credentials: 'include',
    headers,
  });

  // One retry: the readable CSRF cookie may be missing while the HttpOnly
  // session cookie is still valid (e.g. cleared site data). Mint a fresh
  // pair and retry the mutation once.
  if (response.status === 403 && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    let shouldRetry = false;
    try {
      const clone = response.clone();
      const body = await clone.json().catch(() => null);
      shouldRetry = body?.error?.code === 'CSRF_INVALID';
    } catch {
      shouldRetry = false;
    }
    if (shouldRetry) {
      try {
        const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
        if (csrfRes.ok) {
          const fresh = readCsrfCookie();
          if (fresh) headers['X-CSRF-Token'] = fresh;
          response = await fetch(url, { ...fetchOptions, credentials: 'include', headers });
        }
      } catch {
        // fall through to the original error handling below
      }
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  let data: any = null;
  if (isJson) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errorBody = data?.error || data;
    const errorCode = errorBody?.code || `HTTP_${response.status}`;
    const errorMessage = errorBody?.message || response.statusText || 'Request failed';
    const correlationId = errorBody?.correlationId || headers['X-Correlation-Id'];

    // Clear stale workspace selection on terminal authentication rejections.
    // There is no bearer token to clear anymore — the session lives in the
    // HttpOnly cookie, which only the server can revoke.
    if (response.status === 401 && typeof window !== 'undefined') {
      if (
        errorCode === 'SESSION_REVOKED' ||
        errorCode === 'INVALID_TOKEN' ||
        errorCode === 'INVALID_FIREBASE_TOKEN' ||
        errorCode === 'SESSION_IDLE_TIMEOUT'
      ) {
        try {
          localStorage.removeItem('brandzy_active_org_id');
          localStorage.removeItem('brandzy_user');
        } catch {
          // ignore storage error
        }
      }
    }

    throw new ApiError(response.status, errorCode, errorMessage, correlationId, errorBody?.details);
  }

  return data as T;
}
