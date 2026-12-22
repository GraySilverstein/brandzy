import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { authenticate } from '../src/middleware/auth.js';
import { AuthService } from '../src/services/auth.service.js';

/**
 * Security regression tests: tenant isolation, token trust boundaries and
 * static-file exposure.
 *
 * These exercise the real HTTP surface rather than service internals, because
 * the failure mode being guarded against is a route that forgets its tenant
 * check, not a service that computes the wrong answer.
 */

let app: any;

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function register(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Trading`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
    email: res.body.user.email as string,
  };
}

describe('Security: tenant isolation and token boundaries', () => {
  let orgA: Awaited<ReturnType<typeof register>>;
  let orgB: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await register('Alpha');
    orgB = await register('Beta');

    // Give A a memory record and a recommendation so ID-based reads have a
    // real target to try to reach from B.
    await request(app)
      .post('/api/memory')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({ kind: 'verified_fact', key: 'identity.name', statement: 'Alpha sells hand-thrown ceramics.', source: 'merchant_input' });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  const tenantReadRoutes = [
    '/api/bi/profile',
    '/api/products',
    '/api/campaigns',
    '/api/memory',
    '/api/sources',
    '/api/recommendations',
    '/api/affiliate',
    '/api/monetization/subscription',
  ];

  it('rejects a foreign organization header on every tenant-scoped read', async () => {
    for (const route of tenantReadRoutes) {
      const res = await request(app)
        .get(route)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgB.organizationId);

      expect([403, 404], `${route} leaked with status ${res.status}`).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain('Beta Trading');
    }
  });

  it('rejects a foreign organization header on writes without creating rows', async () => {
    const res = await request(app)
      .post('/api/memory')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgB.organizationId)
      .send({ kind: 'verified_fact', key: 'identity.injected', statement: 'Injected into another tenant.', source: 'merchant_input' });

    expect(res.status).toBe(403);

    const rows = getDatabase()
      .prepare(`SELECT COUNT(*) AS cnt FROM merchant_memory WHERE organization_id = ?`)
      .get(orgB.organizationId) as { cnt: number };
    expect(Number(rows.cnt)).toBe(0);
  });

  it('does not return another tenant record by id', async () => {
    const mine = await request(app).get('/api/memory').set(bearer(orgA.token)).set('X-Organization-Id', orgA.organizationId);
    const memoryId = mine.body.records[0].id;

    const foreignGet = await request(app)
      .get(`/api/memory/${memoryId}/history`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);
    expect(foreignGet.status).toBe(404);

    const foreignDelete = await request(app)
      .delete(`/api/memory/${memoryId}`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);
    expect([400, 404]).toContain(foreignDelete.status);

    const stillThere = await request(app).get('/api/memory').set(bearer(orgA.token)).set('X-Organization-Id', orgA.organizationId);
    expect(stillThere.body.records.some((r: any) => r.id === memoryId)).toBe(true);
  });

  it('rejects a JWT signed with a different secret', async () => {
    const forged = jwt.sign(
      { userId: orgA.userId, email: orgA.email, fullName: 'Forged', organizationId: orgA.organizationId, role: 'owner' },
      'attacker_controlled_secret_value_32_chars',
      { expiresIn: '1h' }
    );

    const res = await request(app).get('/api/bi/profile').set(bearer(forged)).set('X-Organization-Id', orgA.organizationId);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects an unsigned (alg=none) token', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ userId: orgA.userId, email: orgA.email, organizationId: orgA.organizationId })
    ).toString('base64url');

    const res = await request(app)
      .get('/api/bi/profile')
      .set(bearer(`${header}.${payload}.`))
      .set('X-Organization-Id', orgA.organizationId);
    expect(res.status).toBe(401);
  });

  it('rejects a revoked session', async () => {
    const fresh = await register('Gamma');
    const before = await request(app).get('/api/bi/profile').set(bearer(fresh.token)).set('X-Organization-Id', fresh.organizationId);
    expect(before.status).toBe(200);

    getDatabase().prepare(`UPDATE sessions SET expires_at = datetime('now', '-1 hour') WHERE user_id = ?`).run(fresh.userId);

    const after = await request(app).get('/api/bi/profile').set(bearer(fresh.token)).set('X-Organization-Id', fresh.organizationId);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('SESSION_REVOKED');
  });

  it('does not serve the SQLite database or server sources over HTTP', async () => {
    const probes = [
      '/data/talos.test.db',
      '/data/talos.db',
      '/../data/talos.test.db',
      '/%2e%2e/data/talos.test.db',
      '/server/src/config.ts',
      '/.env',
    ];

    for (const probe of probes) {
      const res = await request(app).get(probe);
      const body = typeof res.text === 'string' ? res.text : JSON.stringify(res.body ?? '');
      expect(body.startsWith('SQLite format 3'), `${probe} served the database`).toBe(false);
      expect(body).not.toContain('JWT_SECRET');
      expect(body).not.toContain('GEMINI_API_KEY=');
      if (res.status === 200) {
        expect(res.headers['content-type'] || '').toMatch(/text\/html/);
      }
    }
  });

  it('refuses production boot with the public development JWT secret', async () => {
    const { productionSecretProblems, DEVELOPMENT_JWT_SECRET } = await import('../src/config.js');

    expect(
      productionSecretProblems({
        NODE_ENV: 'production',
        JWT_SECRET: DEVELOPMENT_JWT_SECRET,
        INTEGRATION_ENCRYPTION_KEY: 'a'.repeat(32),
      })
    ).toHaveLength(1);

    expect(
      productionSecretProblems({
        NODE_ENV: 'production',
        JWT_SECRET: 'a'.repeat(64),
        INTEGRATION_ENCRYPTION_KEY: undefined as unknown as string,
      })
    ).toHaveLength(1);

    expect(
      productionSecretProblems({
        NODE_ENV: 'production',
        JWT_SECRET: 'a'.repeat(64),
        INTEGRATION_ENCRYPTION_KEY: 'b'.repeat(32),
      })
    ).toEqual([]);

    // Development keeps working without operator secrets.
    expect(
      productionSecretProblems({
        NODE_ENV: 'development',
        JWT_SECRET: DEVELOPMENT_JWT_SECRET,
        INTEGRATION_ENCRYPTION_KEY: undefined as unknown as string,
      })
    ).toEqual([]);
  });

  it('rejects a session whose organization membership was revoked', async () => {
    const fresh = await register('Delta');
    getDatabase()
      .prepare(`UPDATE memberships SET status = 'suspended' WHERE user_id = ?`)
      .run(fresh.userId);

    const res = await request(app)
      .get('/api/bi/profile')
      .set(bearer(fresh.token))
      .set('X-Organization-Id', fresh.organizationId);
    expect(res.status).toBe(403);
  });

  it('getMe reveals another organization only to its active members', () => {
    const foreign = AuthService.getMe(orgA.userId, orgB.organizationId);
    expect(foreign.currentOrganization).toBeNull();
    expect(foreign.currentRole).toBeUndefined();

    const own = AuthService.getMe(orgA.userId, orgA.organizationId);
    expect(own.currentOrganization?.id).toBe(orgA.organizationId);
    expect(own.currentRole).toBe('owner');
  });
});

describe('Security: authenticate() middleware contract', () => {
  it('never falls through to next() without a user on the request', async () => {
    const calls: string[] = [];
    const req: any = { header: () => undefined, correlationId: 'test' };
    const res: any = {
      status(code: number) {
        calls.push(`status:${code}`);
        return this;
      },
      json() {
        calls.push('json');
        return this;
      },
    };
    let nextCalled = false;

    await authenticate(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(calls).toContain('status:401');
    expect(req.user).toBeUndefined();
  });
});
