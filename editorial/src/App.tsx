import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';

import { Footer } from './components/Footer';
import { HomeFooter } from './components/HomeFooter';
import { LogoIntro } from './components/LogoIntro';
import { Masthead } from './components/Masthead';
import { PageTurn, PageTurnSheet } from './components/PageTurn';
import { RouteLoader } from './components/RouteLoader';
import { AppErrorBoundary } from './lib/errors';
import { useEmbedHeight } from './lib/embed';

import HomePage from './pages/HomePage';
const AboutPage = lazy(() => import('./pages/AboutPage'));
const ServicesPage = lazy(() => import('./pages/ServicesPage'));
const ServiceDetailPage = lazy(() => import('./pages/ServiceDetailPage'));
const ServiceTypePage = lazy(() => import('./pages/ServiceTypePage'));
const OurWorkPage = lazy(() => import('./pages/OurWorkPage'));
const ResourcesPage = lazy(() => import('./pages/ResourcesPage'));
const ResourceDetailPage = lazy(() => import('./pages/ResourceDetailPage'));
const ContactPage = lazy(() => import('./pages/ContactPage'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function ScrollManager() {
  const location = useLocation();

  useEffect(() => {
    if (location.hash) {
      const id = decodeURIComponent(location.hash.slice(1));
      const timer = window.setTimeout(() => {
        const target = document.getElementById(id);
        if (target) {
          const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        }
      }, 140);
      return () => window.clearTimeout(timer);
    }
    window.scrollTo(0, 0);
    return undefined;
  }, [location.key, location.pathname, location.hash]);

  return null;
}

function EmbedHeightReporter() {
  useEmbedHeight();
  return null;
}

function RoutedPages() {
  const location = useLocation();
  const [initialKey] = useState(location.key);
  const isInitialLoad = location.key === initialKey;
  const [reduceMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const routes = (
    <Suspense fallback={<RouteLoader />}>
      <Routes location={location}>
        <Route path="/" element={<HomePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/services/:slug" element={<ServiceDetailPage />} />
        <Route path="/services/:slug/:typeId" element={<ServiceTypePage />} />
        <Route path="/our-work" element={<OurWorkPage />} />
        <Route path="/resources" element={<ResourcesPage />} />
        <Route path="/resources/:slug" element={<ResourceDetailPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/privacy-policy" element={<LegalPage kind="privacy" />} />
        <Route path="/terms-of-service" element={<LegalPage kind="terms" />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );

  if (reduceMotion) {
    return <div className="page-shell">{routes}</div>;
  }

  return (
    <>
      {!isInitialLoad && (
        <PageTurnSheet key={`sheet-${location.key}`} token={location.key} reducedMotion={reduceMotion} />
      )}
      <PageTurn
        key={location.pathname}
        reducedMotion={reduceMotion}
        animate={!isInitialLoad}
      >
        {routes}
      </PageTurn>
    </>
  );
}

function SiteFooter() {
  const location = useLocation();
  return location.pathname === '/' ? <HomeFooter /> : <Footer />;
}

function AppFrame() {
  const location = useLocation();
  // The logo introduction belongs to the opening homepage load only; it
  // never replays on client-side route changes.
  const [initialHome] = useState(location.pathname === '/');
  const [introOpen, setIntroOpen] = useState(
    () =>
      initialHome &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const finishIntro = useCallback(() => setIntroOpen(false), []);

  return (
    <>
      <ScrollManager />
      <EmbedHeightReporter />
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Masthead />
      <main id="main-content" tabIndex={-1}>
        <RoutedPages />
      </main>
      <SiteFooter />
      {introOpen && <LogoIntro onDone={finishIntro} />}
    </>
  );
}

export default function App() {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const basename = base || '/';

  return (
    <AppErrorBoundary>
      <BrowserRouter basename={basename}>
        <AppFrame />
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
