import type { ISpecialist } from './specialist.interface.js';
import type {
  CanonicalBusinessContext,
  IntentUnderstanding,
  SpecialistFinding,
  SpecialistResult,
} from '../types.js';

export class RiskPolicySpecialist implements ISpecialist {
  public readonly specialistName = 'RiskPolicyAnalyst';
  public readonly layer = 'specialist_core';
  public readonly defaultPrerequisites: string[] = []; // Tier 0, independent

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const findings: SpecialistFinding[] = [
      {
        title: 'Governance & Human Authorization Enforced',
        statement:
          'Consequential actions (publishing, budget adjustments, store code changes) strictly require human owner sign-off.',
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 1.0,
        assumptions: ['Owner retains sole authorization rights for external mutations.'],
      },
    ];

    if (context.operatingRegion === 'IN') {
      findings.push({
        title: 'Indian DPDP Act Regulatory Compliance Posture',
        statement:
          'Operations within India require explicit purpose limitation, active consent records, and right-to-erasure workflows under DPDP Act.',
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 1.0,
        assumptions: ['Customer consent records are recorded in consent_records ledger.'],
      });
    }

    if (context.activeConflicts.length > 0) {
      findings.push({
        title: 'Active Context Conflicts Detected',
        statement: `Found ${context.activeConflicts.length} active conflicting business rules that require reconciliation before strategy execution.`,
        findingType: 'constraint_violation' as const,
        evidenceRefs: [],
        confidence: 1.0,
        assumptions: ['Conflicting statements originated from separate integration imports.'],
      });
    }

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: [],
      assumptions: ['Regulatory guidelines are monitored against prevailing territorial rules.'],
      unresolvedQuestions:
        context.activeConflicts.length > 0
          ? [`Which rule is authoritative: "${context.activeConflicts[0].factA}" or "${context.activeConflicts[0].factB}"?`]
          : [],
      proposedActions: [],
      executionTimeMs: Date.now() - startTime,
    };
  }
}
