/**
 * Shared onboarding wizard step machine (DOM-free, unit-testable).
 *
 * Single source of truth for the 5-step signup journey. TalosModal renders
 * from this module so the progress header, progress bars, validation and
 * navigation can never disagree about the step count again.
 */

export interface OnboardingStepDef {
  step: number;
  /** Group label shown in the progress header. */
  group: 'PACKAGE SELECTION & CHECKOUT' | 'POST-PAYMENT WORKSPACE SETUP';
  /** Short label for progress-bar accessibility. */
  label: string;
}

export const ONBOARDING_STEPS: readonly OnboardingStepDef[] = [
  { step: 1, group: 'PACKAGE SELECTION & CHECKOUT', label: 'Business details' },
  { step: 2, group: 'PACKAGE SELECTION & CHECKOUT', label: 'Package recommendation' },
  { step: 3, group: 'PACKAGE SELECTION & CHECKOUT', label: 'Checkout and payment' },
  { step: 4, group: 'POST-PAYMENT WORKSPACE SETUP', label: 'Goals and resources' },
  { step: 5, group: 'POST-PAYMENT WORKSPACE SETUP', label: 'Integrations' },
] as const;

export const TOTAL_ONBOARDING_STEPS = ONBOARDING_STEPS.length;

export function stepDef(step: number): OnboardingStepDef {
  const def = ONBOARDING_STEPS.find((s) => s.step === step);
  if (!def) throw new Error(`Unknown onboarding step: ${step}`);
  return def;
}

/** Header text: `GROUP · STEP n OF total` — computed, never hardcoded. */
export function progressHeaderText(step: number): string {
  const def = stepDef(step);
  return `${def.group} · STEP ${def.step} OF ${TOTAL_ONBOARDING_STEPS}`;
}

export interface WizardGateState {
  businessName: string;
  paymentVerified: boolean;
  goals: string[];
}

export type GateResult = { ok: true } | { ok: false; reason: string };

/**
 * Whether the wizard may advance FROM the given step. Reasons are
 * user-facing and rendered next to the Next control.
 */
export function canAdvanceFromStep(step: number, state: WizardGateState): GateResult {
  switch (step) {
    case 1:
      return state.businessName.trim()
        ? { ok: true }
        : { ok: false, reason: 'Please provide a business name before continuing.' };
    case 2:
      return { ok: true };
    case 3:
      return state.paymentVerified
        ? { ok: true }
        : { ok: false, reason: 'Complete server-side payment verification to continue.' };
    case 4:
      return state.goals.length > 0
        ? { ok: true }
        : { ok: false, reason: 'Select at least one commercial objective to continue.' };
    case 5:
      return { ok: true };
    default:
      return { ok: false, reason: `Unknown step: ${step}.` };
  }
}

export function nextStep(step: number): number {
  return Math.min(step + 1, TOTAL_ONBOARDING_STEPS);
}

export function prevStep(step: number): number {
  return Math.max(step - 1, 1);
}

/** Post-payment steps require a verified payment; never trust restored state. */
export function requiresVerifiedPayment(step: number): boolean {
  return step >= 4;
}

// ---------------------------------------------------------------------------
// Pre-payment progress persistence (localStorage). Only field values and
// steps 1-3 are restored; payment verification is NEVER restored — a
// reopened wizard always re-verifies against the backend.
// ---------------------------------------------------------------------------

export interface PersistedWizardProgress {
  version: 1;
  step: number;
  businessName: string;
  pathType: 'new_business' | 'existing_business';
  businessType: string;
  stage: string;
  country: string;
  currency: 'INR' | 'USD';
  expectedScale: string;
  selectedPlanId: 'starter' | 'premium' | 'enterprise';
  websiteUrl: string;
  selectedGoals: string[];
  existingResources: string[];
}

const STORAGE_KEY = 'brandzy_onboarding_progress_v1';

export function clampRestoredStep(step: unknown): 1 | 2 | 3 {
  return step === 2 || step === 3 ? step : 1;
}

export function serializeProgress(p: PersistedWizardProgress): string {
  return JSON.stringify({ ...p, version: 1 });
}

export function parseProgress(raw: string | null): PersistedWizardProgress | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<PersistedWizardProgress>;
    if (data.version !== 1) return null;
    return {
      version: 1,
      step: clampRestoredStep(data.step),
      businessName: typeof data.businessName === 'string' ? data.businessName : '',
      pathType: data.pathType === 'existing_business' ? 'existing_business' : 'new_business',
      businessType: typeof data.businessType === 'string' ? data.businessType : 'dtc_ecommerce',
      stage: typeof data.stage === 'string' ? data.stage : 'early_growth',
      country: typeof data.country === 'string' ? data.country : 'India',
      currency: data.currency === 'USD' ? 'USD' : 'INR',
      expectedScale: typeof data.expectedScale === 'string' ? data.expectedScale : 'up_to_3_campaigns',
      selectedPlanId: data.selectedPlanId === 'enterprise' ? 'enterprise' : data.selectedPlanId === 'premium' ? 'premium' : 'starter',
      websiteUrl: typeof data.websiteUrl === 'string' ? data.websiteUrl : '',
      selectedGoals: Array.isArray(data.selectedGoals) ? data.selectedGoals.filter((g): g is string => typeof g === 'string') : ['acquire_customers'],
      existingResources: Array.isArray(data.existingResources) ? data.existingResources.filter((g): g is string => typeof g === 'string') : [],
    };
  } catch {
    return null;
  }
}

/** Minimal storage surface so this module needs no DOM lib types. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadProgress(storage: Pick<StorageLike, 'getItem'>): PersistedWizardProgress | null {
  try {
    return parseProgress(storage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveProgress(storage: Pick<StorageLike, 'setItem' | 'removeItem'>, p: PersistedWizardProgress): void {
  try {
    // Never persist post-payment steps: reopening always lands on a
    // pre-payment step and re-verifies payment against the backend.
    const safe: PersistedWizardProgress = { ...p, step: clampRestoredStep(p.step) };
    storage.setItem(STORAGE_KEY, serializeProgress(safe));
  } catch {
    // Private-mode storage failures must not break the wizard.
  }
}

export function clearProgress(storage: Pick<StorageLike, 'removeItem'>): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
