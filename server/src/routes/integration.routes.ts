import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { shopifyService } from '../services/shopify.service.js';
import { connectorService } from '../connectors/connector.service.js';
import { shopifyWebhookService } from '../services/shopify-webhook.service.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { getDb } from '../db/connection.js';
import { config } from '../config.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

export interface IntegrationStatusItem {
  provider:
    | 'shopify'
    | 'meta_ads'
    | 'google_ads'
    | 'woocommerce'
    | 'klaviyo'
    | 'instagram'
    | 'tiktok'
    | 'google_analytics';
  name: string;
  category: 'commerce' | 'advertising' | 'telemetry' | 'email' | 'social';
  status:
    | 'connected'
    | 'active'
    | 'not_connected'
    | 'unconfigured'
    | 'unavailable'
    | 'error'
    | 'connected_unverified';
  isConfigured: boolean;
  storeDomain?: string;
  lastSyncAt?: string;
  details: string;
}

const ConnectShopifySchema = z.object({
  storeDomain: z.string().min(3, 'Store domain is required'),
  accessToken: z.string().min(8, 'Shopify Admin API access token must be at least 8 characters'),
});

const DisconnectSchema = z.object({
  provider: z.enum(['shopify', 'meta_ads', 'google_analytics']),
  storeDomain: z.string().optional(),
});

const RetryWebhookSchema = z.object({
  webhookEventId: z.string().min(1),
});

/**
 * GET /api/integrations/status
 * Returns verified connection statuses for all platform integrations for the active tenant.
 */
router.get(
  '/status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const orgId = req.organizationId!;

      // 1. Query real integrations table for existing records
      const shopifyRow = db
        .prepare(
          `SELECT id, provider, store_domain, status, last_sync_at, created_at, updated_at
           FROM integrations
           WHERE organization_id = ? AND provider = 'shopify'
           ORDER BY updated_at DESC LIMIT 1`
        )
        .get(orgId) as
        | {
            id: string;
            provider: string;
            store_domain: string;
            status: string;
            last_sync_at: string | null;
          }
        | undefined;

      const hasShopifyEnvConfig = Boolean(config.SHOPIFY_API_KEY && config.SHOPIFY_API_SECRET);
      const shopifyState = shopifyService.getConnectionState(orgId);

      // Do not claim a working connection from the mere existence of a stored
      // token. `connected` requires a credential verified against Shopify.
      const shopifyStatus: IntegrationStatusItem['status'] =
        shopifyState.state === 'connected'
          ? 'connected'
          : shopifyState.state === 'failed'
            ? 'error'
            : shopifyState.state === 'not_connected'
              ? hasShopifyEnvConfig
                ? 'not_connected'
                : 'unconfigured'
              : 'connected_unverified' as IntegrationStatusItem['status'];

      // Connector-backed sources report their real state; nothing is listed as
      // connected merely because a card exists on the landing page.
      const connectorViews = connectorService.list(orgId);
      const connectorStatus = (id: string): IntegrationStatusItem | null => {
        const view = connectorViews.find((c) => c.connectorId === id);
        if (!view) return null;
        const status: IntegrationStatusItem['status'] =
          view.health === 'connected'
            ? 'connected'
            : view.health === 'degraded' || view.health === 'error'
              ? 'error'
              : view.health === 'unavailable'
                ? 'unavailable'
                : view.health === 'requires_credentials'
                  ? 'unconfigured'
                  : 'not_connected';
        const newest = view.accounts
          .map((a) => a.lastSyncAt)
          .filter((v): v is string => Boolean(v))
          .sort()
          .pop();
        return {
          provider: id as IntegrationStatusItem['provider'],
          name: view.name,
          category: view.category as IntegrationStatusItem['category'],
          status,
          isConfigured: view.accounts.length > 0,
          lastSyncAt: newest,
          details: view.detail,
        };
      };

      const integrations: IntegrationStatusItem[] = [
        {
          provider: 'shopify',
          name: 'Shopify Storefront',
          category: 'commerce',
          status: shopifyStatus,
          isConfigured: hasShopifyEnvConfig || Boolean(shopifyRow),
          storeDomain: shopifyRow?.store_domain,
          lastSyncAt: shopifyRow?.last_sync_at || undefined,
          details: shopifyState.detail,
        },
        connectorStatus('woocommerce'),
        connectorStatus('meta_ads'),
        connectorStatus('google_ads'),
        connectorStatus('klaviyo'),
        connectorStatus('instagram'),
        connectorStatus('tiktok'),
        {
          provider: 'google_analytics',
          name: 'Google Analytics 4',
          category: 'telemetry',
          status: 'unavailable',
          isConfigured: false,
          details:
            'GA4 telemetry requires a Google Analytics OAuth client and property-level read grant; Brandzy reports it as unavailable until configured.',
        },
      ].filter((item): item is IntegrationStatusItem => Boolean(item));

      res.json({
        success: true,
        organizationId: orgId,
        integrations,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: {
          code: 'INTEGRATION_STATUS_ERROR',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/integrations/shopify/connect
 * Connects a Shopify store using domain and Admin API token.
 */
router.post(
  '/shopify/connect',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('integration_connect'),
  validateBody(ConnectShopifySchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { storeDomain, accessToken } = req.body;
      const orgId = req.organizationId!;
      const userId = req.user!.id;

      const result = await shopifyService.connectStore(
        orgId,
        storeDomain,
        accessToken,
        userId,
        req.correlationId
      );

      res.status(200).json({
        success: true,
        integration: result,
        message: `Verified and connected ${result.storeDomain}`,
      });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: err?.code || 'SHOPIFY_CONNECT_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * GET /api/integrations/shopify/sync-status
 * Reports real webhook/catalogue synchronization state for the tenant.
 */
router.get(
  '/shopify/sync-status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({
        success: true,
        ...shopifyWebhookService.getSyncStatus(req.organizationId!),
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'SYNC_STATUS_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * POST /api/integrations/shopify/webhooks/retry
 * Operator-initiated replay of a delivery that failed downstream processing.
 * The signature was already verified at receipt time; this endpoint never
 * re-validates or re-applies a delivery that succeeded before.
 */
router.post(
  '/shopify/webhooks/retry',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('integration_sync'),
  validateBody(RetryWebhookSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const event = db
        .prepare(`SELECT id, status FROM webhook_events WHERE id = ? AND organization_id = ?`)
        .get(req.body.webhookEventId, req.organizationId!) as { id: string; status: string } | undefined;

      if (!event) {
        res.status(404).json({
          success: false,
          error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook event not found for this organization.', correlationId: req.correlationId },
        });
        return;
      }

      if (event.status === 'processed' || event.status === 'ignored') {
        res.status(409).json({
          success: false,
          error: {
            code: 'WEBHOOK_ALREADY_FINAL',
            message: `Delivery is already in terminal state '${event.status}' and will not be re-applied.`,
            correlationId: req.correlationId,
          },
        });
        return;
      }

      // Reset for a controlled retry; processing is idempotent per delivery.
      db.prepare(`UPDATE webhook_events SET status = 'queued', last_error = NULL WHERE id = ?`).run(event.id);
      const result = shopifyWebhookService.processEvent(event.id);
      res.json({ success: true, retried: true, result });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: { code: 'WEBHOOK_RETRY_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * POST /api/integrations/disconnect
 * Disconnects an active integration for the active tenant.
 */
router.post(
  '/disconnect',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(DisconnectSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { provider, storeDomain } = req.body;
      const orgId = req.organizationId!;
      const db = getDb();

      if (provider === 'shopify') {
        // Resolve the domain when the client omits it, and revoke the stored
        // credential rather than merely flipping a status flag.
        const targetDomain =
          storeDomain?.toLowerCase().trim() ||
          (
            db
              .prepare(
                `SELECT store_domain FROM integrations
                 WHERE organization_id = ? AND provider = 'shopify' AND status = 'active'
                 ORDER BY updated_at DESC LIMIT 1`
              )
              .get(orgId) as { store_domain: string } | undefined
          )?.store_domain;

        if (!targetDomain) {
          res.status(404).json({
            success: false,
            error: {
              code: 'INTEGRATION_NOT_FOUND',
              message: 'No active Shopify integration was found to disconnect.',
              correlationId: req.correlationId,
            },
          });
          return;
        }

        shopifyService.disconnectStore(orgId, targetDomain, req.user!.id, req.correlationId);
      } else {
        db.prepare(
          `UPDATE integrations
           SET status = 'disconnected', updated_at = datetime('now')
           WHERE organization_id = ? AND provider = ?`
        ).run(orgId, provider);
      }

      res.status(200).json({
        success: true,
        message: `Integration ${provider} disconnected successfully`,
      });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: 'DISCONNECT_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

export default router;
