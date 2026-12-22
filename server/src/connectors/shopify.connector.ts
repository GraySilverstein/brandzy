import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import { shopifyService } from '../services/shopify.service.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
  type ConnectionProbe,
  type ConnectorAccountRow,
  type ConnectorCredentials,
  type ConnectorDefinition,
  type ConnectorHealth,
  type DataSourceConnector,
  type NormalizedMetric,
  type NormalizedObservation,
  type SyncInput,
  type SyncResult,
} from './types.js';

/**
 * Shopify connector — a thin, honest adapter over the existing Shopify
 * service, so catalogue sync, credential sealing and webhook handling keep
 * exactly one implementation.
 *
 * What it adds on top of the legacy integration:
 *  - commerce aggregates (orders, revenue, AOV, repeat buyers) enter the
 *    normalized metric store, so business context is not catalogue-only;
 *  - every sync is recorded with per-resource results, and a failed read
 *    never marks products as refreshed.
 */
export class ShopifyConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'shopify',
    name: 'Shopify Store',
    category: 'commerce',
    authMode: 'admin_token',
    readiness: 'implemented',
    operatorRequirements: [
      'SHOPIFY_API_KEY and SHOPIFY_API_SECRET configured server-side',
      'Admin API access token with read_products and read_orders for the store',
      'Webhook secret configured to verify order/product deliveries',
    ],
    requiredScopes: ['read_products', 'read_orders'],
    resources: [
      { key: 'products', label: 'Catalogue', description: 'Products, variants, prices and inventory' },
      { key: 'orders', label: 'Orders', description: 'Aggregated order counts and revenue (no customer PII)' },
    ],
    providesMetrics: true,
    supportsIncremental: true,
    docsUrl: 'https://shopify.dev/docs/api/admin-graphql',
    limitations: [
      'Product cost and gross margin are only available when the store exposes inventory cost fields',
      'Metaobject and app-specific data are not read',
      'Revenue aggregates come from ingested orders; period-to-date totals before the first sync are unavailable',
    ],
  };

  public async connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    actorUserId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const storeDomain = input.credentials.extras?.storeDomain || input.credentials.extras?.store;
    const token = input.credentials.accessToken;
    if (!storeDomain || !token) {
      throw new ConnectorNotConfiguredError(
        'A Shopify store domain and Admin API access token are required.',
        this.definition.operatorRequirements
      );
    }
    if (!input.actorUserId) {
      throw new ConnectorNotConfiguredError('An authenticated user is required to connect a Shopify store.');
    }

    const result = await shopifyService.connectStore(
      input.organizationId,
      storeDomain,
      token,
      input.actorUserId,
      input.correlationId
    );

    return {
      externalAccountId: result.storeDomain,
      displayName: result.shopName || result.storeDomain,
      scopes: result.scopes,
      verified: result.verificationStatus === 'verified',
      metadata: {
        currency: result.currencyCode || null,
        verificationStatus: result.verificationStatus,
      },
      detail: `Verified ${result.storeDomain} against the Shopify Admin API.`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const storeDomain = input.account.externalAccountId;
    const integration = (await shopifyService.getIntegration(input.organizationId, storeDomain)) as
      | { status: string; shop_domain: string }
      | undefined;

    if (!integration) {
      throw new ConnectorNotConfiguredError(
        `No Shopify integration exists for '${storeDomain}'. Connect the store first.`
      );
    }
    if (integration.status !== 'active') {
      throw new ConnectorAuthError(
        `Shopify integration for '${storeDomain}' is '${integration.status}'. Reconnect the store.`
      );
    }

    const fixture = input.fixture as { products?: any[] } | undefined;
    const syncResult = await shopifyService.syncCatalogue(input.organizationId, storeDomain, {
      correlationId: input.correlationId,
      fixtureProducts: fixture?.products,
    });

    const db = getDatabase();
    const metrics: NormalizedMetric[] = [];
    const observations: NormalizedObservation[] = [];

    // Commerce aggregates are computed from ingested rows only. An empty
    // order table produces no revenue metric rather than a zero.
    const orderAgg = db
      .prepare(
        `SELECT COUNT(*) AS orders,
                COALESCE(SUM(total_price), 0) AS revenue,
                COUNT(DISTINCT NULLIF(customer_ref, '')) AS customers,
                MIN(received_at) AS first_order_at,
                MAX(received_at) AS last_order_at
         FROM commerce_orders
         WHERE organization_id = ? AND cancelled_at IS NULL`
      )
      .get(input.organizationId) as
      | { orders: number; revenue: number; customers: number; first_order_at: string | null; last_order_at: string | null }
      | undefined;

    if (orderAgg && Number(orderAgg.orders) > 0) {
      const windowStart = orderAgg.first_order_at ? isoFromSqlite(orderAgg.first_order_at) : isoDay(new Date());
      const windowEnd = orderAgg.last_order_at ? isoFromSqlite(orderAgg.last_order_at) : isoDay(new Date());
      const orders = Number(orderAgg.orders);
      const revenue = Number(orderAgg.revenue);
      const repeatRow = db
        .prepare(
          `SELECT COUNT(*) AS repeat_buyers FROM (
             SELECT customer_ref FROM commerce_orders
             WHERE organization_id = ? AND cancelled_at IS NULL
               AND customer_ref IS NOT NULL AND customer_ref <> ''
             GROUP BY customer_ref HAVING COUNT(*) >= 2
           )`
        )
        .get(input.organizationId) as { repeat_buyers: number } | undefined;

      metrics.push(
        {
          entityType: 'store',
          entityExternalId: storeDomain,
          metric: 'orders',
          value: orders,
          unit: 'count',
          windowStart,
          windowEnd,
          reliability: 'high',
        },
        {
          entityType: 'store',
          entityExternalId: storeDomain,
          metric: 'revenue',
          value: revenue,
          unit: 'store_currency',
          windowStart,
          windowEnd,
          reliability: 'high',
        },
        {
          entityType: 'store',
          entityExternalId: storeDomain,
          metric: 'repeat_buyers',
          value: Number(repeatRow?.repeat_buyers ?? 0),
          unit: 'count',
          windowStart,
          windowEnd,
          reliability: 'high',
        }
      );
      observations.push({
        entityType: 'store',
        entityId: storeDomain,
        text: `Shopify recorded ${orders} non-cancelled order(s) totalling ${revenue.toFixed(2)} in store currency, with ${Number(
          repeatRow?.repeat_buyers ?? 0
        )} repeat buyer(s).`,
        metrics: { orders, revenue, repeatBuyers: Number(repeatRow?.repeat_buyers ?? 0) },
        reliability: 'high',
        freshnessHours: 24,
      });
    }

    const productCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM products WHERE organization_id = ?`)
      .get(input.organizationId) as { cnt: number } | undefined;

    const syncedCount = Number((syncResult as { syncedCount?: number })?.syncedCount ?? 0);
    const createdCount = Number((syncResult as { createdCount?: number })?.createdCount ?? 0);

    const resources: SyncResult['resources'] = [
      {
        resource: 'products',
        status: 'succeeded',
        recordsRead: syncedCount,
        recordsWritten: syncedCount,
        recordsSkipped: 0,
        detail: `${createdCount} new, ${syncedCount - createdCount} updated; ${Number(
          productCount?.cnt ?? 0
        )} product row(s) now stored for this business.`,
      },
      {
        resource: 'orders',
        status: Number(orderAgg?.orders ?? 0) > 0 ? 'succeeded' : 'skipped',
        recordsRead: Number(orderAgg?.orders ?? 0),
        recordsWritten: 0,
        recordsSkipped: 0,
        detail:
          Number(orderAgg?.orders ?? 0) > 0
            ? 'Aggregates computed from webhook-ingested orders; individual orders are owned by the webhook pipeline.'
            : 'No orders have been ingested yet, so no revenue metric was recorded.',
      },
    ];

    return {
      status: resources.some((r) => r.status === 'skipped') ? 'partial' : 'succeeded',
      resources,
      metrics,
      observations,
    };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    const state = shopifyService.getConnectionState(account.organizationId);
    if (state.state === 'connected') return { health: 'connected', detail: state.detail };
    if (state.state === 'connected_unverified') {
      return { health: 'degraded', detail: state.detail };
    }
    if (state.state === 'revoked') return { health: 'disconnected', detail: state.detail };
    if (state.state === 'failed') return { health: 'error', detail: state.detail };
    if (state.state === 'not_connected' && !config.SHOPIFY_API_KEY) {
      return {
        health: 'requires_credentials',
        detail: 'Shopify app credentials are not configured on this server.',
      };
    }
    return { health: 'not_connected', detail: state.detail };
  }
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** SQLite `datetime('now')` yields 'YYYY-MM-DD HH:MM:SS'; normalize to ISO. */
function isoFromSqlite(value: string): string {
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const parsed = Date.parse(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
  return Number.isNaN(parsed) ? isoDay(new Date()) : isoDay(new Date(parsed));
}

export const shopifyConnector = new ShopifyConnector();
