import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createApp } from '../src/app.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { recommendationService } from '../src/intelligence/recommendation.service.js';
import type { IntelligenceAnalysis } from '../src/intelligence/gemini-intelligence.service.js';

/**
 * Phase 5: recommendation → executable draft (corrected audit scope).
 *
 * The linkCampaign/lifecycle/outcome machinery already existed; the missing
 * piece was the one-click path from an approved recommendation to a draft
 * campaign with recorded lineage. Proves: draft/rejected refusals, approved
 * → draft + link + pending outcome, idempotent replay, tenant isolation,
 * campaign-row lineage, and that the draft never self-approves.
 */
function analysis(): IntelligenceAnalysis {
  return {
    status: 'ok',
    provider: 'deterministic',
    model: 'test-model',
    mock: true,
    promptChars: 100,
    generatedAt: new Date().toISOString(),
    contextVersion: 1,
    evidenceUsed: [],
    draft: null,
    validation: {
      status: 'valid',
      findings: [],
      validatedDraft: {
        businessUnderstanding: 'A ghee store with verified repeat demand.',
        opportunities: [{ title: 'Repeat purchase sequence', evidenceRefIds: [] }],
        strategies: [
          {
            title: 'Day 42 replenishment email',
            objective: 'Recover lapsed buyers',
            rationale: 'Repeat buyers lapse around day 45.',
            targetSegment: 'One-time buyers',
            channels: ['email'],
            campaignConcept: { concept: 'Reminder', keyMessage: 'Running low?', format: 'email' },
            evidenceRefIds: [],
            assumptions: [],
            risks: [],
            measurement: { primaryMetric: 'repeat_orders', successCriteria: '40 repeat orders', windowDays: 30 },
          },
        ],
        missingInformation: [],
      },
      evidenceQuality: {
        grade: 'moderate', score: 0.6,
        methodology: { description: 'test', weights: {}, penaltyApplied: null, thresholds: {} as any },
        inputs: { validEvidenceRefs: 0, distinctSources: [], freshestObservationAgeHours: null, dataCompletenessScore: 0.5, unresolvedConflicts: 0 },
        statement: 'test',
      },
      rejectedStrategyCount: 0,
      removedChannels: [],
    },
    explanation: '',
    missingInformation: [],
    availableChannels: ['email'],
  } as unknown as IntelligenceAnalysis;
}

describe('Recommendation to draft campaign', () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    setupTestEnvironment();
    app = createApp();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  async function seedApproved() {
    const pro = await createTierAccount(app, 'Pro');
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${pro.token}`).set('X-Organization-Id', pro.organizationId);
    const stored = recommendationService.record({
      organizationId: pro.organizationId,
      analysis: analysis(),
      objective: 'Recover lapsed ghee buyers',
      actorUserId: pro.userId,
    });
    if (!stored) throw new Error('seed recommendation was not stored');
    return { pro, auth, recId: stored.id };
  }

  it('refuses drafts and rejected recommendations without creating anything', async () => {
    const { auth, recId } = await seedApproved();

    const draftAttempt = await auth(request(app).post(`/api/recommendations/${recId}/draft-campaign`));
    expect(draftAttempt.status).toBe(400);
    expect(draftAttempt.body.code).toBe('NOT_APPROVED');

    await auth(request(app).post(`/api/recommendations/${recId}/decision`).send({ decision: 'rejected' }));
    const rejectedAttempt = await auth(request(app).post(`/api/recommendations/${recId}/draft-campaign`));
    expect(rejectedAttempt.status).toBe(400);

    const campaigns = await auth(request(app).get('/api/campaigns'));
    expect(campaigns.body).toEqual([]);
  });

  it('creates a linked draft once approved, replays idempotently, never self-approves', async () => {
    const { auth, recId } = await seedApproved();
    await auth(request(app).post(`/api/recommendations/${recId}/decision`).send({ decision: 'approved' }));

    const created = await auth(request(app).post(`/api/recommendations/${recId}/draft-campaign`));
    expect(created.status).toBe(201);
    expect(created.body.duplicate).toBe(false);
    expect(created.body.campaign.status).toBe('draft');
    expect(created.body.recommendation.campaignId).toBe(created.body.campaign.id);
    expect(created.body.outcomeId).toMatch(/^recoout_/);

    // Campaign row carries the lineage (reverse lookup, no hard FK).
    const campaigns = await auth(request(app).get('/api/campaigns'));
    const row = (campaigns.body as any[]).find((c) => c.id === created.body.campaign.id);
    expect(row).toBeDefined();
    expect(row.lifecycleStatus).toBe('draft');
    expect(row.sourceRecommendationId).toBe(recId);

    // Lifecycle reflects the linked, in-progress execution.
    const detail = await auth(request(app).get(`/api/recommendations/${recId}`));
    expect(detail.body.lifecycle).toBe('in_progress');

    // Replay returns the same campaign instead of duplicating.
    const replay = await auth(request(app).post(`/api/recommendations/${recId}/draft-campaign`));
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.campaign.id).toBe(created.body.campaign.id);
    const after = await auth(request(app).get('/api/campaigns'));
    expect((after.body as any[]).filter((c) => c.sourceRecommendationId === recId)).toHaveLength(1);
  });

  it('isolates draft creation by tenant', async () => {
    const seeded = await seedApproved();
    const other = await createTierAccount(app, 'Pro');
    const authOther = (r: request.Test) =>
      r.set('Authorization', `Bearer ${other.token}`).set('X-Organization-Id', other.organizationId);

    const foreign = await authOther(
      request(app).post(`/api/recommendations/${seeded.recId}/draft-campaign`)
    );
    expect(foreign.status).toBe(404);
  });
});
