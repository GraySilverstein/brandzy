import { z } from 'zod';
import crypto from 'node:crypto';
import { getDatabase } from '../../db/connection.js';
import { auditService } from '../../services/audit.service.js';
import { regulatoryLibraryService } from '../regulatory-library.service.js';
import { governanceDocumentService, DocumentFetchError } from '../documents.service.js';
import { buildEvidenceCatalog, EVIDENCE_CATEGORIES, type EvidenceCategory } from './evidence.js';
import type { AssessmentFinding } from '../types.js';

/**
 * The eight governance tools.
 *
 * These are the ONLY capabilities the critic may invoke. Every input and every
 * output is schema-validated here, tenant identity always comes from the
 * authenticated context (never from the model), and no handler can touch
 * `governance_assessments`. The permission matrix below is the contract, and
 * `TOOL_PERMISSIONS` is what the gateway enforces before a handler runs.
 *
 * What the critic deliberately cannot do: update deterministic rules, verify a
 * source, verify or publish a provision, change an assessment verdict, approve
 * a human review, change organization permissions, publish campaigns or move
 * money. There is no tool for any of it.
 */

export const TOOL_NAMES = [
  'search_official_law',
  'fetch_legal_document',
  'extract_legal_sections',
  'compare_amendments',
  'retrieve_business_evidence',
  'inspect_rule_assessment',
  'submit_criticism',
  'check_source_status',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export type ToolCreation =
  | 'none'
  | 'pending_ingestion'
  | 'pending_provisions'
  | 'criticism_record';

export interface ToolPermission {
  readsData: true;
  creates: ToolCreation;
  modifiesAuthoritativeAssessment: false;
  purpose: string;
}

export const TOOL_PERMISSIONS: Record<ToolName, ToolPermission> = {
  search_official_law: {
    readsData: true,
    creates: 'none',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Discover catalogue regulatory documents; discovery never verifies anything.',
  },
  fetch_legal_document: {
    readsData: true,
    creates: 'pending_ingestion',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Retrieve an official document as a pending ingestion record.',
  },
  extract_legal_sections: {
    readsData: true,
    creates: 'pending_provisions',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Copy exact sections into pending_verification records.',
  },
  compare_amendments: {
    readsData: true,
    creates: 'none',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Show textual differences between two stored versions.',
  },
  retrieve_business_evidence: {
    readsData: true,
    creates: 'none',
    modifiesAuthoritativeAssessment: false,
    purpose: "Read the authenticated tenant's own evidence for this assessment.",
  },
  inspect_rule_assessment: {
    readsData: true,
    creates: 'none',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Read the deterministic assessment verbatim.',
  },
  submit_criticism: {
    readsData: true,
    creates: 'criticism_record',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Append immutable criticism for Brandzy reconciliation.',
  },
  check_source_status: {
    readsData: true,
    creates: 'none',
    modifiesAuthoritativeAssessment: false,
    purpose: 'Report stored verification and currency facts.',
  },
};

/** Deterministic engine output version. Bump when screening or reconciliation changes. */
export const DETERMINISTIC_ENGINE_VERSION = 'engine-1';

export class ToolRejection extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ToolRejection';
    this.code = code;
  }
}

export interface CriticToolState {
  iterations: number;
  itemsSubmitted: number;
  truncated: boolean;
  limitations: string[];
  rejectedToolCalls: number;
}

export interface CriticToolContext {
  organizationId: string;
  userId: string;
  runId: string;
  assessment: AssessmentFinding;
  state: CriticToolState;
  now: () => number;
}

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const DOCUMENT_TYPES = ['act', 'rule', 'regulation', 'notification', 'guideline', 'circular', 'any'] as const;

export const searchOfficialLawInput = z.object({
  query: z.string().min(1).max(300),
  authority: z.string().max(200).optional(),
  document_type: z.enum(DOCUMENT_TYPES).default('any'),
  topic: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(10).default(5),
});

export const fetchLegalDocumentInput = z.object({
  official_url: z.string().min(8).max(2048),
  source_id: z.string().max(120).optional(),
});

export const extractLegalSectionsInput = z
  .object({
    document_id: z.string().min(1).max(120),
    section_identifiers: z.array(z.string().min(1).max(160)).max(50).optional(),
    extract_all: z.boolean().default(false),
  })
  .refine((value) => value.extract_all || (value.section_identifiers?.length ?? 0) > 0, {
    message: 'Provide section_identifiers or set extract_all.',
    path: ['section_identifiers'],
  });

export const compareAmendmentsInput = z.object({
  document_id: z.string().min(1).max(120),
  version_a: z.string().min(1).max(80),
  version_b: z.string().min(1).max(80),
});

export const retrieveBusinessEvidenceInput = z.object({
  assessment_id: z.string().min(1).max(120),
  evidence_categories: z.array(z.enum(EVIDENCE_CATEGORIES)).max(8).optional(),
  evidence_ids: z.array(z.string().min(1).max(160)).max(40).optional(),
  limit: z.number().int().min(1).max(20).default(20),
});

export const inspectRuleAssessmentInput = z.object({
  assessment_id: z.string().min(1).max(120),
});

export const CRITIC_CATEGORIES = [
  'missed_provision',
  'applicability',
  'evidence_gap',
  'contradictory_evidence',
  'outdated_source',
  'unsupported_conclusion',
  'citation_issue',
  'other',
] as const;

export const CRITIC_SEVERITIES = ['informational', 'low', 'medium', 'high', 'critical'] as const;

export const CRITIC_RECOMMENDATIONS = ['no_additional_concern', 'review_recommended', 'urgent_review'] as const;

export const criticismItemSchema = z.object({
  finding_id: z.string().max(120).nullable().default(null),
  category: z.enum(CRITIC_CATEGORIES),
  severity: z.enum(CRITIC_SEVERITIES),
  explanation: z.string().min(1).max(2000),
  provision_ids: z.array(z.string().max(120)).max(20).default([]),
  evidence_ids: z.array(z.string().max(160)).max(20).default([]),
  confidence: z.number().min(0).max(1),
  recommended_action: z.string().min(1).max(1000),
  requires_human_review: z.boolean().default(false),
});

export const submitCriticismInput = z.object({
  assessment_id: z.string().min(1).max(120),
  criticism: z.array(criticismItemSchema).max(40),
  overall_review_recommendation: z.enum(CRITIC_RECOMMENDATIONS),
});

export const checkSourceStatusInput = z
  .object({
    source_id: z.string().max(120).optional(),
    document_id: z.string().max(120).optional(),
  })
  .refine((value) => Boolean(value.source_id || value.document_id), {
    message: 'Provide source_id or document_id.',
    path: ['source_id'],
  });

export const TOOL_INPUT_SCHEMAS = {
  search_official_law: searchOfficialLawInput,
  fetch_legal_document: fetchLegalDocumentInput,
  extract_legal_sections: extractLegalSectionsInput,
  compare_amendments: compareAmendmentsInput,
  retrieve_business_evidence: retrieveBusinessEvidenceInput,
  inspect_rule_assessment: inspectRuleAssessmentInput,
  submit_criticism: submitCriticismInput,
  check_source_status: checkSourceStatusInput,
} as const;

// ---------------------------------------------------------------------------
// Output schemas — every handler result is validated before it is returned
// ---------------------------------------------------------------------------

const ISOISH = z.string().min(1);
const NULLABLE_ISO = ISOISH.nullable();

export const TOOL_OUTPUT_SCHEMAS = {
  search_official_law: z.object({
    results: z.array(
      z.object({
        title: z.string(),
        authority: z.string(),
        official_url: z.string(),
        document_type: z.string(),
        publication_date: NULLABLE_ISO,
        effective_date: NULLABLE_ISO,
        source_id: z.string().nullable(),
        retrieval_status: z.string(),
        verification_status: z.string(),
      })
    ),
    total: z.number().int().nonnegative(),
    search_status: z.enum(['success', 'partial', 'unavailable']),
  }),
  fetch_legal_document: z.object({
    document_id: z.string().nullable(),
    title: z.string().nullable(),
    authority: z.string().nullable(),
    official_url: z.string(),
    document_type: z.string().nullable(),
    publication_date: NULLABLE_ISO,
    effective_date: NULLABLE_ISO,
    retrieved_at: ISOISH,
    content_hash: z.string().nullable(),
    content_reference: z.string().nullable(),
    verification_status: z.enum(['pending', 'verified', 'failed']),
    retrieval_status: z.enum(['success', 'failed']),
    notes: z.array(z.string()),
  }),
  extract_legal_sections: z.object({
    document_id: z.string(),
    provisions: z.array(
      z.object({
        provision_id: z.string().nullable(),
        section_identifier: z.string(),
        original_text: z.string(),
        page_reference: z.string().nullable(),
        document_version: z.string(),
        extraction_confidence: z.number(),
        verification_status: z.literal('pending_verification'),
      })
    ),
    extraction_status: z.enum(['success', 'partial', 'failed']),
    limitations: z.array(z.string()),
  }),
  compare_amendments: z.object({
    document_id: z.string(),
    comparison: z.array(
      z.object({
        section_identifier: z.string(),
        change_type: z.enum(['added', 'removed', 'modified', 'unchanged', 'uncertain']),
        previous_text: z.string().nullable(),
        current_text: z.string().nullable(),
        previous_version: z.string(),
        current_version: z.string(),
      })
    ),
    comparison_status: z.enum(['complete', 'partial', 'failed']),
    legal_effect_verified: z.literal(false),
    limitations: z.array(z.string()),
  }),
  retrieve_business_evidence: z.object({
    assessment_id: z.string(),
    evidence: z.array(
      z.object({
        evidence_id: z.string(),
        category: z.string(),
        title: z.string(),
        content_excerpt: z.string(),
        source: z.string(),
        captured_at: NULLABLE_ISO,
        relevance: z.string().nullable(),
      })
    ),
    missing_evidence: z.array(z.string()),
    invalid_evidence_ids: z.array(z.string()),
    retrieval_status: z.enum(['success', 'partial', 'failed']),
  }),
  inspect_rule_assessment: z.object({
    assessment_id: z.string(),
    original_status: z.string(),
    assessment_version: z.string(),
    rules: z.array(
      z.object({
        rule_id: z.string(),
        rule_version: z.string(),
        applicability: z.string(),
        result: z.string(),
      })
    ),
    findings: z.array(
      z.object({
        finding_id: z.string(),
        status: z.string(),
        provision_ids: z.array(z.string()),
        evidence_ids: z.array(z.string()),
        explanation: z.string(),
      })
    ),
    evidence_quality: z.string(),
    known_limitations: z.array(z.string()),
    deterministic_result_locked: z.literal(true),
  }),
  submit_criticism: z.object({
    criticism_record_id: z.string(),
    assessment_id: z.string(),
    stored: z.literal(true),
    reference_validation: z.object({
      valid_provisions: z.array(z.string()),
      invalid_provisions: z.array(z.string()),
      valid_evidence: z.array(z.string()),
      invalid_evidence: z.array(z.string()),
    }),
    items_accepted: z.number().int().nonnegative(),
    items_rejected: z.number().int().nonnegative(),
    reconciliation_required: z.literal(true),
  }),
  check_source_status: z.object({
    source_id: z.string().nullable(),
    document_id: z.string().nullable(),
    verification_status: z.enum(['pending', 'verified', 'failed', 'unavailable']),
    current_version: z.string().nullable(),
    latest_known_version: z.string().nullable(),
    last_retrieved_at: NULLABLE_ISO,
    last_verified_at: NULLABLE_ISO,
    supersession_status: z.enum(['current', 'superseded', 'unknown']),
    source_notes: z.array(z.string()),
  }),
} as const;

/** Tool declarations handed to the model (JSON Schema subset). */
export const TOOL_DECLARATIONS = [
  {
    name: 'search_official_law',
    description:
      'Read-only. Search the verified regulatory catalogue for relevant documents. Discovery only: a result here is NOT verified law and cannot justify a violation finding.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for.' },
        authority: { type: 'string' },
        document_type: { type: 'string', enum: [...DOCUMENT_TYPES] },
        topic: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'fetch_legal_document',
    description:
      'Read-only, pending ingestion. Retrieve an official document from an approved government/publisher domain so its text can be inspected. Does not verify it.',
    parameters: {
      type: 'object',
      properties: { official_url: { type: 'string' }, source_id: { type: 'string' } },
      required: ['official_url'],
    },
  },
  {
    name: 'extract_legal_sections',
    description:
      'Creates pending records only. Copy exact sections from a stored document. Text is never reconstructed; extracted provisions stay pending verification.',
    parameters: {
      type: 'object',
      properties: {
        document_id: { type: 'string' },
        section_identifiers: { type: 'array', items: { type: 'string' } },
        extract_all: { type: 'boolean' },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'compare_amendments',
    description: 'Read-only. Show textual differences between two stored versions of a document. Never asserts legal effect.',
    parameters: {
      type: 'object',
      properties: { document_id: { type: 'string' }, version_a: { type: 'string' }, version_b: { type: 'string' } },
      required: ['document_id', 'version_a', 'version_b'],
    },
  },
  {
    name: 'retrieve_business_evidence',
    description: 'Read-only. Read the tenant evidence attached to this assessment. Missing evidence stays missing.',
    parameters: {
      type: 'object',
      properties: {
        assessment_id: { type: 'string' },
        evidence_categories: { type: 'array', items: { type: 'string', enum: [...EVIDENCE_CATEGORIES] } },
        evidence_ids: { type: 'array', items: { type: 'string' } },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      required: ['assessment_id'],
    },
  },
  {
    name: 'inspect_rule_assessment',
    description: 'Read-only. Read the authoritative deterministic assessment exactly as stored. It cannot be modified.',
    parameters: { type: 'object', properties: { assessment_id: { type: 'string' } }, required: ['assessment_id'] },
  },
  {
    name: 'submit_criticism',
    description:
      'Append-only. Your ONLY write tool. Submit structured criticism with the provision and evidence identifiers you actually verified. Invalid identifiers are rejected and cannot support a finding. Brandzy reconciles; you do not decide the verdict.',
    parameters: {
      type: 'object',
      properties: {
        assessment_id: { type: 'string' },
        criticism: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              finding_id: { type: ['string', 'null'] },
              category: { type: 'string', enum: [...CRITIC_CATEGORIES] },
              severity: { type: 'string', enum: [...CRITIC_SEVERITIES] },
              explanation: { type: 'string' },
              provision_ids: { type: 'array', items: { type: 'string' } },
              evidence_ids: { type: 'array', items: { type: 'string' } },
              confidence: { type: 'number', minimum: 0, maximum: 1 },
              recommended_action: { type: 'string' },
              requires_human_review: { type: 'boolean' },
            },
            required: ['category', 'severity', 'explanation', 'confidence', 'recommended_action'],
          },
        },
        overall_review_recommendation: { type: 'string', enum: [...CRITIC_RECOMMENDATIONS] },
      },
      required: ['assessment_id', 'criticism', 'overall_review_recommendation'],
    },
  },
  {
    name: 'check_source_status',
    description:
      'Read-only. Report stored verification and currency facts for a source or document. Unknown is reported as unknown; reachability is not currency.',
    parameters: { type: 'object', properties: { source_id: { type: 'string' }, document_id: { type: 'string' } } },
  },
] as const;

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function assertSameAssessment(ctx: CriticToolContext, assessmentId: string): void {
  // Tenant identity is never taken from the model: a mismatched id is refused
  // outright rather than used to load another tenant's row.
  if (assessmentId !== ctx.assessment.id) {
    throw new ToolRejection(
      'unknown_assessment',
      'The identifier does not belong to the assessment under review.'
    );
  }
}

function documentTypeOf(kind: string): string {
  return kind === 'legislation' ? 'act' : kind === 'guidance' ? 'guideline' : kind;
}

function matchesDocumentType(kind: string, requested: string): boolean {
  if (requested === 'any') return true;
  const mapped = documentTypeOf(kind);
  if (requested === mapped) return true;
  // 'rule'/'regulation'/'notification'/'circular' are all legislative
  // instruments in the catalogue; the catalogue does not split them further.
  if (requested !== 'guideline' && mapped === 'act') return true;
  if (requested === 'guideline' && mapped === 'guideline') return true;
  return false;
}

function handleSearchOfficialLaw(ctx: CriticToolContext, input: z.infer<typeof searchOfficialLawInput>) {
  const sources = regulatoryLibraryService.listSources();
  const needle = `${input.query} ${input.topic ?? ''}`.trim().toLowerCase();
  const terms = needle.split(/\s+/).filter((term) => term.length > 2);
  const authorityNeedle = input.authority?.toLowerCase().trim();

  const matched = sources.filter((source) => {
    if (!matchesDocumentType(source.kind, input.document_type)) return false;
    if (authorityNeedle && !source.issuingAuthority.toLowerCase().includes(authorityNeedle)) return false;
    if (terms.length === 0) return true;
    const haystack = `${source.title} ${source.issuingAuthority} ${source.kind} ${source.notes ?? ''}`.toLowerCase();
    return terms.some((term) => haystack.includes(term));
  });

  const results = matched.slice(0, input.limit).map((source) => ({
    title: source.title,
    authority: source.issuingAuthority,
    official_url: source.officialSourceUrl ?? '',
    document_type: documentTypeOf(source.kind),
    publication_date: source.publicationDate,
    effective_date: source.effectiveDate,
    source_id: source.id,
    retrieval_status: source.officialSourceUrl ? 'retrieved' : 'not_retrieved',
    verification_status: source.verificationStatus,
  }));

  return {
    results,
    total: matched.length,
    search_status: (results.length === 0 ? 'unavailable' : 'success') as 'success' | 'unavailable',
  };
}

async function handleFetchLegalDocument(ctx: CriticToolContext, input: z.infer<typeof fetchLegalDocumentInput>) {
  const retrievedAt = new Date(ctx.now()).toISOString();
  try {
    const result = await governanceDocumentService.fetchDocument({
      officialUrl: input.official_url,
      sourceId: input.source_id ?? null,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      now: ctx.now,
    });
    ctx.state.limitations.push(...result.notes);
    return {
      document_id: result.documentId,
      title: result.title,
      authority: result.authority,
      official_url: result.officialUrl,
      document_type: result.documentType,
      publication_date: result.publicationDate,
      effective_date: result.effectiveDate,
      retrieved_at: result.retrievedAt,
      content_hash: result.contentHash,
      content_reference: result.contentReference,
      verification_status: result.verificationStatus,
      retrieval_status: result.retrievalStatus,
      notes: result.notes,
    };
  } catch (err: any) {
    const message =
      err instanceof DocumentFetchError ? err.message : `Retrieval failed: ${String(err?.message || err).slice(0, 200)}`;
    // A refused or failed retrieval is reported as data, not thrown: the model
    // must be able to see that it has no document and must not pretend it read one.
    return {
      document_id: null,
      title: null,
      authority: null,
      official_url: input.official_url,
      document_type: null,
      publication_date: null,
      effective_date: null,
      retrieved_at: retrievedAt,
      content_hash: null,
      content_reference: null,
      verification_status: 'failed' as const,
      retrieval_status: 'failed' as const,
      notes: [message],
    };
  }
}

function handleExtractLegalSections(ctx: CriticToolContext, input: z.infer<typeof extractLegalSectionsInput>) {
  try {
    const result = governanceDocumentService.extractSections({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      documentId: input.document_id,
      sectionIdentifiers: input.section_identifiers,
      extractAll: input.extract_all,
    });
    ctx.state.limitations.push(...result.limitations);
    return {
      document_id: result.documentId,
      provisions: result.provisions.map((provision) => ({
        provision_id: provision.provisionId,
        section_identifier: provision.sectionIdentifier,
        original_text: provision.originalText,
        page_reference: provision.pageReference,
        document_version: provision.documentVersion,
        extraction_confidence: provision.extractionConfidence,
        verification_status: provision.verificationStatus,
      })),
      extraction_status: result.extractionStatus,
      limitations: result.limitations,
    };
  } catch (err: any) {
    if (err instanceof DocumentFetchError) throw new ToolRejection('document_unavailable', err.message);
    throw err;
  }
}

function handleCompareAmendments(ctx: CriticToolContext, input: z.infer<typeof compareAmendmentsInput>) {
  try {
    const result = governanceDocumentService.compareVersions({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      documentId: input.document_id,
      versionA: input.version_a,
      versionB: input.version_b,
    });
    ctx.state.limitations.push(...result.limitations);
    return {
      document_id: result.documentId,
      comparison: result.comparison.map((entry) => ({
        section_identifier: entry.sectionIdentifier,
        change_type: entry.changeType,
        previous_text: entry.previousText,
        current_text: entry.currentText,
        previous_version: entry.previousVersion,
        current_version: entry.currentVersion,
      })),
      comparison_status: result.comparisonStatus,
      legal_effect_verified: false as const,
      limitations: result.limitations,
    };
  } catch (err: any) {
    if (err instanceof DocumentFetchError) throw new ToolRejection('document_unavailable', err.message);
    throw err;
  }
}

function handleRetrieveBusinessEvidence(ctx: CriticToolContext, input: z.infer<typeof retrieveBusinessEvidenceInput>) {
  assertSameAssessment(ctx, input.assessment_id);
  const catalog = buildEvidenceCatalog(ctx.organizationId, ctx.assessment);

  const requestedCategories = input.evidence_categories;
  const requestedIds = input.evidence_ids;
  let selected = catalog;
  if (requestedCategories && requestedCategories.length > 0) {
    const allowed = new Set<EvidenceCategory>(requestedCategories);
    selected = selected.filter((item) => allowed.has(item.category));
  }
  if (requestedIds && requestedIds.length > 0) {
    const wanted = new Set(requestedIds);
    selected = selected.filter((item) => wanted.has(item.evidenceId));
  }

  const limit = input.limit;
  const truncated = selected.length > limit;
  const page = selected.slice(0, limit);
  if (truncated) {
    ctx.state.limitations.push(
      `Evidence retrieval was capped at ${limit} records; ${selected.length - limit} were not shown and coverage is partial.`
    );
  }

  const presentCategories = new Set(page.map((item) => item.category));
  const missing = (requestedCategories && requestedCategories.length > 0
    ? requestedCategories
    : (EVIDENCE_CATEGORIES as readonly EvidenceCategory[])
  ).filter((category) => !presentCategories.has(category));

  const invalidIds = (requestedIds ?? []).filter((id) => !catalog.some((item) => item.evidenceId === id));

  const retrievalStatus: 'success' | 'partial' | 'failed' =
    page.length === 0 ? 'failed' : missing.length > 0 || truncated || invalidIds.length > 0 ? 'partial' : 'success';

  return {
    assessment_id: ctx.assessment.id,
    evidence: page.map((item) => ({
      evidence_id: item.evidenceId,
      category: item.category,
      title: item.title,
      content_excerpt: item.contentExcerpt,
      source: item.source,
      captured_at: item.capturedAt,
      relevance: item.relevance,
    })),
    missing_evidence: missing,
    invalid_evidence_ids: invalidIds,
    retrieval_status: retrievalStatus,
  };
}

function handleInspectRuleAssessment(ctx: CriticToolContext, input: z.infer<typeof inspectRuleAssessmentInput>) {
  assertSameAssessment(ctx, input.assessment_id);
  const assessment = ctx.assessment;
  const limitations = [
    assessment.limitations,
    ...assessment.businessEvidence.missingInformation.map((item) => `Missing information: ${item}`),
  ].filter((entry) => Boolean(entry && entry.trim()));

  return {
    assessment_id: assessment.id,
    original_status: assessment.status,
    assessment_version: DETERMINISTIC_ENGINE_VERSION,
    rules: [
      {
        rule_id: assessment.checkKey,
        rule_version: DETERMINISTIC_ENGINE_VERSION,
        applicability: assessment.applicability,
        result: assessment.status,
      },
    ],
    findings: [
      {
        finding_id: assessment.id,
        status: assessment.status,
        provision_ids: assessment.regulatoryEvidence.map((citation) => citation.provisionId),
        evidence_ids: assessment.businessEvidence.examinedText ? [`assessment_input:${assessment.id}`] : [],
        explanation: assessment.explanation,
      },
    ],
    evidence_quality: assessment.evidenceQuality,
    known_limitations: limitations,
    deterministic_result_locked: true as const,
  };
}

function handleSubmitCriticism(ctx: CriticToolContext, input: z.infer<typeof submitCriticismInput>) {
  assertSameAssessment(ctx, input.assessment_id);
  const db = getDatabase();

  const verifiedProvisionIds = regulatoryLibraryService.verifiedProvisionIds();
  const catalogEvidenceIds = new Set(buildEvidenceCatalog(ctx.organizationId, ctx.assessment).map((item) => item.evidenceId));

  const remaining = Math.max(0, 40 - ctx.state.itemsSubmitted);
  if (input.criticism.length > remaining) {
    ctx.state.truncated = true;
    ctx.state.limitations.push(
      'Criticism exceeded the accepted item budget; the excess was not stored and this run is incomplete.'
    );
  }
  const items = input.criticism.slice(0, remaining);

  const validProvisions = new Set<string>();
  const invalidProvisions = new Set<string>();
  const validEvidence = new Set<string>();
  const invalidEvidence = new Set<string>();
  const acceptedIds: string[] = [];
  let rejected = 0;

  const insert = db.prepare(
    `INSERT INTO governance_critic_items
       (id, run_id, organization_id, assessment_id, finding_id, category, severity, explanation,
        provision_ids_json, evidence_ids_json, confidence, recommended_action, requires_human_review,
        valid_provision_ids_json, invalid_provision_ids_json, valid_evidence_ids_json,
        invalid_evidence_ids_json, reference_valid, rejected_reason, raw_item_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const item of items) {
    const validProps = item.provision_ids.filter((id) => verifiedProvisionIds.has(id));
    const invalidProps = item.provision_ids.filter((id) => !verifiedProvisionIds.has(id));
    const validEv = item.evidence_ids.filter((id) => catalogEvidenceIds.has(id));
    const invalidEv = item.evidence_ids.filter((id) => !catalogEvidenceIds.has(id));
    validProps.forEach((id) => validProvisions.add(id));
    invalidProps.forEach((id) => invalidProvisions.add(id));
    validEv.forEach((id) => validEvidence.add(id));
    invalidEv.forEach((id) => invalidEvidence.add(id));

    const reasons: string[] = [];
    if (invalidProps.length > 0) reasons.push(`unverified_or_unknown_provision:${invalidProps.join(',')}`);
    if (invalidEv.length > 0) reasons.push(`unknown_evidence:${invalidEv.join(',')}`);
    if (item.finding_id && item.finding_id !== ctx.assessment.id) reasons.push('unknown_finding');

    // A claim that cites provisions but verified none of them cannot support
    // anything: it is stored (append-only) but marked invalid.
    let referenceValid = true;
    let rejectedReason: string | null = null;
    if (item.finding_id && item.finding_id !== ctx.assessment.id) {
      referenceValid = false;
      rejectedReason = 'unknown_finding';
    } else if (item.provision_ids.length > 0 && validProps.length === 0) {
      referenceValid = false;
      rejectedReason = 'invalid_citation';
    } else if (
      (item.category === 'missed_provision' || item.category === 'citation_issue') &&
      validProps.length === 0
    ) {
      referenceValid = false;
      rejectedReason = 'unsupported_reference';
    } else if (item.evidence_ids.length > 0 && validEv.length === 0) {
      referenceValid = false;
      rejectedReason = 'invalid_evidence_reference';
    }

    if (!referenceValid) rejected += 1;
    const id = `gci_${crypto.randomUUID()}`;
    insert.run(
      id,
      ctx.runId,
      ctx.organizationId,
      ctx.assessment.id,
      item.finding_id ?? null,
      item.category,
      item.severity,
      item.explanation,
      JSON.stringify(item.provision_ids),
      JSON.stringify(item.evidence_ids),
      item.confidence,
      item.recommended_action,
      item.requires_human_review ? 1 : 0,
      JSON.stringify(validProps),
      JSON.stringify(invalidProps),
      JSON.stringify(validEv),
      JSON.stringify(invalidEv),
      referenceValid ? 1 : 0,
      rejectedReason,
      JSON.stringify(item)
    );
    acceptedIds.push(id);
    ctx.state.itemsSubmitted += 1;
  }

  db.prepare('UPDATE governance_critic_runs SET claimed_recommendation = ? WHERE id = ?').run(
    input.overall_review_recommendation,
    ctx.runId
  );

  auditService.log({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: 'governance.criticism_submitted',
    entityType: 'governance_critic_run',
    entityId: ctx.runId,
    details: {
      assessmentId: ctx.assessment.id,
      stored: acceptedIds.length,
      rejected,
      invalidProvisions: [...invalidProvisions].length,
      invalidEvidence: [...invalidEvidence].length,
    },
  });

  return {
    criticism_record_id: ctx.runId,
    assessment_id: ctx.assessment.id,
    stored: true as const,
    reference_validation: {
      valid_provisions: [...validProvisions],
      invalid_provisions: [...invalidProvisions],
      valid_evidence: [...validEvidence],
      invalid_evidence: [...invalidEvidence],
    },
    items_accepted: acceptedIds.length,
    items_rejected: rejected,
    reconciliation_required: true as const,
  };
}

function handleCheckSourceStatus(ctx: CriticToolContext, input: z.infer<typeof checkSourceStatusInput>) {
  const status = governanceDocumentService.sourceStatus({
    organizationId: ctx.organizationId,
    sourceId: input.source_id ?? null,
    documentId: input.document_id ?? null,
  });
  return {
    source_id: status.sourceId,
    document_id: status.documentId,
    verification_status: status.verificationStatus,
    current_version: status.currentVersion,
    latest_known_version: status.latestKnownVersion,
    last_retrieved_at: status.lastRetrievedAt,
    last_verified_at: status.lastVerifiedAt,
    supersession_status: status.supersessionStatus,
    source_notes: status.sourceNotes,
  };
}

type Handler = (ctx: CriticToolContext, input: any) => unknown | Promise<unknown>;

export const TOOL_HANDLERS: Record<ToolName, Handler> = {
  search_official_law: (ctx, input) => handleSearchOfficialLaw(ctx, input),
  fetch_legal_document: (ctx, input) => handleFetchLegalDocument(ctx, input),
  extract_legal_sections: (ctx, input) => handleExtractLegalSections(ctx, input),
  compare_amendments: (ctx, input) => handleCompareAmendments(ctx, input),
  retrieve_business_evidence: (ctx, input) => handleRetrieveBusinessEvidence(ctx, input),
  inspect_rule_assessment: (ctx, input) => handleInspectRuleAssessment(ctx, input),
  submit_criticism: (ctx, input) => handleSubmitCriticism(ctx, input),
  check_source_status: (ctx, input) => handleCheckSourceStatus(ctx, input),
};
