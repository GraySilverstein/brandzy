import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { regulatoryLibraryService } from './regulatory-library.service.js';
import type {
  Applicability,
  AssessmentFinding,
  BusinessDeclaration,
  BusinessEvidence,
  EvidenceQuality,
  FindingStatus,
  GovernanceCheck,
  RegulatoryCitation,
  RunAssessmentInput,
} from './types.js';

/**
 * Assessment engine.
 *
 * Deterministic and backend-owned. Gemini never decides a finding, never marks
 * a business compliant, and never writes to these tables. Each check screens
 * the business content the merchant supplied and reports what it found — plus
 * what it could not examine — against provisions that are actually stored.
 *
 * A finding can only cite provisions returned by the regulatory library. When
 * none are citable the result is an insufficient-evidence result, never a
 * confident "compliant".
 */

const SCOPE_LIMITATION =
  'Automated screening of the supplied content only. Brandzy does not certify legal compliance and this is not legal advice.';

interface ScreeningResult {
  status: FindingStatus;
  potentialConflict: string | null;
  missingInformation: string[];
  recommendedAction: string;
}

const ABSOLUTE_CLAIM_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bguarantee[ds]?\b/i, label: 'an absolute guarantee' },
  { re: /\b100\s?%\b/i, label: 'a 100% claim' },
  { re: /\brisk[-\s]?free\b/i, label: 'a risk-free claim' },
  { re: /\bno side[-\s]?effects?\b/i, label: 'a no-side-effects claim' },
  { re: /\bcures?\b/i, label: 'a cure claim' },
  { re: /\b(permanently|instantly)\s+(removes?|eliminates?|fixes?)\b/i, label: 'an absolute outcome claim' },
];
const SUPERLATIVE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(best|number one|#1|no\.?\s?1|world'?s leading)\b/i, label: 'a superlative claim' },
  { re: /\bclinically proven\b/i, label: 'a proof claim' },
];
const DISCLAIMER_PATTERN = /\b(results (may|can) vary|terms (and|&) conditions apply|t\s?&\s?c apply|subject to availability)\b/i;
const DISCLOSURE_PATTERN = /\b(#ad|#sponsored|#paidpartnership|paid partnership|advertisement|sponsored by)\b/i;
const OPT_OUT_PATTERN = /\b(reply stop|unsubscribe|opt[-\s]?out)\b/i;

function hasAny(text: string, patterns: Array<{ re: RegExp; label: string }>): string[] {
  return patterns.filter((p) => p.re.test(text)).map((p) => p.label);
}

/** Which declared facts a check needs before it can even be applied. */
function applicabilityOf(check: GovernanceCheck, declaration: BusinessDeclaration): Applicability {
  // India-only jurisdiction in this phase. A merchant who tells us they do not
  // operate in India is out of scope; anything else is not assumed either way.
  if (declaration.operatesInIndia === false) return 'does_not_apply';

  const rules = check.appliesWhen || {};

  const readFlag = (key: keyof BusinessDeclaration): Applicability => {
    const value = declaration[key];
    if (value === true) return 'applies';
    if (value === false) return 'does_not_apply';
    return 'unknown';
  };

  if ('ecommerce' in rules) return readFlag('ecommerce');
  if ('packagedGoods' in rules) return readFlag('packagedGoods');
  if ('collectsPersonalData' in rules) return readFlag('collectsPersonalData');
  if ('involvesEndorsement' in rules) return readFlag('involvesEndorsement');

  if ('channel' in rules) {
    if (declaration.sendsCommercialMessages === true) return 'applies';
    const channels = (declaration.channels || []).map((c) => c.toLowerCase());
    if (channels.some((c) => c === 'sms' || c === 'messaging' || c === 'whatsapp')) return 'applies';
    if (declaration.sendsCommercialMessages === false || channels.length > 0) return 'does_not_apply';
    return 'unknown';
  }

  if ('channels' in rules) {
    const channels = (declaration.channels || []).map((c) => c.toLowerCase());
    const relevant = (rules.channels as string[]).map((c) => c.toLowerCase());
    if (channels.some((c) => relevant.includes(c))) return 'applies';
    if (channels.length > 0) return 'does_not_apply';
    return 'unknown';
  }

  return 'unknown';
}

function screenAdvertisingClaims(text: string): ScreeningResult {
  const absolute = hasAny(text, ABSOLUTE_CLAIM_PATTERNS);
  const superlatives = hasAny(text, SUPERLATIVE_PATTERNS);
  const hasDisclaimer = DISCLAIMER_PATTERN.test(text);

  if (absolute.length > 0) {
    return {
      status: 'high_risk',
      potentialConflict: `The content contains ${absolute.join(', ')}, which may need substantiation or removal before publication.`,
      missingInformation: hasDisclaimer
        ? ['Evidence substantiating the absolute claim']
        : ['Evidence substantiating the absolute claim', 'A clear disclaimer or qualifier'],
      recommendedAction:
        'Replace the absolute claim with a substantiated, qualified statement, or retain documented evidence that supports it exactly as written.',
    };
  }

  if (superlatives.length > 0 && !hasDisclaimer) {
    return {
      status: 'needs_review',
      potentialConflict: `The content contains ${superlatives.join(', ')} without a qualifying disclaimer.`,
      missingInformation: ['Substantiation for the comparative claim', 'A qualifier or disclaimer'],
      recommendedAction: 'Add substantiation and a qualifier, or soften the comparative claim.',
    };
  }

  return {
    status: 'compliant',
    potentialConflict: null,
    missingInformation: [],
    recommendedAction:
      'No unsupported absolute or comparative claim was detected in the supplied text. Keep the substantiation on file.',
  };
}

function screenEcommerceDisclosure(text: string): ScreeningResult {
  const lower = text.toLowerCase();
  const missing: string[] = [];
  if (!/\b(seller|sold by|fulfilled by|registered (business )?name)\b/.test(lower)) missing.push('Seller / business identity');
  if (!/\b(address|registered office)\b/.test(lower)) missing.push('Seller address');
  if (!/[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{7,}/.test(lower)) missing.push('Customer contact details');
  if (!/\b(price|mrp|inclusive of|₹|rs\.?|inr)\b/.test(lower)) missing.push('Price presentation');

  if (missing.length === 0) {
    return {
      status: 'compliant',
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: 'The supplied listing text shows seller, contact and price information. Re-check after any listing edit.',
    };
  }
  return {
    status: 'needs_review',
    potentialConflict: 'The supplied listing content does not show all of the consumer-facing disclosures screened for.',
    missingInformation: missing,
    recommendedAction: `Add the missing disclosures to the listing: ${missing.join(', ')}.`,
  };
}

function screenProductDeclarations(text: string): ScreeningResult {
  const lower = text.toLowerCase();
  const missing: string[] = [];
  if (!/\b(mrp|maximum retail price)\b/.test(lower)) missing.push('Maximum retail price declaration');
  if (!/\b(net (quantity|weight|volume)|\d+\s?(g|kg|ml|l|gm)\b)/.test(lower)) missing.push('Net quantity');
  if (!/\b(manufactured|packed|imported) by\b/.test(lower)) missing.push('Manufacturer / packer / importer');
  if (!/\b(country of origin|made in)\b/.test(lower)) missing.push('Country of origin');
  if (!/\b(consumer care|customer care|complaint)\b/.test(lower)) missing.push('Consumer care contact');

  if (missing.length === 0) {
    return {
      status: 'compliant',
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: 'The supplied text shows the declarations screened for. Confirm they match the physical pack.',
    };
  }
  return {
    status: 'needs_review',
    potentialConflict: 'The supplied content is missing packaged-goods declarations that were screened for.',
    missingInformation: missing,
    recommendedAction: `Add the missing declarations: ${missing.join(', ')}.`,
  };
}

function screenDataProtection(text: string): ScreeningResult {
  const lower = text.toLowerCase();
  const missing: string[] = [];
  if (!/\b(purpose|we (collect|use)|why we collect)\b/.test(lower)) missing.push('Purposes of processing');
  if (!/\b(consent|withdraw)\b/.test(lower)) missing.push('Consent and withdrawal');
  if (!/\b(retain|retention|delete)\b/.test(lower)) missing.push('Retention and deletion');
  if (!/\b(rights|access|correction|erasure)\b/.test(lower)) missing.push('Data principal rights');
  if (!/\b(grievance|contact|dpo|officer)\b/.test(lower)) missing.push('Grievance contact');

  if (missing.length === 0) {
    return {
      status: 'compliant',
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: 'The supplied notice covers the elements screened for. Confirm it matches actual data practices.',
    };
  }
  return {
    status: 'needs_review',
    potentialConflict: 'The supplied privacy notice does not appear to cover all elements screened for.',
    missingInformation: missing,
    recommendedAction: `Add or clarify: ${missing.join(', ')}.`,
  };
}

function screenCommercialComms(text: string): ScreeningResult {
  const missing: string[] = [];
  if (!/\b(consent|you (opted|agreed|subscribed)|on request)\b/i.test(text)) missing.push('Basis of consent for the message');
  if (!OPT_OUT_PATTERN.test(text)) missing.push('Opt-out instruction');
  if (!/\b(sender|from|brand name|business name)\b/i.test(text)) missing.push('Sender identification');

  if (missing.length === 0) {
    return {
      status: 'compliant',
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: 'The supplied message shows consent reference, sender identity and opt-out. Keep the consent record.',
    };
  }
  return {
    status: 'needs_review',
    potentialConflict: 'The supplied commercial message is missing elements screened for.',
    missingInformation: missing,
    recommendedAction: `Add the missing elements: ${missing.join(', ')}.`,
  };
}

function screenInfluencerDisclosure(text: string): ScreeningResult {
  if (DISCLOSURE_PATTERN.test(text)) {
    return {
      status: 'compliant',
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: 'A disclosure label was detected. Confirm it is visible without expanding caption text.',
    };
  }
  return {
    status: 'needs_review',
    potentialConflict: 'No advertising disclosure was detected in the supplied endorsement content.',
    missingInformation: ['A clear, upfront advertising disclosure'],
    recommendedAction: 'Add a prominent disclosure (for example "#ad" or "paid partnership") at the start of the content.',
  };
}

const SCREENERS: Record<string, (text: string) => ScreeningResult> = {
  'advertising-claims': screenAdvertisingClaims,
  'ecommerce-disclosures': screenEcommerceDisclosure,
  'product-declarations': screenProductDeclarations,
  'data-protection': screenDataProtection,
  'commercial-comms': screenCommercialComms,
  'influencer-disclosure': screenInfluencerDisclosure,
};

function mapFinding(row: any, reviews: any[]): AssessmentFinding {
  return {
    id: row.id,
    organizationId: row.organization_id,
    checkKey: row.check_key,
    checkTitle: row.check_title ?? row.check_key,
    status: row.status as FindingStatus,
    evidenceQuality: row.evidence_quality as EvidenceQuality,
    applicability: row.applicability as Applicability,
    businessEvidence: JSON.parse(row.business_evidence_json || '{}') as BusinessEvidence,
    regulatoryEvidence: JSON.parse(row.regulatory_evidence_json || '[]') as RegulatoryCitation[],
    explanation: row.explanation,
    recommendedAction: row.recommended_action,
    limitations: row.limitations,
    sourceVersionSnapshot: JSON.parse(row.source_version_snapshot_json || '[]'),
    supersededBy: row.superseded_by ?? null,
    createdAt: row.created_at,
    reviews: reviews.map((r) => ({
      id: r.id,
      decision: r.decision,
      previousStatus: (r.previous_status || '') as FindingStatus | '',
      newStatus: (r.new_status || '') as FindingStatus | '',
      note: r.note,
      reviewerUserId: r.reviewer_user_id ?? null,
      createdAt: r.created_at,
    })),
  };
}

export class GovernanceAssessmentService {
  private checksByKey(): Map<string, GovernanceCheck> {
    return new Map(regulatoryLibraryService.listChecks().map((c) => [c.key, c]));
  }

  /** Run one check against supplied business evidence and store the finding. */
  runAssessment(organizationId: string, userId: string, input: RunAssessmentInput): AssessmentFinding {
    const check = this.checksByKey().get(input.checkKey);
    if (!check) {
      throw Object.assign(new Error(`Unknown governance check: ${input.checkKey}`), { statusCode: 404 });
    }

    const declaration = input.declaration || {};
    const applicability = applicabilityOf(check, declaration);
    const submittedBy = input.submittedBy || 'merchant';
    const examinedText = input.examinedText?.trim() ? input.examinedText.trim() : null;

    const businessEvidence: BusinessEvidence = {
      activityType: input.activityType || 'campaign',
      activityRef: input.activityRef ?? null,
      examinedText,
      potentialConflict: null,
      missingInformation: [],
      recommendedAction: '',
      submittedBy,
    };

    let status: FindingStatus;
    let evidenceQuality: EvidenceQuality;
    let explanation: string;
    let recommendedAction: string;
    let limitations = SCOPE_LIMITATION;

    if (applicability === 'does_not_apply') {
      status = 'not_applicable';
      evidenceQuality = 'declared';
      explanation = declaration.operatesInIndia === false
        ? 'This assessment covers Indian regulatory requirements only, and the merchant reported that the business does not operate in India. No requirement was assessed.'
        : `The merchant reported that the facts this check depends on do not apply, so the requirement was not assessed against this activity. Based on merchant declaration only.`;
      recommendedAction = 'No action required on the basis of the declaration supplied. Re-run the assessment if the business changes.';
      limitations = `${SCOPE_LIMITATION} Applicability rests on the merchant's own declaration, which Brandzy has not verified.`;
    } else if (applicability === 'unknown') {
      status = 'not_assessed';
      evidenceQuality = 'insufficient';
      explanation = `Brandzy could not determine whether this requirement applies because the necessary business facts were not supplied (${check.title.toLowerCase()}).`;
      recommendedAction = `Provide the business facts this check depends on: ${check.evidenceRequired}`;
      limitations = `${SCOPE_LIMITATION} Applicability unknown — nothing was assumed in either direction.`;
      businessEvidence.missingInformation = ['Business facts needed to decide applicability'];
    } else {
      const { provisions, excluded } = regulatoryLibraryService.citableProvisionsForCheck(check.key);

      if (provisions.length === 0) {
        const unavailable = regulatoryLibraryService.coverageForCheck(check.key);
        status = 'needs_review';
        evidenceQuality = 'insufficient';
        explanation =
          'No verified provision from an official source has been stored for this requirement yet, so Brandzy cannot show the legal basis for a finding. ' +
          'The requirement was not assessed against the business content.';
        recommendedAction =
          'Retrieve and verify the official source, then store the relevant provision before relying on this check.';
        limitations = `${SCOPE_LIMITATION} Regulatory evidence unavailable: ${unavailable
          .map((u) => `${u.title} (${u.reason})`)
          .join('; ')}${excluded.length ? ` · excluded: ${[...new Set(excluded.map((e) => e.reason))].join(', ')}` : ''}.`;
        businessEvidence.missingInformation = ['A verified provision from an official regulatory source'];
      } else if (!examinedText) {
        status = 'not_assessed';
        evidenceQuality = 'insufficient';
        explanation = 'No business content was supplied to examine, so no comparison against the requirement was possible.';
        recommendedAction = `Supply the content to examine: ${check.evidenceRequired}`;
        limitations = `${SCOPE_LIMITATION} Nothing was examined.`;
        businessEvidence.missingInformation = [check.evidenceRequired];
      } else {
        const screener = SCREENERS[check.key];
        if (!screener) {
          status = 'not_assessed';
          evidenceQuality = 'insufficient';
          explanation = 'No screening rule is implemented for this check yet, so no finding was produced.';
          recommendedAction = 'This check is catalogued but not yet implemented.';
          limitations = `${SCOPE_LIMITATION} Check not implemented.`;
        } else {
          const result = screener(examinedText);
          status = result.status;
          evidenceQuality = submittedBy === 'merchant' ? 'declared' : 'verified';
          explanation =
            result.potentialConflict ||
            'No issue was identified in the content that was screened. This is not a certification of legal compliance.';
          recommendedAction = result.recommendedAction;
          businessEvidence.potentialConflict = result.potentialConflict;
          businessEvidence.missingInformation = result.missingInformation;
          limitations = `${SCOPE_LIMITATION} Business evidence is merchant-supplied text and was not independently verified.`;
        }

        businessEvidence.recommendedAction = recommendedAction;
        const regulatoryEvidence: RegulatoryCitation[] = provisions.map(({ source, provision }) => ({
          sourceId: source.id,
          sourceTitle: source.title,
          issuingAuthority: source.issuingAuthority,
          kind: source.kind,
          officialSourceUrl: source.officialSourceUrl,
          provisionId: provision.id,
          sectionRef: provision.sectionRef,
          clauseRef: provision.clauseRef,
          excerpt: provision.excerpt,
          isDirectQuotation: provision.isDirectQuotation,
          interpretation: provision.interpretation,
          pageRef: provision.pageRef,
          effectiveDate: source.effectiveDate,
          amendmentDate: source.amendmentDate,
          versionLabel: source.versionLabel,
          lastVerifiedAt: source.retrievalDate,
        }));

        const sourceVersionSnapshot = provisions.reduce<AssessmentFinding['sourceVersionSnapshot']>((acc, { source, provision }) => {
          const existing = acc.find((s) => s.sourceId === source.id);
          if (existing) {
            existing.provisionIds.push(provision.id);
            return acc;
          }
          acc.push({
            sourceId: source.id,
            versionLabel: source.versionLabel,
            effectiveDate: source.effectiveDate,
            verifiedAt: source.retrievalDate,
            provisionIds: [provision.id],
          });
          return acc;
        }, []);

        return this.persist({
          organizationId,
          userId,
          checkKey: check.key,
          checkTitle: check.title,
          status,
          applicability,
          evidenceQuality,
          businessEvidence,
          regulatoryEvidence,
          explanation,
          recommendedAction: businessEvidence.recommendedAction || recommendedAction,
          limitations,
          sourceVersionSnapshot,
          activityRef: input.activityRef ?? null,
        });
      }
    }

    businessEvidence.recommendedAction = recommendedAction;
    return this.persist({
      organizationId,
      userId,
      checkKey: check.key,
      checkTitle: check.title,
      status,
      applicability,
      evidenceQuality,
      businessEvidence,
      regulatoryEvidence: [],
      explanation,
      recommendedAction,
      limitations,
      sourceVersionSnapshot: [],
      activityRef: input.activityRef ?? null,
    });
  }

  private persist(args: {
    organizationId: string;
    userId: string;
    checkKey: string;
    checkTitle: string;
    status: FindingStatus;
    applicability: Applicability;
    evidenceQuality: EvidenceQuality;
    businessEvidence: BusinessEvidence;
    regulatoryEvidence: RegulatoryCitation[];
    explanation: string;
    recommendedAction: string;
    limitations: string;
    sourceVersionSnapshot: AssessmentFinding['sourceVersionSnapshot'];
    activityRef: string | null;
  }): AssessmentFinding {
    const db = getDatabase();
    const id = `gas_${crypto.randomUUID()}`;

    db.prepare(
      `INSERT INTO governance_assessments
         (id, organization_id, check_key, status, applicability, evidence_quality,
          business_activity_type, business_activity_ref, business_evidence_json,
          regulatory_evidence_json, explanation, recommended_action, limitations,
          source_version_snapshot_json, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      args.organizationId,
      args.checkKey,
      args.status,
      args.applicability,
      args.evidenceQuality,
      args.businessEvidence.activityType,
      args.activityRef,
      JSON.stringify(args.businessEvidence),
      JSON.stringify(args.regulatoryEvidence),
      args.explanation,
      args.recommendedAction,
      args.limitations,
      JSON.stringify(args.sourceVersionSnapshot),
      args.userId
    );

    auditService.log({
      organizationId: args.organizationId,
      userId: args.userId,
      action: 'governance.assessment_recorded',
      entityType: 'governance_assessment',
      entityId: id,
      details: {
        checkKey: args.checkKey,
        status: args.status,
        evidenceQuality: args.evidenceQuality,
        citedProvisions: args.regulatoryEvidence.map((r) => r.provisionId),
      },
    });

    return this.getAssessment(args.organizationId, id)!;
  }

  listAssessments(organizationId: string, limit = 100): AssessmentFinding[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT a.*, c.title AS check_title
           FROM governance_assessments a
           LEFT JOIN governance_checks c ON c.key = a.check_key
          WHERE a.organization_id = ?
          ORDER BY a.created_at DESC
          LIMIT ?`
      )
      .all(organizationId, limit) as any[];
    return rows.map((row) => mapFinding(row, this.reviewsFor(row.id)));
  }

  getAssessment(organizationId: string, id: string): AssessmentFinding | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT a.*, c.title AS check_title
           FROM governance_assessments a
           LEFT JOIN governance_checks c ON c.key = a.check_key
          WHERE a.id = ? AND a.organization_id = ?`
      )
      .get(id, organizationId) as any;
    if (!row) return null;
    return mapFinding(row, this.reviewsFor(id));
  }

  private reviewsFor(assessmentId: string) {
    const db = getDatabase();
    return db
      .prepare('SELECT * FROM governance_reviews WHERE assessment_id = ? ORDER BY created_at ASC')
      .all(assessmentId) as any[];
  }

  /**
   * Human review. The prior status is recorded in the review row, so a
   * correction never erases what Brandzy originally reported.
   */
  review(
    organizationId: string,
    userId: string,
    assessmentId: string,
    input: { decision: string; newStatus?: FindingStatus; note?: string }
  ): AssessmentFinding {
    const db = getDatabase();
    const existing = this.getAssessment(organizationId, assessmentId);
    if (!existing) {
      throw Object.assign(new Error('Assessment not found'), { statusCode: 404 });
    }

    const newStatus = input.newStatus || existing.status;
    const id = `grv_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO governance_reviews
         (id, assessment_id, organization_id, reviewer_user_id, decision, previous_status, new_status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, assessmentId, organizationId, userId, input.decision, existing.status, newStatus, input.note || '');

    if (newStatus !== existing.status) {
      db.prepare('UPDATE governance_assessments SET status = ? WHERE id = ? AND organization_id = ?').run(
        newStatus,
        assessmentId,
        organizationId
      );
    }

    auditService.log({
      organizationId,
      userId,
      action: 'governance.review_recorded',
      entityType: 'governance_assessment',
      entityId: assessmentId,
      details: { decision: input.decision, previousStatus: existing.status, newStatus },
    });

    return this.getAssessment(organizationId, assessmentId)!;
  }

  /** Overview for the workspace: counts, coverage and explicit gaps. */
  summary(organizationId: string) {
    const checks = this.checksByKey();
    const findings = this.listAssessments(organizationId, 500);
    const latestByCheck = new Map<string, AssessmentFinding>();
    for (const f of findings) {
      if (!latestByCheck.has(f.checkKey)) latestByCheck.set(f.checkKey, f);
    }

    const byStatus: Record<FindingStatus, number> = {
      compliant: 0,
      needs_review: 0,
      high_risk: 0,
      not_applicable: 0,
      not_assessed: 0,
    };
    for (const f of latestByCheck.values()) byStatus[f.status] += 1;

    const regulatoryCoverage = regulatoryLibraryService
      .listSources()
      .map((s) => ({
        sourceId: s.id,
        title: s.title,
        issuingAuthority: s.issuingAuthority,
        kind: s.kind,
        versionStatus: s.versionStatus,
        verificationStatus: s.verificationStatus,
        officialSourceUrl: s.officialSourceUrl,
        retrievalDate: s.retrievalDate,
        provisionCount: regulatoryLibraryService.listProvisions(s.id).length,
      }));

    const missingEvidence = [...latestByCheck.values()]
      .filter((f) => f.evidenceQuality === 'insufficient')
      .flatMap((f) => f.businessEvidence.missingInformation.map((m) => ({ findingId: f.id, checkKey: f.checkKey, missing: m })));

    return {
      jurisdiction: 'IN',
      lastAssessmentAt: findings[0]?.createdAt ?? null,
      checksTotal: checks.size,
      checksAssessed: latestByCheck.size,
      byStatus,
      findings: [...latestByCheck.values()],
      missingEvidence,
      regulatoryCoverage,
      verifiedSources: regulatoryCoverage.filter((s) => s.verificationStatus === 'verified').length,
      disclaimer:
        'Brandzy assesses supplied business content against stored official provisions. It does not certify legal compliance and is not a substitute for qualified legal advice.',
    };
  }
}

export const governanceAssessmentService = new GovernanceAssessmentService();
