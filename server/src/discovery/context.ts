import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { regulatoryLibraryService } from '../governance/regulatory-library.service.js';
import type { BusinessDeclaration, RegulatoryProvision, RegulatorySource, SourceKind } from '../governance/types.js';
import { connectorService } from '../connectors/connector.service.js';
import type {
  GovernanceBlock,
  GovernanceCheckView,
  GovernanceCitation,
  ObligationClass,
  SourceUsage,
  DiscoveryType,
} from './types.js';

/**
 * Governance and source-provenance context for a Business Discovery report.
 *
 * Two rules shape this file:
 *
 *  1. Compliance is decided by Brandzy's stored regulatory library, never by a
 *     model. A check is included because a deterministic keyword mapping found
 *     the business fact that makes it relevant, and a citation is included only
 *     when an operator has verified the source *and* the provision. When that
 *     has not happened the check is reported as `insufficient_evidence` — the
 *     honest answer, not a plausible-sounding paragraph.
 *
 *  2. Connected data is never implied. A connector appears in `sourceUsage`
 *     only to tell the reader that it exists and was *not* read for this
 *     assessment. `dataRetrieved` stays false unless a caller explicitly
 *     supplies retrieved data, and no caller does yet.
 */

/** Keyword signals → the governance checks they make relevant. */
const CHECK_SIGNALS: Array<{ pattern: RegExp; checks: string[]; declaration: (keyof BusinessDeclaration)[] }> = [
  {
    pattern: /e-?commerce|online store|online shop|d2c|direct[- ]to[- ]consumer|marketplace|shopify|woocommerce|retail/,
    checks: ['ecommerce-disclosures', 'advertising-claims'],
    declaration: ['ecommerce'],
  },
  {
    pattern: /packaged|food|beverage|cosmetic|supplement|consumer goods|manufactur|fmcg/,
    checks: ['product-declarations'],
    declaration: ['packagedGoods'],
  },
  {
    pattern: /saas|software|app\b|platform|subscription|website|fintech|health|education|newsletter|data/,
    checks: ['data-protection'],
    declaration: ['collectsPersonalData'],
  },
  {
    pattern: /advertis|marketing|brand|campaign|social media|instagram|facebook|meta ads|google ads|content/,
    checks: ['advertising-claims'],
    declaration: ['channels'],
  },
  {
    pattern: /influencer|creator|endorsement|affiliate/,
    checks: ['influencer-disclosure'],
    declaration: ['involvesEndorsement'],
  },
  {
    pattern: /\bsms\b|whatsapp|messaging|push notification/,
    checks: ['commercial-comms'],
    declaration: ['sendsCommercialMessages'],
  },
];

const INDIA = /\bindia\b|bharat|delhi|mumbai|bengaluru|bangalore|gurgaon|gurugram|pune|chennai|hyderabad|kolkata|ahmedabad/i;

const OBLIGATION_BY_KIND: Record<SourceKind, ObligationClass> = {
  legislation: 'legal_obligation',
  guidance: 'guidance',
  industry_standard: 'industry_standard',
  platform_policy: 'platform_policy',
};

function flatten(answers: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const value of Object.values(answers)) {
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) parts.push(value.filter((v) => typeof v === 'string').join(' '));
  }
  return parts.join(' ').toLowerCase();
}

interface GovernancePlan {
  jurisdiction: string;
  checkKeys: string[];
  declaration: BusinessDeclaration;
  /** Checks whose relevant fact the user stated explicitly. */
  declared: Set<string>;
}

function planFor(answers: Record<string, unknown>): GovernancePlan {
  const text = flatten(answers);
  const checkKeys: string[] = [];
  const declaration: BusinessDeclaration = {};
  const declared = new Set<string>();

  for (const signal of CHECK_SIGNALS) {
    if (!signal.pattern.test(text)) continue;
    for (const check of signal.checks) {
      if (!checkKeys.includes(check)) checkKeys.push(check);
      declared.add(check);
    }
    for (const fact of signal.declaration) {
      if (fact === 'channels') {
        declaration.channels = ['campaign', 'advertisement'];
      } else {
        // The fact was stated in the business description, so it is a merchant
        // declaration — not a verification. The governance service records it
        // as such.
        (declaration as Record<string, unknown>)[fact] = true;
      }
    }
  }

  const jurisdiction = INDIA.test(text) ? 'IN' : 'unspecified';
  if (jurisdiction === 'IN') declaration.operatesInIndia = true;

  // With no industry signal at all, advertising claims are still the widest
  // applicable area, so the reader gets one honest "evidence unavailable" line
  // instead of an empty block.
  if (checkKeys.length === 0) checkKeys.push('advertising-claims');

  return { jurisdiction, checkKeys: checkKeys.slice(0, 4), declaration, declared };
}

const EXCLUSION_LABEL: Record<string, string> = {
  source_not_verified: 'source not verified by an operator',
  source_verification_unrecorded: 'source verification has no operator record',
  source_superseded: 'source version superseded',
  source_expired: 'source expired',
  source_withdrawn: 'source withdrawn',
  source_rejected: 'source rejected',
  source_missing_official_url: 'official source URL not recorded',
  not_in_force: 'source not yet in force',
  provision_not_verified: 'provision not verified by an operator',
  provision_verification_unrecorded: 'provision verification has no operator record',
  provision_expired: 'provision expired',
  provision_withdrawn: 'provision withdrawn',
  provision_rejected: 'provision rejected',
  provision_not_in_force: 'provision not yet in force',
};

/** Human-readable reasons, deduplicated, without inventing a citation. */
function coverageLines(
  checkKey: string,
  excluded: Array<{ sourceId: string; provisionId?: string; reason: string }>
): string[] {
  const lines: string[] = [];
  for (const entry of excluded) {
    const label = EXCLUSION_LABEL[entry.reason] ?? entry.reason;
    if (!lines.includes(label)) lines.push(label);
  }
  for (const entry of regulatoryLibraryService.coverageForCheck(checkKey)) {
    const line = `${entry.title} (${entry.reason})`;
    if (!lines.includes(line)) lines.push(line);
  }
  return lines;
}

function citationFor(source: RegulatorySource, provision: RegulatoryProvision): GovernanceCitation {
  return {
    sourceId: source.id,
    provisionId: provision.id,
    sourceTitle: String(source.title).slice(0, 240),
    issuingAuthority: String(source.issuingAuthority).slice(0, 160),
    kind: source.kind,
    obligationClass: OBLIGATION_BY_KIND[source.kind as SourceKind] ?? 'undetermined',
    jurisdiction: String(source.jurisdiction ?? '').slice(0, 120) || undefined,
    sectionRef: String(provision.sectionRef).slice(0, 120),
    clauseRef: provision.clauseRef ? String(provision.clauseRef).slice(0, 120) : null,
    // Only verbatim text is ever shown as a quotation; Brandzy's reading is kept
    // separate by the library and is not exposed as if it were the law.
    excerpt: provision.isDirectQuotation && provision.excerpt ? String(provision.excerpt).slice(0, 1200) : null,
    isDirectQuotation: Boolean(provision.isDirectQuotation),
    officialSourceUrl: source.officialSourceUrl ?? null,
    retrievedAt: source.retrievalDate ?? null,
    sourceStatus: source.verificationStatus,
    provisionStatus: provision.verificationStatus,
    effectiveFrom: source.effectiveDate,
    expiryDate: source.expiryDate,
    verifiedAt: provision.verifiedAt ?? source.lastVerifiedAt,
    limitations: [
      'Applicability rests on the business facts you supplied, which Brandzy has not independently verified.',
      ...(provision.effectiveDate ? [`Provision effective from ${provision.effectiveDate}.`] : []),
      ...(source.expiryDate ? [`Source expiry recorded as ${source.expiryDate}.`] : []),
    ],
  };
}

/**
 * Build the governance block for one assessment. Reads the stored library only;
 * it never calls a model and never touches the network.
 */
export function buildGovernanceBlock(input: {
  type: DiscoveryType;
  answers: Record<string, unknown>;
}): GovernanceBlock {
  const plan = planFor(input.answers);
  const available = new Map(regulatoryLibraryService.listChecks().map((check) => [check.key, check]));

  const checks: GovernanceCheckView[] = [];
  for (const key of plan.checkKeys) {
    const check = available.get(key);
    if (!check) continue;

    const { provisions, excluded } = regulatoryLibraryService.citableProvisionsForCheck(key);
    // A jurisdiction mismatch is not a licence to cite something else. When the
    // operating jurisdiction was not established, the library's Indian
    // provisions are not presented as obligations; the check says so instead.
    const inScope = plan.jurisdiction === 'IN';
    const citations = inScope
      ? provisions.slice(0, 2).map(({ source, provision }) => citationFor(source, provision))
      : [];
    const coverage = citations.length
      ? []
      : inScope
        ? coverageLines(key, excluded)
        : [];

    const relevant = plan.declared.has(key);
    const applicability: GovernanceCheckView['applicability'] = inScope ? 'applies' : 'unknown';
    const applicabilityReason = inScope
      ? relevant
        ? 'Included because the facts you described match what this requirement covers. Applicability rests on your own description, which Brandzy has not verified.'
        : 'Brandzy could not establish from your answers whether this requirement applies.'
      : 'Brandzy’s verified regulatory library currently covers Indian requirements only, and your operating jurisdiction was not established. Applicability is unknown rather than assumed, so no provision is cited.';

    const evidence: NonNullable<GovernanceCheckView['evidence']> = {
      availability: citations.length > 0 ? 'verified_citation' : 'insufficient_evidence',
      sourceStatus: citations[0]?.sourceStatus ?? null,
      provisionStatus: citations[0]?.provisionStatus ?? null,
      effectiveFrom: citations[0]?.effectiveFrom ?? null,
      expiryDate: citations[0]?.expiryDate ?? null,
      limitations: [
        ...(inScope
          ? []
          : ['Operating jurisdiction not established; no Indian obligation is asserted.']),
        ...coverage.slice(0, 3),
        'Not legal advice. No model can create, change or upgrade a citation.',
      ].slice(0, 6),
    };

    checks.push({
      key: check.key,
      title: check.title,
      category: check.category,
      description: check.description,
      evidenceRequired: check.evidenceRequired,
      applicability,
      applicabilityReason,
      status: citations.length > 0 ? 'citation_available' : 'insufficient_evidence',
      citations,
      evidence,
      ...(coverage.length
        ? { note: `Regulatory evidence unavailable: ${coverage.join('; ')}.` }
        : {}),
    });
  }

  const legal = checks.filter((c) => c.status === 'citation_available' && c.citations.some((x) => x.obligationClass === 'legal_obligation'));

  return {
    jurisdiction: plan.jurisdiction === 'IN' ? 'India (IN)' : 'Not established',
    assessedByTalos: true,
    checks,
    note: [
      'This block is produced by Brandzy’s deterministic regulatory library, not by an AI model. A requirement appears here only with a verified source and provision from that library; where verification has not happened, the check says so.',
      legal.length
        ? 'Citations marked “legal obligation” are verified provisions from official sources. Industry standards and platform policies are labelled separately and are not law.'
        : 'No verified legal provision was available for the checks below, so nothing here is presented as a legal finding.',
      'It is not legal advice.',
    ].join(' '),
  };
}

/**
 * Describe where the assessment's information came from.
 *
 * Connectors are listed to make the boundary visible: they exist, they may be
 * connected, and they were still not read for this report. That is deliberate
 * — an assessment built from interview answers must not look like one built
 * from Shopify orders.
 */
export function buildSourceUsage(organizationId: string | null): SourceUsage {
  if (!organizationId) {
    return {
      manualInput: true,
      dataRetrieved: false,
      connected: [],
      note: 'This assessment used only the answers you provided. No business platform was connected, so no platform data was read.',
    };
  }

  let connectors: ReturnType<typeof connectorService.list> = [];
  try {
    connectors = connectorService.list(organizationId);
  } catch {
    // A connector table that is unavailable must not break an assessment.
    connectors = [];
  }

  const connected = connectors
    .filter((connector) => connector.health !== 'not_connected' && connector.accounts.length > 0)
    .slice(0, 12)
    .map((connector) => ({
      connectorId: connector.connectorId,
      name: connector.name,
      status:
        connector.health === 'connected'
          ? ('connected' as const)
          : connector.health === 'degraded'
            ? ('degraded' as const)
            : connector.health === 'error'
              ? ('error' as const)
              : connector.health === 'unavailable'
                ? ('unavailable' as const)
                : ('not_connected' as const),
      lastSyncAt: connector.lastSync?.finishedAt ?? connector.lastSync?.startedAt ?? null,
      recordsIngested: connector.lastSync?.recordsIngested ?? null,
      usedInThisAssessment: false as const,
    }));

  return {
    manualInput: true,
    dataRetrieved: false,
    connected,
    note: connected.length
      ? 'This assessment used only the answers you provided. Your connected sources are listed for context, but none of their records were read for this report.'
      : 'This assessment used only the answers you provided. No business platform connected to this organization returned data.',
  };
}

/**
 * Record which verified provisions a stored report relied on.
 *
 * The report itself is immutable. This ledger exists so that when evidence is
 * later superseded, withdrawn or expires, Brandzy can identify the reports that
 * relied on it and flag those citations — without rewriting history.
 */
export function recordReportCitations(
  reportId: string,
  assessmentId: string,
  organizationId: string | null,
  governance: GovernanceBlock
): number {
  const rows: Array<[string, string, string, string]> = [];
  for (const check of governance.checks) {
    for (const citation of check.citations) {
      if (!citation.sourceId || !citation.provisionId) continue;
      rows.push([check.key, citation.sourceId, citation.provisionId, citation.obligationClass]);
    }
  }
  if (rows.length === 0) return 0;

  try {
    const db = getDatabase();
    const insert = db.prepare(
      `INSERT INTO discovery_report_citations
         (id, report_id, assessment_id, organization_id, check_key, source_id, provision_id, obligation_class)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const [checkKey, sourceId, provisionId, obligationClass] of rows) {
      insert.run(
        `drc_${crypto.randomUUID()}`,
        reportId,
        assessmentId,
        organizationId,
        checkKey,
        sourceId,
        provisionId,
        obligationClass
      );
    }
    return rows.length;
  } catch {
    // Citation provenance must never prevent a report from being stored. The
    // report still carries the citation; only the impact ledger is missing.
    return 0;
  }
}
