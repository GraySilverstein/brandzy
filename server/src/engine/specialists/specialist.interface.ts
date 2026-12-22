import type { CanonicalBusinessContext, IntentUnderstanding, SpecialistResult } from '../types.js';

export interface ISpecialist {
  readonly specialistName: string;
  readonly layer: string;
  readonly defaultPrerequisites: string[];

  analyze(
    context: CanonicalBusinessContext,
    intent: IntentUnderstanding,
    prerequisiteResults?: Record<string, SpecialistResult>
  ): Promise<SpecialistResult>;
}
