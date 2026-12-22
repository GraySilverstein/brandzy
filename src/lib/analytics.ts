import posthog from 'posthog-js';
import { isAnalyticsAllowed, onConsentChange } from './consent';

/**
 * Product analytics (PostHog) — centralized, typed and consent-gated.
 *
 * Design constraints:
 *  - Initialized exactly once, here. No component or module may call
 *    `posthog.init` — use `initAnalytics()` from the app root and
 *    `getPostHogClient()` for the `PostHogProvider`.
 *  - Nothing is captured until the visitor grants analytics consent. The
 *    cookie banner (`consent.ts`) remains the single source of truth, and the
 *    SDK itself starts opted out (`opt_out_capturing_by_default`), so even a
 *    missed guard cannot send data.
 *  - Inert without `VITE_POSTHOG_KEY`: no init, no network calls, no errors.
 *  - Explicit events only: `autocapture` and automatic pageviews are off,
 *    session recording is disabled (merchant screens must never be recorded),
 *    and `trackPageView` sends the pathname only — query strings and hashes
 *    are stripped before anything leaves the browser.
 *  - Property values are sanitised: scalars only, length-capped, and any key
 *    matching token/secret/password/email/etc. is dropped before sending.
 *  - Failures are swallowed. Analytics must never break a flow or block UI.
 *
 * Privacy: never pass AI prompts/completions, merchant documents, customer
 * data, payment details, tokens or API keys as event properties. The event
 * catalogue below carries only feature names, categories, status flags and
 * safe identifiers (plan id, integration type, durations).
 */

/** Canonical product-event catalogue. Legacy names are kept so existing
 *  call sites keep working. */
export type TalosAnalyticsEvent =
  // Authentication
  | 'user_signed_up'
  | 'user_logged_in'
  | 'user_logged_out'
  // Onboarding
  | 'onboarding_started'
  | 'onboarding_completed'
  | 'onboarding_skipped'
  | 'business_profile_completed'
  // Marketing
  | 'campaign_created'
  | 'campaign_updated'
  | 'campaign_approved'
  | 'campaign_rejected'
  | 'campaign_published'
  // AI and intelligence
  | 'ai_generation_started'
  | 'ai_generation_completed'
  | 'ai_generation_failed'
  | 'report_generated'
  // Integrations
  | 'integration_connected'
  | 'integration_disconnected'
  | 'integration_connection_failed'
  // Affiliate (explicit referral clicks only — provider, tracking id, placement)
  | 'affiliate_referral_clicked'
  // Billing
  | 'subscription_viewed'
  | 'subscription_upgraded'
  | 'subscription_cancelled'
  // Governance
  | 'governance_assessment_started'
  | 'governance_assessment_completed'
  | 'governance_review_requested'
  // Legacy (kept for existing call sites)
  | 'signup_completed'
  | 'pricing_assessment_started'
  | 'pricing_assessment_completed'
  | 'pricing_recommendation_accepted'
  | 'standard_plans_revealed'
  | 'standard_plan_selected'
  | 'campaign_asset_approved'
  | 'workspace_opened';

const EVENTS: ReadonlySet<TalosAnalyticsEvent> = new Set<TalosAnalyticsEvent>([
  'user_signed_up',
  'user_logged_in',
  'user_logged_out',
  'onboarding_started',
  'onboarding_completed',
  'onboarding_skipped',
  'business_profile_completed',
  'campaign_created',
  'campaign_updated',
  'campaign_approved',
  'campaign_rejected',
  'campaign_published',
  'ai_generation_started',
  'ai_generation_completed',
  'ai_generation_failed',
  'report_generated',
  'integration_connected',
  'integration_disconnected',
  'integration_connection_failed',
  'affiliate_referral_clicked',
  'subscription_viewed',
  'subscription_upgraded',
  'subscription_cancelled',
  'governance_assessment_started',
  'governance_assessment_completed',
  'governance_review_requested',
  'signup_completed',
  'pricing_assessment_started',
  'pricing_assessment_completed',
  'pricing_recommendation_accepted',
  'standard_plans_revealed',
  'standard_plan_selected',
  'campaign_asset_approved',
  'workspace_opened',
]);

const SENSITIVE_KEY =
  /token|secret|password|email|phone|card|api[_-]?key|authorization|cookie|session|access|credential|customer|prompt|completion|document/i;
const MAX_STRING = 120;
const MAX_PROPERTIES = 12;

export type AnalyticsProperties = Record<string, unknown>;

/** Only scalars survive; sensitive keys are dropped rather than masked. */
export function sanitizeProperties(input: AnalyticsProperties = {}): AnalyticsProperties {
  const out: AnalyticsProperties = {};
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count >= MAX_PROPERTIES) break;
    if (SENSITIVE_KEY.test(key)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      out[key] = value.slice(0, MAX_STRING);
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        out[key] = value;
        count += 1;
      }
      continue;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .slice(0, 8) as unknown[];
    } else {
      // objects are deliberately dropped (no accidental PII)
      continue;
    }
    count += 1;
  }
  return out;
}

// Reads a build-time env var in the browser (Vite) and, as a fallback,
// `process.env` under plain node (scripts/tests). Never throws.
function envVar(name: string): string | undefined {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> } | undefined)?.env;
    const fromMeta = metaEnv?.[name];
    if (typeof fromMeta === 'string' && fromMeta.trim()) return fromMeta.trim();
  } catch {
    /* bundler without import.meta.env — fall through */
  }
  try {
    const fromProc = (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env?.[name];
    if (typeof fromProc === 'string' && fromProc.trim()) return fromProc.trim();
  } catch {
    /* ignore */
  }
  return undefined;
}

// Primary `VITE_POSTHOG_KEY`, falling back to the pre-existing
// `VITE_POSTHOG_PROJECT_TOKEN` already populated in this workspace's `.env`.
// The example file documents both; neither value is ever logged or exposed.
function posthogKey(): string | undefined {
  return envVar('VITE_POSTHOG_KEY') ?? envVar('VITE_POSTHOG_PROJECT_TOKEN');
}

function posthogHost(): string {
  const host = envVar('VITE_POSTHOG_HOST') || 'https://us.i.posthog.com';
  return host.replace(/\/+$/, '');
}

let initialized = false;
let subscribed = false;
/** Identity requested before consent was granted; replayed on opt-in. */
let pendingIdentity: { userId: string; organizationId?: string } | null = null;

function captureAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  if (!initialized || !posthogKey()) return false;
  return isAnalyticsAllowed();
}

/**
 * Initialize PostHog exactly once. Safe to call repeatedly (React StrictMode
 * double-mount included): subsequent calls are no-ops. Returns whether the
 * SDK was initialized.
 */
export function initAnalytics(): boolean {
  if (initialized || typeof window === 'undefined') return initialized;
  initialized = true;

  const key = posthogKey();
  if (!key) return false;

  try {
    posthog.init(key, {
      api_host: posthogHost(),
      // Consent-gated: stay opted out until the visitor accepts analytics.
      opt_out_capturing_by_default: true,
      // Explicit events only — no automatic click/element capture.
      autocapture: false,
      // Pageviews are sent manually via trackPageView (pathname only).
      capture_pageview: false,
      // Merchant screens must never be recorded.
      disable_session_recording: true,
      respect_dnt: true,
    });
  } catch {
    return false;
  }

  if (!subscribed) {
    subscribed = true;
    onConsentChange((prefs) => {
      try {
        if (prefs.analytics) {
          posthog.opt_in_capturing();
          if (pendingIdentity) {
            const { userId, organizationId } = pendingIdentity;
            pendingIdentity = null;
            identifyUser(userId, organizationId);
          }
        } else {
          posthog.opt_out_capturing();
        }
      } catch {
        /* analytics must never surface errors to the user */
      }
    });
  }

  // Consent may already predate this init (returning visitor).
  try {
    if (isAnalyticsAllowed()) posthog.opt_in_capturing();
  } catch {
    /* ignore */
  }

  return true;
}

/** The shared client for `PostHogProvider`. Call `initAnalytics()` first. */
export function getPostHogClient(): typeof posthog {
  return posthog;
}

/**
 * Record a product event. Returns false when the event was not sent
 * (unknown name, analytics disabled, or no key configured).
 */
export function trackEvent(event: TalosAnalyticsEvent, properties: AnalyticsProperties = {}): boolean {
  try {
    if (!EVENTS.has(event)) return false;
    if (!captureAllowed()) return false;
    posthog.capture(event, { ...sanitizeProperties(properties), $lib: 'brandzy-web' });
    return true;
  } catch {
    return false;
  }
}

/** Legacy alias — kept so existing call sites keep working. */
export function track(event: TalosAnalyticsEvent, properties: AnalyticsProperties = {}): boolean {
  return trackEvent(event, properties);
}

/**
 * Identify the signed-in user with the stable internal user id (never an
 * email address). When an organization is active it is attached as a group
 * so events stay tenant-scoped. Identification is consent-gated like every
 * other capture; an identity requested pre-consent is replayed on opt-in.
 */
export function identifyUser(userId: string, organizationId?: string): boolean {
  const id = (userId || '').trim();
  if (!id) return false;
  if (typeof window === 'undefined' || !initialized || !posthogKey()) return false;
  try {
    if (!isAnalyticsAllowed()) {
      pendingIdentity = { userId: id, organizationId };
      return false;
    }
    posthog.identify(id);
    if (organizationId && organizationId.trim()) {
      posthog.group('organization', organizationId.trim());
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Break the link between future events and the signed-out user. Call after
 * recording `user_logged_out` so the logout event keeps its identity.
 */
export function resetAnalytics(): void {
  pendingIdentity = null;
  try {
    if (initialized && posthogKey()) posthog.reset();
  } catch {
    /* ignore */
  }
}

/**
 * Manual page-view tracking for Brandzy's state-driven navigation (there is no
 * URL router for landing/workspace). Only the view name and origin are sent;
 * query strings and hashes are never captured.
 */
export function trackPageView(view: string, properties: AnalyticsProperties = {}): boolean {
  try {
    if (!captureAllowed()) return false;
    const name = (view || '').trim().slice(0, MAX_STRING) || 'unknown';
    let url: string | undefined;
    try {
      const loc = window.location;
      url = `${loc.origin}${loc.pathname}`;
    } catch {
      url = undefined;
    }
    posthog.capture('$pageview', {
      ...sanitizeProperties(properties),
      $lib: 'brandzy-web',
      view: name,
      ...(url ? { $current_url: url } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

/** Compatibility no-op: the SDK sends with keepalive; nothing is queued. */
export function flushAnalytics(): void {}

/** Diagnostics for the operator: never exposes the key itself. */
export function analyticsStatus(): { configured: boolean; consent: boolean; queued: number } {
  let optedOut = true;
  try {
    if (initialized && typeof posthog.has_opted_out_capturing === 'function') {
      optedOut = posthog.has_opted_out_capturing();
    } else {
      optedOut = !isAnalyticsAllowed();
    }
  } catch {
    optedOut = !isAnalyticsAllowed();
  }
  void optedOut;
  return { configured: Boolean(posthogKey()), consent: isAnalyticsAllowed(), queued: 0 };
}
