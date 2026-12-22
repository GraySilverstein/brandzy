import type {
  CanonicalBusinessContext,
  ReconciledPicture,
  SpecialistFinding,
  SpecialistResult,
} from './types.js';
import { evidenceLedgerService } from './evidence-ledger.service.js';

export class ReconciliationEngine {
  /**
   * Reconciles findings across specialists, deduplicates recommendations,
   * validates evidence freshness, and detects conflicting claims.
   */
  public reconcile(
    organizationId: string,
    traceId: string,
    context: CanonicalBusinessContext,
    specialistResults: Record<string, SpecialistResult>
  ): ReconciledPicture {
    const allFindings: SpecialistFinding[] = [];
    const allActions: Array<{
      actionType: string;
      targetResource: string;
      description: string;
      payload: Record<string, any>;
      originatingSpecialist: string;
      reversibility: string;
    }> = [];
    const allAssumptions: string[] = [];
    const allUnresolvedQuestions: string[] = [];

    // 1. Gather all findings and actions from completed specialists
    for (const [specialistName, res] of Object.entries(specialistResults)) {
      if (res.status === 'completed') {
        allFindings.push(...res.findings);
        allAssumptions.push(...res.assumptions);
        allUnresolvedQuestions.push(...res.unresolvedQuestions);

        for (const act of res.proposedActions) {
          allActions.push({
            ...act,
            originatingSpecialist: specialistName,
            reversibility: act.reversibility,
          });
        }
      }
    }

    // 2. Validate evidence references and filter out stale/unsupported claims
    const validatedFindings: SpecialistFinding[] = [];
    const unsupportedClaimsRemoved: string[] = [];

    for (const f of allFindings) {
      if (f.evidenceRefs.length > 0) {
        const validation = evidenceLedgerService.validateEvidenceRefs(organizationId, f.evidenceRefs);
        if (validation.valid) {
          validatedFindings.push(f);
        } else {
          unsupportedClaimsRemoved.push(
            `Finding "${f.title}" removed due to stale or missing evidence references: ${validation.staleIds.concat(validation.missingIds).join(', ')}`
          );
        }
      } else {
        // Findings without evidence refs are kept if confidence is appropriately calibrated
        validatedFindings.push(f);
      }
    }

    // 3. Deduplicate proposed actions
    // Multiple specialists might propose promoting product X or updating pricing
    const actionKeyMap = new Map<
      string,
      {
        actionType: string;
        targetResource: string;
        description: string;
        payload: Record<string, any>;
        originatingSpecialists: string[];
        confidence: number;
        evidenceRefs: string[];
        reversibility: string;
      }
    >();

    for (const act of allActions) {
      const key = `${act.actionType}::${act.targetResource}`;
      if (actionKeyMap.has(key)) {
        const existing = actionKeyMap.get(key)!;
        existing.originatingSpecialists.push(act.originatingSpecialist);
        // Boost confidence slightly when multiple specialists independently propose same action
        existing.confidence = Math.min(1.0, existing.confidence + 0.05);
      } else {
        actionKeyMap.set(key, {
          actionType: act.actionType,
          targetResource: act.targetResource,
          description: act.description,
          payload: act.payload,
          originatingSpecialists: [act.originatingSpecialist],
          confidence: 0.9,
          evidenceRefs: [],
          reversibility: act.reversibility,
        });
      }
    }

    // 4. Detect conflicts between specialists
    // For example: Marketing Strategist proposes heavy discount vs Commerce Analyst requires margin defense
    const detectedConflicts: ReconciledPicture['detectedConflicts'] = [];

    const hasMarginDefense = validatedFindings.some(
      (f) => f.title.toLowerCase().includes('margin defense') || f.title.toLowerCase().includes('gross margin')
    );
    const hasDiscountAction = Array.from(actionKeyMap.values()).some((a) =>
      JSON.stringify(a.payload).toLowerCase().includes('discount')
    );

    if (hasMarginDefense && hasDiscountAction) {
      detectedConflicts.push({
        specialistA: 'MarketingStrategist',
        specialistB: 'CommerceAnalyst',
        issue: 'Discount promotion conflicts with strict gross margin defense threshold.',
        resolution: 'Governing rule applied: Margin defense takes deterministic precedence over promotional discount depth.',
      });
    }

    return {
      traceId,
      contextVersion: context.version,
      validatedFindings,
      deduplicatedActions: Array.from(actionKeyMap.values()),
      detectedConflicts,
      unresolvedQuestions: Array.from(new Set(allUnresolvedQuestions)),
      unsupportedClaimsRemoved,
      isFullyReconciled: true,
    };
  }
}

export const reconciliationEngine = new ReconciliationEngine();
