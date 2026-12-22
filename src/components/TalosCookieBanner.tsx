import React, { useState, useEffect } from 'react';

export type CookieConsentType = 'all' | 'essential_only' | 'custom';

interface CookiePreferences {
  essential: boolean;
  analytics: boolean;
  marketing: boolean;
}

const STORAGE_KEY = 'brandzy_cookie_consent_v1';

export const TalosCookieBanner: React.FC<{
  onOpenPrivacyNotice: () => void;
}> = ({ onOpenPrivacyNotice }) => {
  const [isVisible, setIsVisible] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const [preferences, setPreferences] = useState<CookiePreferences>({
    essential: true, // Always required for sessions and CSRF
    analytics: false,
    marketing: false,
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        setIsVisible(true);
      } else {
        const parsed = JSON.parse(saved);
        applyCookieRestrictions(parsed);
      }
    } catch {
      setIsVisible(true);
    }
  }, []);

  const applyCookieRestrictions = (prefs: CookiePreferences) => {
    (window as any).__BRANDZY_COOKIE_PREFS__ = prefs;
    // Dispatch event so any telemetry or third party knows whether marketing/analytics are allowed
    window.dispatchEvent(new CustomEvent('brandzy_cookie_consent_updated', { detail: prefs }));
  };

  const saveConsent = (prefs: CookiePreferences) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage error
    }
    applyCookieRestrictions(prefs);
    setIsVisible(false);
  };

  const handleAcceptAll = () => {
    const allPrefs: CookiePreferences = {
      essential: true,
      analytics: true,
      marketing: true,
    };
    saveConsent(allPrefs);
  };

  const handleEssentialOnly = () => {
    const essentialPrefs: CookiePreferences = {
      essential: true,
      analytics: false,
      marketing: false,
    };
    saveConsent(essentialPrefs);
  };

  const handleSaveCustom = () => {
    saveConsent({ ...preferences, essential: true });
  };

  if (!isVisible) return null;

  return (
    <div
      role="region"
      aria-label="Cookie and Privacy Consent"
      style={{
        position: 'fixed',
        bottom: '24px',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'calc(100% - 48px)',
        maxWidth: '720px',
        background: '#0d0d0e',
        border: '1px solid rgba(255, 255, 255, 0.14)',
        borderRadius: '16px',
        padding: '20px 24px',
        zIndex: 9999,
        boxShadow: '0 20px 48px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(255, 255, 255, 0.05)',
        backdropFilter: 'blur(16px)',
        color: '#f0ede8',
        fontFamily: 'var(--talos-font-body, system-ui, sans-serif)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
              <span
                style={{
                  display: 'inline-block',
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: 'rgba(237, 229, 216, 0.85)',
                }}
              />
              <span
                style={{
                  fontSize: '11px',
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  color: 'rgba(255, 255, 255, 0.7)',
                }}
              >
                Data Privacy &amp; Cookie Consent
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.55, color: 'rgba(255, 255, 255, 0.78)' }}>
              Brandzy uses strictly necessary technical cookies to maintain secure sessions and tenant boundaries. We do
              not track operational business records across third parties without explicit authorization.{' '}
              <button
                type="button"
                onClick={onOpenPrivacyNotice}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#ffffff',
                  textDecoration: 'underline',
                  padding: 0,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                How Brandzy handles your data
              </button>
            </p>
          </div>
        </div>

        {showCustomize && (
          <div
            style={{
              padding: '12px 14px',
              background: 'rgba(255, 255, 255, 0.03)',
              borderRadius: '8px',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              fontSize: '12px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontWeight: 600, color: '#ffffff' }}>Strictly Essential Cookies</span>
                <p style={{ margin: 0, color: 'rgba(255, 255, 255, 0.5)', fontSize: '11px' }}>
                  Required for user authentication, API correlation, and CSRF protection. Always enabled.
                </p>
              </div>
              <span style={{ fontSize: '11px', color: 'rgba(237, 229, 216, 0.9)', fontWeight: 600 }}>Active</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontWeight: 600, color: '#ffffff' }}>Telemetry &amp; Usage Metrics</span>
                <p style={{ margin: 0, color: 'rgba(255, 255, 255, 0.5)', fontSize: '11px' }}>
                  Anonymous error rates and execution latency diagnostics to verify system health.
                </p>
              </div>
              <input
                type="checkbox"
                checked={preferences.analytics}
                onChange={(e) => setPreferences({ ...preferences, analytics: e.target.checked })}
                style={{ cursor: 'pointer', accentColor: '#ffffff' }}
              />
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => setShowCustomize((prev) => !prev)}
            style={{
              padding: '7px 14px',
              fontSize: '12px',
              borderRadius: '8px',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              background: 'transparent',
              color: 'rgba(255, 255, 255, 0.8)',
              cursor: 'pointer',
              fontWeight: 500,
            }}
          >
            {showCustomize ? 'Hide Preferences' : 'Customize'}
          </button>

          {showCustomize ? (
            <button
              type="button"
              onClick={handleSaveCustom}
              style={{
                padding: '7px 16px',
                fontSize: '12px',
                borderRadius: '8px',
                border: 'none',
                background: 'var(--talos-surface-light)',
                color: '#000000',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Save Custom Choices
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleEssentialOnly}
                style={{
                  padding: '7px 14px',
                  fontSize: '12px',
                  borderRadius: '8px',
                  border: '1px solid rgba(255, 255, 255, 0.16)',
                  background: 'rgba(255, 255, 255, 0.05)',
                  color: '#ffffff',
                  cursor: 'pointer',
                  fontWeight: 500,
                }}
              >
                Essential Only
              </button>
              <button
                type="button"
                onClick={handleAcceptAll}
                style={{
                  padding: '7px 16px',
                  fontSize: '12px',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'var(--talos-surface-light)',
                  color: '#000000',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                Accept All
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
