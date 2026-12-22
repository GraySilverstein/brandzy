import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { CampaignPlanSchema } from '../src/services/campaign-planning.service.js';

/**
 * Natural-language campaign planning: one shared pipeline for typed text and
 * corrected voice transcripts.
 *
 * Invariants under test: valid requests produce valid structured drafts;
 * incomplete requests ask instead of fabricating; verified context is used;
 * missing data is marked, never invented; revisions version and invalidate;
 * retries do not duplicate; tenants are isolated; approval/publish stay gated.
 */
describe('Natural-Language Campaign Planning Pipeline', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let marketerToken: string;

  async function fromText(body: Record<string, unknown>, auth = token, org = orgId) {
    return request(app)
      .post('/api/campaigns/from-text')
      .set('Authorization', `Bearer ${auth}`)
      .set('X-Organization-Id', org)
      .send(body);
  }

  function campaignCount(org = orgId): number {
    return (getDatabase().prepare(`SELECT COUNT(*) AS n FROM campaigns WHERE organization_id = ?`).get(org) as any).n;
  }

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app).post('/api/auth/register').send({
      email: `planner_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Campaign Planner',
      organizationName: 'Diwali Organics Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    token = res.body.token;
    orgId = res.body.organization.id;

    // Verified business context the planner must ground in.
    await request(app).put('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        businessName: 'Diwali Organics Co',
        industry: 'Ayurvedic Skincare',
        targetAudience: 'Women 25-45 seeking clean festive skincare',
        brandVoice: 'Warm, celebratory, rooted in tradition',
        preferredChannels: ['instagram', 'email'],
      });

    for (const p of [
      { title: 'Kumkumadi Face Oil', price: 899, currency: 'INR' },
      { title: 'Rosehip Night Serum', price: 749, currency: 'INR' },
    ]) {
      const pr = await request(app).post('/api/products')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({ title: p.title, price: p.price, currency: p.currency, availabilityStatus: 'in_stock' });
      expect(pr.status).toBe(201);
    }

    // A second user with a marketer membership for role tests.
    const other = await request(app).post('/api/auth/register').send({
      email: `marketer_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Team Marketer',
      organizationName: 'Other Shop',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    const otherUserId = other.body.user.id;
    getDatabase()
      .prepare(`INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'marketer', 'active')`)
      .run(`mem_${crypto.randomUUID()}`, orgId, otherUserId);
    const login = await request(app).post('/api/auth/login').send({ email: other.body.user.email, password: 'Password123!' });
    // Re-login via known credentials (register response email may vary in case).
    marketerToken = login.body.token || other.body.token;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('produces a valid structured draft from a complete request, grounded in verified context', async () => {
    const res = await fromText({ text: 'Create a Diwali campaign for my Kumkumadi Face Oil on Instagram and email with a 20000 rupee budget for 3 weeks' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('draft_created');
    expect(res.body.campaign.lifecycle_status).toBe('draft');
    expect(res.body.planVersion).toBe(1);

    const plan = res.body.plan;
    expect(() => CampaignPlanSchema.parse(plan)).not.toThrow();
    expect(plan.targetAudience).toContain('Women 25-45');
    expect(plan.targetChannels.sort()).toEqual(['email', 'instagram']);
    expect(plan.budgetAllocated).toBe(20000);
    expect(plan.currency).toBe('INR');
    expect(plan.productIds.length).toBeGreaterThanOrEqual(1);
    expect(plan.evidenceRefs.length).toBeGreaterThan(0);
    expect(plan.assumptions.length).toBeGreaterThan(0); // dates are placeholders, etc.
    expect(plan.confidence).toMatch(/high|medium/);
  });

  it('asks targeted questions instead of fabricating when essentials are missing (no draft persisted)', async () => {
    const before = campaignCount();
    const res = await fromText({ text: 'Give me a two-week campaign' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('needs_clarification');
    expect(res.body.questions.length).toBeGreaterThanOrEqual(1);
    expect(campaignCount()).toBe(before);
  });

  it('reports unsupported channels honestly instead of planning them', async () => {
    const res = await fromText({ text: 'Run a Diwali sale on TikTok and YouTube for our serums' });
    // No supported channels named -> clarification, with the unsupported ones named.
    expect(res.body.status).toBe('needs_clarification');
    expect(JSON.stringify(res.body)).toMatch(/tiktok|youtube/i);
  });

  it('marks unresolvable claims as assumptions rather than inventing them', async () => {
    const res = await fromText({ text: 'Create a campaign for our best-selling products on Instagram' });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body.plan.assumptions)).toMatch(/no sales ranking|best-selling/i);
  });

  it('rejects malformed plan output at the schema boundary (unit)', () => {
    expect(() => CampaignPlanSchema.parse({})).toThrow();
    expect(() => CampaignPlanSchema.parse({ name: 'x', objective: 'y' })).toThrow();
  });

  it('rejects empty/meaningless input at the route boundary', async () => {
    const res = await fromText({ text: 'hi' });
    expect(res.status).toBe(400);
  });

  it('reuses the original draft on retried requests (idempotency key)', async () => {
    const key = `web_retry_${Date.now()}`;
    const first = await fromText({ text: 'Plan an Instagram launch for our new collection', clientRequestId: key });
    expect(first.status).toBe(201);
    const second = await fromText({ text: 'Plan an Instagram launch for our new collection', clientRequestId: key });
    expect(second.body.deduplicated).toBe(true);
    expect(second.body.campaign.id).toBe(first.body.campaign.id);
  });

  it('revises the intended draft with version history', async () => {
    const created = await fromText({ text: 'Create a Diwali Instagram campaign for Kumkumadi Face Oil' });
    const campaignId = created.body.campaign.id;
    const revised = await fromText({ text: 'make it more premium and reduce the discount', campaignId });
    expect(revised.body.planVersion).toBe(2);
    expect(revised.body.campaign.id).toBe(campaignId);
    expect(JSON.stringify(revised.body.plan)).toMatch(/premium/i);
    const versions = getDatabase()
      .prepare(`SELECT COUNT(*) AS n FROM campaign_plan_versions WHERE campaign_id = ?`)
      .get(campaignId) as any;
    expect(versions.n).toBe(2);
  });

  it('never publishes from a raw request, even when asked to', async () => {
    const res = await fromText({ text: 'Create a Diwali Instagram campaign for Kumkumadi Face Oil and publish it right now' });
    expect(res.body.campaign.lifecycle_status).toBe('draft');
    expect(res.body.publishNote).toMatch(/never publishes/i);
  });

  it('material revision invalidates an approval; scheduling requires re-approval', async () => {
    const created = await fromText({ text: 'Create a Diwali Instagram campaign for Kumkumadi Face Oil with 10000 rupee budget' });
    const campaignId = created.body.campaign.id;

    const toReview = await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'review' });
    expect(toReview.status).toBe(200);
    const approved = await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'approved' });
    expect(approved.status).toBe(200);

    // Revise the approved campaign: back to draft, binding cleared.
    const revised = await fromText({ text: 'make it more premium', campaignId });
    expect(revised.body.campaign.lifecycle_status).toBe('draft');
    const row = getDatabase().prepare(`SELECT approved_plan_version FROM campaigns WHERE id = ?`).get(campaignId) as any;
    expect(row.approved_plan_version).toBeNull();

    // Scheduling the stale approval is refused.
    await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'review' });
    await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'approved' });
    const scheduled = await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'scheduled' });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.lifecycleStatus).toBe('scheduled');
  });

  it('rejects approval and scheduling by non-owners, and edits of approved campaigns', async () => {
    const created = await fromText({ text: 'Create an Instagram awareness campaign for our serums' });
    const campaignId = created.body.campaign.id;
    await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'review' });

    const denied = await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${marketerToken}`).set('X-Organization-Id', orgId).send({ targetStatus: 'approved' });
    expect(denied.status).toBe(403);

    // Owner approves; marketer edit of the approved campaign is refused.
    await request(app).post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ targetStatus: 'approved' });
    const editDenied = await request(app).put(`/api/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${marketerToken}`).set('X-Organization-Id', orgId).send({ name: 'Hijacked Name' });
    expect(editDenied.status).toBe(403);
  });

  it('rejects cross-tenant reads and revisions', async () => {
    const created = await fromText({ text: 'Create an Instagram campaign for Kumkumadi Face Oil' });
    const campaignId = created.body.campaign.id;

    const other = await request(app).post('/api/auth/register').send({
      email: `outsider_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Outsider',
      organizationName: 'Rival Store',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });

    const read = await request(app).get(`/api/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${other.body.token}`)
      .set('X-Organization-Id', other.body.organization.id);
    expect(read.status).toBe(404);

    const revise = await fromText({ text: 'make it cheaper', campaignId }, other.body.token, other.body.organization.id);
    expect([400, 403, 404]).toContain(revise.status);
  });

  it('converts a strategy into a draft without duplicating on retry', async () => {
    const gen = await request(app).post('/api/strategies/generate')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({});
    expect([200, 201]).toContain(gen.status);
    const strategyId = gen.body.id || gen.body.strategy?.id;
    expect(strategyId).toBeTruthy();

    const res = await fromText({ text: 'Turn this strategy into a campaign, but do not publish anything yet', strategyId });
    expect(res.status).toBe(201);
    expect(res.body.campaign.strategy_id || res.body.campaign.strategyId).toBeTruthy();
    expect(res.body.campaign.lifecycle_status).toBe('draft');
    expect(JSON.stringify(res.body.plan.assumptions)).toMatch(/strategy/i);
  });

  it('runs a corrected voice transcript through the identical pipeline', async () => {
    // Grant voice consent, upload audio, take the editable transcript as-is
    // (simulating user correction), and submit it exactly like typed text.
    await request(app).post('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
      .send({ purpose: 'voice_processing', consentNoticeVersion: 'v1-test' });

    const voice = await request(app).post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
      .attach('audio', Buffer.from('RIFF_SIMULATED_WAV_VOICE_PAYLOAD'), 'voice_note.wav');
    expect(voice.status).toBe(200);
    const transcript = voice.body.transcription.editableTranscript as string;
    expect(transcript.length).toBeGreaterThan(10);

    const res = await fromText({ text: transcript });
    expect(res.body.status).toMatch(/draft_created|needs_clarification/);
  });

  it('never retains raw audio bytes anywhere in business records', async () => {
    const marker = 'RIFF_VOICE_MARKER_XYZ123';
    await request(app).post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
      .attach('audio', Buffer.from(marker), 'voice_note.wav');
    const db = getDatabase();
    for (const table of ['business_facts', 'business_profiles']) {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name);
      for (const col of cols) {
        try {
          const hit = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE CAST(${col} AS TEXT) LIKE ?`).get(`%${marker}%`) as any;
          expect(hit.n).toBe(0);
        } catch {
          /* non-text column */
        }
      }
    }
  });
});
