import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import type { Express } from 'express';

/**
 * Stage 6 — Governed Action Execution (approval workflows).
 *
 * Governance gateway: draft -> review (submit) -> approved (owner/admin
 * only) -> scheduled -> ... -> published, or -> rejected (reason required).
 * The AI has no user session and can never approve: both decision endpoints
 * require an authenticated owner/admin. Every decision writes an
 * append-only audit_logs row tying the action to the authenticated user,
 * and execution stays behind the ENABLE_SIMULATED_PUBLISHING kill-switch
 * (verified in campaign-lifecycle.test.ts).
 */
describe('Approval workflow: governed campaign execution', () => {
  let app: Express;
  let ownerToken: string;
  let marketerToken: string;
  let orgId: string;
  let campaignId: string;

  const campaignPayload = {
    name: 'Diwali Retention Flight',
    objective: 'Win back lapsed buyers with a festive bundle offer',
    targetAudience: 'One-time buyers from 60+ days ago',
    targetChannels: ['email'],
    budgetAllocated: 1200,
    currency: 'INR',
    startDate: '2026-10-01T00:00:00Z',
    endDate: '2026-11-10T23:59:59Z',
  };

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const owner = await request(app).post('/api/auth/register').send({
      email: `approval_owner_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Approval Owner',
      organizationName: 'Governance Goods',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    ownerToken = owner.body.token;
    orgId = owner.body.organization.id;

    await request(app)
      .post('/api/privacy/consent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ purpose: 'marketing_planning', consentNoticeVersion: 'test-v1' });

    // A marketer in the SAME org: separate registration (own org), then a
    // direct membership row. This exercises requireRole(['owner','admin']).
    const marketer = await request(app).post('/api/auth/register').send({
      email: `approval_marketer_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Approval Marketer',
      organizationName: 'Governance Onlookers',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    marketerToken = marketer.body.token;
    const db = getDatabase();
    const marketerUser = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(marketer.body.user?.email || '') as { id: string } | undefined;
    const marketerUserId =
      marketerUser?.id ||
      (db.prepare('SELECT user_id AS id FROM memberships WHERE organization_id = ? AND role = ? LIMIT 1').get(marketer.body.organization.id, 'owner') as { id: string }).id;
    db.prepare(
      `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'marketer', 'active')`
    ).run(`mem_${Date.now()}`, orgId, marketerUserId);
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  function auditTrail(campaign: string, action: string) {
    return getDatabase()
      .prepare(`SELECT * FROM audit_logs WHERE organization_id = ? AND entity_id = ? AND action = ? ORDER BY created_at DESC`)
      .all(orgId, campaign, action) as any[];
  }

  it('creates a campaign in draft and refuses approval before review', async () => {
    const res = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send(campaignPayload);
    expect(res.status).toBe(201);
    expect(res.body.lifecycleStatus).toBe('draft');
    campaignId = res.body.id;

    // Governance gateway: draft -> approved directly is forbidden.
    const early = await request(app)
      .post(`/api/campaigns/${campaignId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(early.status).toBe(400);
    expect(early.body.error).toContain(`Only a campaign in 'review' can be approved`);

    // Execution path is locked pre-approval too: review cannot skip to scheduled.
    const skip = await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'scheduled' });
    expect(skip.status).toBe(400);
    expect(skip.body.error).toContain('Invalid status transition');
  });

  it('refuses approval from a non-owner role (AI/marketers cannot self-approve)', async () => {
    await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'review' })
      .expect(200);

    const res = await request(app)
      .post(`/api/campaigns/${campaignId}/approve`)
      .set('Authorization', `Bearer ${marketerToken}`)
      .set('X-Organization-Id', orgId);
    expect(res.status).toBe(403);
  });

  it('approves via the governance endpoint and writes the audit trail', async () => {
    const res = await request(app)
      .post(`/api/campaigns/${campaignId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(res.status).toBe(200);
    expect(res.body.lifecycleStatus).toBe('approved');

    const rows = auditTrail(campaignId, 'campaign.transitioned');
    const approval = rows.find(
      (r) => JSON.parse(r.details_json || '{}').toStatus === 'approved'
    );
    expect(approval).toBeTruthy();
    // The audit record ties the decision to the authenticated owner.
    const ownerUser = getDatabase()
      .prepare(`SELECT user_id AS id FROM memberships WHERE organization_id = ? AND role = 'owner' LIMIT 1`)
      .get(orgId) as { id: string };
    expect(approval.user_id).toBe(ownerUser.id);
    expect(JSON.parse(approval.details_json).fromStatus).toBe('review');
  });

  it('rejects re-approval of an approved campaign and requires reasons for rejection', async () => {
    const again = await request(app)
      .post(`/api/campaigns/${campaignId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(again.status).toBe(400);

    // Rejection without a reason is refused at the schema boundary.
    const noReason = await request(app)
      .post(`/api/campaigns/${campaignId}/reject`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({});
    expect(noReason.status).toBe(400);
  });

  it('rejects a campaign with a reason and records the audit trail', async () => {
    const second = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ ...campaignPayload, name: 'Diwali Retention Flight B' });
    expect(second.status).toBe(201);
    const secondId = second.body.id;

    await request(app)
      .post(`/api/campaigns/${secondId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'review' })
      .expect(200);

    const res = await request(app)
      .post(`/api/campaigns/${secondId}/reject`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ reason: 'Offer margin too thin at 30% off; revise to 15%.' });
    expect(res.status).toBe(200);
    expect(res.body.lifecycleStatus).toBe('rejected');
    expect(res.body.rejectionReason).toContain('15%');

    const rows = auditTrail(secondId, 'campaign.transitioned');
    const rejection = rows.find(
      (r) => JSON.parse(r.details_json || '{}').toStatus === 'rejected'
    );
    expect(rejection).toBeTruthy();
    expect(JSON.parse(rejection.details_json).reason).toContain('15%');
  });
});
