import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  // Some harnesses export PORT=0 ("pick any free port") or PORT alone. That is
  // legitimate for a test runner but silently broke local development: the API
  // bound an ephemeral port while Vite kept proxying /api to 4000. An empty or
  // zero value therefore falls back to the documented development port instead
  // of being honoured.
  PORT: z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') return undefined;
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric === 0) return undefined;
      return numeric;
    },
    z.number().int().min(1).max(65535).default(4000)
  ),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_PATH: z.string().default(path.resolve(process.cwd(), 'data', 'talos.db')),
  JWT_SECRET: z.string().min(16).default('brandzy_dev_jwt_secret_key_change_in_production_32chars'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  // 'auto' resolves to gemini when GEMINI_API_KEY is set, else openai when
  // AI_API_KEY is set, else mock. Explicit values force that provider (and
  // throw when its key is missing) — mock output is never passed off as real.
  AI_PROVIDER: z.enum(['auto', 'mock', 'openai', 'gemini']).default('auto'),
  AI_API_KEY: z.string().optional(),
  AI_BASE_URL: z.string().optional(),
  AI_MODEL: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().default(20000),
  AI_MAX_RETRIES: z.coerce.number().default(2),
  // Optional fallback provider for retryable AI failures ('none' disables).
  // Never silently degrades to mock: mock fallback requires explicit opt-in.
  AI_FALLBACK_PROVIDER: z.enum(['none', 'mock', 'openai', 'gemini']).default('none'),
  AI_FALLBACK_API_KEY: z.string().optional(),
  AI_FALLBACK_BASE_URL: z.string().optional(),
  AI_FALLBACK_MODEL: z.string().optional(),
  // Gemini (primary provider) via the official @google/genai SDK.
  // Model IDs are operator-overridable: confirm availability for the project
  // in Google AI Studio; unverified IDs fail closed at call time, never mock.
  GEMINI_API_KEY: z.string().optional(),
  // Live-crucible evidence (2026-11-10): the 2.5-flash IDs return 404
  // "no longer available to new users" for current keys, while
  // gemini-3.5-flash-lite generated successfully on the same key.
  // REASONING stays on 2.5-pro (listed available); all IDs remain
  // operator-overridable via env.
  GEMINI_PRIMARY_MODEL: z.string().default('gemini-3.5-flash-lite'),
  // 2.5-pro is sunset for current keys (404, Google points to 3.1-pro-preview);
  // the preview ID exists (429 quota, not 404) and stays operator-overridable.
  GEMINI_REASONING_MODEL: z.string().default('gemini-3.1-pro-preview'),
  GEMINI_TRANSCRIPTION_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_TTS_MODEL: z.string().default('gemini-2.5-flash-preview-tts'),
  GEMINI_LIVE_MODEL: z.string().default('gemini-2.5-flash-native-audio-preview-09-2026'),
  GEMINI_TIMEOUT_MS: z.coerce.number().default(60000),
  GEMINI_MAX_TOOL_ROUNDS: z.coerce.number().default(8),
  GEMINI_MAX_OUTPUT_TOKENS: z.coerce.number().default(8192),
  // Interaction storage/retention posture for provider-side state.
  // Brandzy always keeps its own conversation history; provider storage stays
  // off unless the operator explicitly enables it for debugging.
  GEMINI_STORE_INTERACTIONS: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  // Brevo transactional email (server-side only). Without these, the email
  // service reports unconfigured and queues nothing — no silent drops.
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().optional(),
  BREVO_SENDER_NAME: z.string().default('Brandzy'),
  // Shared secret expected on inbound Brevo webhook calls (fail closed).
  BREVO_WEBHOOK_SECRET: z.string().optional(),
  // Provider OAuth apps for the landing-page integrations. Missing values make
  // that provider's OAuth start fail closed with setup guidance; there is no
  // silent downgrade to a pasted token and no invented credential.
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_OAUTH_REDIRECT_URL: z.string().optional(),
  // Pinned Graph version is an operator setting so an upstream deprecation is
  // an explicit change, not a silent behaviour shift.
  META_GRAPH_VERSION: z.string().default('v21.0'),
  GOOGLE_ADS_CLIENT_ID: z.string().optional(),
  GOOGLE_ADS_CLIENT_SECRET: z.string().optional(),
  GOOGLE_ADS_REDIRECT_URL: z.string().optional(),
  // Approved Google Ads developer token. Without it every Google Ads API call
  // is rejected regardless of the OAuth grant, so it is reported as a blocker.
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional(),
  // Manager (MCC) id used as login-customer-id for accounts reached through a
  // manager. Optional: direct accounts are queried without it.
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().optional(),
  GOOGLE_ADS_API_VERSION: z.string().default('v21'),
  // Klaviyo API revision is pinned by header, as Klaviyo requires.
  KLAVIYO_API_REVISION: z.string().default('2024-10-15'),
  // WooCommerce webhooks are configured per delivery with a secret. When the
  // secret and a public callback URL are configured, Brandzy registers its order
  // topics after connection; otherwise webhook setup is reported as manual.
  WOOCOMMERCE_WEBHOOK_SECRET: z.string().optional(),
  WOOCOMMERCE_WEBHOOK_CALLBACK_URL: z.string().optional(),
  SHOPIFY_API_KEY: z.string().optional(),
  SHOPIFY_API_SECRET: z.string().optional(),
  // Dedicated signing secret for webhook HMAC verification. Shopify issues this
  // per app; it falls back to the app secret when not separately configured.
  SHOPIFY_WEBHOOK_SECRET: z.string().optional(),
  SHOPIFY_API_VERSION: z.string().default('2026-10'),
  // OAuth app credentials for the Shopify store-intelligence flow. OAuth
  // routes fail closed with setup guidance until these are configured.
  SHOPIFY_CLIENT_ID: z.string().optional(),
  SHOPIFY_CLIENT_SECRET: z.string().optional(),
  SHOPIFY_OAUTH_REDIRECT_URL: z.string().optional(),
  // Public HTTPS URL Shopify delivers webhooks to. When set, Brandzy registers
  // its standard topics through the GraphQL Admin API after installation;
  // when unset, nothing is registered and the deliveries must be configured in
  // the Shopify Dev Dashboard instead (reported, never silently skipped).
  SHOPIFY_WEBHOOK_CALLBACK_URL: z.string().optional(),
  // Contextual Shopify affiliate programme. Disabled by default: Brandzy only
  // surfaces ecosystem referrals when the merchant has an approved tracking
  // link, and always with the disclosure text below. No eligibility or
  // commission is assumed anywhere in the codebase.
  SHOPIFY_AFFILIATE_ENABLED: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v.toLowerCase() === '1';
      return v;
    }, z.boolean())
    .default(false),
  SHOPIFY_AFFILIATE_PROGRAM_URL: z.string().optional(),
  SHOPIFY_AFFILIATE_DISCLOSURE: z
    .string()
    .default('Brandzy may earn a commission if you sign up through this link. It does not affect what we recommend.'),
  SHOPIFY_AFFILIATE_TRACKING_URL: z.string().optional(),
  // Motion Studio (Phase 6) video provider selection. 'none' (default)
  // keeps rendering unavailable; storyboard planning still works.
  MOTION_PROVIDER: z.enum(['none', 'veo', 'runway', 'kling', 'heygen', 'wan']).default('none'),
  MOTION_API_KEY: z.string().optional(),
  // Provider-specific video keys; fall back to MOTION_API_KEY when unset.
  HEYGEN_API_KEY: z.string().optional(),
  WAN_API_KEY: z.string().optional(),
  // Sarvam AI Saaras speech-to-text. Model id verified 2026-11-07.
  SARVAM_API_KEY: z.string().optional(),
  SARVAM_MODEL: z.string().default('saaras:v4'),
  // Tavily web research (search + extract). Unset key disables live research;
  // the deterministic evidence layer still evaluates supplied documents and
  // the evaluation suite runs without any provider credential.
  TAVILY_API_KEY: z.string().optional(),
  TAVILY_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  // Optional per-unit cost rates (USD) for research cost estimates. When
  // unset, runs record raw usage counts and leave estimated_cost_usd null
  // rather than inventing provider pricing.
  TAVILY_USD_PER_SEARCH: z.coerce.number().nonnegative().optional(),
  TAVILY_USD_PER_EXTRACT_PAGE: z.coerce.number().nonnegative().optional(),
  // Website/brand intelligence screenshot provider (SSRF-guarded server-side
  // fetch). 'none' disables capture; configure to enable.
  SCREENSHOT_PROVIDER: z.enum(['none', 'screenshotlayer']).default('none'),
  SCREENSHOT_API_KEY: z.string().optional(),
  // When true, every incoming Shopify webhook is rejected unless its signature
  // verifies. This must never be disabled in production.
  SHOPIFY_WEBHOOK_STRICT: z
    .preprocess((v) => (typeof v === 'string' ? v.toLowerCase() !== 'false' : v), z.boolean())
    .default(true),
  // Upper bound on a single webhook delivery body. Shopify deliveries are a few
  // kilobytes; this stops an oversized or forged body from consuming memory and
  // disk before signature verification runs.
  SHOPIFY_WEBHOOK_MAX_BYTES: z.coerce.number().int().min(1024).max(5_000_000).default(1_000_000),
  // z.coerce.boolean() maps the string "false" to true, which silently enabled
  // simulated publishing on an explicit opt-out. Parse the string explicitly.
  ENABLE_SIMULATED_PUBLISHING: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  // Stage 7 kill-switch for outbound provider writes. When false (default),
  // approved Shopify actions run the simulated/local path and no Shopify
  // Admin API mutation is ever sent. When true, the same approved action
  // fires the real GraphQL mutation against the org's connected store.
  // Same explicit string parsing as ENABLE_SIMULATED_PUBLISHING: the string
  // "false" must never coerce to true.
  LIVE_EXECUTION_ENABLED: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  // ---------------------------------------------------------------------------
  // Disaster recovery (Stage 15)
  // ---------------------------------------------------------------------------
  // Automatic WAL-safe backups. Off by default: writing database dumps onto
  // whatever disk the app happens to run on should be an explicit operator
  // decision, not a surprise. Same explicit string parsing as the other flags
  // so `ENABLE_AUTO_BACKUP=false` can never coerce to true.
  ENABLE_AUTO_BACKUP: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  // Where dumps land. `server/backups/` is git-ignored (*.sqlite / backups/),
  // so a dump can never be committed by accident.
  BACKUP_DIRECTORY: z.string().default(path.resolve(process.cwd(), 'server', 'backups')),
  BACKUP_INTERVAL_HOURS: z.coerce.number().min(1).max(168).default(24),
  // Retention is a count, not an age: a backup directory is only bounded if we
  // can say exactly how many dumps survive. Pruning happens only after a new
  // dump has passed verification, so a failed backup never shrinks the set.
  BACKUP_RETENTION_COUNT: z.coerce.number().int().min(1).max(365).default(14),
  // AES-256-GCM key material for sealing provider credentials at rest.
  // Required in production; a development fallback prefix is used when absent.
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // Optional AI observability (Langfuse). Unset keys disable tracing entirely;
  // when set, only operational metadata (model, latency, tokens) is sent.
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  // LANGFUSE_BASE_URL is the variable the official SDK reads; LANGFUSE_HOST is
  // kept as a fallback so existing deployments keep working.
  LANGFUSE_BASE_URL: z.string().optional(),
  LANGFUSE_HOST: z.string().default('https://cloud.langfuse.com'),
  // NVIDIA Nemotron via OpenRouter — the independent Governance critic. Kept
  // deliberately separate from AI_API_KEY / GEMINI_API_KEY: rotating one must
  // never disable the other, and the critic must be disposable without
  // affecting the product's own AI path. Unset key (or NEMOTRON_ENABLED=false)
  // ⇒ critic disabled, which the API reports honestly instead of degrading
  // to a fake review.
  //
  // Explicit opt-in flag. The critic only runs through the eight-tool
  // gateway; it is never consulted automatically, so enabling it cannot
  // reroute ordinary Gemini traffic.
  NEMOTRON_ENABLED: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1'),
  // Canonical model id. Empty string is treated as unset so a blank env
  // entry falls back to NEMOTRON_MODEL instead of failing obscurely.
  OPENROUTER_NEMOTRON_MODEL: z.preprocess((v) => {
    if (typeof v === 'string' && v.trim() === '') return undefined;
    return v;
  }, z.string().optional()),
  // Legacy model id, kept as the fallback default. Verified against
  // https://openrouter.ai/api/v1/models on 2026-11-01: this id exists and
  // advertises tool-calling support. An unknown id fails closed at call
  // time rather than silently 'working'.
  NEMOTRON_MODEL: z.string().default('nvidia/nemotron-3-super-120b-a12b'),
  NEMOTRON_TIMEOUT_MS: z.coerce.number().default(60000),
  NEMOTRON_MAX_RETRIES: z.coerce.number().default(2),
  NEMOTRON_MAX_OUTPUT_TOKENS: z.coerce.number().default(2048),
  // Preferred iteration cap; falls back to CRITIC_MAX_TOOL_ITERATIONS when
  // unset so existing deployments keep their tuned value.
  NEMOTRON_MAX_TOOL_ITERATIONS: z.coerce.number().optional(),
  // Tool calling is mandatory for the eight-tool critic workflow. Setting
  // this false disables the critic (503 with guidance) instead of running
  // a degraded review without tools.
  NEMOTRON_TOOL_CALLING_ENABLED: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() !== 'false' && v !== '0';
      return v;
    }, z.boolean())
    .default(true),
  // Optional OpenRouter attribution headers. The app name is sent as X-Title;
  // the site URL as HTTP-Referer only when explicitly configured. Neither
  // carries credentials and neither is ever logged.
  // Creative writing (emails, ad copy, product descriptions) runs on an
  // open-weight Qwen model through OpenRouter. Kept separate from the
  // Nemotron critic's model so creative quality can be tuned without
  // touching governance, and vice versa. Verified against
  // https://openrouter.ai/api/v1/models (qwen3.8-27b, 1M context).
  OPENROUTER_CREATIVE_MODEL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? 'qwen/qwen3.8-27b' : v),
    z.string().default('qwen/qwen3.8-27b')
  ),
  CREATIVE_MAX_OUTPUT_TOKENS: z.coerce.number().default(900),
  CREATIVE_TIMEOUT_MS: z.coerce.number().default(45000),
  OPENROUTER_APP_NAME: z.string().default('Brandzy'),
  OPENROUTER_SITE_URL: z.preprocess((v) => {
    if (typeof v === 'string' && v.trim() === '') return undefined;
    return v;
  }, z.string().optional()),
  // Critic execution limits: engineering guardrails, not legal rules. If one
  // is hit the run is recorded as incomplete and the limitation is surfaced.
  CRITIC_MAX_TOOL_ITERATIONS: z.coerce.number().default(8),
  CRITIC_MAX_CRITICISM_ITEMS: z.coerce.number().default(20),
  CRITIC_MAX_EVIDENCE_RECORDS: z.coerce.number().default(20),
  CRITIC_TOOL_TIMEOUT_MS: z.coerce.number().default(15000),
  CRITIC_TOTAL_TIMEOUT_MS: z.coerce.number().default(120000),
  CRITIC_PROVIDER_RETRIES: z.coerce.number().default(2),
  CRITIC_MAX_CONCURRENT_PER_ASSESSMENT: z.coerce.number().default(1),
  // Per-tenant critic runs per UTC day. 0 disables the cap (metering
  // continues). Per-process memory; see the multi-replica note below.
  CRITIC_DAILY_RUN_LIMIT: z.coerce.number().default(60),
  // Optional server error reporting (Sentry Store API, no SDK dependency).
  // Unset means unhandled errors are logged only.
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  // Comma-separated list of origins allowed to use credentialed CORS.
  // Same-origin and non-browser (no Origin header) requests are always
  // allowed. When empty, local dev loopback origins are permitted.
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  // Public origin of the web app, used to build links that leave the process
  // (password reset, email verification). Unset means those links cannot be
  // built, so delivery is reported as unavailable instead of sending a
  // relative URL that resolves against the recipient's mail client.
  APP_ORIGIN: z
    .string()
    .trim()
    .refine((value) => value === '' || /^https?:\/\/[^\s/]+/i.test(value), {
      message: 'APP_ORIGIN must be an absolute http(s) origin, e.g. https://app.brandzy.example',
    })
    .default(''),
  // Counter backend for every rate limiter. 'sqlite' keeps counters in the
  // shared database, so instances serving the same database enforce one quota
  // between them. 'memory' is the documented local-development/test mode and
  // is per-process.
  RATE_LIMIT_STORE: z.enum(['sqlite', 'memory']).default('sqlite'),
  // Authentication hardening: fixed-window rate limits.
  AUTH_LOGIN_WINDOW_MS: z.coerce.number().default(15 * 60 * 1000),
  AUTH_LOGIN_IP_MAX: z.coerce.number().default(20),
  AUTH_LOGIN_ACCOUNT_MAX: z.coerce.number().default(10),
  AUTH_REGISTER_WINDOW_MS: z.coerce.number().default(60 * 60 * 1000),
  AUTH_REGISTER_IP_MAX: z.coerce.number().default(10),
  // Global API flood protection (per-process, per-IP). Generous on purpose:
  // auth routes have their own strict limiters; this only stops floods.
  API_RATE_WINDOW_MS: z.coerce.number().default(15 * 60 * 1000),
  API_RATE_IP_MAX: z.coerce.number().default(1200),
  // Resource-exhaustion guards. The request cap is enforced process-wide and
  // returns 503 with Retry-After rather than letting the event loop and SQLite
  // handle be starved by a burst.
  MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(10).default(200),
  // Upper bound for a single API request. Must exceed the slowest legitimate
  // upstream call (AI generation uses AI_TIMEOUT_MS) so normal work is never
  // cut off by the transport guard.
  API_REQUEST_TIMEOUT_MS: z.coerce.number().int().default(120000),
  // JSON body ceiling for every non-webhook API route. Brandzy accepts documents
  // as text, not binary blobs, so 1 MB is generous; larger bodies are refused
  // with 413 before any handler runs.
  API_JSON_BODY_LIMIT: z.string().default('1mb'),
  // Per-surface fixed-window limits (see middleware/limits.ts). Expensive
  // surfaces get their own budget so a single abusive tenant or IP cannot
  // consume the AI, commerce or payment capacity of everyone else.
  AI_RATE_WINDOW_MS: z.coerce.number().default(60 * 1000),
  AI_RATE_MAX: z.coerce.number().default(30),
  COMMERCE_RATE_WINDOW_MS: z.coerce.number().default(10 * 60 * 1000),
  COMMERCE_RATE_MAX: z.coerce.number().default(60),
  BILLING_RATE_WINDOW_MS: z.coerce.number().default(10 * 60 * 1000),
  BILLING_RATE_MAX: z.coerce.number().default(30),
  WEBHOOK_RATE_WINDOW_MS: z.coerce.number().default(60 * 1000),
  WEBHOOK_RATE_MAX: z.coerce.number().default(600),
  // AI spend guard: max metered AI calls per organization per calendar day
  // (UTC). 0 disables the cap (metering continues). Per-process memory;
  // a multi-replica deployment needs a shared counter for global enforcement.
  AI_DAILY_CALL_LIMIT: z.coerce.number().default(500),
  // Explicit absolute session lifetime (days). Middleware rejects expired
  // rows; JWT exp is aligned at issuance.
  SESSION_MAX_AGE_DAYS: z.coerce.number().default(7),
  // Idle session timeout (minutes of inactivity). 0 disables idle expiry
  // (absolute lifetime still enforced). Implemented via sessions.last_seen_at.
  SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().default(30),
  // Platform administration. Access additionally requires an active grant in
  // `platform_admins` plus an explicit permission row; these settings bound how
  // fresh the operator's session must be and how much of the system audit feed
  // one request may read or export.
  PLATFORM_ADMIN_SESSION_MAX_AGE_MINUTES: z.coerce.number().int().min(1).default(60),
  PLATFORM_AUDIT_PAGE_MAX: z.coerce.number().int().min(1).default(100),
  PLATFORM_AUDIT_EXPORT_MAX_ROWS: z.coerce.number().int().min(1).default(5000),
  // Documented retention window for system audit events. Purging is a separate,
  // explicitly authorized operation and can never go below the floor.
  PLATFORM_AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).default(180),
  PLATFORM_AUDIT_MIN_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
  // Business Discovery. Quotas are counted from persisted rows, so they are
  // shared by every instance and survive a restart. Anonymous assessments are
  // deterministic unless DISCOVERY_ANON_AI is explicitly enabled: a public
  // surface must not be able to spend provider credits by default.
  DISCOVERY_RATE_WINDOW_MS: z.coerce.number().default(15 * 60 * 1000),
  DISCOVERY_RATE_MAX: z.coerce.number().default(12),
  DISCOVERY_ANON_DAILY_MAX: z.coerce.number().int().min(1).default(3),
  DISCOVERY_USER_DAILY_MAX: z.coerce.number().int().min(1).default(10),
  DISCOVERY_ORG_DAILY_MAX: z.coerce.number().int().min(1).default(25),
  DISCOVERY_ANONYMOUS_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  DISCOVERY_MAX_INPUT_CHARS: z.coerce.number().int().min(500).default(12000),
  DISCOVERY_MAX_CONCURRENT: z.coerce.number().int().min(1).default(3),
  // Replay window for identical submissions. A double-submitted form, or a
  // client retry after a dropped response, reuses the assessment already
  // stored in this window instead of generating (and paying for) a second one.
  DISCOVERY_DUPLICATE_WINDOW_SECONDS: z.coerce.number().int().min(0).default(120),
  DISCOVERY_AI_ENABLED: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(true),
  DISCOVERY_ANON_AI: z
    .preprocess((v) => {
      if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
      return v;
    }, z.boolean())
    .default(false),
  // Security alert sink. Unset means alerts are structured log lines only.
  SECURITY_ALERT_WEBHOOK_URL: z.string().optional(),
  SECURITY_ALERT_TIMEOUT_MS: z.coerce.number().int().default(3000),
  // Current terms-of-service version. Registration must accept exactly this
  // (or a newer version string equal to it); re-acceptance is required when
  // this value is bumped and the client presents the new version.
  TERMS_CURRENT_VERSION: z.string().default('v1.0-2026-10-30'),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
});

export const config = envSchema.parse(process.env);
export type Config = z.infer<typeof envSchema>;

/**
 * Development fallback shipped in source. It is public knowledge, so accepting
 * it in production would let anyone mint a valid session token.
 */
export const DEVELOPMENT_JWT_SECRET = 'brandzy_dev_jwt_secret_key_change_in_production_32chars';

export type SecretSafetyInput = Pick<Config, 'NODE_ENV' | 'JWT_SECRET' | 'INTEGRATION_ENCRYPTION_KEY'>;

/**
 * Production-only secret requirements. Returned as a list so the caller can
 * fail the boot with every problem at once instead of one per restart.
 */
export function productionSecretProblems(env: SecretSafetyInput): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];

  if (!env.JWT_SECRET || env.JWT_SECRET === DEVELOPMENT_JWT_SECRET || env.JWT_SECRET.length < 32) {
    problems.push(
      'JWT_SECRET must be an operator-provided secret of at least 32 characters in production (the development fallback is public).'
    );
  }
  if (!env.INTEGRATION_ENCRYPTION_KEY || env.INTEGRATION_ENCRYPTION_KEY.length < 16) {
    problems.push(
      'INTEGRATION_ENCRYPTION_KEY must be configured in production; provider credentials cannot be sealed without it.'
    );
  }

  return problems;
}

if (config.NODE_ENV === 'production') {
  const problems = productionSecretProblems(config);
  if (problems.length > 0) {
    throw new Error(`[BRANDZY_CONFIG] Refusing to start in production:\n- ${problems.join('\n- ')}`);
  }
}
