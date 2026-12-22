import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';

/**
 * Cookie-session authentication regression tests (Phase 1).
 *
 * - Login/register set HttpOnly session + readable CSRF cookies.
 * - Cookie session authenticates /api/auth/me with no Bearer header.
 * - Missing/invalid/revoked sessions are rejected.
 * - Cookie-authenticated mutations without a valid CSRF pair are rejected.
 * - Logout clears cookies and revokes the session.
 * - Legacy Bearer header continues to work (server-side backwards compat);
 *   the frontend no longer uses it.
 * - No talos_auth_token appears in any response body.
 */

let app: any;

function uniqueEmail(label: string): string {
  return `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
}

function cookiesFrom(res: any): { session?: string; csrf?: string; raw: string[] } {
  const raw: string[] = res.headers['set-cookie'] || [];
  let session: string | undefined;
  let csrf: string | undefined;
  for (const c of raw) {
    const sessionMatch = c.match(/brandzy_session=([^;]*)/);
    if (sessionMatch) session = decodeURIComponent(sessionMatch[1]);
    const csrfMatch = c.match(/(?:^|; )brandzy_csrf=([^;]*)/) || c.match(/brandzy_csrf=([^;]*)/);
    if (csrfMatch) csrf = decodeURIComponent(csrfMatch[1]);
  }
  return { session, csrf, raw };
}

function cookieHeader(session: string, csrf?: string): string {
  return csrf
    ? `brandzy_session=${encodeURIComponent(session)}; brandzy_csrf=${encodeURIComponent(csrf)}`
    : `brandzy_session=${encodeURIComponent(session)}`;
}

describe('Cookie session authentication', () => {
  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('register sets HttpOnly session + CSRF cookies and no token in localStorage contract', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-reg'),
      password: 'Password123!',
      fullName: 'Cookie Owner',
      organizationName: 'Cookie Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { session, csrf, raw } = cookiesFrom(res);
    expect(session, 'session cookie missing').toBeTruthy();
    expect(csrf, 'csrf cookie missing').toBeTruthy();
    const sessionCookie = raw.find((c) => c.startsWith('brandzy_session=')) || '';
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');
    expect(sessionCookie).not.toContain('talos_auth_token');
    // Response body must not contain anything named like a storage key.
    expect(JSON.stringify(res.body)).not.toContain('talos_auth_token');
  });

  it('cookie session authenticates /me with no Bearer header', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-me'),
      password: 'Password123!',
      fullName: 'Cookie Me',
      organizationName: 'Cookie Me Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);
    const { session } = cookiesFrom(reg);
    expect(session).toBeTruthy();
    const me = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(session!));
    expect(me.status, JSON.stringify(me.body)).toBe(200);
    expect(me.body.user.email).toContain('cookie-me');
  });

  it('missing session is 401 without leaking internals', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('forged session cookie is rejected', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader('forged.invalid.token'));
    expect(res.status).toBe(401);
    expect(['INVALID_TOKEN', 'SESSION_REVOKED']).toContain(res.body.error.code);
  });

  it('cookie-authenticated mutation without CSRF is rejected; with CSRF it succeeds', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-csrf'),
      password: 'Password123!',
      fullName: 'CSRF Owner',
      organizationName: 'CSRF Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);
    const { session, csrf } = cookiesFrom(reg);
    expect(session && csrf).toBeTruthy();

    // No CSRF header at all.
    const noCsrf = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader(session!));
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');

    // Wrong CSRF value.
    const wrongCsrf = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader(session!, csrf!))
      .set('X-CSRF-Token', 'wrong-value');
    expect(wrongCsrf.status).toBe(403);
    expect(wrongCsrf.body.error.code).toBe('CSRF_INVALID');

    // Correct pair logs out (session revoked server-side).
    const ok = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader(session!, csrf!))
      .set('X-CSRF-Token', csrf!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const clearedRaw = ok.headers['set-cookie'] as unknown;
    const cleared = Array.isArray(clearedRaw) ? clearedRaw.join(';') : String(clearedRaw || '');
    expect(cleared).toContain('brandzy_session=;');

    // Revoked session no longer authenticates.
    const after = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(session!));
    expect(after.status).toBe(401);
  });

  it('Bearer header still authenticates (server backwards compat for API clients)', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-bearer'),
      password: 'Password123!',
      fullName: 'Bearer Owner',
      organizationName: 'Bearer Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    expect(token).toBeTruthy();
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status, JSON.stringify(me.body)).toBe(200);
  });

  it('cross-tenant access via cookie session is still forbidden', async () => {
    const regA = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-tenant-a'),
      password: 'Password123!',
      fullName: 'Tenant A',
      organizationName: 'Tenant A Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    const regB = await request(app).post('/api/auth/register').send({
      email: uniqueEmail('cookie-tenant-b'),
      password: 'Password123!',
      fullName: 'Tenant B',
      organizationName: 'Tenant B Trading',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(regA.status).toBe(201);
    expect(regB.status).toBe(201);
    const { session } = cookiesFrom(regA);
    const orgB = regB.body.organization.id as string;
    const res = await request(app)
      .get('/api/memory')
      .set('Cookie', cookieHeader(session!))
      .set('X-Organization-Id', orgB);
    expect([403, 404]).toContain(res.status);
  });

  it('Firebase exchange without Admin SDK fails closed (503, not a session)', async () => {
    const res = await request(app)
      .post('/api/auth/firebase/exchange')
      .send({ idToken: 'fake.token.value' });
    // No Firebase Admin credentials in test env -> 503. If an operator has
    // configured Admin SDK, a fake token must 401 — never 200.
    expect([401, 503]).toContain(res.status);
    expect(res.headers['set-cookie'] || []).toEqual([]);
  });
});
