import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { connectorService } from '../connectors/connector.service.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
  ConnectorRateLimitError,
} from '../connectors/types.js';
import {
  ProviderOAuthError,
  googleAdsOAuthService,
  metaOAuthService,
  oauthResultPage,
  providerOAuthStore,
  type OAuthProviderId,
} from '../services/provider-oauth.service.js';
import { woocommerceWebhookService } from '../services/woocommerce-webhook.service.js';
import { getDatabase } from '../db/connection.js';
import { openSecret } from '../lib/secret-box.js';

const router = Router();

/**
 * Business data sources.
 *
 * Every route is tenant-scoped and role-gated. Credentials are accepted on
 * connect but never returned: responses contain only account identity,
 * permission scopes and sync state.
 */

const ConnectSchema = z.object({
  accessToken: z.string().min(8).max(4096).optional(),
  apiKey: z.string().min(8).max(4096).optional(),
  extras: z.record(z.string(), z.string()).optional(),
  /**
   * Single-use ticket issued by the OAuth callback. It is redeemed server-side
   * for a sealed provider token, so the browser never handles that token.
   */
  connectionTicket: z.string().min(16).max(200).optional(),
  /** Read-only proof of ownership for sources that have no read API. */
  accountHint: z.string().max(200).optional(),
});

const OAUTH_PROVIDERS: OAuthProviderId[] = ['meta_ads', 'google_ads'];

const SyncSchema = z.object({
  accountId: z.string().optional(),
  mode: z.enum(['initial', 'incremental', 'manual']).default('incremental'),
  idempotencyKey: z.string().max(120).optional(),
});

router.get('/', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json({
      organizationId: req.organizationId,
      connectors: connectorService.list(req.organizationId!),
      recentRuns: connectorService.listRuns(req.organizationId!, undefined, 10),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

router.get('/runs', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  const connectorId = typeof req.query.connectorId === 'string' ? req.query.connectorId : undefined;
  res.json({ runs: connectorService.listRuns(req.organizationId!, connectorId, 25) });
});

/**
 * GET /api/sources/:connectorId/oauth/start
 * Starts a provider authorization. The returned URL belongs to the provider;
 * no Brandzy credential is included.
 */
router.get(
  '/:connectorId/oauth/start',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  (req: Request, res: Response) => {
    const connectorId = String(req.params.connectorId) as OAuthProviderId;
    if (!OAUTH_PROVIDERS.includes(connectorId)) {
      res.status(400).json({
        error: `${connectorId} does not use OAuth. Connect it with its API credential.`,
        correlationId: req.correlationId,
      });
      return;
    }
    try {
      const started =
        connectorId === 'meta_ads'
          ? metaOAuthService.buildAuthorizationUrl({
              organizationId: req.organizationId!,
              userId: (req as any).user?.userId || 'unknown',
              correlationId: req.correlationId,
            })
          : googleAdsOAuthService.buildAuthorizationUrl({
              organizationId: req.organizationId!,
              userId: (req as any).user?.userId || 'unknown',
              correlationId: req.correlationId,
            });
      res.json({ authorizeUrl: started.authorizeUrl, provider: connectorId });
    } catch (err: any) {
      const status = err instanceof ProviderOAuthError && err.code === 'OAUTH_NOT_CONFIGURED' ? 412 : 400;
      res.status(status).json({
        error: err.message,
        code: err?.code,
        requirements: err?.requirements || [],
        correlationId: req.correlationId,
      });
    }
  }
);

/**
 * GET /api/sources/oauth/:provider/callback
 * Public by design: the provider redirects the browser here. It is
 * authenticated by the single-use state issued at start, and it returns an
 * HTML page that carries only a one-time ticket and account names — never a
 * provider token.
 */
router.get('/oauth/:provider/callback', async (req: Request, res: Response) => {
  const provider = String(req.params.provider) as OAuthProviderId;
  // This page is served to a top-level browser navigation, not the SPA, so it
  // needs an inline script. The global API CSP is overridden narrowly.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  );
  if (!OAUTH_PROVIDERS.includes(provider)) {
    res.status(404).type('html').send(oauthResultPage({ ok: false, provider: 'meta_ads', message: 'Unknown provider.' }));
    return;
  }
  try {
    const completed =
      provider === 'meta_ads'
        ? await metaOAuthService.completeAuthorization({
            code: typeof req.query.code === 'string' ? req.query.code : undefined,
            state: typeof req.query.state === 'string' ? req.query.state : undefined,
            error: typeof req.query.error === 'string' ? req.query.error : undefined,
            errorDescription:
              typeof req.query.error_description === 'string' ? req.query.error_description : undefined,
          })
        : await googleAdsOAuthService.completeAuthorization({
            code: typeof req.query.code === 'string' ? req.query.code : undefined,
            state: typeof req.query.state === 'string' ? req.query.state : undefined,
            error: typeof req.query.error === 'string' ? req.query.error : undefined,
            errorDescription:
              typeof req.query.error_description === 'string' ? req.query.error_description : undefined,
          });

    res.status(200).type('html').send(
      oauthResultPage({
        ok: true,
        provider,
        ticket: completed.ticket,
        accounts: completed.accounts,
        message: `${completed.accounts.length} account(s) authorized. Choose one to connect.`,
      })
    );
  } catch (err: any) {
    // Provider prose is shown to the person who initiated the flow; no token,
    // code or state value is ever included.
    res.status(200).type('html').send(
      oauthResultPage({
        ok: false,
        provider,
        message: String(err?.message || 'Authorization failed.').slice(0, 300),
      })
    );
  }
});

router.post(
  '/:connectorId/connect',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('integration_connect'),
  validateBody(ConnectSchema),
  async (req: Request, res: Response) => {
    const connectorId = String(req.params.connectorId);
    try {
      const actorUserId = (req as any).user?.userId || 'unknown';
      let credentials: {
        accessToken?: string;
        refreshToken?: string;
        tokenExpiresAt?: string;
        apiKey?: string;
        extras?: Record<string, string>;
      };

      if (req.body.connectionTicket) {
        if (!OAUTH_PROVIDERS.includes(connectorId as OAuthProviderId)) {
          res.status(400).json({
            error: `${connectorId} does not accept an OAuth connection ticket.`,
            correlationId: req.correlationId,
          });
          return;
        }
        const session = providerOAuthStore.consumeSession({
          ticket: req.body.connectionTicket,
          provider: connectorId as OAuthProviderId,
          organizationId: req.organizationId!,
        });
        credentials = {
          ...session.payload,
          extras: req.body.extras,
        };
      } else {
        credentials = {
          accessToken: req.body.accessToken,
          apiKey: req.body.apiKey,
          extras: req.body.extras,
        };
        if (connectorId === 'woocommerce') {
          // WooCommerce uses a key/secret pair. The pair is sealed as one
          // credential; the secret is never written to non-secret metadata.
          const extras = { ...(req.body.extras || {}) };
          const consumerSecret = extras.consumerSecret;
          delete extras.consumerSecret;
          if (req.body.apiKey && consumerSecret) {
            credentials = { accessToken: `${req.body.apiKey}:${consumerSecret}`, extras };
          } else {
            credentials = { extras };
          }
        }
      }

      const result = await connectorService.connect({
        organizationId: req.organizationId!,
        connectorId,
        credentials,
        actorUserId,
        correlationId: req.correlationId,
      });

      // Webhook registration is a convenience, never a condition of a
      // successful connection. Its outcome is reported honestly.
      let webhooks: any;
      if (connectorId === 'woocommerce') {
        const stored = woocommerceWebhookService.credentialFor(result.accountId, req.organizationId!);
        if (stored) {
          webhooks = await woocommerceWebhookService
            .registerWebhooks({
              organizationId: req.organizationId!,
              accountId: result.accountId,
              storeUrl: stored.storeUrl,
              credential: stored.credential,
              actorUserId,
              correlationId: req.correlationId,
            })
            .catch((err: any) => ({ state: 'not_permitted', detail: String(err?.message || 'registration failed') }));
        }
      }
      res.status(201).json({ ...result, ...(webhooks ? { webhooks } : {}) });
    } catch (err: any) {
      // A connector that cannot reach its provider reports that honestly; it is
      // never converted into a successful-looking connection.
      const status =
        err instanceof ConnectorNotConfiguredError
          ? 412
          : err instanceof ConnectorAuthError
            ? 401
            : err instanceof ConnectorRateLimitError
              ? 429
              : err instanceof ProviderOAuthError
                ? 400
                : 400;
      res.status(status).json({
        error: err.message,
        code: err.code,
        requirements: err.requirements,
        correlationId: req.correlationId,
      });
    }
  }
);

router.post(
  '/:connectorId/sync',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  requireOperationalAccess('integration_sync'),
  validateBody(SyncSchema),
  async (req: Request, res: Response) => {
    try {
      const run = await connectorService.sync({
        organizationId: req.organizationId!,
        connectorId: String(req.params.connectorId),
        accountId: req.body.accountId,
        mode: req.body.mode,
        idempotencyKey: req.body.idempotencyKey,
        actorUserId: (req as any).user?.userId || 'unknown',
        correlationId: req.correlationId,
      });
      res.status(run.status === 'failed' ? 502 : 200).json(run);
    } catch (err: any) {
      res.status(err instanceof ConnectorNotConfiguredError ? 412 : 400).json({
        error: err.message,
        code: err.code,
        requirements: err.requirements,
        correlationId: req.correlationId,
      });
    }
  }
);

router.post(
  '/:connectorId/disconnect',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(z.object({ accountId: z.string().min(1) })),
  async (req: Request, res: Response) => {
    const connectorId = String(req.params.connectorId);
    try {
      // Capture the provider credential before the disconnect clears it, so
      // Meta and Google tokens can actually be revoked upstream rather than
      // merely forgotten locally. Failure to revoke is reported, not hidden.
      const db = getDatabase();
      const row = db
        .prepare(
          `SELECT credentials_encrypted, refresh_token_encrypted FROM connector_accounts
           WHERE id = ? AND organization_id = ? AND connector_id = ?`
        )
        .get(req.body.accountId, req.organizationId!, connectorId) as
        | { credentials_encrypted: string | null; refresh_token_encrypted: string | null }
        | undefined;
      const accessToken = row?.credentials_encrypted ? openSecret(row.credentials_encrypted) : null;
      const refreshToken = row?.refresh_token_encrypted ? openSecret(row.refresh_token_encrypted) : null;

      const result = await connectorService.disconnect({
        organizationId: req.organizationId!,
        connectorId,
        accountId: req.body.accountId,
        actorUserId: (req as any).user?.userId || 'unknown',
        correlationId: req.correlationId,
      });

      let revocation: 'revoked' | 'not_supported' | 'failed' | 'no_credential' = 'not_supported';
      if (connectorId === 'meta_ads' && accessToken) {
        revocation = (await metaOAuthService.revokeToken(accessToken)) ? 'revoked' : 'failed';
      } else if (connectorId === 'google_ads' && (refreshToken || accessToken)) {
        revocation = (await googleAdsOAuthService.revokeToken(refreshToken || accessToken!))
          ? 'revoked'
          : 'failed';
      } else if (accessToken || refreshToken) {
        revocation = 'not_supported';
      } else {
        revocation = 'no_credential';
      }

      res.json({ ...result, revocation });
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
