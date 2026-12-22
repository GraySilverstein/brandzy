import React from 'react';

interface TalosNotFoundProps {
  onReturnHome: () => void;
  onEnterWorkspace?: () => void;
  isLoggedIn?: boolean;
}

export const TalosNotFound: React.FC<TalosNotFoundProps> = ({
  onReturnHome,
  onEnterWorkspace,
  isLoggedIn = false,
}) => {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#09090b',
        color: '#f0ede8',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 24px',
        textAlign: 'center',
        fontFamily: 'var(--talos-font-body, system-ui, sans-serif)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Ambient background glow */}
      <div
        style={{
          position: 'absolute',
          top: '30%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: '480px',
          height: '480px',
          background: 'radial-gradient(circle, rgba(237, 229, 216, 0.05) 0%, rgba(9, 9, 11, 0) 70%)',
          pointerEvents: 'none',
        }}
      />

      <div style={{ position: 'relative', zIndex: 1, maxWidth: '520px' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '4px 12px',
            borderRadius: '9999px',
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            marginBottom: '24px',
          }}
        >
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'rgba(237, 229, 216, 0.85)' }} />
          <span style={{ fontSize: '11px', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'rgba(255, 255, 255, 0.65)', fontWeight: 600 }}>
            Error 404 · Unmapped Route
          </span>
        </div>

        <h1
          style={{
            fontSize: 'clamp(32px, 5vw, 48px)',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            margin: '0 0 16px 0',
            lineHeight: 1.15,
            color: '#ffffff',
          }}
        >
          Page not found.
        </h1>

        <p
          style={{
            fontSize: '15px',
            color: 'rgba(255, 255, 255, 0.6)',
            lineHeight: 1.6,
            margin: '0 0 32px 0',
          }}
        >
          The path you requested does not exist within the governed Brandzy operating environment. Please verify the URL or return to your commercial overview.
        </p>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onReturnHome}
            style={{
              padding: '12px 24px',
              borderRadius: '9999px',
              border: 'none',
              background: 'var(--talos-surface-light)',
              color: '#000000',
              fontWeight: 600,
              fontSize: '13px',
              cursor: 'pointer',
              transition: 'opacity 0.2s ease',
            }}
          >
            Return to Landing Page
          </button>

          {isLoggedIn && onEnterWorkspace && (
            <button
              type="button"
              onClick={onEnterWorkspace}
              style={{
                padding: '12px 24px',
                borderRadius: '9999px',
                border: '1px solid rgba(255, 255, 255, 0.18)',
                background: 'rgba(255, 255, 255, 0.05)',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              Open Workspace
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
