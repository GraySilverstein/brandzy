import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { enrichReportNarrative } from '../src/discovery/ai.js';
import { buildDeterministicReport } from '../src/discovery/engine.js';
import { DiscoveryReportSchema } from '../src/discovery/types.js';

/**
 * Business Discovery: the free, public-facing assessment journeys.
 *
 * These tests pin the properties that make a *free, anonymous* AI-adjacent
 * surface safe to expose:
 *
 *  - an anonymous assessment is readable only by whoever holds its token, and
 *    the API answers the same way for "missing" and "not yours";
 *  - an assessment always belongs to exactly one organization, and no tenant
 *    can read, regenerate, delete or seed objectives from another's;
 *  - reports are versioned, never overwritten, so history stays comparable;
 *  - identical submissions are collapsed inside a replay window instead of
 *    generating (and paying for) a second report;
 *  - quotas, input ceilings and consent are enforced server-side;
 *  - AI is optional narrative polish: with no real provider configured the
 *    deterministic report is returned unchanged, and no numeric claim survives.
 */

let app: any;

const ideaAnswers = {
  idea: 'A subscription box that ships two bags of specialty coffee from a different small roaster every month.',
  problem:
    'Independent roasters cannot reach buyers outside their own city, and drinkers keep buying the same supermarket beans because discovery is hard.',
  customers:
    'Home espresso drinkers who already own a grinder, buy whole beans monthly and follow roasters on social media.',
  industry: 'Specialty coffee subscription',
  stage: 'idea' as const,
  resources: 'A laptop, one day a week, a car for local deliveries.',
  budget: '15000 USD of personal savings',
  experience: 'Ran a farmers market coffee stall for two years.',
  location: 'Portland, Oregon',
};

const businessAnswers = {
  name: 'Northline Supply',
  industry: 'Outdoor equipment retail',
  location: 'Boulder, Colorado',
  markets: 'United States',
  website: 'https://northline.example',
  products: 'Climbing hardware and packs for weekend climbers.',
  model: 'Direct-to-consumer ecommerce',
  customers: 'Weekend climbers aged 25-40 who buy once or twice a year.',
  stage: 'growing' as const,
  marketingChannels: ['email', 'instagram'],
  salesChannels: ['shopify'],
  challenges: 'Repeat purchase rate is low and paid acquisition costs keep rising.',
  performance: 'Roughly 400 orders a month; no reliable margin data yet.',
  teamSize: '4',
  horizon: '12 months',
};

function ideaBody(overrides: Record<string, unknown> = {}) {
  return {
    type: 'idea',
    answers: ideaAnswers,
    goals: ['validate_demand', 'launch_product'],
    customGoal: 'Sell 300 boxes in the first 90 days',
    horizon: '6 months',
    consent: true,
    ...overrides,
  };
}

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
      organizationName: `${label} Co`,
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

async function createAnonymous(body?: Record<string, unknown>) {
  // Each call must be a genuinely distinct submission: identical input inside
  // the replay window is (correctly) collapsed into the first assessment.
  const distinct = body ?? ideaBody({ answers: { ...ideaAnswers, idea: `${ideaAnswers.idea} Variant ${crypto.randomUUID()}.` } });
  const res = await request(app).post('/api/discovery/assessments').send(distinct);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    id: res.body.assessmentId as string,
    token: res.body.anonymousToken as string,
    view: res.body.assessment,
  };
}

describe('Business Discovery', () => {
  let orgA: Awaited<ReturnType<typeof register>>;
  let orgB: Awaited<ReturnType<typeof register>>;
  let anonymous: Awaited<ReturnType<typeof createAnonymous>>;
  let orgAssessmentId: string;
  const originalAnonQuota = config.DISCOVERY_ANON_DAILY_MAX;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await register('DiscoveryAlpha');
    orgB = await register('DiscoveryBeta');
    anonymous = await createAnonymous();
  });

  afterAll(() => {
    config.DISCOVERY_ANON_DAILY_MAX = originalAnonQuota;
    cleanupTestDatabase();
  });

  describe('anonymous journey', () => {
    it('returns a token exactly once and a calibrated, evidence-labelled report', () => {
      expect(anonymous.token).toBeTruthy();
      expect(anonymous.token.length).toBeGreaterThan(20);

      const report = anonymous.view.latestReport;
      expect(report).toBeTruthy();

      // Score and bands are on the documented 0-100 scale and agree with each
      // other; an all-zero report would mean the engine never saw the answers.
      expect(report.score.overall).toBeGreaterThan(0);
      expect(report.score.overall).toBeLessThanOrEqual(100);
      for (const dimension of report.score.dimensions) {
        expect(dimension.score).toBeGreaterThanOrEqual(0);
        expect(dimension.score).toBeLessThanOrEqual(100);
        const expectedBand =
          dimension.score >= 70
            ? 'strong'
            : dimension.score >= 45
              ? 'developing'
              : dimension.score > 0
                ? 'thin'
                : 'unverified';
        expect(dimension.band).toBe(expectedBand);
      }

      // Provenance is explicit: this run was deterministic, not AI-generated.
      expect(report.provider.name).toBe('deterministic-engine');
      expect(report.provider.aiUsed).toBe(false);
      // And the report admits what it does not know instead of inventing it.
      expect(report.unknowns.length).toBeGreaterThan(0);
    });

    it('refuses a read without the token and hides existence with a wrong token', async () => {
      const missing = await request(app).get(`/api/discovery/assessments/${anonymous.id}`);
      expect(missing.status).toBe(401);

      const wrong = await request(app)
        .get(`/api/discovery/assessments/${anonymous.id}`)
        .set('X-Discovery-Token', 'not-the-token-the-server-issued');
      expect(wrong.status).toBe(404);

      const ok = await request(app)
        .get(`/api/discovery/assessments/${anonymous.id}`)
        .set('X-Discovery-Token', anonymous.token);
      expect(ok.status).toBe(200);
      expect(ok.body.assessment.id).toBe(anonymous.id);
      expect(ok.headers['cache-control']).toBe('no-store');
    });

    it('stops serving an assessment once its retention window has passed', async () => {
      const expired = await createAnonymous();
      getDatabase()
        .prepare("UPDATE discovery_assessments SET expires_at = datetime('now', '-1 day') WHERE id = ?")
        .run(expired.id);

      const res = await request(app)
        .get(`/api/discovery/assessments/${expired.id}`)
        .set('X-Discovery-Token', expired.token);
      expect(res.status).toBe(404);
    });
  });

  describe('tenant isolation', () => {
    it('saves a signed-in assessment to the caller organization only', async () => {
      const res = await request(app)
        .post('/api/discovery/assessments')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({
          type: 'business',
          answers: businessAnswers,
          goals: ['revenue_growth', 'customer_retention'],
          horizon: '12 months',
          consent: true,
        });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.anonymousToken).toBeNull();
      expect(res.body.assessment.organizationId).toBe(orgA.organizationId);
      expect(res.body.assessment.latestReport.currentState).toBeTruthy();
      orgAssessmentId = res.body.assessmentId;
    });

    it('does not require a token for an organization-owned assessment', async () => {
      const res = await request(app)
        .get(`/api/discovery/assessments/${orgAssessmentId}`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(res.status).toBe(200);
    });

    it('answers a foreign tenant the same way it answers an unknown id', async () => {
      for (const id of [orgAssessmentId, anonymous.id, 'da_does_not_exist']) {
        const res = await request(app)
          .get(`/api/discovery/assessments/${id}`)
          .set(bearer(orgB.token))
          .set('X-Organization-Id', orgB.organizationId);
        expect(res.status, `reading ${id}`).toBe(404);
      }
    });

    it('scopes the assessment history to the caller organization', async () => {
      const mine = await request(app)
        .get('/api/discovery/assessments')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(mine.status).toBe(200);
      expect(mine.body.assessments.map((a: any) => a.id)).toContain(orgAssessmentId);

      const theirs = await request(app)
        .get('/api/discovery/assessments')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId);
      expect(theirs.status).toBe(200);
      expect(theirs.body.assessments.map((a: any) => a.id)).not.toContain(orgAssessmentId);
    });

    it('refuses to regenerate or delete another tenant advisory', async () => {
      const regenerate = await request(app)
        .post(`/api/discovery/assessments/${orgAssessmentId}/versions`)
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId)
        .send({});
      expect(regenerate.status).toBe(404);

      const del = await request(app)
        .delete(`/api/discovery/assessments/${orgAssessmentId}`)
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId);
      expect(del.status).toBe(404);
    });

    it('rejects a membership header the caller does not actually hold', async () => {
      const res = await request(app)
        .post('/api/discovery/assessments')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({ type: 'idea', answers: ideaAnswers, consent: true });
      expect(res.status).toBe(403);
    });
  });

  describe('claiming an anonymous assessment', () => {
    it('transfers only with the issued token, and only once', async () => {
      const pending = await createAnonymous();

      const wrong = await request(app)
        .post('/api/discovery/assessments/claim')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({ assessmentId: pending.id, token: 'definitely-not-the-token' });
      expect(wrong.status).toBe(404);

      const ok = await request(app)
        .post('/api/discovery/assessments/claim')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({ assessmentId: pending.id, token: pending.token });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.assessment.organizationId).toBe(orgA.organizationId);
      // The assessment survives the claim intact: progress is not lost across
      // signup, and the goal the visitor picked is still the goal on record.
      expect(ok.body.assessment.latestReport.desiredState.goals).toEqual(
        pending.view.latestReport.desiredState.goals
      );
      expect(ok.body.assessment.latestReport.score.overall).toBe(
        pending.view.latestReport.score.overall
      );

      // The token is spent: it no longer reads the row, and a second claim fails.
      const tokenRead = await request(app)
        .get(`/api/discovery/assessments/${pending.id}`)
        .set('X-Discovery-Token', pending.token);
      expect(tokenRead.status).toBe(404);

      const again = await request(app)
        .post('/api/discovery/assessments/claim')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId)
        .send({ assessmentId: pending.id, token: pending.token });
      expect(again.status).toBe(404);
    });

    it('keeps the claimed assessment readable by the owning organization', async () => {
      const list = await request(app)
        .get('/api/discovery/assessments')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(list.status).toBe(200);
      expect(list.body.assessments.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('report versioning', () => {
    it('appends a new version instead of overwriting history', async () => {
      const before = getDatabase()
        .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? AND version = 1')
        .get(orgAssessmentId) as { report_json: string };

      const res = await request(app)
        .post(`/api/discovery/assessments/${orgAssessmentId}/versions`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({});
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.assessment.reportCount).toBe(2);
      expect(res.body.assessment.latestReport.version).toBe(2);

      const versions = await request(app)
        .get(`/api/discovery/assessments/${orgAssessmentId}/versions`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(versions.status).toBe(200);
      expect(versions.body.versions.map((v: any) => v.version)).toEqual([2, 1]);

      const after = getDatabase()
        .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? AND version = 1')
        .get(orgAssessmentId) as { report_json: string };
      expect(after.report_json).toBe(before.report_json);
    });

    it('refuses to regenerate an anonymous assessment before it is claimed', async () => {
      const res = await request(app)
        .post(`/api/discovery/assessments/${anonymous.id}/versions`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({});
      expect(res.status).toBe(404);
    });
  });

  describe('input validation and quotas', () => {
    it('rejects unknown answer keys, missing consent and oversized input', async () => {
      const wrongShape = await request(app)
        .post('/api/discovery/assessments')
        .send({ type: 'idea', answers: { ...ideaAnswers, revenue_target: 50000 }, consent: true });
      expect(wrongShape.status).toBe(400);

      const noConsent = await request(app)
        .post('/api/discovery/assessments')
        .send({ type: 'idea', answers: ideaAnswers });
      expect(noConsent.status).toBe(400);

      // Each field is inside its own per-field ceiling, but the submission as a
      // whole exceeds the documented input budget.
      const oversized = await request(app)
        .post('/api/discovery/assessments')
        .send(
          ideaBody({
            answers: {
              ...ideaAnswers,
              idea: 'i'.repeat(4000),
              problem: 'p'.repeat(4000),
              customers: 'c'.repeat(4000),
            },
          })
        );
      expect(oversized.status).toBe(413);
      expect(oversized.body.error.code).toBe('INPUT_TOO_LARGE');
    });

    it('collapses an identical resubmission instead of generating a second report', async () => {
      const body = ideaBody({ answers: { ...ideaAnswers, idea: `${ideaAnswers.idea} (Boulder pilot)` } });

      const first = await request(app).post('/api/discovery/assessments').send(body);
      expect(first.status).toBe(201);

      const second = await request(app).post('/api/discovery/assessments').send(body);
      expect(second.status).toBe(200);
      expect(second.body.duplicate).toBe(true);
      expect(second.body.assessmentId).toBe(first.body.assessmentId);
      // The token is never re-issued; the client keeps the one it already has.
      expect(second.body.anonymousToken).toBeNull();

      const rows = getDatabase()
        .prepare('SELECT COUNT(*) AS n FROM discovery_assessments WHERE id = ?')
        .get(first.body.assessmentId) as { n: number };
      expect(rows.n).toBe(1);
    });

    it('gives each organization its own assessment for the same questions', async () => {
      const payload = {
        type: 'business',
        answers: businessAnswers,
        goals: ['profitability'],
        consent: true,
      };
      const a = await request(app)
        .post('/api/discovery/assessments')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send(payload);
      const b = await request(app)
        .post('/api/discovery/assessments')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId)
        .send(payload);

      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(a.body.assessmentId).not.toBe(b.body.assessmentId);
      expect(b.body.assessment.organizationId).toBe(orgB.organizationId);
    });

    it('enforces the anonymous daily quota', async () => {
      config.DISCOVERY_ANON_DAILY_MAX = 1;
      try {
        const res = await request(app)
          .post('/api/discovery/assessments')
          .send(ideaBody({ answers: { ...ideaAnswers, idea: 'A quota probe idea that is different.' } }));
        expect(res.status).toBe(429);
        expect(res.body.error.code).toBe('DISCOVERY_ANON_QUOTA');
      } finally {
        config.DISCOVERY_ANON_DAILY_MAX = originalAnonQuota;
      }
    });
  });

  describe('objectives', () => {
    it('turns a recommendation into a tracked objective scoped to its tenant', async () => {
      const created = await request(app)
        .post('/api/discovery/objectives')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({
          title: 'Run 10 customer interviews before spending on ads',
          metric: '10 completed interviews',
          horizon: '30 days',
          assessmentId: orgAssessmentId,
        });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const objectiveId = created.body.objective.id;

      const theirs = await request(app)
        .get('/api/discovery/objectives')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId);
      expect(theirs.status).toBe(200);
      expect(theirs.body.objectives.map((o: any) => o.id)).not.toContain(objectiveId);

      const foreignPatch = await request(app)
        .patch(`/api/discovery/objectives/${objectiveId}`)
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId)
        .send({ status: 'achieved' });
      expect(foreignPatch.status).toBe(404);

      const ownPatch = await request(app)
        .patch(`/api/discovery/objectives/${objectiveId}`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({ status: 'achieved' });
      expect(ownPatch.status).toBe(200);
      expect(ownPatch.body.objective.status).toBe('achieved');
    });

    it('refuses to seed an objective from another tenant assessment', async () => {
      const res = await request(app)
        .post('/api/discovery/objectives')
        .set(bearer(orgB.token))
        .set('X-Organization-Id', orgB.organizationId)
        .send({ title: 'Steal the other tenant roadmap', assessmentId: orgAssessmentId });
      expect(res.status).toBe(404);
    });
  });

  describe('soft delete', () => {
    it('hides a deleted assessment from reads and history while retaining the row', async () => {
      const doomed = await request(app)
        .post('/api/discovery/assessments')
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId)
        .send({
          type: 'idea',
          answers: { ...ideaAnswers, idea: 'A short-lived delete probe.' },
          goals: ['validate_demand'],
          consent: true,
        });
      expect(doomed.status).toBe(201);
      const id = doomed.body.assessmentId;

      const del = await request(app)
        .delete(`/api/discovery/assessments/${id}`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(del.status).toBe(200);

      const read = await request(app)
        .get(`/api/discovery/assessments/${id}`)
        .set(bearer(orgA.token))
        .set('X-Organization-Id', orgA.organizationId);
      expect(read.status).toBe(404);

      const row = getDatabase()
        .prepare('SELECT status FROM discovery_assessments WHERE id = ?')
        .get(id) as { status: string };
      expect(row.status).toBe('deleted');
    });
  });

  describe('AI provider safety', () => {
    it('falls back to the deterministic report when no real provider is configured', async () => {
      const report = buildDeterministicReport({
        type: 'idea',
        version: 1,
        answers: ideaAnswers,
        goals: ['validate_demand'],
        customGoal: '',
        horizon: '3 months',
        provider: { name: 'deterministic-engine', model: null, aiUsed: false },
      });

      const outcome = await enrichReportNarrative(report, { allowAi: true });
      expect(outcome.applied).toBe(false);
      expect(outcome.reason).toBe('no_real_provider_configured');
      expect(outcome.report.summary).toBe(report.summary);
      expect(outcome.report.score.overall).toBe(report.score.overall);
    });

    it('validates report structure so a malformed or fabricated report cannot be stored', () => {
      const report = buildDeterministicReport({
        type: 'business',
        version: 1,
        answers: businessAnswers,
        goals: ['revenue_growth'],
        customGoal: '',
        horizon: '12 months',
        provider: { name: 'deterministic-engine', model: null, aiUsed: false },
      });
      expect(DiscoveryReportSchema.safeParse(report).success).toBe(true);

      const fabricated = {
        ...report,
        score: { ...report.score, overall: 240 },
      };
      expect(DiscoveryReportSchema.safeParse(fabricated).success).toBe(false);
    });
  });
});
