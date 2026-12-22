import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import type {
  CitationImpact,
  GovernanceCheck,
  GovernanceEvidenceEvent,
  GovernanceSnapshot,
  ProvisionStatus,
  RegulatoryProvision,
  RegulatorySource,
  SourceKind,
  VerificationStatus,
  VersionStatus,
} from './types.js';

/**
 * Regulatory library and evidence operations.
 *
 * Two separate responsibilities live here on purpose, over one schema:
 *
 *  1. *Reading* — which stored provisions may be cited right now. This is
 *     deliberately strict: a provision is citable only when an operator is
 *     recorded as having verified it AND its parent source is verified,
 *     current, in force and in date. Missing evidence is a first-class result,
 *     never a reason to substitute a plausible-sounding finding.
 *
 *  2. *Operating* — the lifecycle an operator follows to create, verify,
 *     reject, supersede, withdraw and expire sources and provisions. Every
 *     transition writes an append-only event and a snapshot of the prior row.
 *     Nothing here can be reached by a tenant role; the HTTP surface is
 *     `/api/platform/governance`, gated by an explicit platform permission.
 *
 * There is no code path in which a model changes a verification status.
 */

/**
 * Domains that count as primary/official for each publisher. A secondary
 * aggregator can still be recorded as a note, but it cannot be the citation
 * behind a finding.
 */
const OFFICIAL_DOMAINS: Record<string, string[]> = {
  'Parliament of India': ['indiacode.nic.in', 'egazette.gov.in', 'egazette.nic.in', 'prsindia.org'],
  'Parliament of India / MeitY': ['indiacode.nic.in', 'egazette.gov.in', 'egazette.nic.in', 'meity.gov.in'],
  'Department of Consumer Affairs': ['consumeraffairs.nic.in', 'egazette.gov.in', 'egazette.nic.in'],
  'Central Consumer Protection Authority': ['ccpa.gov.in', 'consumeraffairs.nic.in', 'egazette.gov.in'],
  'Department of Legal Metrology': ['consumeraffairs.nic.in', 'legalmetrology.gov.in', 'egazette.gov.in'],
  'Telecom Regulatory Authority of India': ['trai.gov.in'],
  // Industry self-regulation and platform policy are published by the body
  // itself; they are never treated as government legislation.
  'Advertising Standards Council of India': ['ascionline.in', 'ascionline.org'],
  Meta: ['facebook.com', 'meta.com', 'transparency.meta.com'],
  Google: ['google.com', 'support.google.com', 'ads.google.com'],
};

function normaliseHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Every domain any publisher in the catalogue is authoritative for. */
export const OFFICIAL_PUBLISHER_DOMAINS: readonly string[] = Array.from(
  new Set(Object.values(OFFICIAL_DOMAINS).flat())
);

/** True when `hostname` is (a subdomain of) an official publisher domain. */
export function isOfficialHost(hostname: string): boolean {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '');
  if (!host) return false;
  return OFFICIAL_PUBLISHER_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** True when the URL sits on a domain the publisher is actually authoritative for. */
export function isOfficialPublisherUrl(issuingAuthority: string, url: string): boolean {
  const host = normaliseHost(url);
  if (!host) return false;
  const allowed = OFFICIAL_DOMAINS[issuingAuthority];
  if (!allowed) return false;
  return allowed.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function parseDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function isInForce(effectiveDate: string | null, now = new Date()): boolean {
  if (!effectiveDate) return true;
  const parsed = parseDate(effectiveDate);
  if (parsed === null) return false;
  return parsed <= now.getTime();
}

function isPastExpiry(expiryDate: string | null, now = new Date()): boolean {
  if (!expiryDate) return true;
  const parsed = parseDate(expiryDate);
  if (parsed === null) return true; // An unreadable date is not a licence to cite.
  return parsed > now.getTime();
}

function parseCategories(raw: unknown): string[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string').slice(0, 20);
  } catch {
    return [];
  }
}

function mapSource(row: any): RegulatorySource {
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    title: row.title,
    issuingAuthority: row.issuing_authority,
    kind: row.kind as SourceKind,
    officialSourceUrl: row.official_source_url ?? null,
    documentIdentifier: row.document_identifier ?? null,
    publicationDate: row.publication_date ?? null,
    effectiveDate: row.effective_date ?? null,
    amendmentDate: row.amendment_date ?? null,
    versionLabel: row.version_label ?? null,
    versionStatus: row.version_status as VersionStatus,
    retrievalDate: row.retrieval_date ?? null,
    verificationStatus: row.verification_status as VerificationStatus,
    notes: row.notes ?? null,
    applicableCategories: parseCategories(row.applicable_categories_json),
    expiryDate: row.expiry_date ?? null,
    lastVerifiedAt: row.last_verified_at ?? null,
    verifiedBy: row.verified_by ?? null,
    verificationRationale: row.verification_rationale ?? null,
    originalReference: row.original_reference ?? null,
    revision: Number(row.revision ?? 1),
  };
}

function mapProvision(row: any): RegulatoryProvision {
  return {
    id: row.id,
    sourceId: row.source_id,
    sectionRef: row.section_ref,
    clauseRef: row.clause_ref ?? null,
    excerpt: row.excerpt ?? null,
    isDirectQuotation: Boolean(row.is_direct_quotation),
    interpretation: row.interpretation ?? null,
    pageRef: row.page_ref ?? null,
    verificationStatus: row.verification_status as VerificationStatus,
    retrievedAt: row.retrieved_at ?? null,
    provisionTitle: row.provision_title ?? null,
    jurisdiction: row.jurisdiction ?? null,
    applicabilityConditions: row.applicability_conditions ?? null,
    effectiveDate: row.effective_date ?? null,
    expiryDate: row.expiry_date ?? null,
    officialLocation: row.official_location ?? null,
    applicableCategories: parseCategories(row.applicable_categories_json),
    verifiedBy: row.verified_by ?? null,
    verifiedAt: row.verified_at ?? null,
    verificationRationale: row.verification_rationale ?? null,
    revision: Number(row.revision ?? 1),
  };
}

function mapEvent(row: any): GovernanceEvidenceEvent {
  let details: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.details_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) details = parsed;
  } catch {
    details = {};
  }
  return {
    id: row.id,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    sourceId: row.source_id ?? null,
    action: row.action,
    actorUserId: row.actor_user_id ?? null,
    actorPermission: row.actor_permission ?? null,
    fromStatus: row.from_status ?? null,
    toStatus: row.to_status ?? null,
    reason: row.reason ?? null,
    details,
    createdAt: row.created_at,
  };
}

function mapSnapshot(row: any): GovernanceSnapshot {
  let snapshot: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.snapshot_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) snapshot = parsed;
  } catch {
    snapshot = {};
  }
  return {
    id: row.id,
    subjectId: row.subject_id ?? row.source_id ?? row.provision_id,
    revision: Number(row.revision ?? 1),
    actorUserId: row.actor_user_id ?? null,
    reason: row.reason ?? null,
    createdAt: row.created_at,
    snapshot,
  };
}

function operationalError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

export interface VerifySourceInput {
  officialSourceUrl: string;
  documentIdentifier?: string | null;
  publicationDate?: string | null;
  effectiveDate?: string | null;
  amendmentDate?: string | null;
  expiryDate?: string | null;
  versionLabel?: string | null;
  versionStatus?: VersionStatus;
  retrievalDate?: string | null;
  contentHash?: string | null;
  notes?: string | null;
  originalReference?: string | null;
  applicableCategories?: string[];
  /** Why this material is authoritative. Required; never generated by AI. */
  verificationRationale: string;
  userId: string;
  userPermission?: string;
  /** Retained for callers that still pass tenant context; not used for scoping. */
  organizationId?: string;
}

export interface RegisterProvisionInput {
  sourceId: string;
  sectionRef: string;
  clauseRef?: string | null;
  excerpt?: string | null;
  isDirectQuotation?: boolean;
  interpretation?: string | null;
  pageRef?: string | null;
  provisionTitle?: string | null;
  jurisdiction?: string | null;
  applicabilityConditions?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  officialLocation?: string | null;
  applicableCategories?: string[];
  userId: string;
  userPermission?: string;
  organizationId?: string;
}

export interface CreateSourceInput {
  title: string;
  issuingAuthority: string;
  kind: SourceKind;
  jurisdiction?: string;
  officialSourceUrl?: string | null;
  documentIdentifier?: string | null;
  publicationDate?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  versionLabel?: string | null;
  originalReference?: string | null;
  applicableCategories?: string[];
  notes?: string | null;
  userId: string;
  userPermission?: string;
}

export interface UpdateSourceInput {
  title?: string;
  issuingAuthority?: string;
  kind?: SourceKind;
  jurisdiction?: string;
  officialSourceUrl?: string | null;
  documentIdentifier?: string | null;
  publicationDate?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  versionLabel?: string | null;
  originalReference?: string | null;
  applicableCategories?: string[];
  notes?: string | null;
  userId: string;
  userPermission?: string;
}

const SOURCE_UPDATABLE: Record<string, string> = {
  title: 'title',
  issuingAuthority: 'issuing_authority',
  kind: 'kind',
  jurisdiction: 'jurisdiction',
  officialSourceUrl: 'official_source_url',
  documentIdentifier: 'document_identifier',
  publicationDate: 'publication_date',
  effectiveDate: 'effective_date',
  expiryDate: 'expiry_date',
  versionLabel: 'version_label',
  originalReference: 'original_reference',
  notes: 'notes',
};

export class RegulatoryLibraryService {
  listSources(): RegulatorySource[] {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM governance_sources ORDER BY jurisdiction ASC, issuing_authority ASC, title ASC')
      .all() as any[];
    return rows.map(mapSource);
  }

  getSource(id: string): RegulatorySource | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM governance_sources WHERE id = ?').get(id) as any;
    return row ? mapSource(row) : null;
  }

  getProvision(id: string): RegulatoryProvision | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM governance_provisions WHERE id = ?').get(id) as any;
    return row ? mapProvision(row) : null;
  }

  listProvisions(sourceId: string): RegulatoryProvision[] {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM governance_provisions WHERE source_id = ? ORDER BY section_ref ASC, clause_ref ASC')
      .all(sourceId) as any[];
    return rows.map(mapProvision);
  }

  listChecks(includeInactive = false): GovernanceCheck[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT * FROM governance_checks ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY category ASC, key ASC`
      )
      .all() as any[];
    return rows.map((row) => ({
      key: row.key,
      title: row.title,
      category: row.category,
      description: row.description,
      appliesWhen: JSON.parse(row.applies_when_json || '{}'),
      evidenceRequired: row.evidence_required,
      isActive: Boolean(row.is_active),
    }));
  }

  // -------------------------------------------------------------------------
  // Operator lifecycle: sources
  // -------------------------------------------------------------------------

  createSource(input: CreateSourceInput): RegulatorySource {
    const db = getDatabase();
    const title = input.title?.trim();
    const authority = input.issuingAuthority?.trim();
    if (!title || title.length < 4) throw operationalError(422, 'A source title is required.');
    if (!authority) throw operationalError(422, 'The issuing authority is required.');

    const id = `gsrc_${crypto.randomUUID()}`;
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO governance_sources
           (id, jurisdiction, title, issuing_authority, kind, official_source_url, document_identifier,
            publication_date, effective_date, expiry_date, version_label, version_status, retrieval_date,
            verification_status, notes, applicable_categories_json, original_reference, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'current', NULL, 'draft', ?, ?, ?, 1)`
      ).run(
        id,
        (input.jurisdiction || 'IN').trim().toUpperCase().slice(0, 8),
        title,
        authority,
        input.kind,
        input.officialSourceUrl?.trim() || null,
        input.documentIdentifier?.trim() || null,
        input.publicationDate?.trim() || null,
        input.effectiveDate?.trim() || null,
        input.expiryDate?.trim() || null,
        input.versionLabel?.trim() || null,
        input.notes?.trim() || null,
        JSON.stringify((input.applicableCategories ?? []).slice(0, 20)),
        input.originalReference?.trim() || null
      );
      this.recordEvent({
        subjectType: 'source',
        subjectId: id,
        sourceId: id,
        action: 'source.created',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: null,
        toStatus: 'draft',
        reason: null,
        details: { title, issuingAuthority: authority, kind: input.kind },
      });
    });

    return this.getSource(id)!;
  }

  /**
   * Edit metadata. Editing an already-verified source invalidates the
   * verification: the material changed, so a human must review it again. The
   * prior row is snapshotted first and the change is recorded.
   */
  updateSource(id: string, input: UpdateSourceInput): RegulatorySource {
    const db = getDatabase();
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    if (existing.verificationStatus === 'withdrawn') {
      throw operationalError(409, 'A withdrawn source cannot be edited. Register a new source instead.');
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    let changed = false;
    for (const [key, column] of Object.entries(SOURCE_UPDATABLE)) {
      const value = (input as any)[key];
      if (value === undefined) continue;
      const normalised = typeof value === 'string' ? value.trim() || null : value;
      if (column === 'kind' && !['legislation', 'guidance', 'industry_standard', 'platform_policy'].includes(String(normalised))) {
        throw operationalError(422, 'Invalid source type.');
      }
      sets.push(`${column} = ?`);
      values.push(normalised);
      changed = true;
    }
    if (input.applicableCategories !== undefined) {
      sets.push('applicable_categories_json = ?');
      values.push(JSON.stringify(input.applicableCategories.slice(0, 20)));
      changed = true;
    }
    if (!changed) return existing;

    const wasVerified = existing.verificationStatus === 'verified';
    this.snapshotSource(existing, input.userId, 'source.updated');

    runTransaction(db, () => {
      db.prepare(
        `UPDATE governance_sources SET ${sets.join(', ')}, revision = revision + 1${
          wasVerified
            ? ", verification_status = 'pending_verification', last_verified_at = NULL, verified_by = NULL, verification_rationale = NULL"
            : ''
        } WHERE id = ?`
      ).run(...(values as any[]), id);

      this.recordEvent({
        subjectType: 'source',
        subjectId: id,
        sourceId: id,
        action: wasVerified ? 'source.updated_requires_reverification' : 'source.updated',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus: wasVerified ? 'pending_verification' : existing.verificationStatus,
        reason: wasVerified
          ? 'Authoritative material changed after verification; re-verification is required.'
          : null,
        details: { fields: Object.keys(input).filter((k) => (input as any)[k] !== undefined) },
      });
    });

    if (wasVerified) {
      this.flagCitations(id, 'Source metadata changed after verification; citations require re-verification.');
    }
    return this.getSource(id)!;
  }

  submitForVerification(id: string, input: { userId: string; userPermission?: string; reason?: string }): RegulatorySource {
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    if (existing.verificationStatus === 'verified') return existing;
    if (existing.verificationStatus === 'withdrawn') {
      throw operationalError(409, 'A withdrawn source cannot be re-submitted.');
    }
    this.transitionSource(existing, 'pending_verification', 'source.submitted', input.userId, input.userPermission, input.reason);
    return this.getSource(id)!;
  }

  /**
   * Record operator verification. This is the only method that can produce a
   * citable source. It requires:
   *   - an official publisher URL for the issuing authority,
   *   - a retrieval date,
   *   - an operator identity,
   *   - a written rationale confirming the material was reviewed.
   * A reachable URL is not evidence of accuracy, so reachability is not tested.
   */
  verifySource(id: string, input: VerifySourceInput): RegulatorySource {
    const db = getDatabase();
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    if (!input.userId) throw operationalError(403, 'Platform operator identity is required.');
    if (existing.verificationStatus === 'withdrawn') {
      throw operationalError(409, 'A withdrawn source cannot be verified.');
    }
    if (!isOfficialPublisherUrl(existing.issuingAuthority, input.officialSourceUrl)) {
      throw operationalError(
        422,
        `Source URL must be on an official ${existing.issuingAuthority} domain; secondary summaries cannot be cited as legal evidence.`
      );
    }
    const rationale = input.verificationRationale?.trim() ?? '';
    if (rationale.length < 20) {
      throw operationalError(
        422,
        'A verification rationale of at least 20 characters is required: state what was reviewed and where.'
      );
    }
    const retrievalDate = input.retrievalDate?.trim() || new Date().toISOString();
    if (parseDate(retrievalDate) === null) {
      throw operationalError(422, 'retrievalDate must be a valid date.');
    }
    const effectiveDate = input.effectiveDate?.trim() || existing.effectiveDate;
    if (effectiveDate && parseDate(effectiveDate) === null) {
      throw operationalError(422, 'effectiveDate must be a valid date.');
    }
    const expiryDate = input.expiryDate?.trim() || existing.expiryDate;
    if (expiryDate && parseDate(expiryDate) === null) {
      throw operationalError(422, 'expiryDate must be a valid date.');
    }

    this.snapshotSource(existing, input.userId, 'source.verified');

    runTransaction(db, () => {
      db.prepare(
        `UPDATE governance_sources SET
           official_source_url = ?,
           document_identifier = COALESCE(?, document_identifier),
           publication_date = COALESCE(?, publication_date),
           effective_date = COALESCE(?, effective_date),
           amendment_date = COALESCE(?, amendment_date),
           expiry_date = COALESCE(?, expiry_date),
           version_label = COALESCE(?, version_label),
           version_status = COALESCE(?, version_status),
           retrieval_date = ?,
           verification_status = 'verified',
           content_hash = COALESCE(?, content_hash),
           notes = COALESCE(?, notes),
           original_reference = COALESCE(?, original_reference),
           applicable_categories_json = COALESCE(?, applicable_categories_json),
           verified_by = ?,
           last_verified_at = datetime('now'),
           verification_rationale = ?,
           revision = revision + 1
         WHERE id = ?`
      ).run(
        input.officialSourceUrl,
        input.documentIdentifier ?? null,
        input.publicationDate ?? null,
        effectiveDate ?? null,
        input.amendmentDate ?? null,
        expiryDate ?? null,
        input.versionLabel ?? null,
        input.versionStatus ?? null,
        retrievalDate,
        input.contentHash ?? null,
        input.notes ?? null,
        input.originalReference ?? null,
        input.applicableCategories !== undefined
          ? JSON.stringify(input.applicableCategories.slice(0, 20))
          : null,
        input.userId,
        rationale,
        id
      );

      this.recordEvent({
        subjectType: 'source',
        subjectId: id,
        sourceId: id,
        action: 'source.verified',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus: 'verified',
        reason: rationale,
        details: {
          officialSourceUrl: input.officialSourceUrl,
          retrievalDate,
          versionLabel: input.versionLabel ?? existing.versionLabel,
          versionStatus: input.versionStatus ?? existing.versionStatus,
        },
      });
    });

    return this.getSource(id)!;
  }

  rejectSource(id: string, input: { userId: string; userPermission?: string; reason: string }): RegulatorySource {
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10) throw operationalError(422, 'A rejection reason is required.');
    this.transitionSource(existing, 'rejected', 'source.rejected', input.userId, input.userPermission, reason);
    this.flagCitations(id, `Source rejected: ${reason}`.slice(0, 300));
    return this.getSource(id)!;
  }

  expireSource(id: string, input: { userId: string; userPermission?: string; reason?: string }): RegulatorySource {
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    this.transitionSource(existing, 'expired', 'source.expired', input.userId, input.userPermission, input.reason);
    this.flagCitations(id, 'Source expired; citations are historical and no longer current authority.');
    return this.getSource(id)!;
  }

  withdrawSource(id: string, input: { userId: string; userPermission?: string; reason: string }): RegulatorySource {
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10) throw operationalError(422, 'A withdrawal reason is required.');
    this.transitionSource(existing, 'withdrawn', 'source.withdrawn', input.userId, input.userPermission, reason);
    this.flagCitations(id, `Source withdrawn: ${reason}`.slice(0, 300));
    return this.getSource(id)!;
  }

  /** Mark a source superseded. A superseded source is never current authority. */
  supersedeSource(id: string, input: { userId: string; userPermission?: string; reason: string }): RegulatorySource {
    const existing = this.getSource(id);
    if (!existing) throw operationalError(404, 'Regulatory source not found');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10) throw operationalError(422, 'A supersession reason is required.');
    this.snapshotSource(existing, input.userId, 'source.superseded');
    runTransaction(getDatabase(), () => {
      getDatabase()
        .prepare(
          `UPDATE governance_sources
             SET verification_status = 'superseded', version_status = 'superseded', revision = revision + 1
           WHERE id = ?`
        )
        .run(id);
      this.recordEvent({
        subjectType: 'source',
        subjectId: id,
        sourceId: id,
        action: 'source.superseded',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus: 'superseded',
        reason,
        details: {},
      });
    });
    this.flagCitations(id, `Source superseded: ${reason}`.slice(0, 300));
    return this.getSource(id)!;
  }

  // -------------------------------------------------------------------------
  // Operator lifecycle: provisions
  // -------------------------------------------------------------------------

  /**
   * Store a provision captured from an official document. Registration never
   * implies verification: the row starts at `pending_verification` and stays
   * uncitable until an operator verifies it separately. A direct quotation
   * requires the verbatim text and a page/section reference; Brandzy never
   * paraphrases and then presents the paraphrase as a quotation.
   */
  registerProvision(input: RegisterProvisionInput): RegulatoryProvision {
    const db = getDatabase();
    const source = this.getSource(input.sourceId);
    if (!source) throw operationalError(404, 'Regulatory source not found');
    if (source.verificationStatus !== 'verified' || !source.officialSourceUrl || !source.retrievalDate) {
      throw operationalError(
        422,
        'Provision cannot be stored against an unverified source. Verify the official document first.'
      );
    }

    const sectionRef = input.sectionRef?.trim();
    if (!sectionRef) throw operationalError(400, 'sectionRef is required so findings stay traceable.');

    const quoted = Boolean(input.isDirectQuotation);
    const excerpt = input.excerpt?.trim() ? input.excerpt.trim() : null;
    if (quoted && !excerpt) {
      throw operationalError(422, 'A direct quotation requires the verbatim excerpt text.');
    }
    if (quoted && !input.pageRef?.trim()) {
      throw operationalError(422, 'A direct quotation requires a page or section reference.');
    }
    for (const [label, value] of [
      ['effectiveDate', input.effectiveDate],
      ['expiryDate', input.expiryDate],
    ] as const) {
      if (value && parseDate(value) === null) throw operationalError(422, `${label} must be a valid date.`);
    }

    const clauseRef = input.clauseRef?.trim() || null;
    const existingRow = db
      .prepare('SELECT * FROM governance_provisions WHERE source_id = ? AND section_ref = ? AND clause_ref IS ?')
      .get(input.sourceId, sectionRef, clauseRef) as any;

    let id = '';
    runTransaction(db, () => {
      if (existingRow) {
        id = existingRow.id;
        this.snapshotProvision(mapProvision(existingRow), input.userId, 'provision.updated');
        db.prepare(
          `UPDATE governance_provisions SET
             excerpt = ?, is_direct_quotation = ?, interpretation = ?, page_ref = ?,
             provision_title = ?, jurisdiction = ?, applicability_conditions = ?, effective_date = ?,
             expiry_date = ?, official_location = ?, applicable_categories_json = ?,
             verification_status = 'pending_verification', verified_by = NULL, verified_at = NULL,
             verification_rationale = NULL, revision = revision + 1
           WHERE id = ?`
        ).run(
          excerpt,
          quoted ? 1 : 0,
          input.interpretation?.trim() || null,
          input.pageRef?.trim() || null,
          input.provisionTitle?.trim() || null,
          input.jurisdiction?.trim() || null,
          input.applicabilityConditions?.trim() || null,
          input.effectiveDate?.trim() || null,
          input.expiryDate?.trim() || null,
          input.officialLocation?.trim() || null,
          JSON.stringify((input.applicableCategories ?? []).slice(0, 20)),
          id
        );
      } else {
        id = `gpr_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO governance_provisions
             (id, source_id, section_ref, clause_ref, excerpt, is_direct_quotation, interpretation, page_ref,
              verification_status, retrieved_at, provision_title, jurisdiction, applicability_conditions,
              effective_date, expiry_date, official_location, applicable_categories_json, revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_verification', ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        ).run(
          id,
          input.sourceId,
          sectionRef,
          clauseRef,
          excerpt,
          quoted ? 1 : 0,
          input.interpretation?.trim() || null,
          input.pageRef?.trim() || null,
          source.retrievalDate,
          input.provisionTitle?.trim() || null,
          input.jurisdiction?.trim() || null,
          input.applicabilityConditions?.trim() || null,
          input.effectiveDate?.trim() || null,
          input.expiryDate?.trim() || null,
          input.officialLocation?.trim() || null,
          JSON.stringify((input.applicableCategories ?? []).slice(0, 20))
        );
      }

      this.recordEvent({
        subjectType: 'provision',
        subjectId: id,
        sourceId: input.sourceId,
        action: existingRow ? 'provision.updated' : 'provision.registered',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: existingRow ? existingRow.verification_status : null,
        toStatus: 'pending_verification',
        reason: null,
        details: { sectionRef, clauseRef, isDirectQuotation: quoted },
      });
    });

    if (existingRow) {
      this.flagCitations(
        input.sourceId,
        `Provision ${sectionRef} changed after verification; citations require re-verification.`,
        id
      );
    }
    return this.getProvision(id)!;
  }

  /**
   * Verify one provision. The parent source must still be verified; a verified
   * source does not make its statements verified.
   */
  verifyProvision(
    id: string,
    input: { userId: string; userPermission?: string; rationale: string }
  ): RegulatoryProvision {
    const db = getDatabase();
    const existing = this.getProvision(id);
    if (!existing) throw operationalError(404, 'Regulatory provision not found');
    const source = this.getSource(existing.sourceId);
    if (!source) throw operationalError(404, 'Parent regulatory source not found');
    if (source.verificationStatus !== 'verified' || !source.officialSourceUrl) {
      throw operationalError(422, 'The parent source must be verified before its provisions can be verified.');
    }
    if (existing.verificationStatus === 'withdrawn' || existing.verificationStatus === 'superseded') {
      throw operationalError(409, 'A withdrawn or superseded provision cannot be re-verified.');
    }
    const rationale = input.rationale?.trim() ?? '';
    if (rationale.length < 20) {
      throw operationalError(
        422,
        'A verification rationale of at least 20 characters is required for the provision.'
      );
    }

    this.snapshotProvision(existing, input.userId, 'provision.verified');

    runTransaction(db, () => {
      db.prepare(
        `UPDATE governance_provisions
           SET verification_status = 'verified', verified_by = ?, verified_at = datetime('now'),
               verification_rationale = ?, revision = revision + 1
         WHERE id = ?`
      ).run(input.userId, rationale, id);

      this.recordEvent({
        subjectType: 'provision',
        subjectId: id,
        sourceId: existing.sourceId,
        action: 'provision.verified',
        actorUserId: input.userId,
        actorPermission: input.userPermission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus: 'verified',
        reason: rationale,
        details: { sectionRef: existing.sectionRef, clauseRef: existing.clauseRef },
      });
    });

    return this.getProvision(id)!;
  }

  rejectProvision(
    id: string,
    input: { userId: string; userPermission?: string; reason: string }
  ): RegulatoryProvision {
    const existing = this.getProvision(id);
    if (!existing) throw operationalError(404, 'Regulatory provision not found');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10) throw operationalError(422, 'A rejection reason is required.');
    this.transitionProvision(existing, 'rejected', 'provision.rejected', input.userId, input.userPermission, reason);
    this.flagCitations(existing.sourceId, `Provision rejected: ${reason}`.slice(0, 300), id);
    return this.getProvision(id)!;
  }

  expireProvision(
    id: string,
    input: { userId: string; userPermission?: string; reason?: string }
  ): RegulatoryProvision {
    const existing = this.getProvision(id);
    if (!existing) throw operationalError(404, 'Regulatory provision not found');
    this.transitionProvision(existing, 'expired', 'provision.expired', input.userId, input.userPermission, input.reason);
    this.flagCitations(existing.sourceId, 'Provision expired.', id);
    return this.getProvision(id)!;
  }

  withdrawProvision(
    id: string,
    input: { userId: string; userPermission?: string; reason: string }
  ): RegulatoryProvision {
    const existing = this.getProvision(id);
    if (!existing) throw operationalError(404, 'Regulatory provision not found');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10) throw operationalError(422, 'A withdrawal reason is required.');
    this.transitionProvision(existing, 'withdrawn', 'provision.withdrawn', input.userId, input.userPermission, reason);
    this.flagCitations(existing.sourceId, `Provision withdrawn: ${reason}`.slice(0, 300), id);
    return this.getProvision(id)!;
  }

  // -------------------------------------------------------------------------
  // Citation eligibility (read side)
  // -------------------------------------------------------------------------

  /**
   * Provisions a check may legitimately cite right now: operator-verified
   * provision on an operator-verified, current, in-force, unexpired source.
   * Superseded, withdrawn, rejected, expired and not-yet-in-force material is
   * excluded and the caller is told why.
   */
  citableProvisionsForCheck(checkKey: string): {
    provisions: Array<{ source: RegulatorySource; provision: RegulatoryProvision }>;
    excluded: Array<{ sourceId: string; provisionId?: string; reason: string }>;
  } {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT
           p.id AS p_id, p.source_id AS p_source_id, p.section_ref AS p_section_ref,
           p.clause_ref AS p_clause_ref, p.excerpt AS p_excerpt,
           p.is_direct_quotation AS p_is_direct_quotation, p.interpretation AS p_interpretation,
           p.page_ref AS p_page_ref, p.verification_status AS p_verification_status,
           p.retrieved_at AS p_retrieved_at, p.provision_title AS p_provision_title,
           p.jurisdiction AS p_jurisdiction, p.applicability_conditions AS p_applicability_conditions,
           p.effective_date AS p_effective_date, p.expiry_date AS p_expiry_date,
           p.official_location AS p_official_location,
           p.applicable_categories_json AS p_applicable_categories_json,
           p.verified_by AS p_verified_by, p.verified_at AS p_verified_at,
           p.verification_rationale AS p_verification_rationale, p.revision AS p_revision,
           s.*
         FROM governance_check_sources cs
         JOIN governance_sources s ON s.id = cs.source_id
         JOIN governance_provisions p ON p.source_id = s.id
        WHERE cs.check_key = ?`
      )
      .all(checkKey) as any[];

    const provisions: Array<{ source: RegulatorySource; provision: RegulatoryProvision }> = [];
    const excluded: Array<{ sourceId: string; provisionId?: string; reason: string }> = [];

    for (const row of rows) {
      const source = mapSource(row);
      const provision = mapProvision({
        id: row.p_id,
        source_id: row.p_source_id,
        section_ref: row.p_section_ref,
        clause_ref: row.p_clause_ref,
        excerpt: row.p_excerpt,
        is_direct_quotation: row.p_is_direct_quotation,
        interpretation: row.p_interpretation,
        page_ref: row.p_page_ref,
        verification_status: row.p_verification_status,
        retrieved_at: row.p_retrieved_at,
        provision_title: row.p_provision_title,
        jurisdiction: row.p_jurisdiction,
        applicability_conditions: row.p_applicability_conditions,
        effective_date: row.p_effective_date,
        expiry_date: row.p_expiry_date,
        official_location: row.p_official_location,
        applicable_categories_json: row.p_applicable_categories_json,
        verified_by: row.p_verified_by,
        verified_at: row.p_verified_at,
        verification_rationale: row.p_verification_rationale,
        revision: row.p_revision,
      });

      const sourceCheck = sourceEligibility(source);
      if (!sourceCheck.ok) {
        excluded.push({ sourceId: source.id, provisionId: provision.id, reason: sourceCheck.reason ?? 'unavailable' });
        continue;
      }
      const provisionCheck = provisionEligibility(provision);
      if (!provisionCheck.ok) {
        excluded.push({ sourceId: source.id, provisionId: provision.id, reason: provisionCheck.reason ?? 'unavailable' });
        continue;
      }
      provisions.push({ source, provision });
    }

    return { provisions, excluded };
  }

  /**
   * Every provision a finding could legitimately rely on right now. Used to
   * validate references from outside an assessment's own check without letting
   * an unverified or superseded citation pass.
   */
  verifiedProvisionIds(): Set<string> {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT p.*, s.verification_status AS s_verification_status,
                s.official_source_url AS s_official_source_url,
                s.version_status AS s_version_status,
                s.effective_date AS s_effective_date,
                s.expiry_date AS s_expiry_date,
                s.verified_by AS s_verified_by,
                s.last_verified_at AS s_last_verified_at
           FROM governance_provisions p
           JOIN governance_sources s ON s.id = p.source_id`
      )
      .all() as any[];

    const ids = new Set<string>();
    for (const row of rows) {
      const provision = mapProvision(row);
      const source = {
        verificationStatus: row.s_verification_status,
        officialSourceUrl: row.s_official_source_url,
        versionStatus: row.s_version_status,
        effectiveDate: row.s_effective_date,
        expiryDate: row.s_expiry_date,
        verifiedBy: row.s_verified_by,
        lastVerifiedAt: row.s_last_verified_at,
      } as RegulatorySource;
      if (!sourceEligibility(source).ok) continue;
      if (!provisionEligibility(provision).ok) continue;
      ids.add(provision.id);
    }
    return ids;
  }

  /** Which of a check's sources are known but not yet usable, for honest messaging. */
  coverageForCheck(checkKey: string): Array<{ sourceId: string; title: string; reason: string }> {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM governance_provisions p WHERE p.source_id = s.id) AS provision_count,
                (SELECT COUNT(*) FROM governance_provisions p
                  WHERE p.source_id = s.id AND p.verification_status = 'verified') AS verified_provision_count
           FROM governance_check_sources cs
           JOIN governance_sources s ON cs.source_id = s.id
          WHERE cs.check_key = ?`
      )
      .all(checkKey) as any[];

    return rows.map((row) => {
      const source = mapSource(row);
      const sourceCheck = sourceEligibility(source);
      const verifiedCount = Number(row.verified_provision_count ?? 0);
      let reason: string;
      if (!sourceCheck.ok) {
        reason = SOURCE_REASON_LABEL[sourceCheck.reason ?? ''] ?? sourceCheck.reason ?? 'unavailable';
      } else if (Number(row.provision_count ?? 0) === 0) {
        reason = 'no provision stored';
      } else if (verifiedCount === 0) {
        reason = 'no provision verified by an operator';
      } else {
        reason = 'no citable provision';
      }
      return { sourceId: source.id, title: source.title, reason };
    });
  }

  // -------------------------------------------------------------------------
  // History, snapshots and impact
  // -------------------------------------------------------------------------

  listEvents(subjectType: 'source' | 'provision', subjectId: string, limit = 100): GovernanceEvidenceEvent[] {
    const db = getDatabase();
    const bounded = Math.min(Math.max(limit, 1), 200);
    const rows = db
      .prepare(
        `SELECT * FROM governance_evidence_events
          WHERE subject_type = ? AND subject_id = ?
          ORDER BY created_at DESC, id DESC LIMIT ?`
      )
      .all(subjectType, subjectId, bounded) as any[];
    return rows.map(mapEvent);
  }

  listRecentEvents(limit = 50): GovernanceEvidenceEvent[] {
    const db = getDatabase();
    const bounded = Math.min(Math.max(limit, 1), 200);
    const rows = db
      .prepare('SELECT * FROM governance_evidence_events ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(bounded) as any[];
    return rows.map(mapEvent);
  }

  listSnapshots(subjectType: 'source' | 'provision', subjectId: string, limit = 50): GovernanceSnapshot[] {
    const db = getDatabase();
    const bounded = Math.min(Math.max(limit, 1), 100);
    const table = subjectType === 'source' ? 'governance_source_snapshots' : 'governance_provision_snapshots';
    const column = subjectType === 'source' ? 'source_id' : 'provision_id';
    const rows = db
      .prepare(`SELECT * FROM ${table} WHERE ${column} = ? ORDER BY revision DESC, created_at DESC LIMIT ?`)
      .all(subjectId, bounded) as any[];
    return rows.map(mapSnapshot);
  }

  /**
   * Reports that cited a source or provision, plus whether those citations were
   * later flagged. The report JSON itself is never modified.
   */
  citationImpact(sourceId: string, provisionId?: string): CitationImpact {
    const db = getDatabase();
    const where = provisionId ? 'source_id = ? AND provision_id = ?' : 'source_id = ?';
    const params = provisionId ? [sourceId, provisionId] : [sourceId];
    const summary = db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN flagged_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS flagged
           FROM discovery_report_citations WHERE ${where}`
      )
      .get(...(params as any[])) as { total: number; flagged: number } | undefined;

    const rows = db
      .prepare(
        `SELECT report_id, assessment_id, organization_id, check_key, provision_id, created_at,
                flagged_at, flag_reason
           FROM discovery_report_citations WHERE ${where}
          ORDER BY created_at DESC LIMIT 100`
      )
      .all(...(params as any[])) as any[];

    return {
      totalCitations: Number(summary?.total ?? 0),
      flaggedCitations: Number(summary?.flagged ?? 0),
      reports: rows.map((row) => ({
        reportId: row.report_id,
        assessmentId: row.assessment_id,
        organizationId: row.organization_id ?? null,
        checkKey: row.check_key,
        provisionId: row.provision_id,
        createdAt: row.created_at,
        flaggedAt: row.flagged_at ?? null,
        flagReason: row.flag_reason ?? null,
      })),
    };
  }

  /**
   * Mark citations that relied on changed or withdrawn evidence. This is
   * metadata about a historical report, not an edit to it; the report keeps the
   * evidence it was generated with, and the flag tells a reader it is no longer
   * current authority.
   */
  flagCitations(sourceId: string, reason: string, provisionId?: string): number {
    const db = getDatabase();
    try {
      const result = provisionId
        ? db
            .prepare(
              `UPDATE discovery_report_citations SET flagged_at = datetime('now'), flag_reason = ?
                WHERE source_id = ? AND provision_id = ? AND flagged_at IS NULL`
            )
            .run(reason.slice(0, 300), sourceId, provisionId)
        : db
            .prepare(
              `UPDATE discovery_report_citations SET flagged_at = datetime('now'), flag_reason = ?
                WHERE source_id = ? AND flagged_at IS NULL`
            )
            .run(reason.slice(0, 300), sourceId);
      return Number((result as { changes?: number }).changes ?? 0);
    } catch {
      // Impact metadata must not turn an evidence transition into a failure.
      return 0;
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private transitionSource(
    existing: RegulatorySource,
    toStatus: VerificationStatus,
    action: string,
    userId: string,
    permission: string | undefined,
    reason: string | undefined
  ): void {
    this.snapshotSource(existing, userId, action);
    runTransaction(getDatabase(), () => {
      getDatabase()
        .prepare(
          `UPDATE governance_sources
             SET verification_status = ?, version_status = ?, revision = revision + 1,
                 verified_by = CASE WHEN ? = 'verified' THEN verified_by ELSE NULL END,
                 last_verified_at = CASE WHEN ? = 'verified' THEN last_verified_at ELSE NULL END
           WHERE id = ?`
        )
        .run(
          toStatus,
          toStatus === 'superseded' ? 'superseded' : existing.versionStatus,
          toStatus,
          toStatus,
          existing.id
        );
      this.recordEvent({
        subjectType: 'source',
        subjectId: existing.id,
        sourceId: existing.id,
        action,
        actorUserId: userId,
        actorPermission: permission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus,
        reason: reason?.trim() || null,
        details: {},
      });
    });
  }

  private transitionProvision(
    existing: RegulatoryProvision,
    toStatus: ProvisionStatus,
    action: string,
    userId: string,
    permission: string | undefined,
    reason: string | undefined
  ): void {
    this.snapshotProvision(existing, userId, action);
    runTransaction(getDatabase(), () => {
      getDatabase()
        .prepare(
          `UPDATE governance_provisions
             SET verification_status = ?, revision = revision + 1,
                 verified_by = CASE WHEN ? = 'verified' THEN verified_by ELSE NULL END,
                 verified_at = CASE WHEN ? = 'verified' THEN verified_at ELSE NULL END
           WHERE id = ?`
        )
        .run(toStatus, toStatus, toStatus, existing.id);
      this.recordEvent({
        subjectType: 'provision',
        subjectId: existing.id,
        sourceId: existing.sourceId,
        action,
        actorUserId: userId,
        actorPermission: permission ?? null,
        fromStatus: existing.verificationStatus,
        toStatus,
        reason: reason?.trim() || null,
        details: { sectionRef: existing.sectionRef, clauseRef: existing.clauseRef },
      });
    });
  }

  private snapshotSource(source: RegulatorySource, userId: string, reason: string): void {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO governance_source_snapshots (id, source_id, revision, snapshot_json, actor_user_id, reason)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `gss_${crypto.randomUUID()}`,
      source.id,
      source.revision,
      JSON.stringify(source),
      userId,
      reason
    );
  }

  private snapshotProvision(provision: RegulatoryProvision, userId: string, reason: string): void {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO governance_provision_snapshots (id, provision_id, revision, snapshot_json, actor_user_id, reason)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `gps_${crypto.randomUUID()}`,
      provision.id,
      provision.revision,
      JSON.stringify(provision),
      userId,
      reason
    );
  }

  private recordEvent(input: Omit<GovernanceEvidenceEvent, 'id' | 'createdAt'>): void {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO governance_evidence_events
         (id, subject_type, subject_id, source_id, action, actor_user_id, actor_permission,
          from_status, to_status, reason, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `gev_${crypto.randomUUID()}`,
      input.subjectType,
      input.subjectId,
      input.sourceId,
      input.action,
      input.actorUserId,
      input.actorPermission ?? null,
      input.fromStatus ?? null,
      input.toStatus ?? null,
      input.reason ?? null,
      JSON.stringify(input.details ?? {})
    );
  }
}

const SOURCE_REASON_LABEL: Record<string, string> = {
  source_not_verified: 'source not verified by an operator',
  source_verification_unrecorded: 'source verification missing an operator or date',
  source_superseded: 'source version superseded',
  source_expired: 'source expired',
  source_withdrawn: 'source withdrawn',
  source_rejected: 'source rejected',
  source_missing_official_url: 'official source URL not recorded',
  not_in_force: 'source not yet in force',
  provision_not_verified: 'provision not verified by an operator',
  provision_verification_unrecorded: 'provision verification missing an operator or date',
  provision_expired: 'provision expired',
  provision_withdrawn: 'provision withdrawn',
  provision_rejected: 'provision rejected',
  provision_not_in_force: 'provision not yet in force',
};

function sourceEligibility(source: RegulatorySource): { ok: boolean; reason?: string } {
  if (source.verificationStatus === 'expired') return { ok: false, reason: 'source_expired' };
  if (source.verificationStatus === 'withdrawn') return { ok: false, reason: 'source_withdrawn' };
  if (source.verificationStatus === 'rejected') return { ok: false, reason: 'source_rejected' };
  if (source.verificationStatus === 'superseded') return { ok: false, reason: 'source_superseded' };
  if (source.verificationStatus !== 'verified') return { ok: false, reason: 'source_not_verified' };
  if (!source.officialSourceUrl) return { ok: false, reason: 'source_missing_official_url' };
  if (!source.verifiedBy || !source.lastVerifiedAt) {
    return { ok: false, reason: 'source_verification_unrecorded' };
  }
  if (source.versionStatus === 'superseded' || source.versionStatus === 'repealed') {
    return { ok: false, reason: 'source_superseded' };
  }
  if (source.versionStatus === 'not_yet_in_force') return { ok: false, reason: 'not_in_force' };
  if (!isInForce(source.effectiveDate)) return { ok: false, reason: 'not_in_force' };
  if (!isPastExpiry(source.expiryDate)) return { ok: false, reason: 'source_expired' };
  return { ok: true };
}

function provisionEligibility(provision: RegulatoryProvision): { ok: boolean; reason?: string } {
  if (provision.verificationStatus === 'expired') return { ok: false, reason: 'provision_expired' };
  if (provision.verificationStatus === 'withdrawn') return { ok: false, reason: 'provision_withdrawn' };
  if (provision.verificationStatus === 'rejected') return { ok: false, reason: 'provision_rejected' };
  if (provision.verificationStatus === 'superseded') return { ok: false, reason: 'provision_expired' };
  if (provision.verificationStatus !== 'verified') return { ok: false, reason: 'provision_not_verified' };
  if (!provision.verifiedBy || !provision.verifiedAt) {
    return { ok: false, reason: 'provision_verification_unrecorded' };
  }
  if (!isInForce(provision.effectiveDate)) return { ok: false, reason: 'provision_not_in_force' };
  if (!isPastExpiry(provision.expiryDate)) return { ok: false, reason: 'provision_expired' };
  return { ok: true };
}

export type { ProvisionStatus };
export const regulatoryLibraryService = new RegulatoryLibraryService();
