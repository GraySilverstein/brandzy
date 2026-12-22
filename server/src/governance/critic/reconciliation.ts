import type { Applicability, EvidenceQuality, FindingStatus } from '../types.js';
import type { CRITIC_CATEGORIES, CRITIC_SEVERITIES } from './tools.js';

/**
 * Brandzy reconciliation.
 *
 * The critic is an input, not a verdict. This module is a pure function so the
 * outcome is reproducible from the recorded criticism, and it encodes the
 * asymmetries that make the result trustworthy:
 *
 *   - a deterministic failure can never become a pass;
 *   - missing evidence can never become compliance;
 *   - unknown applicability can never become "not applicable";
 *   - criticism with no verified reference behind it cannot downgrade a pass;
 *   - contradiction or critical severity always reaches a human;
 *   - the reconciled status is calculated here, never copied from the model's
 *     own recommendation.
 */

export type CriticCategory = (typeof CRITIC_CATEGORIES)[number];
export type CriticSeverity = (typeof CRITIC_SEVERITIES)[number];

export interface ReconciliationItem {
  id: string;
  category: CriticCategory;
  severity: CriticSeverity;
  referenceValid: boolean;
  validProvisionIds: string[];
  validEvidenceIds: string[];
  requiresHumanReview: boolean;
}

export interface ReconciliationInput {
  originalStatus: FindingStatus;
  evidenceQuality: EvidenceQuality;
  applicability: Applicability;
  items: ReconciliationItem[];
}

export type ReconciliationDecision =
  | 'no_valid_criticism'
  | 'corroborated'
  | 'escalated'
  | 'downgraded_to_needs_review'
  | 'needs_review_detail_added'
  | 'preserved_unsupported_criticism'
  | 'preserved_authority_boundary';

export interface ReconciliationResult {
  originalStatus: FindingStatus;
  reconciledStatus: FindingStatus;
  decision: ReconciliationDecision;
  humanReviewRequired: boolean;
  escalationReasons: string[];
  appliedRules: string[];
  acceptedItemIds: string[];
  rejectedItemIds: string[];
}

/** Categories that, when properly referenced, can change a status. */
const DOWNGRADE_CATEGORIES: ReadonlySet<CriticCategory> = new Set([
  'missed_provision',
  'applicability',
  'outdated_source',
  'evidence_gap',
]);

function isSubstantive(item: ReconciliationItem): boolean {
  if (item.severity === 'high' || item.severity === 'critical') return true;
  return (
    item.category === 'missed_provision' ||
    item.category === 'applicability' ||
    item.category === 'contradictory_evidence' ||
    item.category === 'citation_issue' ||
    item.severity === 'medium'
  );
}

/**
 * A claim may only lower a pass when it is anchored to something Brandzy can
 * check: a verified provision, or (for an evidence gap) the assessment's own
 * recorded missing information. `submit_criticism` already rejects
 * unreferenced missed-provision claims; this is the second gate.
 */
function canAffectVerdict(item: ReconciliationItem): boolean {
  if (!item.referenceValid) return false;
  if (!DOWNGRADE_CATEGORIES.has(item.category)) return false;
  if (item.category === 'evidence_gap') return true;
  return item.validProvisionIds.length > 0;
}

export function reconcile(input: ReconciliationInput): ReconciliationResult {
  const rejected = input.items.filter((item) => !item.referenceValid);
  const valid = input.items.filter((item) => item.referenceValid);
  const appliedRules: string[] = [];
  const escalationReasons: string[] = [];

  const contradictions = valid.filter(
    (item) => item.category === 'contradictory_evidence' || item.severity === 'critical'
  );
  if (contradictions.length > 0) {
    escalationReasons.push(
      contradictions.some((item) => item.category === 'contradictory_evidence')
        ? 'contradictory_evidence_reported_by_critic'
        : 'critical_severity_criticism'
    );
    appliedRules.push('contradiction_or_critical_severity_requires_human_review');
  }
  if (valid.some((item) => item.requiresHumanReview)) {
    escalationReasons.push('critic_requested_human_review');
    appliedRules.push('critic_human_review_request_honoured');
  }

  const result = (args: {
    reconciledStatus: FindingStatus;
    decision: ReconciliationDecision;
    humanReviewRequired?: boolean;
  }): ReconciliationResult => {
    // Hard invariant: this function may never invent compliance.
    const reconciledStatus =
      args.reconciledStatus === 'compliant' && input.originalStatus !== 'compliant'
        ? input.originalStatus
        : args.reconciledStatus;
    const humanReviewRequired = Boolean(args.humanReviewRequired) || escalationReasons.length > 0;
    return {
      originalStatus: input.originalStatus,
      reconciledStatus,
      decision: args.decision,
      humanReviewRequired,
      escalationReasons: [...new Set(escalationReasons)],
      appliedRules,
      acceptedItemIds: valid.map((item) => item.id),
      rejectedItemIds: rejected.map((item) => item.id),
    };
  };

  if (input.originalStatus === 'high_risk') {
    appliedRules.push('deterministic_failure_is_preserved');
    if (valid.length === 0) {
      return result({ reconciledStatus: 'high_risk', decision: 'no_valid_criticism' });
    }
    if (valid.some(isSubstantive)) {
      escalationReasons.push('substantive_criticism_against_deterministic_failure');
      return result({ reconciledStatus: 'high_risk', decision: 'escalated', humanReviewRequired: true });
    }
    return result({ reconciledStatus: 'high_risk', decision: 'corroborated' });
  }

  if (input.originalStatus === 'not_applicable') {
    appliedRules.push('ai_cannot_establish_applicability');
    return result({ reconciledStatus: 'not_applicable', decision: 'preserved_authority_boundary' });
  }

  if (input.originalStatus === 'not_assessed') {
    appliedRules.push('ai_cannot_assess_an_unassessed_check');
    return result({ reconciledStatus: 'not_assessed', decision: 'preserved_authority_boundary' });
  }

  if (input.originalStatus === 'needs_review') {
    appliedRules.push('needs_review_is_never_closed_by_the_critic');
    if (valid.length === 0) {
      return result({ reconciledStatus: 'needs_review', decision: 'no_valid_criticism' });
    }
    return result({ reconciledStatus: 'needs_review', decision: 'needs_review_detail_added' });
  }

  // originalStatus === 'compliant'
  if (input.evidenceQuality === 'insufficient') {
    appliedRules.push('compliant_with_insufficient_evidence_requires_human_review');
    escalationReasons.push('compliant_finding_rests_on_insufficient_evidence');
    return result({ reconciledStatus: 'needs_review', decision: 'downgraded_to_needs_review', humanReviewRequired: true });
  }

  const actionable = valid.filter(canAffectVerdict);
  if (actionable.length > 0) {
    appliedRules.push('verified_criticism_downgrades_pass_to_needs_review');
    return result({ reconciledStatus: 'needs_review', decision: 'downgraded_to_needs_review' });
  }

  appliedRules.push('unsupported_criticism_cannot_change_a_pass');
  if (valid.length > 0) {
    return result({ reconciledStatus: 'compliant', decision: 'preserved_unsupported_criticism' });
  }
  return result({ reconciledStatus: 'compliant', decision: 'no_valid_criticism' });
}
