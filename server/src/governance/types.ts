/**
 * Governance & Compliance — shared types.
 *
 * Brandzy does not certify legal compliance and does not give legal advice.
 * Every finding must point at (a) a stored regulatory source record with a
 * provision reference and (b) the business content that was examined, or the
 * assessment must say plainly that evidence is insufficient.
 */

export type FindingStatus =
  | 'compliant'
  | 'needs_review'
  | 'high_risk'
  | 'not_applicable'
  | 'not_assessed';

/**
 * Evidence lifecycle. `pending_retrieval`, `unverified` and `unavailable` are
 * legacy values already stored; the remaining states are the operator workflow.
 * Only `verified` is ever citable, and only with an operator recorded against it.
 */
export type VerificationStatus =
  | 'draft'
  | 'pending_verification'
  | 'verified'
  | 'expired'
  | 'superseded'
  | 'withdrawn'
  | 'rejected'
  | 'unverified'
  | 'pending_retrieval'
  | 'unavailable';

export const SOURCE_STATUSES: readonly VerificationStatus[] = [
  'draft',
  'pending_verification',
  'verified',
  'expired',
  'superseded',
  'withdrawn',
  'rejected',
  'pending_retrieval',
] as const;

/** A provision is never verified merely because its parent source is. */
export type ProvisionStatus = Extract<
  VerificationStatus,
  'draft' | 'pending_verification' | 'verified' | 'expired' | 'superseded' | 'withdrawn' | 'rejected'
>;

export const PROVISION_STATUSES: readonly ProvisionStatus[] = [
  'pending_verification',
  'verified',
  'expired',
  'superseded',
  'withdrawn',
  'rejected',
] as const;

export type VersionStatus = 'current' | 'superseded' | 'repealed' | 'not_yet_in_force';

export type SourceKind =
  | 'legislation'
  | 'guidance'
  | 'industry_standard'
  | 'platform_policy';

/** How far the evidence behind a finding can actually be trusted. */
export type EvidenceQuality = 'verified' | 'declared' | 'insufficient';

export type Applicability = 'applies' | 'does_not_apply' | 'unknown';

export interface RegulatorySource {
  id: string;
  jurisdiction: string;
  title: string;
  issuingAuthority: string;
  kind: SourceKind;
  officialSourceUrl: string | null;
  documentIdentifier: string | null;
  publicationDate: string | null;
  effectiveDate: string | null;
  amendmentDate: string | null;
  versionLabel: string | null;
  versionStatus: VersionStatus;
  retrievalDate: string | null;
  verificationStatus: VerificationStatus;
  notes: string | null;
  applicableCategories: string[];
  expiryDate: string | null;
  lastVerifiedAt: string | null;
  verifiedBy: string | null;
  verificationRationale: string | null;
  originalReference: string | null;
  revision: number;
}

export interface RegulatoryProvision {
  id: string;
  sourceId: string;
  sectionRef: string;
  clauseRef: string | null;
  /** Verbatim legal text, only present when it was captured from the source. */
  excerpt: string | null;
  /** True only when `excerpt` is a direct quotation of the official text. */
  isDirectQuotation: boolean;
  /** Brandzy's own reading of the provision — never presented as a quotation. */
  interpretation: string | null;
  pageRef: string | null;
  verificationStatus: VerificationStatus;
  retrievedAt: string | null;
  provisionTitle: string | null;
  jurisdiction: string | null;
  applicabilityConditions: string | null;
  effectiveDate: string | null;
  expiryDate: string | null;
  officialLocation: string | null;
  applicableCategories: string[];
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationRationale: string | null;
  revision: number;
}

/** One append-only entry in a source's or provision's evidence history. */
export interface GovernanceEvidenceEvent {
  id: string;
  subjectType: 'source' | 'provision';
  subjectId: string;
  sourceId: string | null;
  action: string;
  actorUserId: string | null;
  actorPermission: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

/** A stored prior version, available to reconstruct what was relied on. */
export interface GovernanceSnapshot {
  id: string;
  subjectId: string;
  revision: number;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
}

/** What a report citation ledger tells us about impact. */
export interface CitationImpact {
  totalCitations: number;
  flaggedCitations: number;
  reports: Array<{
    reportId: string;
    assessmentId: string;
    organizationId: string | null;
    checkKey: string;
    provisionId: string;
    createdAt: string;
    flaggedAt: string | null;
    flagReason: string | null;
  }>;
}

export interface GovernanceCheck {
  key: string;
  title: string;
  category: string;
  description: string;
  appliesWhen: Record<string, unknown>;
  evidenceRequired: string;
  isActive: boolean;
}

/** Regulatory side of a finding: which stored source and provision it cites. */
export interface RegulatoryCitation {
  sourceId: string;
  sourceTitle: string;
  issuingAuthority: string;
  kind: SourceKind;
  officialSourceUrl: string | null;
  provisionId: string;
  sectionRef: string;
  clauseRef: string | null;
  excerpt: string | null;
  isDirectQuotation: boolean;
  interpretation: string | null;
  pageRef: string | null;
  effectiveDate: string | null;
  amendmentDate: string | null;
  versionLabel: string | null;
  lastVerifiedAt: string | null;
}

/** Business side of a finding: the exact content that was examined. */
export interface BusinessEvidence {
  activityType: string;
  activityRef: string | null;
  /** Exact text/content inspected, as supplied by the merchant. */
  examinedText: string | null;
  /** Plain-language description of the possible conflict. */
  potentialConflict: string | null;
  missingInformation: string[];
  recommendedAction: string;
  /** Who supplied the evidence: merchant upload, connected source, or model. */
  submittedBy: string;
}

export interface AssessmentFinding {
  id: string;
  organizationId: string;
  checkKey: string;
  checkTitle: string;
  status: FindingStatus;
  evidenceQuality: EvidenceQuality;
  applicability: Applicability;
  businessEvidence: BusinessEvidence;
  regulatoryEvidence: RegulatoryCitation[];
  explanation: string;
  recommendedAction: string;
  limitations: string;
  sourceVersionSnapshot: Array<{
    sourceId: string;
    versionLabel: string | null;
    effectiveDate: string | null;
    verifiedAt: string | null;
    provisionIds: string[];
  }>;
  supersededBy: string | null;
  createdAt: string;
  reviews: Array<{
    id: string;
    decision: string;
    previousStatus: FindingStatus | '';
    newStatus: FindingStatus | '';
    note: string;
    reviewerUserId: string | null;
    createdAt: string;
  }>;
}

/** Merchant declarations used to decide which checks may apply. */
export interface BusinessDeclaration {
  operatesInIndia?: boolean;
  ecommerce?: boolean;
  packagedGoods?: boolean;
  collectsPersonalData?: boolean;
  channels?: string[];
  involvesEndorsement?: boolean;
  sendsCommercialMessages?: boolean;
}

export interface RunAssessmentInput {
  checkKey: string;
  activityType?: string;
  activityRef?: string | null;
  /** Exact business content examined (campaign copy, listing text, notice). */
  examinedText?: string | null;
  declaration?: BusinessDeclaration;
  submittedBy?: string;
}

export const FINDING_STATUSES: readonly FindingStatus[] = [
  'compliant',
  'needs_review',
  'high_risk',
  'not_applicable',
  'not_assessed',
] as const;
