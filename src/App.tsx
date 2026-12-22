import React, { useState, useEffect, Suspense } from 'react';
import { AmbientLightField } from './components/AmbientLightField';
import { TalosBackdrop } from './components/TalosBackdrop';
import { TalosNav } from './components/TalosNav';
import { TalosHero } from './components/TalosHero';
import { TalosProduct } from './components/TalosProduct';
import { TalosClients } from './components/TalosClients';
import { TalosProductFeatures } from './components/TalosProductFeatures';
import { TalosSolutions } from './components/TalosSolutions';
import { TalosBenefits } from './components/TalosBenefits';
import { TalosPricing } from './components/TalosPricing';
import { TalosClosingFooter } from './components/TalosClosingFooter';
import { TalosModal } from './components/TalosModal';
// Workspace is only reachable after sign-in: split it out of the initial bundle
// so landing visitors never download it. No visual change — same component,
// loaded on demand with a minimal fallback while the chunk arrives.
const TalosProductExplorer = React.lazy(() =>
  import('./components/TalosProductExplorer').then((m) => ({ default: m.TalosProductExplorer }))
);
// Isolated Clasy-inspired premium dashboard study — never touches workspace state.
const ClasyInspiredDashboard = React.lazy(() =>
  import('./components/ClasyInspiredDashboard').then((m) => ({ default: m.ClasyInspiredDashboard }))
);
// Operator console. Split out of the public bundle: it is never part of the
// marketing surface, and the server denies non-platform users regardless.
const TalosPlatformConsole = React.lazy(() =>
  import('./components/TalosPlatformConsole').then((m) => ({ default: m.TalosPlatformConsole }))
);
// Stage 8 super-admin observability dashboard. Same gating as the platform
// console: /api/platform decides; rendering here is not the security control.
const PlatformAdminDashboard = React.lazy(() =>
  import('./pages/PlatformAdminDashboard').then((m) => ({ default: m.PlatformAdminDashboard }))
);
// Business Discovery. Public and free, so it is split from the landing bundle
// and only loaded when /discovery is opened.
const TalosDiscovery = React.lazy(() =>
  import('./components/TalosDiscovery').then((m) => ({ default: m.TalosDiscovery }))
);
import { TalosCookieBanner } from './components/TalosCookieBanner';
import { TalosLegalModals, type LegalModalTab } from './components/TalosLegalModals';
import { TalosNotFound } from './components/TalosNotFound';
import { TalosWindowProvider } from './components/window/TalosWindow';
import { TalosBrainWindow } from './components/window/TalosBrainWindow';
import { TalosResetPasswordWindow } from './components/window/TalosResetPasswordWindow';
import { useScrollReveal } from './lib/useScrollReveal';
import { initAnalytics, track, trackPageView } from './lib/analytics';
import { AuthProvider, useAuth } from './lib/auth-context';
import { CurrencyProvider } from './lib/currency-context';
import './App.css';

const TalosAppContent: React.FC = () => {
  const { currentUser } = useAuth();
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'signup' | 'login'>('signup');
  const [viewWorkspace, setViewWorkspace] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalModalTab>('data_handling');
  const [isNotFound, setIsNotFound] = useState(false);
  const [viewPlatform, setViewPlatform] = useState(false);
  const [viewPlatformAdmin, setViewPlatformAdmin] = useState(false);
  const [viewDiscovery, setViewDiscovery] = useState(false);
  // /reset-password: the page a recovery email links to. It carries a single-use
  // token, so it is opened as a window instead of a marketing route.
  const [resetOpen, setResetOpen] = useState(false);
  const [resetToken, setResetToken] = useState('');
  // Fresh post-payment arrivals land in the workspace with the Brain open:
  // the profile exists, so the first briefing is immediate and setup
  // continues conversationally instead of through another form.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const welcome = () => {
      setViewWorkspace(true);
      setBrainOpen(true);
      if (typeof window !== 'undefined') {
        const p = window.location.pathname.toLowerCase().replace(/\/$/, '');
        if (p !== '/workspace' && !p.startsWith('/workspace/')) {
          window.history.pushState({}, '', `/workspace${window.location.search}`);
        }
      }
    };
    window.addEventListener('brandzy:welcome-brain', welcome);
    return () => window.removeEventListener('brandzy:welcome-brain', welcome);
  }, []);
  // Workspace → Discovery handoff (Phase 2): the dashboard greeting routes a
  // `run_assessment` next step here. Discovery unmounts the workspace and
  // takes over the URL; exiting it returns to landing as before.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const open = () => {
      setViewWorkspace(false);
      setViewDiscovery(true);
      window.history.pushState({}, '', '/discovery');
    };
    window.addEventListener('brandzy:open-discovery', open);
    return () => window.removeEventListener('brandzy:open-discovery', open);
  }, []);
  // The Business Brain is a window over the workspace, not a separate product:
  // one shared intelligence layer reachable from anywhere the owner is working.
  const [brainOpen, setBrainOpen] = useState(false);
  useScrollReveal();

  // PostHog product analytics: consent-gated and inert without a key.
  useEffect(() => {
    initAnalytics();
  }, []);

  useEffect(() => {
    if (viewWorkspace) {
      track('workspace_opened');
      trackPageView('workspace');
    } else {
      trackPageView('landing');
    }
  }, [viewWorkspace]);

  // Back/forward across the workspace boundary: leaving /workspace/* for a
  // non-workspace URL exits the workspace; arriving at one (signed in) opens
  // it. Sub-destination moves inside the workspace are owned by the
  // workspace router and do not remount anything here.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncWorkspaceWithUrl = () => {
      const p = window.location.pathname.toLowerCase().replace(/\/$/, '');
      const atWorkspace = p === '/workspace' || p.startsWith('/workspace/');
      if (!atWorkspace) setViewWorkspace(false);
      else if (currentUser) setViewWorkspace(true);
    };
    window.addEventListener('popstate', syncWorkspaceWithUrl);
    return () => window.removeEventListener('popstate', syncWorkspaceWithUrl);
  }, [currentUser]);

  // Route & Deep-Link Detection
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const path = window.location.pathname.toLowerCase().replace(/\/$/, '');
    const atWorkspace = path === '/workspace' || path.startsWith('/workspace/');
    const validPaths = [
      '',
      '/',
      '/signup',
      '/login',
      '/onboarding',
      '/workspace',
      '/privacy',
      '/terms',
      '/cookies',
      '/how-brandzy-handles-your-data',
      '/how-talos-handles-your-data',
      '/trust',
      '/governance',
      '/clasy-preview',
      '/platform',
      '/platform-admin',
      '/discovery',
      '/reset-password',
    ];

    if (path.length > 1 && !validPaths.includes(path) && !atWorkspace && !path.startsWith('/api')) {
      setIsNotFound(true);
      return;
    }

    if (path === '/how-brandzy-handles-your-data' || path === '/how-talos-handles-your-data') {
      if (path === '/how-talos-handles-your-data' && typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/how-brandzy-handles-your-data');
      }
      setLegalModalTab('data_handling');
      setLegalModalOpen(true);
    } else if (path === '/privacy') {
      setLegalModalTab('privacy_policy');
      setLegalModalOpen(true);
    } else if (path === '/terms') {
      setLegalModalTab('terms_of_service');
      setLegalModalOpen(true);
    } else if (path === '/cookies') {
      setLegalModalTab('cookie_policy');
      setLegalModalOpen(true);
    } else if (path === '/trust' || path === '/governance') {
      setLegalModalTab('trust_center');
      setLegalModalOpen(true);
    } else if (path === '/signup' || path === '/onboarding') {
      setModalMode('signup');
      setModalOpen(true);
    } else if (path === '/login') {
      setModalMode('login');
      setModalOpen(true);
    } else if (atWorkspace) {
      if (currentUser) {
        setViewWorkspace(true);
      } else {
        setModalMode('login');
        setModalOpen(true);
      }
    } else if (path === '/platform') {
      // Rendering is not the gate: /api/platform decides. A signed-out visitor
      // simply sees the restricted state instead of a sign-in wall.
      setViewPlatform(true);
    } else if (path === '/platform-admin') {
      setViewPlatformAdmin(true);
    } else if (path === '/discovery') {
      setViewDiscovery(true);
    } else if (path === '/reset-password') {
      // The token stays in memory only: it is never put in storage or analytics.
      setResetToken(new URLSearchParams(window.location.search).get('token') ?? '');
      setResetOpen(true);
    }
  }, [currentUser]);

  const closeResetPassword = () => {
    setResetOpen(false);
    setResetToken('');
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
  };

  const goToSignInFromReset = () => {
    closeResetPassword();
    setModalMode('login');
    setModalOpen(true);
  };

  const handleOpenModal = (mode: 'signup' | 'login' = 'signup') => {
    setModalMode(mode);
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    setModalOpen(false);
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase().replace(/\/$/, '');
      if (p === '/signup' || p === '/login' || p === '/onboarding') {
        window.history.replaceState({}, '', '/');
      }
    }
  };

  const handleEnterWorkspace = () => {
    setModalOpen(false);
    setViewWorkspace(true);
    // Enter at the canonical workspace URL so refresh/deep-link keeps the
    // merchant inside the workspace (query string preserved for flows).
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase().replace(/\/$/, '');
      if (p !== '/workspace' && !p.startsWith('/workspace/')) {
        window.history.pushState({}, '', `/workspace${window.location.search}`);
      }
    }
  };

  const handleExitToLanding = () => {
    setViewWorkspace(false);
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      if (p === '/workspace' || p.startsWith('/workspace/')) {
        window.history.pushState({}, '', `/${window.location.search}`);
      }
    }
  };

  const handleOpenLegalModal = (tab: LegalModalTab = 'data_handling') => {
    setLegalModalTab(tab);
    setLegalModalOpen(true);
  };

  // Isolated Clasy-inspired study: no workspace state, no auth gating.
  // Reachable at /clasy-preview for visual evaluation only.
  if (typeof window !== 'undefined' && window.location.pathname.toLowerCase().replace(/\/$/, '') === '/clasy-preview') {
    return (
      <div id="pwb-body-wrap" className="talos-body-wrap">
        <TalosBackdrop mode="workspace" />
        <AmbientLightField />
        <Suspense
          fallback={
            <main id="main-content" className="talos-main-container">
              <p>Loading dashboard study…</p>
            </main>
          }
        >
          <ClasyInspiredDashboard />
        </Suspense>
      </div>
    );
  }

  if (resetOpen) {
    return (
      <div id="pwb-body-wrap" className="talos-body-wrap">
        <TalosBackdrop mode="workspace" />
        <AmbientLightField />
        <TalosResetPasswordWindow
          token={resetToken}
          onClose={closeResetPassword}
          onGoToSignIn={goToSignInFromReset}
        />
        <TalosCookieBanner onOpenPrivacyNotice={() => handleOpenLegalModal('data_handling')} />
      </div>
    );
  }

  if (viewDiscovery) {
    const exitDiscovery = () => {
      setViewDiscovery(false);
      window.history.pushState({}, '', '/');
    };

    return (
      <div id="pwb-body-wrap" className="talos-body-wrap">
        {/* Discovery shares the workspace atmosphere so it reads as a native
            Brandzy workspace, not a standalone microsite. No behavior change. */}
        <TalosBackdrop mode="workspace" />
        <AmbientLightField />
      <Suspense
        fallback={
          <div className="talos-bd">
            <p className="talos-bd-loading">Loading Business Discovery…</p>
          </div>
        }
      >
        <TalosDiscovery
          onRequestSignup={() => handleOpenModal('signup')}
          onRequestLogin={() => handleOpenModal('login')}
          onExit={exitDiscovery}
        />
        {/* The signup window keeps its existing behaviour; completing it leaves
            the visitor on this page so their assessment can be claimed. */}
        <TalosModal
          isOpen={modalOpen}
          initialMode={modalMode}
          onClose={handleCloseModal}
          onEnterWorkspace={() => setModalOpen(false)}
          onOpenLegalModal={handleOpenLegalModal}
        />
        <TalosLegalModals
          isOpen={legalModalOpen}
          initialTab={legalModalTab}
          onClose={() => setLegalModalOpen(false)}
        />
        <TalosCookieBanner onOpenPrivacyNotice={() => handleOpenLegalModal('data_handling')} />
      </Suspense>
      </div>
    );
  }

  if (viewPlatform) {
    return (
      <Suspense
        fallback={
          <div className="talos-platform-boot">
            <p>Loading platform console…</p>
          </div>
        }
      >
        <TalosPlatformConsole
          onExit={() => {
            setViewPlatform(false);
            window.history.pushState({}, '', '/');
          }}
        />
      </Suspense>
    );
  }

  if (viewPlatformAdmin) {
    return (
      <Suspense fallback={<div className="tpad"><div className="tpad-boot"><p>Loading platform dashboard…</p></div></div>}>
        <PlatformAdminDashboard
          onExit={() => {
            setViewPlatformAdmin(false);
            window.history.pushState({}, '', '/');
          }}
        />
      </Suspense>
    );
  }

  if (isNotFound) {
    return (
      <TalosNotFound
        onReturnHome={() => {
          setIsNotFound(false);
          window.history.pushState({}, '', '/');
        }}
        onEnterWorkspace={() => {
          setIsNotFound(false);
          setViewWorkspace(true);
        }}
        isLoggedIn={Boolean(currentUser)}
      />
    );
  }

  // If user is authenticated and has navigated to workspace view:
  if (currentUser && viewWorkspace) {
    return (
      <div id="pwb-body-wrap" className="talos-body-wrap">
        {/* Single shared WebGL backdrop (workspace mode: slow, restrained) */}
        <TalosBackdrop mode="workspace" />
        {/* Signature ambient atmosphere behind the workspace window */}
        <AmbientLightField />
        <Suspense
          fallback={
            <main id="main-content" className="talos-main-container">
              <p>Loading workspace…</p>
            </main>
          }
        >
          <TalosProductExplorer
            onExitToLanding={handleExitToLanding}
            onOpenModal={handleOpenModal}
          />
        </Suspense>
        {!brainOpen && (
          <button
            type="button"
            className="talos-window-launcher"
            onClick={() => setBrainOpen(true)}
            aria-haspopup="dialog"
          >
            <span aria-hidden="true">◈</span>
            Business Brain
          </button>
        )}
        {brainOpen && <TalosBrainWindow onClose={() => setBrainOpen(false)} />}
      </div>
    );
  }

  return (
    <div id="pwb-body-wrap" className="talos-body-wrap">
      {/* Landing ground is the near-black page colour itself — no ambient
          light field, scrim or gradient sits behind the lines. The drifting
          blue/violet fields that used to live here washed the black toward
          grey-violet, so the canvas is now the only background layer. */}
      <TalosBackdrop mode="landing" />

      {/* Sticky/Fixed Navigation Header */}
      <TalosNav
        onOpenModal={handleOpenModal}
        onOpenWorkspace={() => {
          setViewWorkspace(true);
          if (typeof window !== 'undefined') {
            const p = window.location.pathname.toLowerCase().replace(/\/$/, '');
            if (p !== '/workspace' && !p.startsWith('/workspace/')) {
              window.history.pushState({}, '', `/workspace${window.location.search}`);
            }
          }
        }}
        isWorkspaceActive={viewWorkspace}
      />

      {/* Main Flow Content */}
      <main id="main-content" className="talos-main-container">
        {/* 1. Hero Section */}
        <TalosHero onOpenModal={handleOpenModal} />

        {/* 2. Product Section & Dashboard Visual */}
        <TalosProduct onOpenModal={handleOpenModal} />

        {/* 3. Client Logos & Supported Channels */}
        <TalosClients />

        {/* 4. Detailed Product Features (Replaces redundant 3-card section) */}
        <TalosProductFeatures onOpenModal={handleOpenModal} />

        {/* 5. Solutions Section */}
        <TalosSolutions />

        {/* 6. Benefits & Core Principles */}
        <TalosBenefits />

        {/* 7. Pricing Tiers */}
        <TalosPricing onOpenModal={handleOpenModal} />

        {/* 8. Closing Banner & Footer */}
        <TalosClosingFooter
          onOpenModal={handleOpenModal}
          onOpenLegalModal={handleOpenLegalModal}
        />
      </main>

      {/* Real Authentication & Onboarding Modal */}
      <TalosModal
        isOpen={modalOpen}
        initialMode={modalMode}
        onClose={handleCloseModal}
        onEnterWorkspace={handleEnterWorkspace}
        onOpenLegalModal={handleOpenLegalModal}
      />

      {/* Legal & Privacy Center Modal */}
      <TalosLegalModals
        isOpen={legalModalOpen}
        initialTab={legalModalTab}
        onClose={() => setLegalModalOpen(false)}
      />

      {/* Enforced Cookie Consent Banner */}
      <TalosCookieBanner
        onOpenPrivacyNotice={() => handleOpenLegalModal('data_handling')}
      />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <CurrencyProvider>
        {/* One window stack for the whole product: sign-in, language selection,
            onboarding, plan comparison and approvals share layering, Escape
            ordering, focus trapping and scroll locking. */}
        <TalosWindowProvider>
          <TalosAppContent />
        </TalosWindowProvider>
      </CurrencyProvider>
    </AuthProvider>
  );
};

export default App;
