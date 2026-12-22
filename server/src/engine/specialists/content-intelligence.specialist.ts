import type { ISpecialist } from './specialist.interface.js';
import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export class ContentIntelligenceSpecialist implements ISpecialist {
  public readonly specialistName = 'ContentIntelligence';
  public readonly layer = 'specialist_creative';
  public readonly defaultPrerequisites: string[] = ['MarketingStrategist', 'CustomerAudienceAnalyst'];

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding,
    prerequisiteResults?: Record<string, SpecialistResult>
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const marketingRes = prerequisiteResults?.['MarketingStrategist'];
    const heroProduct = context.productsSummary[0]?.title || 'Specialty Roast & Equipment';

    const findings = [
      {
        title: 'Creative Angle Grounding',
        statement: `Creative copy angles grounded directly in verified facts for "${heroProduct}" and brand voice.`,
        findingType: 'observation' as const,
        evidenceRefs: context.facts.slice(0, 2).map((f) => f.id),
        confidence: 0.95,
        assumptions: ['Voice guidelines mandate honest sensory language over hyperbolic claims.'],
      },
    ];

    const proposedActions: SpecialistResult['proposedActions'] = [
      {
        actionType: 'generate_creative_brief_draft',
        targetResource: 'creative_assets/draft',
        description: `Synthesize 3 copy variations (Direct Value, Sensory Experience, Social Proof) for ${heroProduct}.`,
        payload: {
          productTitle: heroProduct,
          channels: ['instagram', 'email'],
          tone: 'Authentic, precise, outcome-oriented',
        },
        reversibility: 'instant_rollback',
      },
    ];

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: context.facts.slice(0, 2).map((f) => f.id),
      assumptions: ['Asset approval will be reviewed by owner prior to calendar publication.'],
      unresolvedQuestions: [],
      proposedActions,
      executionTimeMs: Date.now() - startTime,
    };
  }
}
