/**
 * Progressive-onboarding helpers (pure, DOM-free).
 *
 * The backend already computes per-capability setup state
 * (`GET /api/setup/state`); the workspace only needs to *present* it.
 * These helpers turn that state into greeting copy and next-step routing
 * without inventing progress percentages or readiness claims.
 */

export type SetupNextTarget = 'brain' | 'sources' | 'billing' | 'discovery';

export interface SetupNextStepLike {
  id: string;
  label: string;
  detail: string;
  kind: 'answer_question' | 'connect_source' | 'import_csv' | 'run_assessment' | 'complete_checkout' | 'none';
  target: SetupNextTarget;
  connectorId?: string;
}

/** Where the workspace can perform a setup next step. */
export type NextStepDestination =
  | { kind: 'brain' }
  | { kind: 'view'; view: 'sources' | 'settings' | 'intelligence' }
  | { kind: 'discovery' }
  | { kind: 'none' };

/**
 * Route a setup next step to something the workspace can actually do.
 * - brain: open the Business Brain window (conversational discovery).
 * - sources: the Workspace → Sources view (OAuth connect flow lives there).
 * - billing: the Workspace → Settings view (plan/billing lives there).
 * - discovery: the public /discovery surface (assessments + objectives).
 * - none: no action to route.
 */
export function nextStepDestination(step: SetupNextStepLike | null | undefined): NextStepDestination {
  if (!step || step.kind === 'none') return { kind: 'none' };
  switch (step.target) {
    case 'brain':
      return { kind: 'brain' };
    case 'sources':
      return { kind: 'view', view: 'sources' };
    case 'billing':
      return { kind: 'view', view: 'settings' };
    case 'discovery':
      return { kind: 'discovery' };
    default:
      return { kind: 'none' };
  }
}

/** First actionable next step (skips informational `none` entries). */
export function firstActionableStep(
  steps: SetupNextStepLike[] | null | undefined
): SetupNextStepLike | null {
  if (!Array.isArray(steps)) return null;
  return steps.find((s) => s && s.kind !== 'none') ?? null;
}

/** Time-of-day greeting from the merchant's local clock. */
export function daypartGreeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}
