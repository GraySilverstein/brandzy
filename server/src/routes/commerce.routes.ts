import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { shopifyService } from '../services/shopify.service.js';
import { shopifyOAuthService, ShopifyOAuthError } from '../services/shopify-oauth.service.js';
import { ShopifyApiError } from '../adapters/commerce/shopify-admin.client.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { QueueService } from '../services/queue.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const ConnectShopifySchema = z.object({
  storeDomain: z
    .string()
    .min(3)
    .describe('The store\'s myshopify.com domain, e.g. brand.myshopify.com'),
  accessToken: z.string().min(8),
});

/**
 * Catalogue sync is deliberately parameterless.
 *
 * The previous contract accepted `sampleProducts` from the request body, which
 * let a client write arbitrary "Shopify" products into the canonical catalogue.
 * Real data comes from the Admin API, and test fixtures are injected in code.
 */
const SyncCatalogueSchema = z.object({
  storeDomain: z.string().min(3),
});

function handleShopifyError(err: any, res: Response, correlationId?: string): void {
  if (err instanceof ShopifyApiError) {
    const status =
      err.code === 'SHOPIFY_AUTH_FAILED'
        ? 422
        : err.code === 'SHOPIFY_THROTTLED'
          ? 429
          : err.code === 'SHOPIFY_NOT_CONFIGURED'
            ? 409
            : 502;

    res.status(status).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        correlationId,
      },
    });
    return;
  }

  res.status(400).json({
    success: false,
    error: {
      code: 'SHOPIFY_OPERATION_FAILED',
      message: err?.message || 'Shopify operation failed',
      correlationId,
    },
  });
}

// GET /api/commerce/shopify/status
router.get(
  '/shopify/status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    const state = shopifyService.getConnectionState(req.organizationId!);
    res.json({ success: true, ...state });
  }
);

// POST /api/commerce/shopify/connect
router.post(
  '/shopify/connect',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  validateBody(ConnectShopifySchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await shopifyService.connectStore(
        req.organizationId!,
        req.body.storeDomain,
        req.body.accessToken,
        req.user!.id,
        req.correlationId
      );
      res.json({ success: true, integration: result });
    } catch (err: any) {
      handleShopifyError(err, res, req.correlationId);
    }
  }
);

// POST /api/commerce/shopify/sync
router.post(
  '/shopify/sync',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_sync'),
  validateBody(SyncCatalogueSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const organizationId = req.organizationId!;

      // Heavy catalogue reads are queued so the request stays responsive and
      // provider rate limits are respected by the single worker.
      const jobId = QueueService.enqueue(organizationId, 'shopify_sync', {
        storeDomain: req.body.storeDomain,
        userId: req.user!.id,
        correlationId: req.correlationId,
      });

      res.status(202).json({
        success: true,
        queued: true,
        jobId,
        message: 'Catalogue sync queued. Poll the integration status for progress.',
      });
    } catch (err: any) {
      handleShopifyError(err, res, req.correlationId);
    }
  }
);

// --- Shopify merchant OAuth (authorization-code flow) ------------------------
// The manual access-token /shopify/connect flow remains as an
// administrative/development fallback. OAuth state is a 256-bit random token
// persisted server-side with the initiating organization, user, shop and a
// 10-minute expiry, and consumed atomically on first use (replay-safe).
// GET /api/commerce/shopify/oauth/start?shop=<shop>.myshopify.com
router.get(
  '/shopify/oauth/start',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { authorizeUrl, shop } = shopifyOAuthService.buildAuthorizationUrl({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        shop: String(req.query.shop || ''),
        correlationId: req.correlationId,
      });
      res.json({ success: true, authorizeUrl, shop });
    } catch (err: any) {
      if (err instanceof ShopifyOAuthError) {
        const status = err.code === 'SHOPIFY_OAUTH_NOT_CONFIGURED' ? 501 : 400;
        res.status(status).json({
          success: false,
          error: { code: err.code, message: err.message, correlationId: req.correlationId },
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: { code: 'SHOPIFY_OAUTH_START_FAILED', message: err?.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/commerce/shopify/webhooks/register
// Re-runs webhook subscription registration for a connected store. Idempotent:
// subscriptions already pointing at the configured callback URL are skipped.
router.post(
  '/shopify/webhooks/register',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  validateBody(z.object({ storeDomain: z.string().min(3) })),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await shopifyService.registerWebhooks(
        req.organizationId!,
        req.body.storeDomain,
        req.user!.id,
        req.correlationId
      );
      res.json({ success: true, webhooks: result });
    } catch (err: any) {
      handleShopifyError(err, res, req.correlationId);
    }
  }
);

// GET /api/commerce/shopify/webhooks/health?storeDomain=...
// Reconciles the recorded subscription state with what Shopify actually holds
// and reports drift. Owner/admin only; tenant scoped; no credential material
// appears in the response.
router.get(
  '/shopify/webhooks/health',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const storeDomain = String(req.query.storeDomain || '');
      if (!storeDomain) {
        res.status(400).json({
          success: false,
          error: {
            code: 'STORE_DOMAIN_REQUIRED',
            message: 'storeDomain is required.',
            correlationId: req.correlationId,
          },
        });
        return;
      }
      const health = await shopifyService.auditWebhooks(
        req.organizationId!,
        storeDomain,
        req.user!.id,
        req.correlationId
      );
      res.json({ success: true, ...health });
    } catch (err: any) {
      handleShopifyError(err, res, req.correlationId);
    }
  }
);

// POST /api/commerce/shopify/webhooks/retry
// Re-registers only the topics that are still missing and within their retry
// budget. Idempotent: present topics are never duplicated.
router.post(
  '/shopify/webhooks/retry',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  validateBody(z.object({ storeDomain: z.string().min(3) })),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await shopifyService.retryWebhookSubscriptions(
        req.organizationId!,
        req.body.storeDomain,
        req.user!.id,
        req.correlationId
      );
      res.json({ success: result.failed.length === 0, ...result });
    } catch (err: any) {
      handleShopifyError(err, res, req.correlationId);
    }
  }
);

// GET /api/commerce/shopify/oauth/callback?code=...&shop=...&state=...&hmac=...
// Unauthenticated by design (Shopify redirects the merchant browser here).
// Trust comes from the callback HMAC plus the server-side state record —
// never from a session, a query-supplied organization id, or a redirect
// target. The browser is always redirected to a fixed same-origin path, so
// there is no open-redirect surface; the access token never leaves the server.
router.get('/shopify/oauth/callback', async (req: Request, res: Response) => {
  const query = req.query as Record<string, string | string[] | undefined>;
  const shopParam = typeof query.shop === 'string' ? query.shop : '';
  try {
    const result = await shopifyOAuthService.completeInstall({
      shop: shopParam,
      code: typeof query.code === 'string' ? query.code : undefined,
      state: typeof query.state === 'string' ? query.state : undefined,
      query,
    });
    res.redirect(302, `/?shopify_oauth=success&shop=${encodeURIComponent(result.shopDomain)}`);
  } catch (err: any) {
    const reason =
      err instanceof ShopifyOAuthError
        ? err.code === 'INVALID_SHOP' || err.code === 'SHOP_MISMATCH'
          ? 'invalid_shop'
          : err.code === 'INVALID_HMAC'
            ? 'invalid_signature'
            : err.code === 'STATE_EXPIRED'
              ? 'expired_state'
              : err.code === 'STATE_REUSED'
                ? 'reused_state'
                : err.code === 'SCOPE_INSUFFICIENT'
                  ? 'insufficient_scopes'
                  : err.code === 'SHOPIFY_OAUTH_NOT_CONFIGURED'
                    ? 'not_configured'
                    : 'exchange_failed'
        : err?.code === 'SHOPIFY_AUTH_FAILED'
          ? 'exchange_failed'
          : 'exchange_failed';
    const shopSuffix = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shopParam)
      ? `&shop=${encodeURIComponent(shopParam.toLowerCase())}`
      : '';
    // Fixed same-origin target only. The reason code carries no secrets.
    res.redirect(302, `/?shopify_oauth=error&reason=${reason}${shopSuffix}`);
  }
});

export default router;
