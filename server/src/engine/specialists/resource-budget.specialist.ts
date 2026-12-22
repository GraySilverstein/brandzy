import type { ISpecialist } from './specialist.interface.js';
import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export class ResourceBudgetSpecialist implements ISpecialist {
  public readonly specialistName = 'ResourceBudgetAnalyst';
  public readonly layer = 'specialist_operations';
  public readonly defaultPrerequisites: string[] = ['BusinessAnalyst'];

  public async analyze(
    context: CanonicalBusinessContext,
    intent: IntentUnderstanding,
    _prerequisiteResults?: Record<string, SpecialistResult>
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const maxBudget = intent.constraints.budgetCeiling ?? context.operatingConstraints.maxMonthlyAdBudget;
    const weeklyHours = context.operatingConstraints.weeklyTimeHours;

    const findings = [
      {
        title: 'Operating Capacity Constraints',
        statement: `Weekly team allocation is ${weeklyHours} hours. Marketing cadence must not exceed 3-4 content revisions per week to prevent operational bottleneck.`,
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 0.95,
        assumptions: ['Human sign-off turnaround occurs within 24 hours of notification.'],
      },
      {
        title: 'Budget Allocation Guidelines',
        statement: `Maximum monthly budget ceiling is ${maxBudget} ${context.currency}. Allocate 70% to proven high-stock hero products and 30% to audience retargeting.`,
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 0.9,
        assumptions: ['No unbudgeted agency or platform retainer costs.'],
      },
    ];

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: [],
      assumptions: ['Staff count is dedicated to marketing and inventory management.'],
      unresolvedQuestions: [],
      proposedActions: [],
      executionTimeMs: Date.now() - startTime,
    };
  }
}
