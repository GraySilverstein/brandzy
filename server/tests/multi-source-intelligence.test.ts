import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { establishPaidAccess } from './helpers/paid-access.js';
import { getDatabase } from '../src/db/connection.js';
import { evidenceLedgerService } from '../src/engine/evidence-ledger.service.js';
import { canonicalContextService } from '../src/engine/canonical-context.service.js';
import { recommendationValidator, type IntelligenceDraft } from '../src/engine/recommendation-validator.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';
import { recommendationService } from '../src/intelligence/recommendation.service.js';
import { learningLoopService } from '../src/intelligence/learning-loop.service.js';
import type { IntelligenceAnalysis } from '../src/intelligence/gemini-intelligence.service.js';

/**
 * Multi-source business intelligence.
 *
 * These tests exercise the honest-state contract of the new layer: a source
 * that is not implemented never reports itself as connected, a sync with
 * nothing to read is recorded as skipped rather than successful, memory never
 * crosses tenants, model output with unsupported evidence cannot become an
 * executable recommendation, and outcomes are graded only against a measured
 * target.
 */

function auth(token: string, organizationId: string) {
  return { Authorization: `Bearer ${token}`, 'X-Organization-Id': organizationId };
}

async function registerOrganization(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Goods`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

const baseDraft = (overrides: Partial<IntelligenceDraft> = {}): IntelligenceDraft => ({
  businessUnderstanding: 'The business sells small-batch roasted coffee to local subscribers.',
  opportunities: [
    {
      title: 'Subscription repeat rate',
      description: 'Repeat purchases are concentrated in two blends, which supports a subscription push.',
      evidenceRefIds: [],
      confidence: 'medium',
    },
  ],
  strategies: [
    {
      title: 'Subscription push',
      objective: 'Increase repeat purchases from existing customers.',
      rationale: 'Repeat buyers already exist; a subscription offer targets them directly.',
      targetSegment: 'Customers who bought twice in 60 days',
      channels: ['email'],
      campaignConcept: { concept: 'Two-bag monthly subscription', keyMessage: 'Never run out', format: 'Email sequence' },
      evidenceRefIds: [],
      assumptions: ['Repeat buyers still want the same blends'],
      risks: ['Discounting could erode margin'],
      measurement: { primaryMetric: 'repeat_purchase_rate', successCriteria: 'Increase repeat purchase rate', windowDays: 30 },
    },
  ],
  missingInformation: [],
  ...overrides,
});

let app: any;

describe('Multi-source business intelligence', () => {
  let orgA: { token: string; organizationId: string; userId: string };
  let orgB: { token: string; organizationId: string; userId: string };
  let evidenceId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    orgA = await registerOrganization('Artisan Roast');
    orgB = await registerOrganization('Harbour Candles');

    await establishPaidAccess(app, orgA.token, orgA.organizationId, [
      'ai_strategy_generation',
      'marketing_planning',
      'commerce_integration',
    ]);

    evidenceId = evidenceLedgerService.recordEvidence({
      organizationId: orgA.organizationId,
      entityType: 'product',
      entityId: 'prod_espresso_blend',
      source: 'shopify',
      observationText: 'Espresso Blend sold 140 units in the last 30 days, the highest of any SKU.',
      metrics: { unitsSold: 140 },
      confidence: 0.9,
      reliability: 'high',
      freshnessExpiryHours: 24 * 7,
    }).id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('connector registry honesty', () => {
    it('lists every source with its real readiness instead of a fake connection', async () => {
      const res = await request(app).get('/api/sources').set(auth(orgA.token, orgA.organizationId));
      expect(res.status).toBe(200);

      const byId = new Map<string, any>(res.body.connectors.map((c: any) => [c.connectorId, c]));
      for (const id of ['shopify', 'manual_context', 'csv_import', 'instagram', 'meta_ads', 'tiktok', 'google_ads']) {
        expect(byId.has(id), `missing connector ${id}`).toBe(true);
      }

      expect(byId.get('shopify')!.health).toBe('not_connected');
      expect(byId.get('tiktok')!.health).toBe('unavailable');
      expect(byId.get('tiktok')!.setupInstructions.length).toBeGreaterThan(0);
      expect(byId.get('google_ads')!.health).toBe('requires_credentials');

      // Nothing is connected for a brand-new business, and no source may claim
      // to be connected by default.
      for (const connector of res.body.connectors) {
        expect(connector.health).not.toBe('connected');
      }
      expect(res.body.recentRuns).toEqual([]);
    });

    it('refuses to connect Shopify without a store domain and admin token', async () => {
      const res = await request(app)
        .post('/api/sources/shopify/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({});

      expect(res.status).toBe(412);
      expect(res.body.code).toBe('CONNECTOR_NOT_CONFIGURED');
      expect(res.body.requirements.length).toBeGreaterThan(0);

      const accounts = getDatabase()
        .prepare(`SELECT COUNT(*) AS cnt FROM connector_accounts WHERE organization_id = ? AND connector_id = 'shopify'`)
        .get(orgA.organizationId) as { cnt: number };
      expect(Number(accounts.cnt)).toBe(0);
    });

    it('refuses to sync a source that is not connected', async () => {
      const res = await request(app)
        .post('/api/sources/instagram/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({});

      expect(res.status).toBe(412);
      expect(res.body.error).toMatch(/not connected/i);

      const runs = getDatabase()
        .prepare(`SELECT COUNT(*) AS cnt FROM connector_sync_runs WHERE organization_id = ? AND connector_id = 'instagram'`)
        .get(orgA.organizationId) as { cnt: number };
      expect(Number(runs.cnt)).toBe(0);
    });

    it('records a sync with nothing to read as skipped, never as a success', async () => {
      // Merchant-entered context needs no credential, so it can be connected.
      const connect = await request(app)
        .post('/api/sources/manual_context/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(connect.status, JSON.stringify(connect.body)).toBe(201);

      const sync = await request(app)
        .post('/api/sources/manual_context/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ mode: 'manual' });

      expect(sync.status).toBe(200);
      expect(sync.body.status).toBe('skipped');
      expect(sync.body.recordsIngested).toBe(0);
      expect(String(sync.body.resources[0].detail)).toMatch(/No owner-confirmed business facts/i);

      const listed = await request(app).get('/api/sources').set(auth(orgA.token, orgA.organizationId));
      const manual = listed.body.connectors.find((c: any) => c.connectorId === 'manual_context');
      expect(manual.lastSync.status).toBe('skipped');
      expect(manual.health).not.toBe('connected');
    });

    it('keeps another tenant from seeing or syncing this business resources', async () => {
      const res = await request(app)
        .post('/api/sources/manual_context/sync')
        .set(auth(orgB.token, orgB.organizationId))
        .send({});
      // B has neither an operational entitlement nor an account of its own, so
      // the run is refused rather than reusing A's connection.
      expect([402, 412]).toContain(res.status);

      const listed = await request(app).get('/api/sources').set(auth(orgB.token, orgB.organizationId));
      expect(listed.body.connectors.every((c: any) => c.accounts.length === 0)).toBe(true);
      expect(listed.body.recentRuns).toEqual([]);
    });
  });

  describe('merchant memory', () => {
    it('stores merchant-confirmed facts and never leaks them to another tenant', async () => {
      const created = await request(app)
        .post('/api/memory')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          kind: 'verified_fact',
          key: 'identity.positioning',
          statement: 'Sells small-batch roasted coffee to local subscribers in Bandra.',
          source: 'merchant_input',
        });
      expect(created.status).toBe(201);
      expect(created.body.kind).toBe('verified_fact');
      expect(created.body.status).toBe('active');

      const mine = await request(app).get('/api/memory').set(auth(orgA.token, orgA.organizationId));
      expect(mine.status).toBe(200);
      expect(mine.body.records.length).toBe(1);
      expect(mine.body.digest.verifiedFacts.length).toBe(1);

      const theirs = await request(app).get('/api/memory').set(auth(orgB.token, orgB.organizationId));
      expect(theirs.body.records).toEqual([]);
      expect(theirs.body.digest.verifiedFacts).toEqual([]);
    });

    it('supersedes a correction and keeps the earlier statement in history', async () => {
      const list = await request(app).get('/api/memory').set(auth(orgA.token, orgA.organizationId));
      const record = list.body.records[0];

      const patched = await request(app)
        .patch(`/api/memory/${record.id}`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ correctedStatement: 'Sells small-batch roasted coffee to subscribers across Mumbai.', reason: 'Owner correction' });
      expect(patched.status).toBe(200);
      expect(patched.body.statement).toMatch(/across Mumbai/);

      const history = await request(app)
        .get(`/api/memory/${patched.body.id}/history`)
        .set(auth(orgA.token, orgA.organizationId));
      expect(history.status).toBe(200);
      expect(history.body.history.length).toBeGreaterThanOrEqual(2);

      const all = await request(app)
        .get('/api/memory?includeSuperseded=true')
        .set(auth(orgA.token, orgA.organizationId));
      const superseded = all.body.records.filter((r: any) => r.status === 'superseded');
      expect(superseded.length).toBe(1);
      expect(superseded[0].statement).toMatch(/Bandra/);
    });

    it('refuses to promote a hypothesis without evidence', async () => {
      const hypothesis = await request(app)
        .post('/api/memory')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          kind: 'ai_hypothesis',
          key: 'growth.gift_boxes',
          statement: 'Gift boxes may appeal to corporate buyers in December.',
          source: 'intelligence',
        });
      expect(hypothesis.status).toBe(201);

      const promote = await request(app)
        .post(`/api/memory/${hypothesis.body.id}/promote`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ reason: 'Looks plausible' });
      expect(promote.status).toBe(400);
      expect(promote.body.error).toMatch(/evidence reference/i);

      const withEvidence = await request(app)
        .post(`/api/memory/${hypothesis.body.id}/promote`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ reason: 'Two corporate orders were gift boxes', evidenceRefIds: [evidenceId] });
      expect(withEvidence.status).toBe(200);
      expect(withEvidence.body.kind).toBe('verified_fact');

      const original = merchantMemoryService.get(orgA.organizationId, hypothesis.body.id);
      expect(original!.status).toBe('superseded');
    });

    it('deletes a memory on merchant request without touching other records', async () => {
      const created = await request(app)
        .post('/api/memory')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ kind: 'merchant_preference', key: 'tone', statement: 'Prefer warm, plain-spoken copy.', source: 'merchant_input' });
      expect(created.status).toBe(201);

      const removed = await request(app)
        .delete(`/api/memory/${created.body.id}`)
        .set(auth(orgA.token, orgA.organizationId));
      expect(removed.status).toBe(200);

      const list = await request(app).get('/api/memory').set(auth(orgA.token, orgA.organizationId));
      expect(list.body.records.some((r: any) => r.id === created.body.id)).toBe(false);
      expect(merchantMemoryService.get(orgA.organizationId, created.body.id)!.status).toBe('deleted');
    });
  });

  describe('evidence validation', () => {
    it('drops channels with no connected source and flags unknown evidence', () => {
      const context = canonicalContextService.getContext(orgA.organizationId);
      const memory = merchantMemoryService.digest(orgA.organizationId);

      const result = recommendationValidator.validate({
        organizationId: orgA.organizationId,
        context,
        memory,
        draft: baseDraft({
          strategies: [
            {
              ...baseDraft().strategies[0],
              channels: ['email', 'tiktok', 'TV sponsorship'],
              evidenceRefIds: [evidenceId, 'ev_does_not_exist'],
            },
          ],
        }),
      });

      // A channel Brandzy cannot execute is dropped; a real channel whose source
      // is not connected is kept but flagged, so the merchant sees the gap.
      expect(result.removedChannels).toContain('TV sponsorship');
      expect(result.validatedDraft.strategies[0].channels).not.toContain('TV sponsorship');
      expect(result.validatedDraft.strategies[0].channels).toContain('tiktok');
      expect(result.findings.some((f) => f.code === 'unsupported_channel')).toBe(true);
      expect(result.findings.some((f) => f.code === 'channel_source_unavailable')).toBe(true);
      expect(result.findings.some((f) => f.code === 'unknown_evidence')).toBe(true);
      expect(result.validatedDraft.strategies[0].evidenceRefIds).toEqual([evidenceId]);
      expect(result.evidenceQuality.methodology.weights).toBeTruthy();
      expect(['weak', 'moderate', 'strong', 'insufficient']).toContain(result.evidenceQuality.grade);
    });

    it('rejects a draft that cites no real evidence at all', () => {
      const result = recommendationValidator.validate({
        organizationId: orgA.organizationId,
        context: canonicalContextService.getContext(orgA.organizationId),
        memory: merchantMemoryService.digest(orgA.organizationId),
        draft: baseDraft({
          strategies: [{ ...baseDraft().strategies[0], evidenceRefIds: ['ev_fabricated'] }],
        }),
      });

      expect(result.status).toBe('rejected');
      expect(result.evidenceQuality.grade).toBe('insufficient');
    });
  });

  describe('recommendation approval boundary and learning loop', () => {
    /** Builds a validated analysis exactly as the intelligence service would. */
    function validatedAnalysis(objective: string, evidenceRefs: string[]): IntelligenceAnalysis {
      const context = canonicalContextService.getContext(orgA.organizationId);
      const draft = baseDraft({
        strategies: [{ ...baseDraft().strategies[0], evidenceRefIds: evidenceRefs }],
        opportunities: baseDraft().opportunities.map((o) => ({ ...o, evidenceRefIds: evidenceRefs })),
      });
      const validation = recommendationValidator.validate({
        organizationId: orgA.organizationId,
        context,
        memory: merchantMemoryService.digest(orgA.organizationId),
        draft,
      });

      return {
        status: 'ok',
        provider: 'gemini',
        model: 'test-model',
        mock: false,
        promptChars: 1200,
        generatedAt: new Date().toISOString(),
        contextVersion: context.version,
        evidenceUsed: [
          {
            id: evidenceId,
            source: 'shopify',
            observation: 'Espresso Blend sold 140 units in the last 30 days.',
            observedAt: new Date().toISOString(),
            reliability: 'high',
          },
        ],
        draft,
        validation,
        explanation: '',
        missingInformation: [],
        availableChannels: ['email', 'seo'],
        unavailableChannels: [{ channel: 'tiktok', reason: 'Source not connected.' }],
      };
    }

    it('stores a validated recommendation as a draft with attributed evidence', () => {
      const analysis = validatedAnalysis('Grow repeat purchases', [evidenceId]);
      const stored = recommendationService.record({
        organizationId: orgA.organizationId,
        analysis,
        objective: 'Grow repeat purchases',
        actorUserId: orgA.userId,
      });

      expect(stored).not.toBeNull();
      expect(stored!.status).toBe('draft');
      expect(stored!.evidenceRefIds).toEqual([evidenceId]);
      expect(stored!.provider).toBe('gemini');
      expect(stored!.evidenceQualityDetail.methodology).toBeTruthy();

      const detail = recommendationService.get(orgB.organizationId, stored!.id);
      expect(detail).toBeNull();
    });

    it('runs the chain approve -> campaign -> measured outcome -> memory', async () => {
      const list = await request(app).get('/api/recommendations').set(auth(orgA.token, orgA.organizationId));
      const recommendation = list.body.recommendations[0];
      expect(recommendation.status).toBe('draft');

      const approved = await request(app)
        .post(`/api/recommendations/${recommendation.id}/decision`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ decision: 'approved', note: 'Ship it' });
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('approved');

      const linked = await request(app)
        .post(`/api/recommendations/${recommendation.id}/campaign`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ campaignId: 'camp_test_1' });
      expect(linked.status).toBe(201);
      expect(linked.body.outcomeId).toBeTruthy();

      // A click or an unmeasured campaign cannot be graded.
      const unmeasured = await request(app)
        .post(`/api/recommendations/${recommendation.id}/outcome`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({ notes: 'Ran the campaign' });
      expect(unmeasured.status).toBe(201);
      expect(unmeasured.body.status).toBe('inconclusive');

      const measured = await request(app)
        .post(`/api/recommendations/${recommendation.id}/outcome`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          measurement: { metric: 'repeat_purchase_rate', value: 0.31, unit: 'ratio', target: 0.25, direction: 'increase' },
        });
      expect(measured.status).toBe(201);
      expect(measured.body.status).toBe('achieved');
      expect(measured.body.correlationNote).toMatch(/not proof that the campaign caused/i);

      const summary = await request(app)
        .get('/api/recommendations/learning-summary')
        .set(auth(orgA.token, orgA.organizationId));
      expect(summary.status).toBe(200);
      expect(summary.body.achieved).toBe(1);

      // The verified result is now available to future intelligence requests.
      const digest = merchantMemoryService.digest(orgA.organizationId);
      expect(digest.observations.some((o) => o.key === `outcome:${recommendation.id}`)).toBe(true);
      expect(learningLoopService.forRecommendation(orgB.organizationId!, recommendation.id)).toEqual([]);
    });

    it('stores nothing when validation rejects every strategy for lack of evidence', () => {
      const analysis = validatedAnalysis('Unsupported push', ['ev_fabricated']);
      expect(analysis.validation!.status).toBe('rejected');

      const before = recommendationService.list(orgA.organizationId).length;
      const stored = recommendationService.record({
        organizationId: orgA.organizationId,
        analysis,
        objective: 'Unsupported push',
        actorUserId: orgA.userId,
      });

      expect(stored).toBeNull();
      expect(recommendationService.list(orgA.organizationId).length).toBe(before);

      // The rejection is still auditable: validation findings explain why.
      expect(analysis.validation!.findings.some((f) => f.code === 'no_evidence')).toBe(true);
    });

    it('requires approval before a recommendation can become a campaign', () => {
      const analysis = validatedAnalysis('Second push', [evidenceId]);
      const stored = recommendationService.record({
        organizationId: orgA.organizationId,
        analysis,
        objective: 'Second push',
        actorUserId: orgA.userId,
      });

      expect(() =>
        recommendationService.linkCampaign({
          organizationId: orgA.organizationId,
          id: stored!.id,
          campaignId: 'camp_unapproved',
          actorUserId: orgA.userId,
        })
      ).toThrow(/approve/i);
    });
  });

  describe('contextual affiliate referral', () => {
    it('never invents a link, and carries the disclosure at all times', async () => {
      const res = await request(app).get('/api/affiliate').set(auth(orgB.token, orgB.organizationId));
      expect(res.status).toBe(200);
      expect(res.body.offer.provider).toBe('shopify');
      expect(res.body.offer.disclosure.length).toBeGreaterThan(20);
      expect(res.body.offer.revenueStream).toBe('affiliate');

      // No programme values are configured in tests, so no tracking URL exists.
      if (res.body.offer.state === 'programme_not_configured') {
        expect(res.body.offer.url).toBeUndefined();
      }
      expect(['not_relevant', 'programme_not_configured', 'available']).toContain(res.body.offer.state);
      expect(res.body.activity.statement).toMatch(/separately from subscription revenue/i);
    });

    it('is suppressible and restorable by the merchant', async () => {
      const suppressed = await request(app)
        .post('/api/affiliate/suppress')
        .set(auth(orgB.token, orgB.organizationId));
      expect(suppressed.status).toBe(200);

      const afterSuppress = await request(app).get('/api/affiliate').set(auth(orgB.token, orgB.organizationId));
      expect(afterSuppress.body.offer.state).toBe('suppressed');

      // Suppression is per merchant.
      const other = await request(app).get('/api/affiliate').set(auth(orgA.token, orgA.organizationId));
      expect(other.body.offer.state).not.toBe('suppressed');

      await request(app).post('/api/affiliate/resume').set(auth(orgB.token, orgB.organizationId));
      const resumed = await request(app).get('/api/affiliate').set(auth(orgB.token, orgB.organizationId));
      expect(resumed.body.offer.state).not.toBe('suppressed');
    });
  });
});
