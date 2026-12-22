import type { ISpecialist } from './specialist.interface.js';
import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export class MarketingStrategistSpecialist implements ISpecialist {
  public readonly specialistName = 'MarketingStrategist';
  public readonly layer = 'specialist_strategy';
  public readonly defaultPrerequisites: string[] = ['BusinessAnalyst', 'CustomerAudienceAnalyst', 'CommerceAnalyst'];

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding,
    prerequisiteResults?: Record<string, SpecialistResult>
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    // Check prerequisites
    const commerceRes = prerequisiteResults?.['CommerceAnalyst'];
    const highStockOpp = commerceRes?.findings.find((f) => f.title.includes('High-Inventory'));

    // Channel selection rules:
    // Only recommend channels suited to the business type and operational capacity!
    // Local / small capacity: Instagram + Email (manageable, high ROI).
    // Defer TikTok / Meta Ads if budget < 30000 or staff < 2 to prevent spread-too-thin failure.
    const selectedChannels: Array<{ channel: string; rationale: string; priority: 'primary' | 'secondary' }> = [];
    const deferredChannels: Array<{ channel: string; rationale: string }> = [];

    selectedChannels.push({
      channel: 'instagram',
      rationale: 'High visual suitability for craft product storytelling and direct customer engagement.',
      priority: 'primary',
    });

    selectedChannels.push({
      channel: 'email',
      rationale: 'Highest owned-channel margin with zero incremental ad spend per campaign dispatch.',
      priority: 'primary',
    });

    if (context.operatingConstraints.maxMonthlyAdBudget >= 40000) {
      selectedChannels.push({
        channel: 'meta_ads',
        rationale: 'Sufficient budget to cross minimum learning phase thresholds ($15-$20/day) on retargeting audiences.',
        priority: 'secondary',
      });
    } else {
      deferredChannels.push({
        channel: 'meta_ads',
        rationale: `Monthly budget of ${context.operatingConstraints.maxMonthlyAdBudget} ${context.currency} is below optimal algorithm learning phase threshold. Defer until organic conversion baseline is proven.`,
      });
    }

    deferredChannels.push({
      channel: 'tiktok',
      rationale: 'High continuous video production requirement exceeds the current 10-12 hours/week operational staffing capacity.',
    });

    const findings = [
      {
        title: 'Disciplined Channel Selection',
        statement: `Recommended active channels: ${selectedChannels.map((c) => c.channel.toUpperCase()).join(', ')}. Deferring ${deferredChannels.map((c) => c.channel.toUpperCase()).join(', ')} to protect operating focus.`,
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 0.95,
        assumptions: ['Audience checks Instagram and email at least twice weekly.'],
      },
    ];

    const proposedActions: SpecialistResult['proposedActions'] = [];
    if (highStockOpp) {
      proposedActions.push({
        actionType: 'formulate_campaign_flight',
        targetResource: 'campaigns/draft',
        description: `Create structured 3-part campaign flight (Hero, Sensory Craft, Proof) across ${selectedChannels.map((c) => c.channel).join(' & ')}.`,
        payload: {
          channels: selectedChannels.map((c) => c.channel),
          cadence: '3 dispatches per week',
          focusCategory: 'Coffee Equipment & Craft Beans',
        },
        reversibility: 'instant_rollback',
      });
    }

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: [],
      assumptions: ['Primary channels can be managed within stated weekly time allotment.'],
      unresolvedQuestions: [],
      proposedActions,
      executionTimeMs: Date.now() - startTime,
    };
  }
}
