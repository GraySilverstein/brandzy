import type { ISpecialist } from './specialist.interface.js';
import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export class OpportunityDetectorSpecialist implements ISpecialist {
  public readonly specialistName = 'OpportunityDetector';
  public readonly layer = 'specialist_opportunity';
  public readonly defaultPrerequisites: string[] = ['CommerceAnalyst', 'BusinessAnalyst'];

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding,
    prerequisiteResults?: Record<string, SpecialistResult>
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const commerceRes = prerequisiteResults?.['CommerceAnalyst'];
    const highStockOpp = commerceRes?.findings.find((f) => f.title.includes('High-Inventory'));

    const findings = [];
    const proposedActions: SpecialistResult['proposedActions'] = [];

    // 1. Cross-functional inventory sell-through opportunity
    if (highStockOpp) {
      findings.push({
        title: 'High-Stock Velocity Acceleration',
        statement: 'Inventory is healthy but unexposed in current scheduled flights. Capital efficiency requires an active campaign.',
        findingType: 'opportunity' as const,
        evidenceRefs: [],
        confidence: 0.95,
        assumptions: ['Target customer price sensitivity is moderate for premium tier.'],
      });

      proposedActions.push({
        actionType: 'create_opportunity_proposal',
        targetResource: 'opportunities/inventory_visibility',
        description: 'Prioritize a 3-part Instagram and Email campaign for top high-stock product.',
        payload: {
          category: 'inventory_visibility',
          priority: 'high',
        },
        reversibility: 'instant_rollback',
      });
    }

    // 2. Margin defense opportunity
    findings.push({
      title: 'Gross Margin Defense Threshold',
      statement: `Maintain minimum ${context.operatingConstraints.minimumTargetGrossMargin * 100}% gross margin on all promotional bundles to safeguard working capital.`,
      findingType: 'observation' as const,
      evidenceRefs: [],
      confidence: 1.0,
      assumptions: ['Supplier COGS are static for current stock batch.'],
    });

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: [],
      assumptions: ['Opportunity value estimates assume baseline historical order frequency.'],
      unresolvedQuestions: [],
      proposedActions,
      executionTimeMs: Date.now() - startTime,
    };
  }
}
