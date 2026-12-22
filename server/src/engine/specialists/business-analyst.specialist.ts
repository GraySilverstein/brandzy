import type { ISpecialist } from './specialist.interface.js';
import type {
  CanonicalBusinessContext,
  IntentUnderstanding,
  SpecialistFinding,
  SpecialistResult,
} from '../types.js';

export class BusinessAnalystSpecialist implements ISpecialist {
  public readonly specialistName = 'BusinessAnalyst';
  public readonly layer = 'specialist_core';
  public readonly defaultPrerequisites: string[] = []; // Independent, runs in Tier 0

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const confirmedCount = context.facts.filter((f) => f.factType === 'confirmed_fact').length;
    const assumptionsCount = context.facts.filter((f) => f.factType === 'working_assumption').length;
    const totalProducts = context.productsSummary.length;

    const findings: SpecialistFinding[] = [
      {
        title: 'Core Business Model & Capacity Health',
        statement: `Operating in ${context.operatingRegion} with ${context.operatingConstraints.staffCount} dedicated staff and ${context.operatingConstraints.weeklyTimeHours} hours/week available execution capacity.`,
        findingType: 'observation' as const,
        evidenceRefs: context.facts.slice(0, 2).map((f) => f.id),
        confidence: 0.95,
        assumptions: ['Operating capacity remains consistent over the current quarter.'],
      },
      {
        title: 'Catalog Breadth and Margin Posture',
        statement: `Active catalog contains ${totalProducts} synced SKUs with target growth rate of ${context.revenueObjectives.targetGrowthPct}% at minimum ${context.operatingConstraints.minimumTargetGrossMargin * 100}% gross margin.`,
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 0.9,
        assumptions: ['Inventory quantities reflect verified ERP or store sync.'],
      },
    ];

    if (assumptionsCount > confirmedCount) {
      findings.push({
        title: 'High Ratio of Working Assumptions to Confirmed Facts',
        statement: `Current business context relies on ${assumptionsCount} working assumptions vs ${confirmedCount} confirmed facts. Grounding quality requires fact confirmation.`,
        findingType: 'constraint_violation' as const,
        evidenceRefs: [],
        confidence: 0.85,
        assumptions: ['Assumptions were populated during preliminary onboarding questionnaire.'],
        uncertaintyNotes: 'Some operational constraints may have shifted.',
      });
    }

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: context.facts.slice(0, 3).map((f) => f.id),
      assumptions: ['Business baseline revenue metrics reflect standard operating months.'],
      unresolvedQuestions:
        confirmedCount < 3
          ? ['What are the definitive primary customer acquisition channels from past 6 months?']
          : [],
      proposedActions: [
        {
          actionType: 'confirm_core_profile_facts',
          targetResource: 'business_context/profile',
          description: 'Request business owner review of key working assumptions to raise context confidence to 100%.',
          payload: { organizationId: context.organizationId },
          reversibility: 'instant_rollback',
        },
      ],
      executionTimeMs: Date.now() - startTime,
    };
  }
}
