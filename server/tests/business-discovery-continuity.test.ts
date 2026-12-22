import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { regulatoryLibraryService } from '../src/governance/regulatory-library.service.js';

/**
 * Continuous Business Intelligence.
 *
 * These tests pin the properties that make a recurring, governance-aware
 * assessment honest:
 *
 *  - compliance comes from Brandzy's verified regulatory library, never from a
 *    model, and an unverified source produces "evidence unavailable" instead of
 *    a plausible-looking citation;
 *  - every report states where its information came from, and a connected
 *    platform is never implied to have been read when it was not;
 *  - recommendations name the gap they address and the Brandzy pillars they use;
 *  - objectives can record a real baseline and a target, and progress is
 *    appended as history rather than overwritten;
 *  - comparisons and trends are computed only from stored reports, and both
 *    sides of a comparison belong to the caller's organization.
 */

let app: any;

const businessAnswers = {
  name: 'Kaveri Home',
  industry: 'Ecommerce home goods retail',
  location: 'Bengaluru, India',
  markets: 'India',
  website: 'https://kaverihome.example',
  products: 'Hand-thrown ceramic dinnerware sold online.',
  model: 'Direct-to-consumer ecommerce',
  customers: 'Urban households replacing mismatched crockery.',
  stage: 'growing' as const,
  marketingChannels: ['instagram', 'email'],
  salesChannels: ['shopify'],
  challenges: 'Repeat purchase rate is low and paid acquisition cost keeps rising.',
  performance: 'Roughly 300 orders a month; no reliable margin data yet.',
  teamSize: '6',
  horizon: '12 months',
};

function businessBody(overrides: Record<string, unknown> = {}) {
  return {
    type: 'business',
    answers: businessAnswers,
    goals: ['revenue_growth', 'customer_retention'],
    horizon: '12 months',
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

describe('Business Discovery — governance, provenance, objectives and comparison', () => {
  let orgA: Awaited<ReturnType<typeof register>>;
  let orgB: Awaited<ReturnType<typeof register>>;
  let assessmentId: string;
  let foreignAssessmentId: string;
  let objectiveId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await register('ContinuityAlpha');
    orgB = await register('ContinuityBeta');

    const created = await request(app)
      .post('/api/discovery/assessments')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send(businessBody());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    assessmentId = created.body.assessmentId;

    const foreign = await request(app)
      .post('/api/discovery/assessments')
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId)
      .send(businessBody());
    expect(foreign.status, JSON.stringify(foreign.body)).toBe(201);
    foreignAssessmentId = foreign.body.assessmentId;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('puts compliance in Brandzy’s hands and says when evidence is unavailable', async () => {
    const res = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(res.status).toBe(200);

    const governance = res.body.assessment.latestReport.governance;
    expect(governance.assessedByTalos).toBe(true);
    expect(governance.jurisdiction).toContain('India');
    expect(governance.checks.length).toBeGreaterThan(0);

    // Nothing in the shipped library has been verified by an operator yet, so
    // every check must admit that instead of citing something.
    for (const check of governance.checks) {
      expect(check.status).toBe('insufficient_evidence');
      expect(check.citations).toEqual([]);
      expect(check.note).toMatch(/Regulatory evidence unavailable/i);
      expect(check.applicability).toBe('applies');
    }
    expect(governance.note).toMatch(/not legal advice/i);
  });

  it('states the information basis and never implies connected data was read', async () => {
    const res = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    const sourceUsage = res.body.assessment.latestReport.sourceUsage;

    expect(sourceUsage.manualInput).toBe(true);
    expect(sourceUsage.dataRetrieved).toBe(false);
    expect(sourceUsage.note).toMatch(/only the answers you provided/i);
    for (const connector of sourceUsage.connected) {
      expect(connector.usedInThisAssessment).toBe(false);
    }
  });

  it('maps every recommendation to a real gap and the four Brandzy pillars', async () => {
    const res = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    const report = res.body.assessment.latestReport;

    expect(report.recommendations.length).toBeGreaterThan(0);
    const dimensionLabels = report.score.dimensions.map((d: any) => d.label);
    for (const recommendation of report.recommendations) {
      expect(dimensionLabels).toContain(recommendation.addresses);
      expect(recommendation.pillars.length).toBeGreaterThan(0);
      expect(recommendation.provenance).toBe('model_reasoning');
      for (const pillar of recommendation.pillars) {
        expect([
          'business_intelligence',
          'marketing_intelligence',
          'performance_intelligence',
          'governance_compliance',
        ]).toContain(pillar);
      }
    }
  });

  it('cites a provision only after an operator verifies the official source', async () => {
    regulatoryLibraryService.verifySource('in-cpa-2019', {
      officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/15256',
      documentIdentifier: 'Act No. 35 of 2019',
      retrievalDate: '2026-10-30T00:00:00.000Z',
      verificationRationale:
        'Operator reviewed the Act on India Code and matched the definition in s.2(28) to the retrieved text.',
      organizationId: orgA.organizationId,
      userId: orgA.userId,
    });
    const provision = regulatoryLibraryService.registerProvision({
      sourceId: 'in-cpa-2019',
      sectionRef: 's.2(28)',
      excerpt: '“misleading advertisement” means an advertisement which is misleading in the manner specified.',
      isDirectQuotation: true,
      pageRef: 'p. 6',
      organizationId: orgA.organizationId,
      userId: orgA.userId,
    });
    expect(provision.verificationStatus).toBe('pending_verification');
    regulatoryLibraryService.verifyProvision(provision.id, {
      userId: orgA.userId,
      rationale:
        'Operator checked the verbatim definition against the retrieved page and confirmed the section reference.',
    });

    const regenerated = await request(app)
      .post(`/api/discovery/assessments/${assessmentId}/versions`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({});
    expect(regenerated.status, JSON.stringify(regenerated.body)).toBe(201);

    const governance = regenerated.body.assessment.latestReport.governance;
    const check = governance.checks.find((c: any) => c.status === 'citation_available');
    expect(check, JSON.stringify(governance)).toBeTruthy();

    const citation = check.citations[0];
    expect(citation.obligationClass).toBe('legal_obligation');
    expect(citation.sectionRef).toBe('s.2(28)');
    expect(citation.isDirectQuotation).toBe(true);
    expect(citation.officialSourceUrl).toContain('indiacode.nic.in');
    // Brandzy's own reading is never presented as the law.
    expect(citation.excerpt).toContain('means an advertisement');

    // A platform policy in the same library is labelled differently.
    expect(check.citations.some((c: any) => c.kind === 'platform_policy')).toBe(false);
  });

  it('tracks an objective with a stated baseline, target and owner', async () => {
    const created = await request(app)
      .post('/api/discovery/objectives')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({
        title: 'Raise repeat purchase rate',
        assessmentId,
        baselineValue: '14',
        targetValue: '25',
        unit: '%',
        deadline: '2027-03-31',
        metric: 'Repeat purchase rate',
        ownerUserId: orgA.userId,
        evidence: 'Order history from the last 12 months, supplied by the owner.',
        pillars: ['business_intelligence', 'performance_intelligence'],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    objectiveId = created.body.objective.id;

    const objective = created.body.objective;
    expect(objective.baselineValue).toBe('14');
    expect(objective.targetValue).toBe('25');
    expect(objective.unit).toBe('%');
    expect(objective.deadline).toBe('2027-03-31');
    expect(objective.ownerUserId).toBe(orgA.userId);
    expect(objective.progress).toBe(0);
    expect(objective.pillars).toEqual(['business_intelligence', 'performance_intelligence']);
  });

  it('refuses a target without a real baseline, or a foreign responsible user', async () => {
    const noBaseline = await request(app)
      .post('/api/discovery/objectives')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({ title: 'Double revenue', targetValue: '200000', unit: 'USD' });
    expect(noBaseline.status).toBe(400);
    expect(noBaseline.body.error.code).toBe('BASELINE_REQUIRED');

    const foreignOwner = await request(app)
      .post('/api/discovery/objectives')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({ title: 'Assign to an outsider', ownerUserId: orgB.userId });
    expect(foreignOwner.status).toBe(400);
    expect(foreignOwner.body.error.code).toBe('INVALID_OWNER');
  });

  it('records progress as history and keeps it tenant-scoped', async () => {
    const first = await request(app)
      .post(`/api/discovery/objectives/${objectiveId}/progress`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({ progress: 25, value: '17', note: 'First month measured from order history.' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.objective.progress).toBe(25);

    const second = await request(app)
      .post(`/api/discovery/objectives/${objectiveId}/progress`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId)
      .send({ progress: 40, value: '18' });
    expect(second.status).toBe(201);
    expect(second.body.objective.progress).toBe(40);

    const history = await request(app)
      .get(`/api/discovery/objectives/${objectiveId}/progress`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(history.status).toBe(200);
    expect(history.body.progress.length).toBe(2);
    expect(history.body.progress[0].progress).toBe(40);
    expect(history.body.progress[1].progress).toBe(25);

    const foreignRead = await request(app)
      .get(`/api/discovery/objectives/${objectiveId}/progress`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);
    expect(foreignRead.status).toBe(404);

    const foreignWrite = await request(app)
      .post(`/api/discovery/objectives/${objectiveId}/progress`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId)
      .send({ progress: 100 });
    expect(foreignWrite.status).toBe(404);
  });

  it('compares two stored versions without extrapolating', async () => {
    const res = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}/compare`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const comparison = res.body.comparison;
    expect(comparison.base.version).toBe(1);
    expect(comparison.compare.version).toBe(2);
    expect(typeof comparison.overallDelta).toBe('number');
    expect(comparison.dimensions.length).toBeGreaterThan(0);
    expect(comparison.objectives.total).toBeGreaterThanOrEqual(1);
    expect(comparison.objectives.averageProgress).toBe(40);
    expect(comparison.note).toMatch(/not proof that the business improved/i);
  });

  it('refuses a comparison across tenants or against itself', async () => {
    const foreign = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}/compare?against=${foreignAssessmentId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(foreign.status).toBe(404);

    const reversed = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}/compare?against=${foreignAssessmentId}`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);
    expect(reversed.status).toBe(404);

    const self = await request(app)
      .get(`/api/discovery/assessments/${assessmentId}/compare?against=${assessmentId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe('SAME_ASSESSMENT');
  });

  it('reports continuous intelligence from stored data only', async () => {
    const res = await request(app)
      .get('/api/discovery/insights')
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);
    expect(res.status).toBe(200);

    const insights = res.body.insights;
    expect(insights.assessments.length).toBeGreaterThanOrEqual(1);
    expect(insights.trend.length).toBeGreaterThanOrEqual(2);
    expect(insights.objectives.total).toBeGreaterThanOrEqual(1);
    expect(insights.objectives.withBaseline).toBeGreaterThanOrEqual(1);
    expect(insights.note).toMatch(/not estimated/i);

    const theirs = await request(app)
      .get('/api/discovery/insights')
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);
    expect(theirs.status).toBe(200);
    expect(theirs.body.insights.objectives.total).toBe(0);
  });
});
