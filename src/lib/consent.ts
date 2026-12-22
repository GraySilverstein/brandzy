// Frontend consent enforcement: single source of truth for cookie prefs.
// TalosCookieBanner persists prefs to localStorage and dispatches
// brandzy_cookie_consent_updated. All non-essential tracking must consult
// these helpers — never read localStorage directly.

export interface CookiePrefs {
  essential: boolean;
  analytics: boolean;
  marketing: boolean;
}

const STORAGE_KEY = 'brandzy_cookie_consent_v1';

export function readCookiePrefs(): CookiePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { essential: true, analytics: false, marketing: false };
    const p = JSON.parse(raw);
    return {
      essential: true,
      analytics: Boolean(p.analytics),
      marketing: Boolean(p.marketing),
    };
  } catch {
    return { essential: true, analytics: false, marketing: false };
  }
}

export function isAnalyticsAllowed(): boolean {
  return readCookiePrefs().analytics === true;
}

export function isMarketingAllowed(): boolean {
  return readCookiePrefs().marketing === true;
}

/** No-op telemetry guard: drops non-essential events when consent is absent. */
export function guardTelemetry(event: string, _payload: Record<string, unknown> = {}): boolean {
  if (isAnalyticsAllowed()) return true;
  if (typeof console !== 'undefined' && typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production') {
    console.debug(`[consent] telemetry blocked (no analytics consent): ${event}`);
  }
  return false;
}

/** Marketing guard: blocks marketing automation when consent is absent. */
export function guardMarketing(_action: string): boolean {
  if (isMarketingAllowed()) return true;
  return false;
}

export function onConsentChange(cb: (prefs: CookiePrefs) => void): () => void {
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<CookiePrefs>).detail;
    if (detail) cb({ essential: true, analytics: Boolean(detail.analytics), marketing: Boolean(detail.marketing) });
  };
  window.addEventListener('brandzy_cookie_consent_updated', handler as EventListener);
  return () => window.removeEventListener('brandzy_cookie_consent_updated', handler as EventListener);
}
