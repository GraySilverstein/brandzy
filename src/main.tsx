import React from 'react';
import ReactDOM from 'react-dom/client';
import { PostHogProvider } from '@posthog/react';
import App from './App';
import './index.css';
import { getPostHogClient, initAnalytics } from './lib/analytics';

// Single PostHog initialization for the whole app. Inert without
// VITE_POSTHOG_KEY and consent-gated; the provider renders children
// regardless, so analytics can never break startup.
initAnalytics();

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Failed to find root element');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <PostHogProvider client={getPostHogClient()}>
      <App />
    </PostHogProvider>
  </React.StrictMode>
);
