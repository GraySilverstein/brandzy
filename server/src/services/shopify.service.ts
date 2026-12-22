import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';
import {
  SHOPIFY_WEBHOOK_TOPIC_ENUM,
  ShopifyAdminClient,
  ShopifyApiError,
  type NormalizedShopifyProduct,
} from '../adapters/commerce/shopify-admin.client.js';
import {
  SUPPORTED_SHOPIFY_SCOPES,
  SUPPORTED_SHOPIFY_TOPICS,
  type ShopifyTopic,
} from '../adapters/commerce/shopify-webhook.verifier.js';
import { openSecret, sealSecret, secretFingerprint } from '../lib/secret-box.js';
import { productPriceHistoryService } from './product-price-history.service.js';
import { businessAnomalyService } from './business-anomaly.service.js';
import { shopifyWebhookHealthService } from './shopify-webhook-health.service.js';
import { QueueService } from './queue.service.js';

export type ShopifyConnectionState =
  | 'not_connected'
  | 'setup_required'
  | 'connected'
  | 'connected_unverified'
  | 'expired'
  | 'revoked'
  | 'failed';

/**
 * Shopify integration lifecycle.
 *
 * Deliberate change from the previous implementation:
 *  - catalogue sync no longer inserts hardcoded sample products when no real
 *    data is available; it reads the live Admin API or reports honestly that
 *    the integration is not configured/authorized;
 *  - a stored token is verified against Shopify before being treated as a
 *    working connection;
 *  - tokens are sealed at rest rather than written in plaintext.
 */
export class ShopifyService {
  public normalizeDomain(storeDomain: string): string {
    return storeDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
  }

  private buildClient(storeDomain: string, accessToken: string): ShopifyAdminClient {
    return new ShopifyAdminClient({
      shopDomain: storeDomain,
      accessToken,
      apiVersion: config.SHOPIFY_API_VERSION,
    });
  }

  /**
   * Connects a store only after the credential has been proven to work.
   * A failed verification persists nothing and returns a structured error.
   */
  public async connectStore(
    organizationId: string,
    storeDomain: string,
    accessToken: string,
    userId: string,
    correlationId?: string
  ): Promise<{
    id: string;
    storeDomain: string;
    status: string;
    verificationStatus: string;
    shopName?: string;
    currencyCode?: string;
    scopes: string[];
  }> {
    const cleanDomain = this.normalizeDomain(storeDomain);

    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(cleanDomain)) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        `'${storeDomain}' is not a valid myshopify.com store domain.`
      );
    }

    const client = this.buildClient(cleanDomain, accessToken);

    let verification: Awaited<ReturnType<ShopifyAdminClient['verifyCredential']>>;
    try {
      verification = await client.verifyCredential();
    } catch (err: any) {
      if (err instanceof ShopifyApiError) {
        auditService.log({
          organizationId,
          userId,
          action: 'integration.shopify_connect_failed',
          entityType: 'integration',
          entityId: cleanDomain,
          correlationId,
          details: { code: err.code, message: err.message },
        });
      }
      throw err;
    }

    const db = getDatabase();
    const id = `int_${crypto.randomUUID()}`;

    db.prepare(
      `INSERT INTO integrations (
         id, organization_id, provider, store_domain, access_token_encrypted,
         scopes_json, status, verification_status, verified_at,
         credential_fingerprint, api_version, last_error
       ) VALUES (?, ?, 'shopify', ?, ?, ?, 'active', 'verified', datetime('now'), ?, ?, NULL)
       ON CONFLICT(organization_id, provider, store_domain)
       DO UPDATE SET access_token_encrypted = excluded.access_token_encrypted,
                     status = 'active',
                     verification_status = 'verified',
                     verified_at = datetime('now'),
                     credential_fingerprint = excluded.credential_fingerprint,
                     api_version = excluded.api_version,
                     last_error = NULL,
                     updated_at = datetime('now')`
    ).run(
      id,
      organizationId,
      cleanDomain,
      sealSecret(accessToken),
      JSON.stringify(SUPPORTED_SHOPIFY_SCOPES),
      secretFingerprint(accessToken),
      config.SHOPIFY_API_VERSION
    );

    auditService.log({
      organizationId,
      userId,
      action: 'integration.shopify_connected',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId,
      details: {
        storeDomain: cleanDomain,
        shopName: verification.shopName,
        apiVersion: config.SHOPIFY_API_VERSION,
        // The token itself is never logged.
      },
    });

    const stored = await this.getIntegration(organizationId, cleanDomain);
    return {
      id: (stored as any)?.id || id,
      storeDomain: cleanDomain,
      status: 'active',
      verificationStatus: 'verified',
      shopName: verification.shopName,
      currencyCode: verification.currencyCode,
      scopes: [...SUPPORTED_SHOPIFY_SCOPES],
    };
  }

  public async getIntegration(organizationId: string, storeDomain: string) {
    const db = getDatabase();
    return db
      .prepare(
        `SELECT id, organization_id, provider, store_domain, status, verification_status,
                verified_at, last_sync_at, last_webhook_at, last_error, api_version,
                scopes_json, credential_fingerprint, access_token_encrypted, created_at, updated_at
         FROM integrations
         WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      )
      .get(organizationId, this.normalizeDomain(storeDomain));
  }

  /**
   * Reads the live catalogue from the Shopify Admin GraphQL API and mirrors it
   * into the normalized product/variant tables.
   *
   * @param fixtureProducts Test-only injection. Never populated from an HTTP
   *   request body: accepting client-supplied "Shopify" products would allow
   *   fabricated operational data to enter the canonical catalogue.
   */
  public async syncCatalogue(
    organizationId: string,
    storeDomain: string,
    options?: {
      fixtureProducts?: NormalizedShopifyProduct[];
      userId?: string;
      correlationId?: string;
      maxProducts?: number;
    }
  ) {
    const cleanDomain = this.normalizeDomain(storeDomain);
    const integration = (await this.getIntegration(organizationId, cleanDomain)) as any;

    if (!integration) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        `No Shopify integration exists for '${cleanDomain}'. Connect the store first.`
      );
    }

    if (integration.status !== 'active') {
      throw new ShopifyApiError(
        'SHOPIFY_AUTH_FAILED',
        `Shopify integration for '${cleanDomain}' is '${integration.status}'. Reconnect the store.`
      );
    }

    let products: NormalizedShopifyProduct[];

    if (options?.fixtureProducts) {
      products = options.fixtureProducts;
    } else {
      const token = openSecret(integration.access_token_encrypted ?? undefined);
      if (!token) {
        throw new ShopifyApiError(
          'SHOPIFY_AUTH_FAILED',
          'Stored Shopify credential could not be decrypted. Reconnect the store to re-authorize.'
        );
      }

      const client = this.buildClient(cleanDomain, token);
      try {
        products = await client.fetchCatalogue(options?.maxProducts ?? 250);
      } catch (err: any) {
        const message = err?.message || 'Shopify catalogue read failed.';
        getDatabase()
          .prepare(
            `UPDATE integrations SET verification_status = 'failed', last_error = ?, updated_at = datetime('now')
             WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
          )
          .run(message, organizationId, cleanDomain);

        auditService.log({
          organizationId,
          userId: options?.userId,
          action: 'shopify.catalogue_sync_failed',
          entityType: 'integration',
          entityId: cleanDomain,
          correlationId: options?.correlationId,
          details: { message, code: err?.code },
        });
        throw err;
      }
    }

    const db = getDatabase();
    let createdCount = 0;
    let updatedCount = 0;

    const tx = db.transaction(() => {
      for (const product of products) {
        const existing = db
          .prepare(
            `SELECT id, external_updated_at, price, currency FROM products
             WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = ?`
          )
          .get(organizationId, product.externalId) as
          | { id: string; external_updated_at: string | null; price: number; currency: string }
          | undefined;

        if (existing) {
          db.prepare(
            `UPDATE products
             SET title = ?, handle = ?, description = ?, category = ?, price = ?, currency = ?,
                 availability_status = ?, inventory_quantity = ?, image_urls_json = ?,
                 external_updated_at = ?, updated_at = datetime('now')
             WHERE organization_id = ? AND id = ?`
          ).run(
            product.title,
            product.handle,
            product.description,
            product.category,
            product.price,
            product.currency,
            product.availabilityStatus,
            product.inventoryQuantity,
            JSON.stringify(product.imageUrls),
            product.externalUpdatedAt,
            organizationId,
            existing.id
          );
          updatedCount += 1;
          if (Number(existing.price) !== Number(product.price)) {
            productPriceHistoryService.record({
              organizationId,
              productId: existing.id,
              priceOld: Number(existing.price),
              priceNew: Number(product.price),
              currency: product.currency,
              changeType: 'change',
              source: 'shopify_sync',
            });
          }
          this.upsertVariants(organizationId, existing.id, product, {
            currency: product.currency,
            source: 'shopify_sync',
          });
        } else {
          const newId = `prd_${crypto.randomUUID()}`;
          db.prepare(
            `INSERT INTO products (
               id, organization_id, title, handle, description, category, price, currency,
               availability_status, inventory_quantity, image_urls_json, external_provider,
               external_id, metadata_json, external_updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'shopify', ?, ?, ?)`
          ).run(
            newId,
            organizationId,
            product.title,
            product.handle,
            product.description,
            product.category,
            product.price,
            product.currency,
            product.availabilityStatus,
            product.inventoryQuantity,
            JSON.stringify(product.imageUrls),
            product.externalId,
            JSON.stringify({ source: 'admin_graphql', apiVersion: config.SHOPIFY_API_VERSION }),
            product.externalUpdatedAt
          );
          createdCount += 1;
          productPriceHistoryService.record({
            organizationId,
            productId: newId,
            priceOld: null,
            priceNew: Number(product.price),
            currency: product.currency,
            changeType: 'initial',
            source: 'shopify_sync',
          });
          this.upsertVariants(organizationId, newId, product, {
            currency: product.currency,
            source: 'shopify_sync',
          });
        }
      }

      db.prepare(
        `UPDATE integrations
         SET last_sync_at = datetime('now'), verification_status = 'verified',
             verified_at = COALESCE(verified_at, datetime('now')),
             last_error = NULL, updated_at = datetime('now')
         WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      ).run(organizationId, cleanDomain);
    });

    tx();

    auditService.log({
      organizationId,
      userId: options?.userId || 'system',
      action: 'shopify.catalogue_synced',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId: options?.correlationId,
      details: {
        source: options?.fixtureProducts ? 'fixture' : 'admin_graphql',
        totalReceived: products.length,
        created: createdCount,
        updated: updatedCount,
      },
    });

    // Deterministic anomaly scan (Stage 4.3): fresh catalogue data may have
    // moved prices or stock. The scan never fails the sync — findings are
    // additive opportunities, and a scan error is audit-logged, not thrown.
    let anomalyScan: { opportunityIds: string[] } = { opportunityIds: [] };
    try {
      anomalyScan = {
        opportunityIds: businessAnomalyService.scanOrganization(organizationId).opportunityIds,
      };
    } catch (err: any) {
      auditService.log({
        organizationId,
        userId: options?.userId || 'system',
        action: 'shopify.anomaly_scan_failed',
        entityType: 'integration',
        entityId: cleanDomain,
        correlationId: options?.correlationId,
        details: { message: err?.message || 'Anomaly scan failed' },
      });
    }

    return {
      success: true,
      storeDomain: cleanDomain,
      source: options?.fixtureProducts ? 'fixture' : 'admin_graphql',
      syncedCount: products.length,
      createdCount,
      updatedCount,
      anomalyScan,
      timestamp: new Date().toISOString(),
    };
  }

  private upsertVariants(
    organizationId: string,
    productId: string,
    product: NormalizedShopifyProduct,
    ledger?: { currency: string; source: 'shopify_sync' | 'shopify_webhook'; externalEventId?: string | null }
  ): void {
    const db = getDatabase();
    for (const variant of product.variants) {
      const row = db
        .prepare(
          `SELECT id, price FROM product_variants
           WHERE organization_id = ? AND external_provider = 'shopify' AND external_variant_id = ?`
        )
        .get(organizationId, variant.externalVariantId) as { id: string; price: number | null } | undefined;

      if (row) {
        db.prepare(
          `UPDATE product_variants
           SET product_id = ?, external_inventory_item_id = ?, sku = ?, title = ?, price = ?,
               inventory_quantity = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          productId,
          variant.externalInventoryItemId,
          variant.sku,
          variant.title,
          variant.price,
          variant.inventoryQuantity,
          row.id
        );
        if (ledger && Number(row.price) !== Number(variant.price)) {
          productPriceHistoryService.record({
            organizationId,
            productId,
            variantId: row.id,
            priceOld: row.price === null ? null : Number(row.price),
            priceNew: Number(variant.price),
            currency: ledger.currency,
            changeType: 'change',
            source: ledger.source,
            externalEventId: ledger.externalEventId,
          });
        }
      } else {
        const newVariantId = `var_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO product_variants (
             id, organization_id, product_id, external_provider, external_variant_id,
             external_inventory_item_id, sku, title, price, inventory_quantity
           ) VALUES (?, ?, ?, 'shopify', ?, ?, ?, ?, ?, ?)`
        ).run(
          newVariantId,
          organizationId,
          productId,
          variant.externalVariantId,
          variant.externalInventoryItemId,
          variant.sku,
          variant.title,
          variant.price,
          variant.inventoryQuantity
        );
        if (ledger) {
          productPriceHistoryService.record({
            organizationId,
            productId,
            variantId: newVariantId,
            priceOld: null,
            priceNew: Number(variant.price),
            currency: ledger.currency,
            changeType: 'initial',
            source: ledger.source,
            externalEventId: ledger.externalEventId,
          });
        }
      }
    }
  }

  /**
   * Registers Brandzy' standard webhook topics with Shopify for a connected store.
   *
   * Registration needs a publicly reachable HTTPS callback URL, so it is only
   * attempted when `SHOPIFY_WEBHOOK_CALLBACK_URL` is configured; otherwise the
   * caller is told plainly that the deliveries must be configured in the app's
   * Dev Dashboard. Verifying incoming deliveries is unchanged and stays strict.
   */
  public async registerWebhooks(
    organizationId: string,
    storeDomain: string,
    userId: string,
    correlationId?: string
  ): Promise<{
    success: boolean;
    storeDomain: string;
    callbackUrl: string;
    registered: string[];
    existing: string[];
    failed: Array<{topic: string; error: string}>;
  }> {
    const cleanDomain = this.normalizeDomain(storeDomain);
    const callbackUrl = (config.SHOPIFY_WEBHOOK_CALLBACK_URL || '').trim();

    if (!callbackUrl) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        'SHOPIFY_WEBHOOK_CALLBACK_URL is not configured, so Brandzy cannot register webhook subscriptions. Configure the deliveries in the Shopify Dev Dashboard or set a public HTTPS callback URL.'
      );
    }

    const { token } = this.loadActiveCredential(organizationId, cleanDomain);

    const client = this.buildClient(cleanDomain, token);
    const result = await client.registerWebhookSubscriptions(callbackUrl);

    // Record what was actually accepted so drift (a merchant deleting a
    // subscription later) is observable instead of silent.
    shopifyWebhookHealthService.recordRegistration(organizationId, cleanDomain, callbackUrl, result);

    if (result.failed.length > 0) {
      // A partial failure is retried out of band with backoff rather than
      // leaving the store half-wired. The health service bounds total attempts.
      const retryable = shopifyWebhookHealthService.retryableTopics(organizationId, cleanDomain);
      if (retryable.length > 0) {
        QueueService.enqueue(
          organizationId,
          'shopify_webhook_health',
          { storeDomain: cleanDomain, reason: 'registration_failed' },
          { maxAttempts: 3, delaySeconds: 120 }
        );
      }
    }

    auditService.log({
      organizationId,
      userId,
      action: 'integration.shopify_webhooks_registered',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId,
      // Only topic names and a public callback URL; no credential material.
      details: {
        callbackUrl: result.callbackUrl,
        registered: result.registered,
        existing: result.existing,
        failed: result.failed.map((f) => f.topic),
      },
    });

    return {
      success: result.failed.length === 0,
      storeDomain: cleanDomain,
      ...result,
    };
  }

  /**
   * The only place a sealed Shopify credential is decrypted for API work.
   * Callers receive the token; it is never logged, returned over HTTP or
   * written anywhere but the provider request.
   */
  private loadActiveCredential(
    organizationId: string,
    storeDomain: string
  ): { token: string; storeDomain: string } {
    const cleanDomain = this.normalizeDomain(storeDomain);
    const integration = getDatabase()
      .prepare(
        `SELECT status, access_token_encrypted FROM integrations
         WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      )
      .get(organizationId, cleanDomain) as
      | {status: string; access_token_encrypted: string | null}
      | undefined;

    if (!integration) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        `No Shopify integration exists for '${cleanDomain}'. Connect the store first.`
      );
    }
    if (integration.status !== 'active') {
      throw new ShopifyApiError(
        'SHOPIFY_AUTH_FAILED',
        `Shopify integration for '${cleanDomain}' is '${integration.status}'. Reconnect the store.`
      );
    }

    const token = openSecret(integration.access_token_encrypted);
    if (!token) {
      throw new ShopifyApiError(
        'SHOPIFY_AUTH_FAILED',
        'Stored Shopify credential could not be decrypted. Reconnect the store to re-authorize.'
      );
    }

    return { token, storeDomain: cleanDomain };
  }

  /**
   * Resolves the sealed credential for outbound execution writes.
   *
   * Tenant isolation: the lookup is always scoped to `organizationId`, so an
   * org can only ever write to a store whose integration row it owns. When
   * `storeDomain` is omitted, the org's most recently updated *active*
   * Shopify integration is used; an explicit domain must match a row owned
   * by this org. The decrypted token is returned only to the caller that
   * immediately uses it in a provider request; it is never logged.
   */
  public resolveExecutionCredential(
    organizationId: string,
    storeDomain?: string
  ): {token: string; storeDomain: string} {
    if (storeDomain) {
      return this.loadActiveCredential(organizationId, storeDomain);
    }

    const row = getDatabase()
      .prepare(
        `SELECT store_domain FROM integrations
         WHERE organization_id = ? AND provider = 'shopify' AND status = 'active'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(organizationId) as {store_domain: string} | undefined;

    if (!row) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        'No active Shopify integration exists for this organization. Connect the store first.'
      );
    }
    return this.loadActiveCredential(organizationId, row.store_domain);
  }

  /** The configured HTTPS delivery URL, or null when registration is impossible. */
  public resolveWebhookCallbackUrl(): string | null {
    const raw = (config.SHOPIFY_WEBHOOK_CALLBACK_URL || '').trim();
    return /^https:\/\/[^\s]+$/i.test(raw) ? raw : null;
  }

  /**
   * Reconciles Brandzy' belief about the shop's webhook subscriptions with what
   * Shopify actually reports, then queues a bounded retry when topics are
   * missing. Never mutates catalogue or credential state.
   */
  public async auditWebhooks(
    organizationId: string,
    storeDomain: string,
    userId?: string,
    correlationId?: string
  ): Promise<{
    configured: boolean;
    storeDomain: string;
    callbackUrl: string | null;
    healthy: boolean;
    required: string[];
    registered: string[];
    missing: string[];
    failed: Array<{topic: string; error: string | null; attempts: number}>;
    lastCheckedAt: string | null;
  }> {
    const { token, storeDomain: cleanDomain } = this.loadActiveCredential(organizationId, storeDomain);
    const callbackUrl = this.resolveWebhookCallbackUrl();

    if (!callbackUrl) {
      // Nothing to reconcile against; report recorded state truthfully rather
      // than pretending registration is healthy.
      const summary = shopifyWebhookHealthService.summary(organizationId, cleanDomain);
      auditService.log({
        organizationId,
        userId,
        action: 'integration.shopify_webhooks_audit_unconfigured',
        entityType: 'integration',
        entityId: cleanDomain,
        correlationId,
        details: { missing: summary.missing, failed: summary.failed.map((f) => f.topic) },
      });
      return { configured: false, ...summary, callbackUrl: null };
    }

    const client = this.buildClient(cleanDomain, token);
    const subscriptions = await client.listWebhookSubscriptions();
    const activeTopics = SUPPORTED_SHOPIFY_TOPICS.filter((topic) =>
      subscriptions.some(
        (s) => s.topic === SHOPIFY_WEBHOOK_TOPIC_ENUM[topic] && s.callbackUrl === callbackUrl
      )
    );

    shopifyWebhookHealthService.reconcile(organizationId, cleanDomain, callbackUrl, activeTopics);
    const summary = shopifyWebhookHealthService.summary(organizationId, cleanDomain);

    if (!summary.healthy) {
      const retryable = shopifyWebhookHealthService.retryableTopics(organizationId, cleanDomain);
      if (retryable.length > 0) {
        QueueService.enqueue(
          organizationId,
          'shopify_webhook_health',
          { storeDomain: cleanDomain, reason: 'reconcile' },
          { maxAttempts: 3, delaySeconds: 60 }
        );
      }
    }

    auditService.log({
      organizationId,
      userId,
      action: 'integration.shopify_webhooks_audited',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId,
      details: {
        callbackUrl,
        present: summary.registered,
        missing: summary.missing,
        failed: summary.failed.map((f) => f.topic),
      },
    });

    return { configured: true, ...summary, callbackUrl };
  }

  /**
   * Re-registers only the topics that are still missing and within their retry
   * budget. Safe to call repeatedly: present topics are never duplicated and an
   * exhausted topic is reported rather than retried forever.
   */
  public async retryWebhookSubscriptions(
    organizationId: string,
    storeDomain: string,
    userId?: string,
    correlationId?: string
  ): Promise<{
    attempted: ShopifyTopic[];
    registered: ShopifyTopic[];
    failed: Array<{topic: ShopifyTopic; error: string}>;
    summary: ReturnType<typeof shopifyWebhookHealthService.summary>;
  }> {
    const { token, storeDomain: cleanDomain } = this.loadActiveCredential(organizationId, storeDomain);
    const callbackUrl = this.resolveWebhookCallbackUrl();
    if (!callbackUrl) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        'SHOPIFY_WEBHOOK_CALLBACK_URL is not configured; webhook subscriptions cannot be registered or repaired.'
      );
    }

    const topics = shopifyWebhookHealthService.retryableTopics(organizationId, cleanDomain);
    if (topics.length === 0) {
      return {
        attempted: [],
        registered: [],
        failed: [],
        summary: shopifyWebhookHealthService.summary(organizationId, cleanDomain),
      };
    }

    const client = this.buildClient(cleanDomain, token);
    const registered: ShopifyTopic[] = [];
    const failed: Array<{topic: ShopifyTopic; error: string}> = [];

    for (const topic of topics) {
      try {
        await client.createWebhookSubscription(topic, callbackUrl);
        registered.push(topic);
      } catch (err: any) {
        failed.push({ topic, error: err?.message || 'Webhook registration failed.' });
      }
    }

    shopifyWebhookHealthService.recordRegistration(organizationId, cleanDomain, callbackUrl, {
      registered,
      existing: [],
      failed,
    });

    const summary = shopifyWebhookHealthService.summary(organizationId, cleanDomain);

    auditService.log({
      organizationId,
      userId,
      action: 'integration.shopify_webhooks_retried',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId,
      details: {
        callbackUrl,
        attempted: topics,
        registered,
        failed: failed.map((f) => f.topic),
        healthy: summary.healthy,
      },
    });

    return { attempted: topics, registered, failed, summary };
  }

  /**
   * Disconnects an integration and revokes the stored credential.
   * Catalogue rows are retained but no longer attributed as verified Shopify data.
   */
  public disconnectStore(
    organizationId: string,
    storeDomain: string,
    userId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const cleanDomain = this.normalizeDomain(storeDomain);

    const result = db
      .prepare(
        `UPDATE integrations
         SET status = 'disconnected', verification_status = 'unverified',
             access_token_encrypted = '', credential_fingerprint = NULL,
             last_error = NULL, updated_at = datetime('now')
         WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      )
      .run(organizationId, cleanDomain);

    // Subscription health is meaningless once the credential is revoked: the
    // shop's deliveries are no longer accepted, and stale 'healthy' rows would
    // misreport the integration's state.
    db.prepare(
      `DELETE FROM shopify_webhook_subscriptions WHERE organization_id = ? AND store_domain = ?`
    ).run(organizationId, cleanDomain);

    auditService.log({
      organizationId,
      userId,
      action: 'integration.shopify_disconnected',
      entityType: 'integration',
      entityId: cleanDomain,
      correlationId,
      details: { revokedCredential: true, rowsAffected: Number(result.changes) },
    });

    return { success: true, storeDomain: cleanDomain, revoked: Number(result.changes) > 0 };
  }

  /** Honest connection state for UI and operators. */
  public getConnectionState(organizationId: string): {
    state: ShopifyConnectionState;
    detail: string;
    storeDomain?: string;
  } {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT store_domain, status, verification_status, last_error
         FROM integrations
         WHERE organization_id = ? AND provider = 'shopify'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(organizationId) as
      | { store_domain: string; status: string; verification_status: string; last_error: string | null }
      | undefined;

    if (!row) {
      return {
        state: 'not_connected',
        detail: 'No Shopify store is connected to this business.',
      };
    }

    if (row.status === 'disconnected') {
      return {
        state: 'revoked',
        storeDomain: row.store_domain,
        detail: 'This store was disconnected and its stored credential revoked.',
      };
    }

    if (row.status === 'error') {
      return {
        state: 'failed',
        storeDomain: row.store_domain,
        detail: row.last_error || 'The last Shopify operation failed.',
      };
    }

    if (row.verification_status !== 'verified') {
      return {
        state: 'connected_unverified',
        storeDomain: row.store_domain,
        detail:
          'A credential is stored but has not been verified against the Shopify Admin API. Reconnect to confirm access.',
      };
    }

    return {
      state: 'connected',
      storeDomain: row.store_domain,
      detail: `Connected to ${row.store_domain} with a verified Admin API credential.`,
    };
  }
}

export const shopifyService = new ShopifyService();
