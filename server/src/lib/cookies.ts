import crypto from 'crypto';
import type { Response, Request } from 'express';
import { config } from '../config.js';

export const SESSION_COOKIE = 'brandzy_session';
export const CSRF_COOKIE = 'brandzy_csrf';
export const LEGACY_SESSION_COOKIE = 'talos_session';
export const LEGACY_CSRF_COOKIE = 'talos_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** Minimal cookie parsing (avoids a new dependency). */
export function parseCookies(req: Request): Record<string, string> {
  const header = req?.headers?.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function isSecureRequest(req: Request): boolean {
  if (config.NODE_ENV === 'production') return true;
  const proto = (req.headers['x-forwarded-proto'] as string) || '';
  if (proto.split(',')[0]?.trim() === 'https') return true;
  return false;
}

function baseCookieAttributes(req: Request): string {
  const secure = isSecureRequest(req);
  // SameSite=Lax: sent on top-level navigations + same-site fetches, never on
  // cross-site subrequests. Production always Secure.
  return `Path=/; SameSite=Lax;${secure ? ' Secure;' : ''} HttpOnly`;
}

/**
 * Sets the HttpOnly session cookie plus a readable CSRF cookie.
 * The JWT itself is never exposed to JavaScript; the CSRF token is.
 */
export function setSessionCookies(res: Response, req: Request, token: string, csrfToken?: string): string {
  const maxAge = Math.max(1, Math.floor(config.SESSION_MAX_AGE_DAYS)) * 24 * 60 * 60;
  const csrf = csrfToken || generateCsrfToken();
  const base = baseCookieAttributes(req);
  const sessionAttrs = `${base}; Max-Age=${maxAge}`;
  // CSRF cookie must be readable by JS so the client can echo it back.
  const secure = isSecureRequest(req);
  const csrfAttrs = `Path=/; SameSite=Lax;${secure ? ' Secure;' : ''} Max-Age=${maxAge}`;
  const encoded = encodeURIComponent(token);
  const encodedCsrf = encodeURIComponent(csrf);
  const existing = res.getHeader('Set-Cookie');
  const cookies: string[] = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];
  cookies.push(`${SESSION_COOKIE}=${encoded}; ${sessionAttrs}`);
  cookies.push(`${CSRF_COOKIE}=${encodedCsrf}; ${csrfAttrs}`);
  res.setHeader('Set-Cookie', cookies);
  return csrf;
}

export function clearSessionCookies(res: Response, req: Request): void {
  const secure = isSecureRequest(req);
  const secureFlag = secure ? ' Secure;' : '';
  const existing = res.getHeader('Set-Cookie');
  const cookies: string[] = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];
  cookies.push(`${SESSION_COOKIE}=; Path=/; SameSite=Lax;${secureFlag} HttpOnly; Max-Age=0`);
  cookies.push(`${CSRF_COOKIE}=; Path=/; SameSite=Lax;${secureFlag} Max-Age=0`);
  cookies.push(`${LEGACY_SESSION_COOKIE}=; Path=/; SameSite=Lax;${secureFlag} HttpOnly; Max-Age=0`);
  cookies.push(`${LEGACY_CSRF_COOKIE}=; Path=/; SameSite=Lax;${secureFlag} Max-Age=0`);
  res.setHeader('Set-Cookie', cookies);
}

export interface SessionTokenSource {
  token: string | null;
  viaCookie: boolean;
  viaLegacyCookie?: boolean;
}

/** Cookie-first, Bearer-fallback. Frontend uses cookies; API clients/tests may use Bearer. */
export function extractSessionToken(req: Request): SessionTokenSource {
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true, viaLegacyCookie: false };
  }
  const legacyToken = cookies[LEGACY_SESSION_COOKIE];
  if (legacyToken) {
    return { token: legacyToken, viaCookie: true, viaLegacyCookie: true };
  }
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    if (token) return { token, viaCookie: false };
  }
  return { token: null, viaCookie: false };
}

/**
 * CSRF enforcement for cookie-authenticated state-changing requests.
 * - Safe methods (GET/HEAD/OPTIONS) always pass.
 * - Bearer-authenticated requests skip CSRF (Bearer is not auto-sent by browsers).
 * - Cookie-authenticated mutations require the readable CSRF cookie to be echoed
 *   back in the X-CSRF-Token header (double-submit, constant-time compare).
 * - Requests with no Origin/Referer (curl, supertest, non-browser clients) that
 *   carry no cookie session are unaffected; cookie sessions without a CSRF pair
 *   are rejected even without an Origin header, so non-browser possession of a
 *   stolen cookie alone is insufficient.
 */
export function csrfCheck(req: Request): { ok: true } | { ok: false; reason: string } {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }
  const { viaCookie, viaLegacyCookie } = extractSessionToken(req);
  if (!viaCookie) return { ok: true };
  const cookies = parseCookies(req);
  const expected = cookies[viaLegacyCookie ? LEGACY_CSRF_COOKIE : CSRF_COOKIE];
  const headers = req?.headers ?? {};
  const provided = (headers[CSRF_HEADER] as string) || (headers['x-csrf-token'] as string) || '';
  if (!expected || !provided) {
    return { ok: false, reason: 'CSRF token missing.' };
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'CSRF token mismatch.' };
  }
  return { ok: true };
}

/** Strict same-origin check for defence in depth (used on auth endpoints). */
export function isTrustedOrigin(req: Request): boolean {
  const origin = (req.headers.origin as string) || '';
  const referer = (req.headers.referer as string) || '';
  const candidate = origin || referer;
  if (!candidate) return true; // non-browser client (tests, curl)
  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
    const allowlist = config.CORS_ALLOWED_ORIGINS.split(',')
      .map((o) => o.trim().toLowerCase())
      .filter(Boolean);
    const normalizedOrigin = origin.toLowerCase();
    if (normalizedOrigin && allowlist.includes(normalizedOrigin)) return true;
    // Same-host Referer (production same-origin serving) is trusted.
    const reqHost = (req.headers.host as string) || '';
    if (reqHost && url.host.toLowerCase() === reqHost.toLowerCase()) return true;
    return false;
  } catch {
    return false;
  }
}
