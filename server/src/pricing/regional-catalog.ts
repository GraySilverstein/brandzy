/**
 * Regional price books: plan identity is stable, regional price is a row.
 *
 * India has exactly four standard tiers + Enterprise custom.
 * International has exactly five standard tiers + Enterprise custom.
 * Marketing Premium exists ONLY in INTL, never in IN.
 */

export type Region = 'IN' | 'INTL';
export type BillingCurrency = 'INR' | 'USD';

export interface RegionalPlan {
  planKey: string;
  displayName: string;
  productCategory: 'marketing' | 'business_brain' | 'combined';
  region: Region;
  currency: BillingCurrency;
  monthlyMinorUnits: number | null; // null = custom quote
  annualMinorUnits: number | null;
  billingProvider: 'razorpay' | 'paddle' | 'custom';
  entitlements: Record<string, number | boolean>;
  seatLimit: number | null;
  designedFor: string;
  exclusions: string[];
  upgradePath: string | null;
}

export const INDIA_PLANS: RegionalPlan[] = [
  {
    planKey: 'marketing_starter',
    displayName: 'Marketing Starter',
    productCategory: 'marketing',
    region: 'IN',
    currency: 'INR',
    monthlyMinorUnits: 89900,
    annualMinorUnits: null,
    billingProvider: 'razorpay',
    entitlements: { content_generations: 200, campaigns: 3, social_connections: 2, image_generations: 50, performance_reports: 10, ai_calls: 200, workspaces: 1, seats: 2 },
    seatLimit: 2,
    designedFor: 'Solo founders and new businesses publishing their first campaigns.',
    exclusions: ['No Business Brain assessments', 'No automated uplift', 'No API access'],
    upgradePath: 'business_brain_starter',
  },
  {
    planKey: 'business_brain_starter',
    displayName: 'Business Brain Starter',
    productCategory: 'business_brain',
    region: 'IN',
    currency: 'INR',
    monthlyMinorUnits: 199900,
    annualMinorUnits: null,
    billingProvider: 'razorpay',
    entitlements: { business_assessments: 4, business_reports: 4, objectives: 10, document_pages: 200, ai_calls: 800, workspaces: 1, seats: 3 },
    seatLimit: 3,
    designedFor: 'Owner-run businesses that want a quarterly read on position and priorities.',
    exclusions: ['No marketing publishing', 'No automated uplift'],
    upgradePath: 'business_growth',
  },
  {
    planKey: 'business_growth',
    displayName: 'Business Growth',
    productCategory: 'combined',
    region: 'IN',
    currency: 'INR',
    monthlyMinorUnits: 499900,
    annualMinorUnits: null,
    billingProvider: 'razorpay',
    entitlements: { content_generations: 2000, campaigns: 25, social_connections: 6, business_assessments: 12, business_reports: 12, objectives: 50, ai_calls: 4000, automation_runs: 500, workspaces: 3, seats: 8 },
    seatLimit: 8,
    designedFor: 'Growing teams running marketing and Business Brain together.',
    exclusions: ['No dedicated success manager', 'No custom data residency'],
    upgradePath: 'talos_intelligence',
  },
  {
    planKey: 'talos_intelligence',
    displayName: 'Brandzy Intelligence',
    productCategory: 'combined',
    region: 'IN',
    currency: 'INR',
    monthlyMinorUnits: 999900,
    annualMinorUnits: null,
    billingProvider: 'razorpay',
    entitlements: { content_generations: 8000, campaigns: 100, social_connections: 20, business_assessments: 48, business_reports: 48, objectives: 200, ai_calls: 12000, automation_runs: 2500, voice_minutes: 300, workspaces: 10, seats: 20 },
    seatLimit: 20,
    designedFor: 'Multi-brand or high-volume operations needing full intelligence and execution.',
    exclusions: ['Fair-use applies to AI reasoning at this tier'],
    upgradePath: 'enterprise',
  },
  {
    planKey: 'enterprise',
    displayName: 'Enterprise',
    productCategory: 'combined',
    region: 'IN',
    currency: 'INR',
    monthlyMinorUnits: null,
    annualMinorUnits: null,
    billingProvider: 'custom',
    entitlements: { workspaces: 100, seats: 100 },
    seatLimit: null,
    designedFor: 'Custom scope, residency, procurement and approval workflows.',
    exclusions: ['Priced by written quote only'],
    upgradePath: null,
  },
];

export const INTL_PLANS: RegionalPlan[] = [
  {
    planKey: 'marketing_starter',
    displayName: 'Marketing Starter',
    productCategory: 'marketing',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: 1900,
    annualMinorUnits: null,
    billingProvider: 'paddle',
    entitlements: { content_generations: 200, campaigns: 3, social_connections: 2, image_generations: 50, performance_reports: 10, ai_calls: 200, workspaces: 1, seats: 2 },
    seatLimit: 2,
    designedFor: 'Solo founders publishing their first campaigns outside India.',
    exclusions: ['No Business Brain assessments', 'No automated uplift'],
    upgradePath: 'marketing_premium',
  },
  {
    planKey: 'business_brain_starter',
    displayName: 'Business Brain Starter',
    productCategory: 'business_brain',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: 3900,
    annualMinorUnits: null,
    billingProvider: 'paddle',
    entitlements: { business_assessments: 4, business_reports: 4, objectives: 10, document_pages: 200, ai_calls: 800, workspaces: 1, seats: 3 },
    seatLimit: 3,
    designedFor: 'Owner-run businesses that want a quarterly read on position and priorities.',
    exclusions: ['No marketing publishing at this tier'],
    upgradePath: 'business_growth',
  },
  {
    planKey: 'marketing_premium',
    displayName: 'Marketing Premium',
    productCategory: 'marketing',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: 4900,
    annualMinorUnits: null,
    billingProvider: 'paddle',
    entitlements: { content_generations: 1200, campaigns: 12, social_connections: 4, image_generations: 300, video_generations: 10, performance_reports: 40, ai_calls: 1500, automation_runs: 200, workspaces: 2, seats: 5 },
    seatLimit: 5,
    designedFor: 'Marketing-led teams that publish weekly and need automation, without Business Brain depth.',
    exclusions: ['No Business Brain assessments', 'No financial analysis depth of Business Growth'],
    upgradePath: 'business_growth',
  },
  {
    planKey: 'business_growth',
    displayName: 'Business Growth',
    productCategory: 'combined',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: 8900,
    annualMinorUnits: null,
    billingProvider: 'paddle',
    entitlements: { content_generations: 2000, campaigns: 25, social_connections: 6, business_assessments: 12, business_reports: 12, objectives: 50, ai_calls: 4000, automation_runs: 500, workspaces: 3, seats: 8 },
    seatLimit: 8,
    designedFor: 'Growing teams running marketing and Business Brain together.',
    exclusions: ['No dedicated success manager'],
    upgradePath: 'talos_intelligence',
  },
  {
    planKey: 'talos_intelligence',
    displayName: 'Brandzy Intelligence',
    productCategory: 'combined',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: 17900,
    annualMinorUnits: null,
    billingProvider: 'paddle',
    entitlements: { content_generations: 8000, campaigns: 100, social_connections: 20, business_assessments: 48, business_reports: 48, objectives: 200, ai_calls: 12000, automation_runs: 2500, voice_minutes: 300, workspaces: 10, seats: 20 },
    seatLimit: 20,
    designedFor: 'High-volume operations needing full intelligence and execution.',
    exclusions: ['Fair-use applies to AI reasoning at this tier'],
    upgradePath: 'enterprise',
  },
  {
    planKey: 'enterprise',
    displayName: 'Enterprise',
    productCategory: 'combined',
    region: 'INTL',
    currency: 'USD',
    monthlyMinorUnits: null,
    annualMinorUnits: null,
    billingProvider: 'custom',
    entitlements: { workspaces: 100, seats: 100 },
    seatLimit: null,
    designedFor: 'Custom scope, residency, procurement and approval workflows.',
    exclusions: ['Priced by written quote only'],
    upgradePath: null,
  },
];

export const ALL_REGIONAL_PLANS: RegionalPlan[] = [...INDIA_PLANS, ...INTL_PLANS];

/** Provisional simulation budgets. Assumptions, not invoices. */
export const COST_BUDGETS: Array<{ region: Region; planKey: string; currency: BillingCurrency; aiBudget: number; servicingBudget: number }> = [
  { region: 'INTL', planKey: 'marketing_starter', currency: 'USD', aiBudget: 35, servicingBudget: 90 },
  { region: 'INTL', planKey: 'marketing_premium', currency: 'USD', aiBudget: 150, servicingBudget: 200 },
  { region: 'INTL', planKey: 'business_brain_starter', currency: 'USD', aiBudget: 110, servicingBudget: 190 },
  { region: 'INTL', planKey: 'business_growth', currency: 'USD', aiBudget: 450, servicingBudget: 450 },
  { region: 'INTL', planKey: 'talos_intelligence', currency: 'USD', aiBudget: 1300, servicingBudget: 1200 },
  { region: 'IN', planKey: 'marketing_starter', currency: 'INR', aiBudget: 2500, servicingBudget: 7500 },
  { region: 'IN', planKey: 'business_brain_starter', currency: 'INR', aiBudget: 10000, servicingBudget: 15000 },
  { region: 'IN', planKey: 'business_growth', currency: 'INR', aiBudget: 35000, servicingBudget: 37000 },
  { region: 'IN', planKey: 'talos_intelligence', currency: 'INR', aiBudget: 110000, servicingBudget: 95000 },
];

export function plansForRegion(region: Region): RegionalPlan[] {
  return ALL_REGIONAL_PLANS.filter((p) => p.region === region);
}

export function standardPlansForRegion(region: Region): RegionalPlan[] {
  return plansForRegion(region).filter((p) => p.monthlyMinorUnits != null);
}
