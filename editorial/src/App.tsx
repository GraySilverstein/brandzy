import { lazy, Suspense, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';

import { Footer } from './components/Footer';
import { Masthead } from './components/Masthead';
import { RouteLoader } from './components/RouteLoader';
import { AppErrorBoundary } from './lib/errors';
import { useEmbedHeight } from './lib/embed';

const HomePage = lazy(() => import('./pages/HomePage'));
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
    <motion.div
      key={location.pathname}
      className="page-shell page-transition"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
    >
      {routes}
    </motion.div>
  );
}

export default function App() {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const basename = base || '/';

  return (
    <AppErrorBoundary>
      <BrowserRouter basename={basename}>
        <ScrollManager />
        <EmbedHeightReporter />
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <Masthead />
        <main id="main-content" tabIndex={-1}>
          <RoutedPages />
        </main>
        <Footer />
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
