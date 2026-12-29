export const SERVICE_SLUGS: string[];
export const SERVICE_TITLES: Record<string, string>;
export const LIMITS: {
  nameMin: number;
  nameMax: number;
  emailMax: number;
  companyMax: number;
  websiteMax: number;
  messageMin: number;
  messageMax: number;
  sourceMax: number;
  pageUrlMax: number;
};
export const DEDUPE_WINDOW_MS: number;
export const RATE_WINDOW_MS: number;
export const RATE_MAX_PER_WINDOW: number;
export const MIN_FORM_FILL_MS: number;
export const CONSENT_VERSION: string;

export interface EnquiryPayload {
  name?: unknown;
  email?: unknown;
  company?: unknown;
  websiteUrl?: unknown;
  serviceSlug?: unknown;
  message?: unknown;
  consent?: unknown;
  hpField?: unknown;
  source?: unknown;
  pageUrl?: unknown;
  elapsedMs?: unknown;
}

export interface EnquiryValue {
  name: string;
  email: string;
  company: string;
  websiteUrl: string;
  serviceSlug: string;
  serviceTitle: string;
  message: string;
  consent: true;
  source: string;
  pageUrl: string;
}

export interface ValidationResult {
  ok: boolean;
  bot: boolean;
  errors: Record<string, string>;
  value: EnquiryValue | null;
}

export function normalizeEmail(value: unknown): string;
export function normalizeWebsiteUrl(value: unknown): string | null;
export function validateEnquiry(
  payload: unknown,
  meta?: { elapsedMs?: number },
): ValidationResult;
export function hashKey(value: unknown): string;
export function buildDedupeKey(value: { email?: unknown; serviceSlug?: unknown; message?: unknown }): string;
export function buildRateLimitKey(email: unknown, now?: number): string;
export function escapeHtml(value: unknown): string;
