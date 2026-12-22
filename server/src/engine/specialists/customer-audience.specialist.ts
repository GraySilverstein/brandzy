import type { ISpecialist } from './specialist.interface.js';
import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export class CustomerAudienceSpecialist implements ISpecialist {
  public readonly specialistName = 'CustomerAudienceAnalyst';
  public readonly layer = 'specialist_core';
  public readonly defaultPrerequisites: string[] = []; // Tier 0, independent

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const audienceFacts = context.facts.filter((f) => f.category === 'audience');
    const hasAudienceFacts = audienceFacts.length > 0;

    const primaryAudience = hasAudienceFacts
      ? audienceFacts[0].statement
      : 'Discerning craft consumers seeking premium quality and verified origin';

    const findings = [
      {
        title: 'Target Audience Segmentation',
        statement: `Primary target segment identified: "${primaryAudience}".`,
        findingType: 'observation' as const,
        evidenceRefs: audienceFacts.map((f) => f.id),
        confidence: hasAudienceFacts ? 0.9 : 0.65,
        assumptions: hasAudienceFacts
          ? ['Customer segment purchasing behavior matches historical survey observations.']
          : ['Inferred audience persona from product catalogue categories and price tiering.'],
        uncertaintyNotes: hasAudienceFacts ? undefined : 'Lacks empirical first-party customer cohort telemetry.',
      },
      {
        title: 'Customer Journey Friction Points',
        statement:
          'Consumers require strong sensory and origin validation prior to purchasing high-consideration items.',
        findingType: 'trend' as const,
        evidenceRefs: [],
        confidence: 0.8,
        assumptions: ['Direct-to-consumer buyers expect transparent return and quality policies.'],
      },
    ];

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: audienceFacts.map((f) => f.id),
      assumptions: ['Audience responsiveness is highest on visually descriptive visual channels and email updates.'],
      unresolvedQuestions: hasAudienceFacts
        ? []
        : ['What is the repeat customer purchase rate and average order turnaround time?'],
      proposedActions: [
        {
          actionType: 'segment_customer_personas',
          targetResource: 'marketing/segments',
          description: 'Construct discrete messaging briefs for Connoisseurs vs Casual Gifting segments.',
          payload: { targetSegment: primaryAudience },
          reversibility: 'instant_rollback',
        },
      ],
      executionTimeMs: Date.now() - startTime,
    };
  }
}
