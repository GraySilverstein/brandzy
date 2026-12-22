import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';

function testSessionId(userId: string): string | null {
  try {
    const row = (getDatabase().prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId) as any);
    return row?.id ?? null;
  } catch { return null; }
}
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { PlatformMfaService } from '../src/platform/mfa.service.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';
import { buildGovernanceBlock } from '../src/discovery/context.js';

/**
 * Governance evidence operations.
 *
 * These tests hold the chain of custody: an operator creates and verifies a
 * source, provisions are verified one at a time, only current verified evidence
 * is citable, every transition is recorded append-only, and a report that cited
 * evidence keeps its original snapshot when that evidence later changes.
 */

let app: any;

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

const RATIONALE =
  'Operator reviewed the retrieved official document and matched the stored reference to its text.';

let operator: { token: string; organizationId: string; userId: string };
let outsider: { token: string; organizationId: string; userId: string };

function operatorAuth() {
  return auth(operator.token, operator.organizationId);
}

async function createSource(body: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/platform/governance/sources')
    .set(operatorAuth())
    .send({
      title: 'Consumer Protection Act, 2019 (evidence-operations fixture)',
      issuingAuthority: 'Parliament of India',
      kind: 'legislation',
      jurisdiction: 'IN',
      ...body,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.source;
}

async function verifySource(id: string, body: Record<string, unknown> = {}) {
  return request(app)
    .post(`/api/platform/governance/sources/${id}/verify`)
    .set(operatorAuth())
    .send({
      officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/16936',
      documentIdentifier: 'Act No. 35 of 2019',
      effectiveDate: '2020-07-20',
      versionLabel: '2019 Act, as amended',
      retrievalDate: '2026-11-01T00:00:00.000Z',
      verificationRationale: RATIONALE,
      ...body,
    });
}

async function registerProvision(sourceId: string, body: Record<string, unknown> = {}) {
  const res = await request(app)
    .post(`/api/platform/governance/sources/${sourceId}/provisions`)
    .set(operatorAuth())
    .send({
      sectionRef: 'Section 2(28)',
      excerpt: '“misleading advertisement” means an advertisement which is misleading in the manner specified.',
      isDirectQuotation: true,
      pageRef: 'p. 6',
      ...body,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.provision;
}

async function verifyProvision(id: string) {
  return request(app)
    .post(`/api/platform/governance/provisions/${id}/verify`)
    .set(operatorAuth())
    .send({ verificationRationale: `${RATIONALE} Section reference checked.` });
}

async function verifiedSourceWithProvision(overrides: Record<string, unknown> = {}) {
  const source = await createSource();
  const verify = await verifySource(source.id, overrides);
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  expect(verify.body.source.verificationStatus).toBe('verified');
  const provision = await registerProvision(source.id);
  const verified = await verifyProvision(provision.id);
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  return { source: verify.body.source, provision: verified.body.provision };
}

function linkCheck(sourceId: string, checkKey: string) {
  getDatabase()
    .prepare('INSERT OR IGNORE INTO governance_check_sources (check_key, source_id) VALUES (?, ?)')
    .run(checkKey, sourceId);
}

describe('Governance evidence operations', () => {
  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    operator = await registerOrganization('Evidence Operator');
    outsider = await registerOrganization('Evidence Outsider');

    PlatformAdminService.grant({
      userId: operator.userId,
      permissions: ['governance.sources.read', 'governance.sources.manage', 'governance.sources.verify'],
      grantedBy: 'cli',
      reason: 'evidence operations test operator',
    });
    // Privileged verify/reject/supersede/withdraw routes require a recent MFA step-up.
    PlatformMfaService.enroll(operator.userId);
    PlatformMfaService.recordChallenge(operator.userId, 'test_setup', testSessionId(operator.userId));
  });

  beforeEach(() => {
    // Operator traffic is deliberately tightly rate limited; each test starts
    // from a clean window so the suite exercises behaviour, not throttling.
    resetRateLimiters();
    try {
      PlatformMfaService.recordChallenge(operator.userId, 'test_setup', testSessionId(operator.userId));
    } catch {
      /* operator not yet created */
    }
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('source lifecycle', () => {
    it('creates a draft, requires an operator to verify it, and records the rationale', async () => {
      const source = await createSource();
      expect(source.verificationStatus).toBe('draft');
      expect(source.verifiedBy).toBeNull();
      expect(source.lastVerifiedAt).toBeNull();

      const submit = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/submit`)
        .set(operatorAuth())
        .send({});
      expect(submit.status).toBe(200);
      expect(submit.body.source.verificationStatus).toBe('pending_verification');

      const verified = await verifySource(source.id);
      expect(verified.status, JSON.stringify(verified.body)).toBe(200);
      expect(verified.body.source.verificationStatus).toBe('verified');
      expect(verified.body.source.verifiedBy).toBe(operator.userId);
      expect(verified.body.source.verificationRationale).toMatch(/reviewed/i);
      expect(verified.body.source.lastVerifiedAt).toBeTruthy();

      const detail = await request(app)
        .get(`/api/platform/governance/sources/${source.id}`)
        .set(operatorAuth());
      const actions = detail.body.events.map((event: any) => event.action);
      expect(actions).toEqual(
        expect.arrayContaining(['source.created', 'source.submitted', 'source.verified'])
      );
      expect(detail.body.snapshots.length).toBeGreaterThan(0);
      expect(detail.body.events.find((e: any) => e.action === 'source.verified').actorUserId).toBe(
        operator.userId
      );
    });

    it('rejects invalid metadata and a secondary-domain citation', async () => {
      const missingTitle = await request(app)
        .post('/api/platform/governance/sources')
        .set(operatorAuth())
        .send({ issuingAuthority: 'Parliament of India', kind: 'legislation' });
      expect(missingTitle.status).toBe(400);

      const source = await createSource();
      const secondary = await verifySource(source.id, {
        officialSourceUrl: 'https://some-law-blog.example/cpa-2019',
      });
      expect(secondary.status).toBe(422);
      expect(secondary.body.error.message).toMatch(/official/i);

      const noRationale = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/verify`)
        .set(operatorAuth())
        .send({ officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/16936' });
      expect(noRationale.status).toBe(400);

      const spoof = await verifySource(source.id, {
        officialSourceUrl: 'https://ccpa.gov.in.evil.example/guidelines',
      });
      expect(spoof.status).toBe(422);
    });

    it('denies verification to a tenant owner without a platform grant', async () => {
      const source = await createSource();

      const viaTenantRoute = await request(app)
        .post(`/api/governance/sources/${source.id}/verify`)
        .set(auth(outsider.token, outsider.organizationId))
        .send({ officialSourceUrl: 'https://www.indiacode.nic.in/handle/1' });
      expect(viaTenantRoute.status).toBe(403);
      expect(viaTenantRoute.body.error.code).toBe('PLATFORM_OPERATION_REQUIRED');

      const viaPlatformRoute = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/verify`)
        .set(auth(outsider.token, outsider.organizationId))
        .send({
          officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/16936',
          verificationRationale: RATIONALE,
        });
      expect(viaPlatformRoute.status).toBe(403);
      expect(viaPlatformRoute.body.error.code).toBe('PLATFORM_ACCESS_DENIED');

      // Nothing was written by either denial.
      expect((await request(app).get(`/api/platform/governance/sources/${source.id}`).set(operatorAuth())).body.source.verificationStatus).toBe('draft');
    });

    it('records rejection with a reason and never verifies on a reachable URL alone', async () => {
      const source = await createSource();
      await request(app).post(`/api/platform/governance/sources/${source.id}/submit`).set(operatorAuth()).send({});

      const rejected = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/reject`)
        .set(operatorAuth())
        .send({ reason: 'The retrieved page was a secondary summary, not the notified Act.' });
      expect(rejected.status).toBe(200);
      expect(rejected.body.source.verificationStatus).toBe('rejected');

      const detail = await request(app)
        .get(`/api/platform/governance/sources/${source.id}`)
        .set(operatorAuth());
      expect(detail.body.events.find((e: any) => e.action === 'source.rejected').reason).toMatch(
        /secondary summary/i
      );
      expect(detail.body.source.verifiedBy).toBeNull();
    });

    it('invalidates verification when authoritative metadata changes', async () => {
      const { source } = await verifiedSourceWithProvision();

      const patched = await request(app)
        .patch(`/api/platform/governance/sources/${source.id}`)
        .set(operatorAuth())
        .send({ versionLabel: '2019 Act, as amended in 2024' });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      expect(patched.body.source.verificationStatus).toBe('pending_verification');
      expect(patched.body.source.verifiedBy).toBeNull();

      const detail = await request(app)
        .get(`/api/platform/governance/sources/${source.id}`)
        .set(operatorAuth());
      expect(detail.body.events.map((e: any) => e.action)).toContain(
        'source.updated_requires_reverification'
      );

      // Re-verification restores citable status.
      const reverified = await verifySource(source.id, { versionLabel: '2019 Act, as amended in 2024' });
      expect(reverified.status).toBe(200);
      expect(reverified.body.source.verificationStatus).toBe('verified');
    });
  });

  describe('provision verification', () => {
    it('keeps a registered provision unverified until an operator verifies it', async () => {
      const source = await createSource();
      expect((await verifySource(source.id)).status).toBe(200);

      const provision = await registerProvision(source.id, {
        clauseRef: 'Explanation (i)',
        provisionTitle: 'Definition of misleading advertisement',
        officialLocation: 'https://www.indiacode.nic.in/handle/123456789/16936#s2',
      });
      expect(provision.verificationStatus).toBe('pending_verification');
      expect(provision.verifiedBy).toBeNull();
      expect(provision.sectionRef).toBe('Section 2(28)');
      expect(provision.clauseRef).toBe('Explanation (i)');
      expect(provision.pageRef).toBe('p. 6');

      linkCheck(source.id, 'advertising-claims');
      const before = await request(app)
        .post('/api/governance/assessments')
        .set(operatorAuth())
        .send({
          checkKey: 'advertising-claims',
          examinedText: 'Guaranteed results for every customer.',
          declaration: { operatesInIndia: true, channels: ['campaign'] },
        });
      expect(before.status).toBe(201);
      // The source is verified, but this specific provision is not.
      expect(before.body.regulatoryEvidence.map((c: any) => c.provisionId)).not.toContain(provision.id);

      const verified = await verifyProvision(provision.id);
      expect(verified.status).toBe(200);
      expect(verified.body.provision.verificationStatus).toBe('verified');
      expect(verified.body.provision.verifiedBy).toBe(operator.userId);

      const after = await request(app)
        .post('/api/governance/assessments')
        .set(operatorAuth())
        .send({
          checkKey: 'advertising-claims',
          examinedText: 'Guaranteed results for every customer.',
          declaration: { operatesInIndia: true, channels: ['campaign'] },
        });
      expect(after.body.regulatoryEvidence.map((c: any) => c.provisionId)).toContain(provision.id);
    });

    it('refuses a provision against an unverified source and preserves exact references', async () => {
      const source = await createSource();
      const unverified = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/provisions`)
        .set(operatorAuth())
        .send({ sectionRef: 'Section 2(28)', excerpt: 'text' });
      expect(unverified.status).toBe(422);
      expect(unverified.body.error.message).toMatch(/unverified source/i);

      expect((await verifySource(source.id)).status).toBe(200);
      const missingText = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/provisions`)
        .set(operatorAuth())
        .send({ sectionRef: 'Section 2(28)', isDirectQuotation: true, pageRef: 'p. 4' });
      expect(missingText.status).toBe(422);
      expect(missingText.body.error.message).toMatch(/verbatim excerpt/i);

      const missingPage = await request(app)
        .post(`/api/platform/governance/sources/${source.id}/provisions`)
        .set(operatorAuth())
        .send({ sectionRef: 'Section 2(28)', isDirectQuotation: true, excerpt: 'quoted text' });
      expect(missingPage.status).toBe(422);
      expect(missingPage.body.error.message).toMatch(/page or section reference/i);

      const provision = await registerProvision(source.id);
      expect(provision.pageRef).toBe('p. 6');
      expect(provision.isDirectQuotation).toBe(true);
      expect(provision.excerpt).toContain('means an advertisement');
    });

    it('refuses to verify a provision when its parent source is not verified', async () => {
      const source = await createSource();
      expect((await verifySource(source.id)).status).toBe(200);
      const provision = await registerProvision(source.id);

      // Supersede the parent before the provision is verified.
      await request(app)
        .post(`/api/platform/governance/sources/${source.id}/supersede`)
        .set(operatorAuth())
        .send({ reason: 'Replaced by a later consolidated version of the Act.' });
      const rejected = await request(app)
        .post(`/api/platform/governance/provisions/${provision.id}/verify`)
        .set(operatorAuth())
        .send({ verificationRationale: RATIONALE });
      expect(rejected.status).toBe(422);
      expect(rejected.body.error.message).toMatch(/parent source must be verified/i);
    });
  });

  describe('citation eligibility', () => {
    it('produces a citation only for verified source and verified provision', async () => {
      const { source, provision } = await verifiedSourceWithProvision();
      linkCheck(source.id, 'ecommerce-disclosures');

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(operatorAuth())
        .send({
          checkKey: 'ecommerce-disclosures',
          examinedText: 'Our listing shows the country of origin.',
          declaration: { operatesInIndia: true, ecommerce: true },
        });
      expect(res.status).toBe(201);
      const citation = res.body.regulatoryEvidence.find((c: any) => c.provisionId === provision.id);
      expect(citation).toBeTruthy();
      expect(citation.officialSourceUrl).toContain('indiacode.nic.in');
      expect(citation.sectionRef).toBe('Section 2(28)');
    });

    it('produces no citation for an expired source', async () => {
      const { source } = await verifiedSourceWithProvision({ expiryDate: '2021-01-01' });
      linkCheck(source.id, 'product-declarations');

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(operatorAuth())
        .send({
          checkKey: 'product-declarations',
          examinedText: 'Cold pressed oil in a sealed bottle.',
          declaration: { operatesInIndia: true, packagedGoods: true },
        });
      expect(res.body.regulatoryEvidence).toEqual([]);
      expect(res.body.limitations).toMatch(/expired/i);
    });

    it('produces no citation for a superseded source version', async () => {
      const { source } = await verifiedSourceWithProvision({ versionStatus: 'superseded' });
      linkCheck(source.id, 'commercial-comms');

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(operatorAuth())
        .send({
          checkKey: 'commercial-comms',
          examinedText: 'Big sale this weekend.',
          declaration: { operatesInIndia: true, sendsCommercialMessages: true },
        });
      expect(res.body.regulatoryEvidence).toEqual([]);
      expect(res.body.limitations).toMatch(/superseded/i);
    });

    it('does not guess an obligation when the jurisdiction is unknown', () => {
      const block = buildGovernanceBlock({
        type: 'business',
        answers: {
          name: 'Northwind Studio',
          industry: 'marketing',
          location: 'Berlin',
          markets: 'Germany',
          products: 'Brand strategy',
          challenges: 'Marketing reach',
        },
      });
      expect(block.jurisdiction).toBe('Not established');
      for (const check of block.checks) {
        expect(check.applicability).toBe('unknown');
        expect(check.citations).toEqual([]);
        expect(check.status).toBe('insufficient_evidence');
        expect(check.evidence?.availability).toBe('insufficient_evidence');
      }
    });

    it('labels guidance separately from a legal obligation', async () => {
      const source = await createSource({
        title: 'Influencer disclosure guidance (evidence-operations fixture)',
        issuingAuthority: 'Advertising Standards Council of India',
        kind: 'guidance',
      });
      const verified = await verifySource(source.id, {
        officialSourceUrl: 'https://www.ascionline.in/guidelines',
        versionLabel: 'Guidance note',
        effectiveDate: '2024-01-01',
      });
      expect(verified.status, JSON.stringify(verified.body)).toBe(200);
      const provision = await registerProvision(source.id, {
        sectionRef: 'Guidance 4',
        excerpt: 'Disclosure should be prominent and not hidden behind a link.',
        pageRef: 'p. 3',
      });
      expect((await verifyProvision(provision.id)).status).toBe(200);
      linkCheck(source.id, 'influencer-disclosure');

      const block = buildGovernanceBlock({
        type: 'business',
        answers: {
          name: 'Mumbai Creator Studio',
          industry: 'influencer marketing',
          location: 'Mumbai',
          challenges: 'Creator disclosure',
        },
      });
      const check = block.checks.find((c) => c.key === 'influencer-disclosure');
      expect(check).toBeTruthy();
      const citation = check!.citations.find((c) => c.sourceId === source.id);
      expect(citation).toBeTruthy();
      expect(citation!.obligationClass).toBe('guidance');
      expect(citation!.kind).toBe('guidance');
      // Guidance is not presented as a mandatory legal obligation.
      expect(check!.citations.some((c) => c.obligationClass === 'legal_obligation' && c.sourceId === source.id)).toBe(false);
    });
  });

  describe('report provenance and impact', () => {
    let assessmentId: string;
    let sourceId: string;
    let provisionId: string;
    let versionOne: string;

    const answers = {
      idea: 'A subscription bookkeeping tool for independent dental clinics',
      problem: 'Clinics reconcile payments by hand and lose track of receivables',
      customers: 'Single-location dental practices in Mumbai',
      industry: 'software',
      stage: 'operating',
      resources: 'Two founders',
      budget: '500000',
      experience: 'Ten years in accounting software',
      location: 'Mumbai, India',
    };

    it('records the verified citation used by a generated report', async () => {
      const { source, provision } = await verifiedSourceWithProvision();
      sourceId = source.id;
      provisionId = provision.id;
      // A check key no other fixture in this suite has linked a source to, so
      // the assertion is about this source rather than whichever verified
      // fixture happened to be stored first.
      linkCheck(sourceId, 'data-protection');

      const created = await request(app)
        .post('/api/discovery/assessments')
        .set(operatorAuth())
        .send({ type: 'idea', answers, goals: ['validate_demand'], consent: true });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      assessmentId = created.body.assessmentId;

      const view = await request(app)
        .get(`/api/discovery/assessments/${assessmentId}`)
        .set(operatorAuth());
      const report = view.body.assessment.latestReport;
      const check = report.governance.checks.find((c: any) => c.citations.length > 0);
      expect(check).toBeTruthy();
      const citation = check.citations.find((c: any) => c.sourceId === sourceId);
      expect(citation).toBeTruthy();
      expect(citation.provisionId).toBe(provisionId);
      expect(citation.sourceStatus).toBe('verified');
      expect(citation.provisionStatus).toBe('verified');
      expect(citation.limitations.length).toBeGreaterThan(0);

      // The model may restate prose, but the evidence basis stays explicit.
      for (const dimension of report.score.dimensions) {
        expect(['user_input', 'model_reasoning', 'estimate', 'unknown']).toContain(dimension.basis);
      }

      const row = getDatabase()
        .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? AND version = 1')
        .get(assessmentId) as any;
      versionOne = row.report_json;

      const ledger = getDatabase()
        .prepare(
          'SELECT * FROM discovery_report_citations WHERE assessment_id = ? AND source_id = ?'
        )
        .all(assessmentId, sourceId) as any[];
      expect(ledger.length).toBeGreaterThan(0);
      expect(ledger[0].organization_id).toBe(operator.organizationId);
    });

    it('preserves the report and flags its citation when evidence changes', async () => {
      // Re-registering the same section with different text is a material
      // change: the provision returns to pending verification.
      const updated = await request(app)
        .post(`/api/platform/governance/sources/${sourceId}/provisions`)
        .set(operatorAuth())
        .send({
          sectionRef: 'Section 2(28)',
          excerpt: '“misleading advertisement” means an advertisement which is misleading in the manner specified, as amended.',
          isDirectQuotation: true,
          pageRef: 'p. 7',
        });
      expect(updated.status, JSON.stringify(updated.body)).toBe(201);
      expect(updated.body.provision.verificationStatus).toBe('pending_verification');

      const impact = await request(app)
        .get(`/api/platform/governance/sources/${sourceId}/impact`)
        .set(operatorAuth());
      expect(impact.body.impact.totalCitations).toBeGreaterThan(0);
      expect(impact.body.impact.flaggedCitations).toBeGreaterThan(0);
      expect(
        impact.body.impact.reports.some((report: any) => report.assessmentId === assessmentId)
      ).toBe(true);

      // The stored report is byte-for-byte unchanged; only metadata was flagged.
      const row = getDatabase()
        .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? AND version = 1')
        .get(assessmentId) as any;
      expect(row.report_json).toBe(versionOne);

      await verifyProvision(updated.body.provision.id);
    });

    it('surfaces conflicting evidence in a comparison instead of picking a winner', async () => {
      const regenerated = await request(app)
        .post(`/api/discovery/assessments/${assessmentId}/versions`)
        .set(operatorAuth())
        .send({});
      expect(regenerated.status, JSON.stringify(regenerated.body)).toBe(201);

      const comparison = await request(app)
        .get(`/api/discovery/assessments/${assessmentId}/compare`)
        .set(operatorAuth());
      expect(comparison.status, JSON.stringify(comparison.body)).toBe(200);
      const result = comparison.body.comparison;
      expect(result.evidenceConflicts.length).toBeGreaterThan(0);
      expect(result.evidenceConflicts[0]).toMatch(/both records are preserved/i);
      expect(result.note).toMatch(/nothing was extrapolated/i);
    });

    it('removes a citation from new reports when the source is superseded', async () => {
      const superseded = await request(app)
        .post(`/api/platform/governance/sources/${sourceId}/supersede`)
        .set(operatorAuth())
        .send({ reason: 'A later consolidated version of the Act replaced this text.' });
      expect(superseded.status).toBe(200);

      const regenerated = await request(app)
        .post(`/api/discovery/assessments/${assessmentId}/versions`)
        .set(operatorAuth())
        .send({});
      expect(regenerated.status).toBe(201);
      const report = regenerated.body.assessment.latestReport;
      const stillCited = (report.governance?.checks ?? []).some((check: any) =>
        check.citations.some((citation: any) => citation.sourceId === sourceId)
      );
      expect(stillCited).toBe(false);

      // Historical versions still carry their original evidence.
      const first = await request(app)
        .get(`/api/discovery/assessments/${assessmentId}`)
        .set(operatorAuth());
      expect(first.status).toBe(200);
      const row = getDatabase()
        .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? AND version = 1')
        .get(assessmentId) as any;
      expect(JSON.parse(row.report_json)).toEqual(JSON.parse(versionOne));
    });
  });
});
