import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import process from 'node:process';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    // Vendor splitting is a caching change, not a size claim: firebase and
    // motion libraries change far less often than product code, so repeat
    // visits re-download only what changed. Measured 2026-11-07 (gzip):
    // main ~500KB, ProductExplorer ~47KB, PlatformConsole ~15KB.
    // Budget: initial route (index + vendor-react) must stay under 700KB
    // gzip; the budget is enforced by scripts/bundle-budget.mjs.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          'vendor-motion': ['framer-motion'],
          'vendor-posthog': ['@posthog/react', 'posthog-js'],
        },
      },
    },
  },
  server: {
    port: 3000,
    open: false,
    proxy: {
      // Default matches the API's documented port. BRANDZY_API_PORT (or legacy
      // TALOS_API_PORT) is set by scripts/dev.mjs so the proxy can never point
      // at a different port than the server it just started.
      '/api': {
        target: `http://127.0.0.1:${process.env.BRANDZY_API_PORT || process.env.TALOS_API_PORT || 4000}`,
        changeOrigin: true,
      },
    },
  },
  test: {
    // Isolated test database: a test run must never write into development data.
    env: {
      NODE_ENV: 'test',
      DATABASE_PATH: './data/talos.test.db',
      // The full suite registers/logs in dozens of throwaway orgs from one
      // IP; keep brute-force protection realistic in dev/prod while letting
      // auth-hardening tests set their own low limits explicitly.
      AUTH_LOGIN_WINDOW_MS: '60000',
      AUTH_LOGIN_IP_MAX: '10000',
      AUTH_LOGIN_ACCOUNT_MAX: '10000',
      AUTH_REGISTER_WINDOW_MS: '60000',
      AUTH_REGISTER_IP_MAX: '10000',
      // Per-surface limiters (AI, commerce, billing, webhooks) share the same
      // 127.0.0.1 socket address across the whole suite, so their production
      // ceilings would trip on ordinary test traffic. Abuse tests set their own
      // low limits on the limiter they exercise.
      // Keep the suite on in-process counters: the shared SQLite store is
      // exercised explicitly by rate-limit-shared-store.test.ts, and writing a
      // counter row per request here would slow every file for no added
      // coverage. Production defaults to the shared store.
      RATE_LIMIT_STORE: 'memory',
      AI_RATE_MAX: '100000',
      COMMERCE_RATE_MAX: '100000',
      BILLING_RATE_MAX: '100000',
      WEBHOOK_RATE_MAX: '100000',
      // Business Discovery creates a persisted row per assessment, so its
      // production budgets (12 per 15 minutes, 3 anonymous per day) would be
      // consumed by the discovery suites alone. Abuse tests lower the value on
      // `config` themselves and restore it, the same way auth tests do.
      DISCOVERY_RATE_MAX: '10000',
      DISCOVERY_ANON_DAILY_MAX: '1000',
      DISCOVERY_USER_DAILY_MAX: '1000',
      DISCOVERY_ORG_DAILY_MAX: '1000',
      // Payment gateway: the suite drives the real payment-verification gate
      // with sandbox (pay_test_*) identifiers, so a developer's live Razorpay
      // credentials in .env must not leak into the runner — otherwise the gate
      // correctly switches to live HMAC verification and every sandbox
      // activation fails. Placeholders are treated as "not configured" by
      // BillingService.getGatewayConfigStatus; no network call is made.
      RAZORPAY_KEY_ID: 'rzp_test_placeholder_key',
      RAZORPAY_KEY_SECRET: 'placeholder_secret',
      RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret',
      STRIPE_SECRET_KEY: 'sk_test_placeholder',
      // AI provider / observability: the same reasoning as the gateway above.
      // A developer's live Gemini key and Langfuse project in .env must not
      // turn the suite into a live-network test run (it made routing,
      // telemetry and generation tests assert against real provider state).
      // Tests that need a specific provider set it on `config` themselves.
      AI_PROVIDER: 'mock',
      // Voice (Sarvam) and research (Tavily) branch on their own keys,
      // bypassing AI_PROVIDER — a developer's live keys in .env must not
      // turn hermetic suites into live-network runs (voice suites assert
      // the honestly-labeled mock transcript; research suites assert the
      // honest 503-unconfigured path). Live-provider validation is an
      // explicit out-of-band exercise, never ambient suite behavior.
      SARVAM_API_KEY: '',
      TAVILY_API_KEY: '',
      LANGFUSE_PUBLIC_KEY: '',
      LANGFUSE_SECRET_KEY: '',
      SENTRY_DSN: '',
      // Governance critic (Nemotron via OpenRouter). The key is a fixture:
      // tests mock the provider transport, so nothing leaves the machine.
      OPENROUTER_API_KEY: 'test-openrouter-key',
      NEMOTRON_MODEL: 'nvidia/nemotron-3-super-120b-a12b',
      CRITIC_DAILY_RUN_LIMIT: '1000',
    },
    globalSetup: ['./server/tests/global-setup.ts'],
    setupFiles: ['./server/tests/vitest-db-isolation.setup.ts'],
  },
});
