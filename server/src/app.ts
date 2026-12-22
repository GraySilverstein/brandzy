import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { correlationMiddleware } from './middleware/correlation.js';
import { errorHandler, AppError } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { securityHeaders } from './middleware/securityHeaders.js';
import { aiWorkLimiter, billingLimiter, commerceLimiter, webhookLimiter, platformLimiter } from './middleware/limits.js';
import { config } from './config.js';
import { getDb } from './db/connection.js';

// Route imports
import authRoutes from './routes/auth.routes.js';
import biRoutes from './routes/bi.routes.js';
import productRoutes from './routes/product.routes.js';
import strategyRoutes from './routes/strategy.routes.js';
import campaignRoutes from './routes/campaign.routes.js';
import scheduleRoutes from './routes/schedule.routes.js';
import commerceRoutes from './routes/commerce.routes.js';
import upliftRoutes from './routes/uplift.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import privacyRoutes from './routes/privacy.routes.js';
import opportunityRoutes from './routes/opportunity.routes.js';
import monetizationRoutes from './routes/monetization.routes.js';
import intelligenceRoutes from './routes/intelligence.routes.js';
import onboardingRoutes from './routes/onboarding.routes.js';
import integrationRoutes from './routes/integration.routes.js';
import billingRoutes from './routes/billing.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import organizationRoutes from './routes/organization.routes.js';
import fxRoutes from './routes/fx.routes.js';
import webhookRoutes from './routes/webhook.routes.js';
import telemetryRoutes from './routes/telemetry.routes.js';
import jobsRoutes from './routes/jobs.routes.js';
import motionRoutes from './routes/motion.routes.js';
import mediaRoutes from './routes/media.routes.js';
import websiteRoutes from './routes/website.routes.js';
import conversationRoutes from './routes/conversation.routes.js';
import voiceRoutes from './routes/voice.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import sourcesRoutes from './routes/sources.routes.js';
import memoryRoutes from './routes/memory.routes.js';
import decisionsRoutes from './routes/decisions.routes.js';
import recommendationRoutes from './routes/recommendations.routes.js';
import affiliateRoutes from './routes/affiliate.routes.js';
import pricingRoutes from './routes/pricing.routes.js';
import governanceRoutes from './routes/governance.routes.js';
import platformRoutes from './routes/platform.routes.js';
import platformGovernanceRoutes from './routes/platform-governance.routes.js';
import platformOperationsRoutes from './routes/platform-operations.routes.js';
import discoveryRoutes from './routes/discovery.routes.js';
import brainRoutes from './routes/brain.routes.js';
import setupRoutes from './routes/setup.routes.js';
import researchRoutes from './routes/research.routes.js';
import briefRoutes from './routes/brief.routes.js';
import creativeRoutes from './routes/creative.routes.js';

export function createApp(): Express {
  const app = express();

  // Credentialed CORS against an explicit allowlist. `origin: true` reflected
  // any origin (including attacker.com) with credentials — fixed here.
  // Same-origin / non-browser (no Origin header) requests always pass.
  const allowlist = config.CORS_ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const normalized = origin.toLowerCase();
        if (allowlist.includes(normalized)) return callback(null, true);
        if (allowlist.length === 0 && loopback.test(normalized)) return callback(null, true);
        // 403 without echoing the rejected origin (probing aid otherwise).
        return callback(new AppError(403, 'FORBIDDEN_ORIGIN', 'This origin is not permitted to access the API.'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Organization-Id',
        'X-Correlation-Id',
        'X-CSRF-Token',
        'Idempotency-Key',
      ],
      exposedHeaders: ['X-Correlation-Id'],
    })
  );

  // Correlation ID and structured request logging
  app.use(correlationMiddleware as any);

  // Global flood protection for all API routes (health/readiness exempt).
  // Auth routes keep their own stricter limiters underneath this one.
  const apiLimiter = createRateLimiter({
    windowMs: () => config.API_RATE_WINDOW_MS,
    max: () => config.API_RATE_IP_MAX,
    prefix: 'api_ip',
  });
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/ready') return next();
    return (apiLimiter as any)(req, res, next);
  });

  // Concurrency ceiling. A burst above the cap is answered with 503 +
  // Retry-After instead of queueing unbounded work against SQLite.
  let inFlight = 0;
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/ready') return next();
    if (inFlight >= config.MAX_CONCURRENT_REQUESTS) {
      res.setHeader('Retry-After', '2');
      res.status(503).json({
        success: false,
        error: {
          code: 'SERVER_BUSY',
          message: 'The service is handling its maximum number of concurrent requests. Please retry shortly.',
          correlationId: (req as any).correlationId,
        },
      });
      return;
    }
    inFlight += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      inFlight -= 1;
    };
    res.on('finish', release);
    res.on('close', release);
    next();
  });

  // Transport-level request budget. Handlers keep their own tighter timeouts;
  // this only guarantees a stuck request cannot hold a socket indefinitely.
  app.use('/api', (req, res, next) => {
    const timer = setTimeout(() => {
      if (res.headersSent) return;
      res.status(504).json({
        success: false,
        error: {
          code: 'REQUEST_TIMEOUT',
          message: 'The request exceeded the server time budget. Please retry.',
          correlationId: (req as any).correlationId,
        },
      });
    }, config.API_REQUEST_TIMEOUT_MS);
    // Never keep the process alive just for this timer.
    if (typeof timer.unref === 'function') timer.unref();
    const clear = () => clearTimeout(timer);
    res.on('finish', clear);
    res.on('close', clear);
    next();
  });

  // Provider webhooks must be signature-verified over the exact bytes Shopify
  // and Razorpay sent, so they get a raw parser BEFORE the JSON parser. Their
  // bodies are bounded independently of the general API limit.
  const webhookBodyLimit = `${config.SHOPIFY_WEBHOOK_MAX_BYTES + 65536}b`;
  app.use(
    ['/api/webhooks/shopify', '/api/webhooks/razorpay', '/api/webhooks/paddle', '/api/webhooks/woocommerce'],
    express.raw({
      type: '*/*',
      limit: webhookBodyLimit,
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // Body parsing (support raw body for webhook verification if needed)
  app.use(
    express.json({
      limit: config.API_JSON_BODY_LIMIT,
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: config.API_JSON_BODY_LIMIT }));

  app.use(securityHeaders as any);

  // Liveness probe: process is up. Never touches dependencies.
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'Brandzy AI Marketing Operator Backend',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness probe: process + SQLite connectivity + migrations table.
  // Load balancers / hosts should gate traffic on this, not on liveness.
  // Returns 503 (not 500) when not ready; exposes no secrets or row data.
  // Orchestrator health probe (Stage 15). Unauthenticated by necessity — a load
  // balancer or Kubernetes probe holds no Brandzy session — so it must prove
  // liveness *and* database readability while revealing nothing worth scanning:
  // no paths, versions, table names or row counts, only a verdict.
  app.get('/healthz', (_req: Request, res: Response) => {
    try {
      const db = getDb();
      db.prepare('SELECT 1 AS ok').get();
      db.prepare('SELECT COUNT(*) AS n FROM _schema_migrations').get();
      res.status(200).json({ status: 'ok', database: 'ok', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'unavailable', database: 'unavailable', timestamp: new Date().toISOString() });
    }
  });

  app.get('/api/ready', (_req: Request, res: Response) => {
    try {
      const db = getDb();
      db.prepare('SELECT 1 AS ok').get();
      db.prepare("SELECT COUNT(*) AS n FROM _schema_migrations").get();
      res.json({ status: 'ready', timestamp: new Date().toISOString() });
    } catch (err: any) {
      res.status(503).json({ status: 'not_ready', error: 'database_unavailable' });
    }
  });

  // Mount API domain routes
  app.use('/api/auth', authRoutes);
  app.use('/api/bi', biRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/strategies', strategyRoutes);
  app.use('/api/campaigns', campaignRoutes);
  app.use('/api/schedule', scheduleRoutes);
  app.use('/api/commerce', commerceLimiter as any, commerceRoutes);
  app.use('/api/uplift', upliftRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/privacy', privacyRoutes);
  app.use('/api/opportunities', opportunityRoutes);
  app.use('/api/monetization', monetizationRoutes);
  app.use('/api/billing', billingLimiter as any, billingRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/organizations', organizationRoutes);
  // FX rates are public (no secrets); the logged-out demo needs them too.
  app.use('/api/fx', fxRoutes);
  app.use('/api/intelligence', aiWorkLimiter as any, intelligenceRoutes);
  app.use('/api/onboarding', aiWorkLimiter as any, onboardingRoutes);
  app.use('/api/integrations', integrationRoutes);
  // Provider webhooks authenticate by signature, not by session. They are
  // still rate limited so a replay flood cannot monopolise the queue.
  app.use('/api/webhooks', webhookLimiter as any, webhookRoutes);
  app.use('/api/telemetry', telemetryRoutes);
  app.use('/api/jobs', jobsRoutes);
  app.use('/api/motion', motionRoutes);
  app.use('/api/media', mediaRoutes);
  app.use('/api/intel/website', websiteRoutes);
  app.use('/api/conversations', aiWorkLimiter as any, conversationRoutes);
  app.use('/api/voice', aiWorkLimiter as any, voiceRoutes);
  app.use('/api/creative', aiWorkLimiter as any, creativeRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  // Multi-source business intelligence: connectors, merchant memory,
  // evidence-backed recommendations and the contextual affiliate referral.
  app.use('/api/sources', sourcesRoutes);
  app.use('/api/memory', memoryRoutes);
  app.use('/api/decisions', decisionsRoutes);
  app.use('/api/recommendations', recommendationRoutes);
  app.use('/api/affiliate', affiliateRoutes);
  // Customer-centric dynamic pricing: deterministic quotes, merchant decisions.
  app.use('/api/pricing', pricingRoutes);
  // India-first Governance & Compliance: evidence-backed assessments.
  app.use('/api/governance', aiWorkLimiter as any, governanceRoutes);
  // Regulatory evidence operations are platform-admin only, with their own
  // per-route permission and rate limiting. Mounted before the general platform
  // router so one operator request is counted against a single limiter rather
  // than both.
  app.use('/api/platform/governance', platformGovernanceRoutes);
  app.use('/api/platform/operations', platformOperationsRoutes);
  // Platform administration (global security feed, operator actions). Gated by
  // platform_admins + explicit permissions, never by a tenant role.
  app.use('/api/platform', platformLimiter as any, platformRoutes);
  // Business Discovery: free public assessments, versioned reports and the
  // business objectives they feed. Per-route limiters live inside the router.
  app.use('/api/discovery', discoveryRoutes);
  // Business Brain: one shared conversational layer over the existing
  // discovery, governance, objective and entitlement services. Conversational
  // turns are AI work and share the AI work limiter; nothing here has a
  // privileged path into any deterministic service.
  app.use('/api/brain', aiWorkLimiter as any, brainRoutes);
  // Setup Intelligence: read-only readiness over the tenant's real holdings.
  // Cheap deterministic reads, so it shares the AI limiter only because the
  // Brain window calls it alongside chat; it never generates content.
  app.use('/api/setup', aiWorkLimiter as any, setupRoutes);
  // Web-research evidence intelligence: provider retrieval plus deterministic
  // evaluation. Retrieval is AI-provider work and shares the AI work limiter;
  // tier and budget enforcement live in the service, never the frontend.
  app.use('/api/research', aiWorkLimiter as any, researchRoutes);
  // Growth Brief: deterministic assembly runs in a background worker, so the
  // request path is cheap metadata + enqueue; the standard API limiter
  // applies and generation never blocks the dashboard.
  app.use('/api/brief', briefRoutes);

  // Safe alias: route unprefixed /onboarding requests to onboarding API handler if called as API
  app.use('/onboarding', (req: Request, res: Response, next) => {
    // If Accept header requests json or it's a mutation, route to onboarding API
    if (
      req.xhr ||
      req.headers.accept?.includes('application/json') ||
      req.method !== 'GET'
    ) {
      return onboardingRoutes(req, res, next);
    }
    next();
  });

  // 404 Not Found Handler for unmatched /api routes (ensures structured JSON error)
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Endpoint ${req.method} ${req.originalUrl} not found`,
        correlationId: (req as any).correlationId,
      },
    });
  });

  // Static files and client SPA routing for production
  const distPath = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.use((req: Request, res: Response, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        const indexFile = path.join(distPath, 'index.html');
        if (fs.existsSync(indexFile)) {
          return res.sendFile(indexFile);
        }
      }
      next();
    });
  }

  // Global Error Handler
  app.use(errorHandler as any);

  return app;
}
