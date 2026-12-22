import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { isOfficialPublisherUrl } from '../src/governance/regulatory-library.service.js';
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { PlatformMfaService } from '../src/platform/mfa.service.js';

function testSessionId(userId: string): string | null {
  try {
    const row = (getDatabase().prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId) as any);
    return row?.id ?? null;
  } catch { return null; }
}

/**
 * Governance & Compliance (India-first).
 *
 * These tests hold the evidence contract: a finding never cites a source that
 * was not stored and verified, section references survive, missing or
 * superseded regulation yields an insufficient-evidence result instead of a
 * confident one, inapplicable requirements are never reported as violations,
 * business and regulatory evidence stay distinguishable, assessments can be
 * reconstructed from their version snapshot, and human corrections keep the
 * original assessment on record.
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

describe('Governance & Compliance — evidence-backed assessments', () => {
  let orgA: { token: string; organizationId: string; userId: string };
  let orgB: { token: string; organizationId: string; userId: string };

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await registerOrganization('Ledger Foods');
    orgB = await registerOrganization('Cove Studio');

    // The library is platform-level. These tests exercise evidence operations
    // as an authorised operator; orgB deliberately receives no grant, so the
    // denial cases below are real authorization checks rather than UI checks.
    PlatformAdminService.grant({
      userId: orgA.userId,
      permissions: ['governance.sources.read', 'governance.sources.manage', 'governance.sources.verify'],
      grantedBy: 'cli',
      reason: 'governance compliance test operator',
    });
    PlatformMfaService.enroll(orgA.userId);
    PlatformMfaService.recordChallenge(orgA.userId, 'test_setup', testSessionId(orgA.userId));
  });

  beforeEach(() => {
    resetRateLimiters();
    try {
      PlatformMfaService.recordChallenge(orgA.userId, 'test_setup', testSessionId(orgA.userId));
    } catch {
      /* operator not yet created in first hook */
    }
  });

  const rationale =
    'Operator reviewed the official document and matched the stored reference to the retrieved text.';

  async function verifySource(sourceId: string, body: Record<string, unknown>) {
    return request(app)
      .post(`/api/platform/governance/sources/${sourceId}/verify`)
      .set(auth(orgA.token, orgA.organizationId))
      .send({ verificationRationale: rationale, ...body });
  }

  async function verifyProvision(provisionId: string) {
    return request(app)
      .post(`/api/platform/governance/provisions/${provisionId}/verify`)
      .set(auth(orgA.token, orgA.organizationId))
      .send({ verificationRationale: rationale });
  }

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('regulatory library integrity', () => {
    it('ships the initial India-first catalogue with nothing falsely verified', async () => {
      const res = await request(app).get('/api/governance/library').set(auth(orgA.token, orgA.organizationId));
      expect(res.status).toBe(200);

      const ids = res.body.sources.map((s: any) => s.sourceId ?? s.id);
      expect(ids).toEqual(
        expect.arrayContaining([
          'in-cpa-2019',
          'in-ecommerce-rules-2020',
          'in-ccpa-misleading-ads-2022',
          'in-dpdp-act-2023',
          'in-legal-metrology-2009',
          'in-trai-commercial-comms',
        ])
      );

      // Industry and platform policies are catalogued, never labelled statute.
      const asci = res.body.sources.find((s: any) => (s.sourceId ?? s.id) === 'std-asci-guidelines');
      expect(asci.kind).toBe('industry_standard');
      expect(asci.issuingAuthority).toBe('Advertising Standards Council of India');

      for (const source of res.body.sources) {
        expect(source.verificationStatus).toBe('pending_retrieval');
        expect(source.officialSourceUrl).toBeNull();
        expect(source.provisions).toEqual([]);
      }
    });

    it('rejects a secondary source as the citation behind a finding', () => {
      // A blog summarising the DPDP Act is not the Act.
      expect(isOfficialPublisherUrl('Parliament of India / MeitY', 'https://some-law-blog.example/dpdp-2023')).toBe(false);
      expect(isOfficialPublisherUrl('Parliament of India / MeitY', 'https://www.meity.gov.in/data-protection-framework')).toBe(true);

      const spoof = isOfficialPublisherUrl('Central Consumer Protection Authority', 'https://ccpa.gov.in.evil.example/guidelines');
      expect(spoof).toBe(false);
    });

    it('refuses to store a provision against an unverified source', async () => {
      const res = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ sectionRef: 'Section 2(28)', excerpt: 'x' });

      expect(res.status).toBe(422);
      expect(String(res.body.error?.message ?? res.body.error)).toMatch(/unverified source/i);
    });

    it('refuses a paraphrased "quotation" without verbatim text and a page reference', async () => {
      const verify = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/verify')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/16936',
          documentIdentifier: 'Act No. 35 of 2019',
          effectiveDate: '2020-07-20',
          versionLabel: '2019 Act, as amended',
          retrievalDate: '2026-11-01T00:00:00.000Z',
          verificationRationale: rationale,
        });
      expect(verify.status, JSON.stringify(verify.body)).toBe(200);
      expect(verify.body.source.verificationStatus).toBe('verified');

      const missingText = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ sectionRef: 'Section 2(28)', isDirectQuotation: true, pageRef: 'p. 4' });
      expect(missingText.status).toBe(422);
      expect(String(missingText.body.error?.message ?? missingText.body.error)).toMatch(/verbatim excerpt/i);

      const missingPage = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ sectionRef: 'Section 2(28)', isDirectQuotation: true, excerpt: 'quoted text' });
      expect(missingPage.status).toBe(422);
      expect(String(missingPage.body.error?.message ?? missingPage.body.error)).toMatch(/page or section reference/i);
    });
  });

  describe('assessments without verified provisions', () => {
    it('returns insufficient evidence rather than a compliant verdict', async () => {
      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'data-protection',
          activityType: 'privacy_notice',
          examinedText: 'We collect your email to send offers.',
          declaration: { operatesInIndia: true, collectsPersonalData: true },
        });

      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.status).toBe('needs_review');
      expect(res.body.evidenceQuality).toBe('insufficient');
      expect(res.body.regulatoryEvidence).toEqual([]);
      expect(res.body.limitations).toMatch(/regulatory evidence unavailable/i);
      expect(res.body.businessEvidence.missingInformation).toContain(
        'A verified provision from an official regulatory source'
      );
    });

    it('stores a section reference once a provision exists', async () => {
      const provision = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          sectionRef: 'Section 2(28)',
          clauseRef: 'Explanation (i)',
          excerpt: 'Stored verbatim text captured from the official document.',
          isDirectQuotation: true,
          pageRef: 'p. 4',
          interpretation: 'Brandzy reading of the provision, clearly separated from the quoted text.',
        });
      expect(provision.status, JSON.stringify(provision.body)).toBe(201);
      expect(provision.body.provision.verificationStatus).toBe('pending_verification');

      const verifiedProvision = await verifyProvision(provision.body.provision.id);
      expect(verifiedProvision.status, JSON.stringify(verifiedProvision.body)).toBe(200);
      expect(verifiedProvision.body.provision.verificationStatus).toBe('verified');

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'advertising-claims',
          activityType: 'campaign',
          activityRef: 'camp_launch_copy',
          examinedText: 'Guaranteed 100% results for every customer.',
          declaration: { operatesInIndia: true, channels: ['campaign'] },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('high_risk');
      expect(res.body.evidenceQuality).toBe('declared');

      const citation = res.body.regulatoryEvidence[0];
      expect(citation.provisionId).toBe(provision.body.provision.id);
      expect(citation.sourceId).toBe('in-cpa-2019');
      expect(citation.sectionRef).toBe('Section 2(28)');
      expect(citation.clauseRef).toBe('Explanation (i)');
      expect(citation.pageRef).toBe('p. 4');
      expect(citation.isDirectQuotation).toBe(true);
      expect(citation.officialSourceUrl).toBe('https://www.indiacode.nic.in/handle/123456789/16936');
      expect(citation.interpretation).toMatch(/Brandzy reading/);

      // Business evidence and regulatory evidence never blur together.
      expect(res.body.businessEvidence.examinedText).toBe('Guaranteed 100% results for every customer.');
      expect(res.body.businessEvidence.potentialConflict).toMatch(/guarantee/i);
      expect(citation.excerpt).not.toBe(res.body.businessEvidence.examinedText);

      // The stored source is real, so the citation can be resolved back to it.
      const db = getDatabase();
      const stored = db
        .prepare('SELECT id, source_id FROM governance_provisions WHERE id = ?')
        .get(citation.provisionId) as any;
      expect(stored.source_id).toBe('in-cpa-2019');
    });

    it('keeps an assessable snapshot of the source versions used', async () => {
      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'advertising-claims',
          activityType: 'campaign',
          examinedText: 'Our most popular blend, subject to availability.',
          declaration: { operatesInIndia: true, channels: ['campaign'] },
        });

      expect(res.status).toBe(201);
      expect(res.body.sourceVersionSnapshot).toHaveLength(1);
      expect(res.body.sourceVersionSnapshot[0]).toMatchObject({
        sourceId: 'in-cpa-2019',
        versionLabel: '2019 Act, as amended',
        effectiveDate: '2020-07-20',
        verifiedAt: '2026-11-01T00:00:00.000Z',
      });
      expect(res.body.sourceVersionSnapshot[0].provisionIds.length).toBeGreaterThan(0);
    });
  });

  describe('version and effective-date handling', () => {
    it('does not silently treat a superseded version as current', async () => {
      const verify = await request(app)
        .post('/api/platform/governance/sources/in-dpdp-act-2023/verify')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          officialSourceUrl: 'https://www.meity.gov.in/data-protection-framework',
          effectiveDate: '2023-08-11',
          versionLabel: 'DPDP Act 2023 (original)',
          versionStatus: 'superseded',
          retrievalDate: '2026-11-01T00:00:00.000Z',
          verificationRationale: rationale,
        });
      expect(verify.status).toBe(200);

      const provision = await request(app)
        .post('/api/platform/governance/sources/in-dpdp-act-2023/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ sectionRef: 'Section 5', excerpt: 'Verbatim text from the superseded version.', isDirectQuotation: true, pageRef: 'p. 2' });
      expect((await verifyProvision(provision.body.provision.id)).status).toBe(200);

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'data-protection',
          activityType: 'privacy_notice',
          examinedText: 'We collect your email to send offers.',
          declaration: { operatesInIndia: true, collectsPersonalData: true },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('needs_review');
      expect(res.body.evidenceQuality).toBe('insufficient');
      expect(res.body.regulatoryEvidence).toEqual([]);
      expect(res.body.limitations).toMatch(/superseded/i);
    });

    it('respects a commencement date that has not arrived', async () => {
      const verify = await request(app)
        .post('/api/platform/governance/sources/in-trai-commercial-comms/verify')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          officialSourceUrl: 'https://www.trai.gov.in/consultation',
          effectiveDate: '2099-01-01',
          versionLabel: 'Future direction',
          versionStatus: 'current',
          retrievalDate: '2026-11-01T00:00:00.000Z',
          verificationRationale: rationale,
        });
      expect(verify.status).toBe(200);

      const provision = await request(app)
        .post('/api/platform/governance/sources/in-trai-commercial-comms/provisions')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ sectionRef: 'Clause 3', excerpt: 'Verbatim text not yet in force.', isDirectQuotation: true, pageRef: 'p. 1' });
      expect((await verifyProvision(provision.body.provision.id)).status).toBe(200);

      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'commercial-comms',
          activityType: 'sms_message',
          examinedText: 'Big sale this weekend.',
          declaration: { operatesInIndia: true, sendsCommercialMessages: true },
        });

      expect(res.body.status).toBe('needs_review');
      expect(res.body.regulatoryEvidence).toEqual([]);
      expect(res.body.limitations).toMatch(/not_in_force|not yet/i);
    });
  });

  describe('applicability', () => {
    it('does not return a violation for a requirement that does not apply', async () => {
      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'ecommerce-disclosures',
          activityType: 'listing',
          examinedText: 'Our products are sold only at our retail counter.',
          declaration: { operatesInIndia: true, ecommerce: false },
        });

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('not_applicable');
      expect(res.body.applicability).toBe('does_not_apply');
      expect(res.body.regulatoryEvidence).toEqual([]);
    });

    it('leaves applicability unknown when the merchant has not declared the facts', async () => {
      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'product-declarations',
          activityType: 'listing',
          examinedText: 'Cold pressed oil.',
        });

      expect(res.body.status).toBe('not_assessed');
      expect(res.body.applicability).toBe('unknown');
      expect(res.body.explanation).toMatch(/could not determine/i);
    });

    it('treats a business outside India as out of scope, without assuming compliance', async () => {
      const res = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'advertising-claims',
          activityType: 'campaign',
          examinedText: 'Guaranteed results.',
          declaration: { operatesInIndia: false },
        });

      expect(res.body.status).toBe('not_applicable');
      expect(res.body.explanation).toMatch(/Indian regulatory requirements only/i);
    });
  });

  describe('human review and tenant isolation', () => {
    let findingId: string;

    it('records a human decision without erasing the original assessment', async () => {
      const created = await request(app)
        .post('/api/governance/assessments')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          checkKey: 'advertising-claims',
          activityType: 'campaign',
          examinedText: 'Guaranteed results for everyone.',
          declaration: { operatesInIndia: true, channels: ['campaign'] },
        });
      findingId = created.body.id;
      const originalStatus = created.body.status;
      expect(originalStatus).toBe('high_risk');

      const reviewed = await request(app)
        .post(`/api/governance/assessments/${findingId}/review`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          decision: 'corrected',
          newStatus: 'needs_review',
          note: 'Substantiation exists in the internal claim file; downgrading pending legal review.',
        });

      expect(reviewed.status).toBe(200);
      expect(reviewed.body.status).toBe('needs_review');
      expect(reviewed.body.reviews).toHaveLength(1);
      expect(reviewed.body.reviews[0]).toMatchObject({
        decision: 'corrected',
        previousStatus: originalStatus,
        newStatus: 'needs_review',
      });
      // The original finding text and regulatory citations are untouched.
      expect(reviewed.body.explanation).toBe(created.body.explanation);
      expect(reviewed.body.regulatoryEvidence).toEqual(created.body.regulatoryEvidence);
    });

    it('never exposes one merchant’s findings to another', async () => {
      const crossRead = await request(app)
        .get(`/api/governance/assessments/${findingId}`)
        .set(auth(orgB.token, orgB.organizationId));
      expect(crossRead.status).toBe(404);

      const listB = await request(app)
        .get('/api/governance/assessments')
        .set(auth(orgB.token, orgB.organizationId));
      expect(listB.status).toBe(200);
      expect(listB.body.some((f: any) => f.id === findingId)).toBe(false);

      const crossReview = await request(app)
        .post(`/api/governance/assessments/${findingId}/review`)
        .set(auth(orgB.token, orgB.organizationId))
        .send({ decision: 'accepted' });
      expect(crossReview.status).toBe(404);
    });

    it('requires authentication and tenant context', async () => {
      expect((await request(app).get('/api/governance/overview')).status).toBe(401);

      const noTenant = await request(app)
        .get('/api/governance/overview')
        .set({ Authorization: `Bearer ${orgA.token}` });
      expect(noTenant.status).toBe(400);
    });
  });

  describe('platform evidence boundary', () => {
    it('denies tenant roles any evidence mutation, and denies platform routes without a grant', async () => {
      // Tenant owner, even with full tenant authority, cannot verify or alter
      // the global library. This is an authorization boundary, not hidden UI.
      const tenantVerify = await request(app)
        .post('/api/governance/sources/in-cpa-2019/verify')
        .set(auth(orgB.token, orgB.organizationId))
        .send({ officialSourceUrl: 'https://www.indiacode.nic.in/handle/1' });
      expect(tenantVerify.status).toBe(403);
      expect(tenantVerify.body.error.code).toBe('PLATFORM_OPERATION_REQUIRED');

      const tenantProvision = await request(app)
        .post('/api/governance/sources/in-cpa-2019/provisions')
        .set(auth(orgB.token, orgB.organizationId))
        .send({ sectionRef: 'Section 2(28)', excerpt: 'invented text' });
      expect(tenantProvision.status).toBe(403);

      const nonOperator = await request(app)
        .post('/api/platform/governance/sources/in-cpa-2019/verify')
        .set(auth(orgB.token, orgB.organizationId))
        .send({
          officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/16936',
          verificationRationale: 'Not an operator; this must be rejected before any write.',
        });
      expect(nonOperator.status).toBe(403);
      expect(nonOperator.body.error.code).toBe('PLATFORM_ACCESS_DENIED');

      // The tenant-facing library is read-only and says so.
      const library = await request(app)
        .get('/api/governance/library')
        .set(auth(orgB.token, orgB.organizationId));
      expect(library.status).toBe(200);
      expect(library.body.readOnly).toBe(true);
    });

    it('records every verification in an append-only history', async () => {
      const res = await request(app)
        .get('/api/platform/governance/sources/in-cpa-2019')
        .set(auth(orgA.token, orgA.organizationId));
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      const actions = res.body.events.map((event: any) => event.action);
      expect(actions).toContain('source.verified');
      expect(res.body.snapshots.length).toBeGreaterThan(0);
      expect(res.body.impact.totalCitations).toBeGreaterThanOrEqual(0);

      const event = res.body.events.find((e: any) => e.action === 'source.verified');
      expect(event.actorUserId).toBe(orgA.userId);
      expect(event.toStatus).toBe('verified');
      expect(event.reason).toMatch(/reviewed/i);

      const db = getDatabase();
      expect(() =>
        db.prepare('UPDATE governance_evidence_events SET reason = ? WHERE id = ?').run('rewritten', event.id)
      ).toThrow(/append-only/i);
      expect(() =>
        db.prepare('DELETE FROM governance_source_snapshots WHERE source_id = ?').run('in-cpa-2019')
      ).toThrow(/append-only/i);
    });
  });

  describe('workspace overview', () => {
    it('reports coverage and gaps without claiming certification', async () => {
      const res = await request(app).get('/api/governance/overview').set(auth(orgA.token, orgA.organizationId));
      expect(res.status).toBe(200);
      expect(res.body.jurisdiction).toBe('IN');
      expect(res.body.disclaimer).toMatch(/does not certify legal compliance/i);
      expect(res.body.regulatoryCoverage.length).toBe(9);
      expect(res.body.verifiedSources).toBeLessThan(res.body.regulatoryCoverage.length);

      // Only sources with a provision and a verified document count as usable.
      const dpdp = res.body.regulatoryCoverage.find((s: any) => s.sourceId === 'in-dpdp-act-2023');
      expect(dpdp.verificationStatus).toBe('verified');
      expect(dpdp.provisionCount).toBe(1);
      expect(res.body.byStatus.high_risk + res.body.byStatus.needs_review).toBeGreaterThan(0);
    });
  });
});
