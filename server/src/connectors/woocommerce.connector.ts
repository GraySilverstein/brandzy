import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
  ConnectorRateLimitError,
  type ConnectionProbe,
  type ConnectorAccountRow,
  type ConnectorCredentials,
  type ConnectorDefinition,
  type ConnectorHealth,
  type ConnectorHttp,
  type DataSourceConnector,
  type NormalizedMetric,
  type NormalizedObservation,
  type SyncInput,
  type SyncResult,
} from './types.js';
import { daysAgo, fetchJsonTransport, isoDay } from './http.js';
import {
  normalizeWooOrder,
  normalizeWooProduct,
  upsertWooOrder,
  upsertWooProduct,
} from '../adapters/commerce/woocommerce.mapper.js';

/**
 * WooCommerce connector (read-only store intelligence).
 *
 * The merchant creates a REST API key pair in WooCommerce → Settings →
 * Advanced → REST API (read permission is enough). Brandzy stores the consumer
 * key sealed and the consumer secret in the same sealed credential payload
 * (`key:secret`), verifies it against the store before accepting it, and never
 * returns either value to the browser.
 *
 * Nothing is invented: product and order rows are written only from provider
 * responses, and a failed page leaves the previous rows untouched.
 */

const MAX_PRODUCT_PAGES = 5;
const MAX_ORDER_PAGES = 3;
const PER_PAGE = 100;

export interface WooCredentials {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
}

/** Normalises a store URL; refuses non-HTTPS locations except localhost dev. */
export function normalizeWooStoreUrl(raw: string | undefined): string {
  const value = (raw || '').trim();
  if (!value) {
    throw new ConnectorNotConfiguredError('A WooCommerce store URL is required.', [
      'Use the full store URL, e.g. https://store.example.com',
    ]);
  }
  let url: URL;
  try {
    url = new URL(value.includes('://') ? value : `https://${value}`);
  } catch {
    throw new ConnectorNotConfiguredError(`'${value}' is not a valid store URL.`);
  }
  if (url.username || url.password) {
    throw new ConnectorNotConfiguredError('Credentials must not be embedded in the store URL.');
  }
  if (url.search || url.hash) {
    throw new ConnectorNotConfiguredError('The store URL must not contain a query string or fragment.');
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (url.protocol !== 'https:' && !(loopback && config.NODE_ENV !== 'production')) {
    throw new ConnectorNotConfiguredError(
      'WooCommerce must be reached over HTTPS. Plain HTTP is accepted only for localhost during development.',
      ['Use a store URL with a valid TLS certificate']
    );
  }
  // Trailing slash is normalised away; a subdirectory install keeps its path.
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export class WooCommerceConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'woocommerce',
    name: 'WooCommerce Store',
    category: 'commerce',
    authMode: 'api_key',
    readiness: 'implemented',
    operatorRequirements: [
      'WooCommerce store reachable over HTTPS with the REST API enabled',
      'A WooCommerce REST API consumer key and secret with read permission',
      'WOOCOMMERCE_WEBHOOK_SECRET and WOOCOMMERCE_WEBHOOK_CALLBACK_URL for automatic order webhooks (optional)',
    ],
    requiredScopes: ['read'],
    resources: [
      { key: 'products', label: 'Catalogue', description: 'Products, prices, stock status and inventory' },
      { key: 'orders', label: 'Orders', description: 'Order totals and line items (no customer PII)' },
    ],
    providesMetrics: true,
    supportsIncremental: true,
    docsUrl: 'https://woocommerce.github.io/woocommerce-rest-api-docs/',
    limitations: [
      'The consumer key must have read permission; write/publish actions are never performed',
      'Order customer details are not stored: only a one-way tenant-scoped customer reference',
      'Incremental order sync uses modified_after; catalogue sync reads the most recently modified 500 products per run',
      'Revenue is computed from ingested orders, so history before the first sync is unavailable',
    ],
  };

  constructor(private readonly http: ConnectorHttp = fetchJsonTransport) {}

  private credentials(input: { credentials: ConnectorCredentials }): WooCredentials {
    const baseUrl = normalizeWooStoreUrl(input.credentials.extras?.storeUrl);
    // The sealed credential stores `${consumerKey}:${consumerSecret}` so the
    // existing single-credential column remains the only secret at rest.
    const raw = input.credentials.accessToken || input.credentials.apiKey || '';
    const [keyPart, ...secretParts] = raw.split(':');
    const consumerKey = keyPart || '';
    const consumerSecret = secretParts.join(':');
    if (!consumerKey || !consumerSecret) {
      throw new ConnectorNotConfiguredError(
        'A WooCommerce consumer key and consumer secret are required.',
        this.definition.operatorRequirements
      );
    }
    return { baseUrl, consumerKey, consumerSecret };
  }

  private authHeader(creds: WooCredentials): Record<string, string> {
    return {
      authorization: `Basic ${Buffer.from(`${creds.consumerKey}:${creds.consumerSecret}`, 'utf8').toString(
        'base64'
      )}`,
    };
  }

  public async connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const fixture = input.fixture as { account?: ConnectionProbe } | undefined;
    if (fixture?.account) return fixture.account;

    const creds = this.credentials(input);
    const base = `${creds.baseUrl}/wp-json/wc/v3`;
    const headers = this.authHeader(creds);

    const probe = await this.get(`${base}/products`, { per_page: '1' }, headers);
    if (probe.status === 401 || probe.status === 403) {
      throw new ConnectorAuthError(
        'WooCommerce rejected the consumer key/secret. Check the key permissions and that the store URL is correct.'
      );
    }
    if (probe.status === 404) {
      throw new ConnectorNotConfiguredError(
        'The WooCommerce REST API was not found at this URL. Enable pretty permalinks and the REST API, then retry.',
        ['Verify https://<store>/wp-json/wc/v3 responds with a JSON index']
      );
    }
    if (probe.status !== 200) {
      throw new ConnectorAuthError(`WooCommerce rejected the probe (HTTP ${probe.status}).`);
    }

    // Currency is descriptive metadata for the account; its absence does not
    // invalidate a verified connection.
    let currency: string | undefined;
    let siteUrl: string | undefined;
    try {
      const status = await this.get(`${base}/system_status`, {}, headers);
      if (status.status === 200) {
        currency = status.body?.settings?.currency
          ? String(status.body.settings.currency)
          : undefined;
        siteUrl = status.body?.environment?.site_url
          ? String(status.body.environment.site_url)
          : undefined;
      }
    } catch {
      /* optional metadata */
    }

    const host = new URL(creds.baseUrl).hostname;
    return {
      externalAccountId: creds.baseUrl,
      displayName: siteUrl ? new URL(siteUrl).hostname : host,
      scopes: ['read'],
      verified: true,
      metadata: {
        storeUrl: creds.baseUrl,
        currency: currency || null,
        productProbeCount: Array.isArray(probe.body) ? probe.body.length : 0,
      },
      detail: `Verified WooCommerce REST access to ${creds.baseUrl}${
        currency ? ` (${currency})` : ''
      }.`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const creds = this.credentials(input);
    const base = `${creds.baseUrl}/wp-json/wc/v3`;
    const headers = this.authHeader(creds);
    const db = getDatabase();
    const resources: SyncResult['resources'] = [];
    const metrics: NormalizedMetric[] = [];
    const observations: NormalizedObservation[] = [];

    // ---- Catalogue --------------------------------------------------------
    let productsRead = 0;
    let productsWritten = 0;
    let productPages = 0;
    for (let page = 1; page <= MAX_PRODUCT_PAGES; page += 1) {
      const res = await this.get(
        `${base}/products`,
        { per_page: String(PER_PAGE), page: String(page), orderby: 'modified', order: 'desc' },
        headers
      );
      if (res.status !== 200) {
        throw this.mapError(res, 'product read');
      }
      const rows: any[] = Array.isArray(res.body) ? res.body : [];
      productsRead += rows.length;
      for (const product of rows) {
        if (!product?.id) continue;
        upsertWooProduct(
          db,
          normalizeWooProduct({
            organizationId: input.organizationId,
            currency: String(input.account.metadata?.currency || 'USD'),
            product,
          })
        );
        productsWritten += 1;
      }
      productPages += 1;
      if (rows.length < PER_PAGE) break;
    }
    resources.push({
      resource: 'products',
      status: 'succeeded',
      recordsRead: productsRead,
      recordsWritten: productsWritten,
      recordsSkipped: 0,
      detail: `${productPages} page(s) read; ${productsWritten} catalogue row(s) upserted.`,
    });

    // ---- Orders -----------------------------------------------------------
    const lastSync = input.credentials.extras?.lastSyncAt;
    const modifiedAfter = normalizeWooTimestamp(lastSync);
    let ordersRead = 0;
    let ordersWritten = 0;
    let orderPages = 0;
    for (let page = 1; page <= MAX_ORDER_PAGES; page += 1) {
      const params: Record<string, string> = {
        per_page: String(PER_PAGE),
        page: String(page),
        orderby: 'modified',
        order: 'desc',
        status: 'any',
      };
      if (modifiedAfter) params.modified_after = modifiedAfter;
      const res = await this.get(`${base}/orders`, params, headers);
      if (res.status !== 200) {
        throw this.mapError(res, 'order read');
      }
      const rows: any[] = Array.isArray(res.body) ? res.body : [];
      ordersRead += rows.length;
      for (const order of rows) {
        if (!order?.id) continue;
        upsertWooOrder(db, normalizeWooOrder({ organizationId: input.organizationId, order }));
        ordersWritten += 1;
      }
      orderPages += 1;
      if (rows.length < PER_PAGE) break;
    }
    resources.push({
      resource: 'orders',
      status: ordersRead > 0 ? 'succeeded' : 'skipped',
      recordsRead: ordersRead,
      recordsWritten: ordersWritten,
      recordsSkipped: 0,
      detail:
        ordersRead > 0
          ? `${orderPages} page(s) read${modifiedAfter ? ` since ${modifiedAfter}` : ''}; ${ordersWritten} order(s) upserted.`
          : 'WooCommerce returned no orders in this window; none are recorded as zero.',
    });

    // ---- Commerce aggregates ---------------------------------------------
    const aggregate = db
      .prepare(
        `SELECT COUNT(*) AS orders,
                COALESCE(SUM(total_price), 0) AS revenue,
                MIN(received_at) AS first_order_at,
                MAX(received_at) AS last_order_at
         FROM provider_orders
         WHERE organization_id = ? AND provider = 'woocommerce' AND cancelled_at IS NULL`
      )
      .get(input.organizationId) as
      | { orders: number; revenue: number; first_order_at: string | null; last_order_at: string | null }
      | undefined;

    const productCount = Number(
      (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM provider_products WHERE organization_id = ? AND provider = 'woocommerce'`)
          .get(input.organizationId) as { cnt: number }
      ).cnt ?? 0
    );

    if (Number(aggregate?.orders ?? 0) > 0) {
      const windowStart = isoDayFromSqlite(aggregate!.first_order_at) || isoDay(daysAgo(30));
      const windowEnd = isoDayFromSqlite(aggregate!.last_order_at) || isoDay(new Date());
      const orders = Number(aggregate!.orders);
      const revenue = Number(aggregate!.revenue);

      const lineRows = db
        .prepare(
          `SELECT line_items_json FROM provider_orders
           WHERE organization_id = ? AND provider = 'woocommerce' AND cancelled_at IS NULL
           ORDER BY received_at DESC LIMIT 5000`
        )
        .all(input.organizationId) as Array<{ line_items_json: string }>;
      let units = 0;
      const perProduct = new Map<string, { units: number; revenue: number }>();
      for (const row of lineRows) {
        try {
          const items = JSON.parse(row.line_items_json);
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            const quantity = Number(item?.quantity ?? 0);
            const total = Number(item?.total ?? 0);
            if (!Number.isFinite(quantity) || quantity <= 0) continue;
            units += quantity;
            const key = item?.productExternalId ? String(item.productExternalId) : null;
            if (!key) continue;
            const current = perProduct.get(key) || { units: 0, revenue: 0 };
            current.units += quantity;
            current.revenue += Number.isFinite(total) ? total : 0;
            perProduct.set(key, current);
          }
        } catch {
          /* a malformed line item never becomes a business metric */
        }
      }

      const common = {
        entityType: 'store' as const,
        entityExternalId: creds.baseUrl,
        windowStart,
        windowEnd,
        reliability: 'high' as const,
        dimensions: { provider: 'woocommerce' },
      };
      metrics.push(
        { ...common, metric: 'orders', value: orders, unit: 'count' },
        { ...common, metric: 'revenue', value: revenue, unit: 'store_currency' },
        { ...common, metric: 'average_order_value', value: Number((revenue / orders).toFixed(2)), unit: 'store_currency' },
        { ...common, metric: 'units_sold', value: units, unit: 'count' },
        { ...common, metric: 'catalogue_size', value: productCount, unit: 'count' }
      );

      const top = [...perProduct.entries()]
        .sort((a, b) => b[1].revenue - a[1].revenue)
        .slice(0, 5)
        .map(([productId, value]) => ({
          productExternalId: productId,
          units: value.units,
          revenue: Number(value.revenue.toFixed(2)),
        }));

      observations.push({
        entityType: 'store',
        entityId: creds.baseUrl,
        text:
          `WooCommerce recorded ${orders} non-cancelled order(s) totalling ${revenue.toFixed(2)} in store currency, ` +
          `${units} unit(s) sold, and ${productCount} catalogue product(s).`,
        metrics: {
          orders,
          revenue,
          unitsSold: units,
          averageOrderValue: Number((revenue / orders).toFixed(2)),
          catalogueSize: productCount,
          topProducts: JSON.stringify(top),
        },
        reliability: 'high',
        freshnessHours: 12,
      });
    } else if (productCount > 0) {
      // Catalogue-only stores still contribute; revenue is not fabricated.
      const common = {
        entityType: 'store' as const,
        entityExternalId: creds.baseUrl,
        windowStart: isoDay(daysAgo(30)),
        windowEnd: isoDay(new Date()),
        reliability: 'high' as const,
        dimensions: { provider: 'woocommerce' },
      };
      metrics.push({ ...common, metric: 'catalogue_size', value: productCount, unit: 'count' });
      observations.push({
        entityType: 'store',
        entityId: creds.baseUrl,
        text: `WooCommerce catalogue contains ${productCount} product(s); no order history has been ingested yet.`,
        metrics: { catalogueSize: productCount },
        reliability: 'high',
        freshnessHours: 12,
      });
    }

    return {
      status: resources.some((r) => r.status === 'skipped') ? 'partial' : 'succeeded',
      resources,
      metrics,
      observations,
    };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    if (account.status === 'disconnected') {
      return { health: 'disconnected', detail: 'Disconnected; the stored key pair was removed.' };
    }
    if (account.status === 'error') {
      return {
        health: 'error',
        detail: account.error?.message || 'The last WooCommerce read failed. Retry the sync or reconnect.',
      };
    }
    return { health: 'connected', detail: 'Key pair stored. Run a sync to verify the store still accepts it.' };
  }

  private async get(
    url: string,
    params: Record<string, string>,
    headers: Record<string, string>
  ): Promise<{ status: number; body: any }> {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') target.searchParams.set(key, value);
    }
    const res = await this.http.getJson(target.toString(), { headers });
    if (res.status >= 500 && res.status !== 501) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return this.http.getJson(target.toString(), { headers });
    }
    return res;
  }

  private mapError(
    res: { status: number; body: any },
    read: string
  ): ConnectorAuthError | ConnectorRateLimitError {
    const message =
      res.body?.message || res.body?.code || `WooCommerce ${read} failed (HTTP ${res.status}).`;
    if (res.status === 429) return new ConnectorRateLimitError(message);
    return new ConnectorAuthError(message);
  }
}

function normalizeWooTimestamp(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toISOString();
}

function isoDayFromSqlite(value: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(parsed)) return null;
  return isoDay(new Date(parsed));
}

/** Stored credential format shared with the webhook service. */
export function wooStoredCredential(consumerKey: string, consumerSecret: string): string {
  return `${consumerKey}:${consumerSecret}`;
}

export const wooCommerceConnector = new WooCommerceConnector();
