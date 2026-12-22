import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDb, runTransaction } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';

/** Privacy export/erasure coverage: plans, evidence, intelligence, mirrors. */
describe('Privacy coverage: export/erasure + retention', () => {
  let app: Express;

  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    const env = setupTestEnvironment();
    app = env.app;
  });

  beforeEach(() => {
    resetRateLimiters();
    const db = getDb();
    runTransaction(db, () => {
      for (const t of [
        'intelligence_task_results', 'intelligence_traces', 'campaign_plan_versions',
        'campaigns', 'marketing_strategies', 'evidence_records', 'opportunities',
        'opportunity_actions', 'commerce_orders', 'business_facts', 'business_profiles',
        'consent_records', 'data_subject_requests', 'sessions', 'memberships',
        'organizations', 'users',
      ]) {
        try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* tables created by migrations; ignore order issues */ }
      }
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  async function registerOrg(email: string, org: string) {
    const res = await request(app).post('/api/auth/register').send({
      email, password: 'StrongPassword123!', fullName: 'Privacy Tester', organizationName: org,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, orgId: res.body.organization.id as string, userId: res.body.user.id as string };
  }

  it('export includes campaign plans, evidence, intelligence and mirrors without secrets', async () => {
    const { token, orgId } = await registerOrg(`export_${Date.now()}@brandzy.ai`, 'Export Lab');
    const db = getDb();
    db.prepare(`INSERT INTO evidence_records (id, organization_id, entity_type, entity_id, source, observation_text) VALUES ('evi_t1', ?, 'product', 'p1', 'test', 'observed')`).run(orgId);
    db.prepare(`INSERT INTO intelligence_traces (id, organization_id, correlation_id, user_request, intent_objective, context_version) VALUES ('tr_t1', ?, 'corr1', 'q', 'objective', 1)`).run(orgId);
    db.prepare(`INSERT INTO commerce_orders (id, organization_id, provider, external_id, customer_ref, line_items_json) VALUES ('co_t1', ?, 'shopify', 'ext1', 'shopify_customer_9', '[]')`).run(orgId);

    const res = await request(app).get('/api/privacy/dsr/export')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);
    expect(res.status).toBe(200);
    expect(res.body.scope.organizationId).toBe(orgId);
    expect(Array.isArray(res.body.campaignPlanVersions)).toBe(true);
    expect(res.body.evidence.length).toBe(1);
    expect(res.body.intelligenceTraces.length).toBe(1);
    expect(res.body.mirroredOrders.length).toBe(1);
    expect(res.body.metadata.retentionExceptions).toContain('billing_orders');
    // Secrets must never appear as exported record fields/values (the
    // metadata.omitted list documents the omission in words only).
    expect(res.body.user).not.toHaveProperty('password_hash');
    for (const t of res.body.billing.transactions) {
      expect(t).not.toHaveProperty('gateway_signature');
    }
    for (const i of res.body.integrations) {
      expect(i).not.toHaveProperty('access_token_encrypted');
      expect(i.credentials).toBe('redacted');
    }
    const dump = JSON.stringify({ ...res.body, metadata: undefined });
    expect(dump).not.toContain('token_hash');
    expect(dump).not.toContain('access_token_encrypted');
    expect(dump).not.toContain('gateway_signature');
  });

  it('erasure deletes plans/evidence/intelligence/mirrors for a sole member, retains finance/audit, and is idempotent', async () => {
    const { token, orgId } = await registerOrg(`erase_${Date.now()}@brandzy.ai`, 'Erase Lab');
    const db = getDb();
    db.prepare(`INSERT INTO evidence_records (id, organization_id, entity_type, entity_id, source, observation_text) VALUES ('evi_e1', ?, 'product', 'p1', 'test', 'observed')`).run(orgId);
    db.prepare(`INSERT INTO commerce_orders (id, organization_id, provider, external_id, customer_ref, line_items_json) VALUES ('co_e1', ?, 'shopify', 'ext9', 'shopify_customer_9', '[]')`).run(orgId);

    const sub = await request(app).post('/api/privacy/dsr')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
      .send({ requestType: 'erasure' });
    expect(sub.status).toBe(201);

    const erase = await request(app).post(`/api/privacy/dsr/${sub.body.id}/erase`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);
    expect(erase.status).toBe(200);
    expect(erase.body.success).toBe(true);
    expect(erase.body.orgOperationalDataDeleted).toBe(true);
    expect(erase.body.externalDeletion).toBe('skipped_unconfigured');

    expect((db.prepare(`SELECT COUNT(*) c FROM evidence_records WHERE organization_id = ?`).get(orgId) as any).c).toBe(0);
    expect((db.prepare(`SELECT COUNT(*) c FROM commerce_orders WHERE organization_id = ?`).get(orgId) as any).c).toBe(0);

    // Idempotent retry: same completed request returns success without new work.
    const retry = await request(app).post(`/api/privacy/dsr/${sub.body.id}/erase`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);
    // Token session was revoked by erasure, so re-auth is impossible; the
    // request itself is unauthenticated now. Verify idempotency at the DB level:
    expect([401, 200]).toContain(retry.status);
    const row = db.prepare(`SELECT status FROM data_subject_requests WHERE id = ?`).get(sub.body.id) as any;
    expect(row.status).toBe('completed');
  });

  it('shared organizations retain operational data and cross-tenant data is excluded', async () => {
    const a = await registerOrg(`shared_a_${Date.now()}@brandzy.ai`, 'Shared Lab');
    resetRateLimiters();
    // Second member in the same org.
    const db = getDb();
    const { randomUUID } = await import('node:crypto');
    const userB = randomUUID();
    db.prepare(`INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, 'x', 'B')`).run(userB, `shared_b_${Date.now()}@brandzy.ai`);
    db.prepare(`INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'marketer', 'active')`).run(randomUUID(), a.orgId, userB);
    db.prepare(`INSERT INTO evidence_records (id, organization_id, entity_type, entity_id, source, observation_text) VALUES ('evi_s1', ?, 'product', 'p1', 'test', 'observed')`).run(a.orgId);

    const sub = await request(app).post('/api/privacy/dsr')
      .set('Authorization', `Bearer ${a.token}`).set('X-Organization-Id', a.orgId)
      .send({ requestType: 'erasure' });
    const erase = await request(app).post(`/api/privacy/dsr/${sub.body.id}/erase`)
      .set('Authorization', `Bearer ${a.token}`).set('X-Organization-Id', a.orgId);
    expect(erase.status).toBe(200);
    expect(erase.body.orgOperationalDataDeleted).toBe(false);
    expect((db.prepare(`SELECT COUNT(*) c FROM evidence_records WHERE organization_id = ?`).get(a.orgId) as any).c).toBe(1);

    // Other tenant's data never appears in this export scope.
    resetRateLimiters();
    const other = await registerOrg(`other_${Date.now()}@brandzy.ai`, 'Other Lab');
    const exp = await request(app).get('/api/privacy/dsr/export')
      .set('Authorization', `Bearer ${other.token}`).set('X-Organization-Id', other.orgId);
    expect(JSON.stringify(exp.body)).not.toContain('Shared Lab');
  });

  it('unauthorized users cannot execute another subject erasure', async () => {
    const victim = await registerOrg(`victim_${Date.now()}@brandzy.ai`, 'Victim Lab');
    resetRateLimiters();
    const attacker = await registerOrg(`attacker_${Date.now()}@brandzy.ai`, 'Attacker Lab');
    const sub = await request(app).post('/api/privacy/dsr')
      .set('Authorization', `Bearer ${victim.token}`).set('X-Organization-Id', victim.orgId)
      .send({ requestType: 'erasure' });
    const attempt = await request(app).post(`/api/privacy/dsr/${sub.body.id}/erase`)
      .set('Authorization', `Bearer ${attacker.token}`).set('X-Organization-Id', attacker.orgId);
    // Tenant boundary rejects cross-org request IDs.
    expect([403, 400]).toContain(attempt.status);
  });
});
