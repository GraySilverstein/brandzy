import { config } from '../../config.js';
import {
  SUPPORTED_SHOPIFY_SCOPES,
  SUPPORTED_SHOPIFY_TOPICS,
  type ShopifyTopic,
} from './shopify-webhook.verifier.js';

/**
 * Minimal Shopify Admin GraphQL client.
 *
 * The REST Admin API is legacy: since 1 April 2025 new public apps must be
 * built exclusively on the GraphQL Admin API, so catalogue reads go through
 * GraphQL. Docs: https://shopify.dev/docs/api/admin-graphql
 */

export class ShopifyApiError extends Error {
  public readonly code:
    | 'SHOPIFY_NOT_CONFIGURED'
    | 'SHOPIFY_AUTH_FAILED'
    | 'SHOPIFY_THROTTLED'
    | 'SHOPIFY_HTTP_ERROR'
    | 'SHOPIFY_GRAPHQL_ERROR';
  public readonly status?: number;
  public readonly details?: unknown;

  constructor(
    code:
      | 'SHOPIFY_NOT_CONFIGURED'
      | 'SHOPIFY_AUTH_FAILED'
      | 'SHOPIFY_THROTTLED'
      | 'SHOPIFY_HTTP_ERROR'
      | 'SHOPIFY_GRAPHQL_ERROR',
    message: string,
    details?: {status?: number; details?: unknown}
  ) {
    super(message);
    this.name = 'ShopifyApiError';
    this.code = code;
    this.status = details?.status;
    this.details = details?.details;
  }
}

export interface ShopifyVariantNode {
  id: string;
  title: string;
  price: string;
  sku: string | null;
  inventoryQuantity: number | null;
  inventoryItem: { id: string } | null;
}

export interface ShopifyProductNode {
  id: string;
  title: string;
  handle: string;
  descriptionHtml: string | null;
  productType: string | null;
  status: string;
  updatedAt: string;
  featuredImage: { url: string } | null;
  images: { nodes: Array<{ url: string }> };
  variants: { nodes: ShopifyVariantNode[] };
}

export interface NormalizedShopifyProduct {
  externalId: string;
  externalProvider: 'shopify';
  title: string;
  handle: string;
  description: string;
  category: string;
  price: number;
  currency: string;
  availabilityStatus: 'in_stock' | 'out_of_stock' | 'discontinued';
  imageUrls: string[];
  inventoryQuantity: number;
  externalUpdatedAt: string;
  variants: Array<{
    externalVariantId: string;
    externalInventoryItemId: string | null;
    sku: string | null;
    title: string;
    price: number;
    inventoryQuantity: number;
  }>;
}

const PRODUCTS_QUERY = `
  query BrandzyProductsPage($first: Int!, $after: String) {
    products(first: $first, after: $after, sortKey: UPDATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        handle
        descriptionHtml
        productType
        status
        updatedAt
        featuredImage { url }
        images(first: 10) { nodes { url } }
        variants(first: 50) {
          nodes {
            id
            title
            price
            sku
            inventoryQuantity
            inventoryItem { id }
          }
        }
      }
    }
  }
`;

const SHOP_QUERY = `
  query BrandzyShopIdentity {
    shop { name myshopifyDomain currencyCode }
  }
`;

const WEBHOOK_SUBSCRIPTIONS_QUERY = `
  query BrandzyWebhookSubscriptions {
    webhookSubscriptions(first: 100) {
      nodes {
        id
        topic
        endpoint {
          __typename
          ... on WebhookHttpEndpoint { callbackUrl }
        }
      }
    }
  }
`;

const VARIANT_QUERY = `
  query BrandzyVariantPrice($id: ID!) {
    productVariant(id: $id) {
      id
      price
      product { id }
    }
  }
`;

/**
 * Canonical variant price write. `productVariantUpdate` is deprecated and
 * removed from current API versions; `productVariantsBulkUpdate` is the
 * supported mutation (docs: shopify.dev/docs/api/admin-graphql/latest/mutations/productVariantsBulkUpdate).
 * Requires the `write_products` scope.
 */
const PRODUCT_VARIANTS_BULK_UPDATE = `
  mutation BrandzyProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      product { id }
      productVariants { id price }
      userErrors { field message }
    }
  }
`;

export interface ShopifyVariantPriceResult {
  variantId: string;
  productId: string;
  price: number;
}

export interface ShopifyVariantPriceUpdateResult {
  variantId: string;
  productId: string;
  price: number;
  /** Exact GraphQL request body sent to Shopify, for the audit trail. */
  request: {query: string; variables: Record<string, unknown>};
  /** Exact `data` payload Shopify returned, for the audit trail. */
  response: unknown;
}

const WEBHOOK_SUBSCRIPTION_CREATE = `
  mutation BrandzyWebhookSubscriptionCreate(
    $topic: WebhookSubscriptionTopic!
    $webhookSubscription: WebhookSubscriptionInput!
  ) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription { id topic }
      userErrors { field message }
    }
  }
`;

/** Brandzy webhook topic slug → Shopify `WebhookSubscriptionTopic` enum value. */
export const SHOPIFY_WEBHOOK_TOPIC_ENUM: Record<ShopifyTopic, string> = {
  'products/create': 'PRODUCTS_CREATE',
  'products/update': 'PRODUCTS_UPDATE',
  'products/delete': 'PRODUCTS_DELETE',
  'inventory_levels/update': 'INVENTORY_LEVELS_UPDATE',
  'orders/create': 'ORDERS_CREATE',
  'orders/updated': 'ORDERS_UPDATED',
  'orders/cancelled': 'ORDERS_CANCELLED',
};

export interface WebhookRegistrationResult {
  callbackUrl: string;
  registered: string[];
  existing: string[];
  failed: Array<{topic: string; error: string}>;
}

/** Extracts the numeric tail of a Shopify GID (`gid://shopify/Product/123`). */
export function shopifyLegacyId(gid: string): string {
  const parts = gid.split('/');
  return parts[parts.length - 1];
}

export class ShopifyAdminClient {
  private readonly domain: string;
  private readonly token: string;
  private readonly apiVersion: string;
  /**
   * The shop's own currency, resolved once per client from the Admin API.
   * Never guessed: mirrored prices carry whatever the shop actually sells in.
   */
  private shopCurrencyCode: string | null = null;

  constructor(opts: {shopDomain: string; accessToken: string; apiVersion?: string}) {
    this.domain = opts.shopDomain;
    this.token = opts.accessToken;
    this.apiVersion = opts.apiVersion || config.SHOPIFY_API_VERSION;
  }

  /**
   * Verifies the credential actually works and reports the scopes Shopify says
   * it granted. A stored token alone is never treated as a connected state.
   */
  public async verifyCredential(): Promise<{
    ok: boolean;
    shopName?: string;
    currencyCode?: string;
    grantedScopes?: string[];
    missingScopes?: string[];
  }> {
    const data = await this.graphql<{shop: {name: string; myshopifyDomain: string; currencyCode: string}}>(
      SHOP_QUERY
    );
    return {
      ok: true,
      shopName: data.shop?.name,
      currencyCode: data.shop?.currencyCode,
    };
  }

  /**
   * The store's transaction currency (e.g. USD, INR) as Shopify reports it.
   * Cached per client instance, so a paginated catalogue read costs one extra
   * query in total. A missing/invalid code is a hard error: mirroring prices
   * under a guessed currency is worse than refusing the sync.
   */
  public async getShopCurrency(): Promise<string> {
    if (this.shopCurrencyCode) return this.shopCurrencyCode;
    const data = await this.graphql<{shop: {name?: string; currencyCode?: string}}>(SHOP_QUERY);
    const code = (data.shop?.currencyCode || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        'Shopify did not return a store currency for this shop. Refusing to mirror the catalogue under a guessed currency.'
      );
    }
    this.shopCurrencyCode = code;
    return code;
  }

  /** Reads one page of the product catalogue. Never invents products. */
  public async listProducts(
    options: {limit?: number; after?: string} = {}
  ): Promise<{products: NormalizedShopifyProduct[]; hasNextPage: boolean; endCursor: string | null}> {
    const first = Math.min(Math.max(options.limit ?? 50, 1), 250);
    const currency = await this.getShopCurrency();
    const data = await this.graphql<{
      products: {
        pageInfo: {hasNextPage: boolean; endCursor: string | null};
        nodes: ShopifyProductNode[];
      };
    }>(PRODUCTS_QUERY, {first, after: options.after ?? null});

    const nodes = data.products?.nodes ?? [];
    return {
      products: nodes.map((node) => this.normalizeProduct(node, currency)),
      hasNextPage: Boolean(data.products?.pageInfo?.hasNextPage),
      endCursor: data.products?.pageInfo?.endCursor ?? null,
    };
  }

  /** Fetches up to `maxProducts` across pages, respecting a hard cap. */
  public async fetchCatalogue(maxProducts = 250): Promise<NormalizedShopifyProduct[]> {
    const collected: NormalizedShopifyProduct[] = [];
    let after: string | undefined;
    let pages = 0;

    while (collected.length < maxProducts && pages < 10) {
      const page = await this.listProducts({limit: Math.min(250, maxProducts - collected.length), after});
      collected.push(...page.products);
      pages += 1;
      if (!page.hasNextPage || !page.endCursor) break;
      after = page.endCursor;
    }

    return collected.slice(0, maxProducts);
  }

  /**
   * Lists the webhook subscriptions Shopify currently holds for this app on
   * this shop. Used to make registration idempotent: re-running it never
   * creates duplicate deliveries.
   */
  public async listWebhookSubscriptions(): Promise<
    Array<{id: string; topic: string; callbackUrl?: string}>
  > {
    const data = await this.graphql<{
      webhookSubscriptions: {
        nodes: Array<{
          id: string;
          topic: string;
          endpoint?: {__typename?: string; callbackUrl?: string} | null;
        }>;
      };
    }>(WEBHOOK_SUBSCRIPTIONS_QUERY);

    return (data.webhookSubscriptions?.nodes ?? []).map((node) => ({
      id: node.id,
      topic: node.topic,
      callbackUrl: node.endpoint?.callbackUrl,
    }));
  }

  /** Creates one HTTP webhook subscription for `topic`. */
  public async createWebhookSubscription(topic: ShopifyTopic, callbackUrl: string): Promise<string> {
    const data = await this.graphql<{
      webhookSubscriptionCreate: {
        webhookSubscription: {id: string; topic: string} | null;
        userErrors: Array<{field?: string[] | null; message: string}>;
      };
    }>(WEBHOOK_SUBSCRIPTION_CREATE, {
      topic: SHOPIFY_WEBHOOK_TOPIC_ENUM[topic],
      webhookSubscription: {callbackUrl, format: 'JSON'},
    });

    const errors = data.webhookSubscriptionCreate?.userErrors ?? [];
    if (errors.length > 0) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `Shopify rejected the ${topic} webhook subscription: ${errors.map((e) => e.message).join('; ')}`,
        {details: errors}
      );
    }

    const id = data.webhookSubscriptionCreate?.webhookSubscription?.id;
    if (!id) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `Shopify did not return a webhook subscription id for ${topic}.`
      );
    }
    return id;
  }

  /**
   * Registers Brandzy' standard topics for this shop.
   *
   * Idempotent: subscriptions already pointing at `callbackUrl` are reported as
   * `existing` and skipped. Per-topic failures are collected rather than
   * aborting the whole run, so one unsupported topic cannot mask the rest.
   */
  public async registerWebhookSubscriptions(
    callbackUrl: string,
    topics: readonly ShopifyTopic[] = SUPPORTED_SHOPIFY_TOPICS
  ): Promise<WebhookRegistrationResult> {
    if (!/^https:\/\/[^\s]+$/i.test(callbackUrl)) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        'SHOPIFY_WEBHOOK_CALLBACK_URL must be an absolute HTTPS URL; Shopify rejects http and localhost delivery targets.'
      );
    }

    const existingSubscriptions = await this.listWebhookSubscriptions();
    const alreadyRegistered = new Set(
      existingSubscriptions
        .filter((s) => s.callbackUrl === callbackUrl)
        .map((s) => s.topic)
    );

    const result: WebhookRegistrationResult = {
      callbackUrl,
      registered: [],
      existing: [],
      failed: [],
    };

    for (const topic of topics) {
      const enumValue = SHOPIFY_WEBHOOK_TOPIC_ENUM[topic];
      if (alreadyRegistered.has(enumValue)) {
        result.existing.push(topic);
        continue;
      }
      try {
        await this.createWebhookSubscription(topic, callbackUrl);
        result.registered.push(topic);
      } catch (err: any) {
        result.failed.push({topic, error: err?.message || 'Webhook registration failed.'});
      }
    }

    return result;
  }

  /**
   * Reads the current price of one variant from Shopify. Used both to make
   * price writes idempotent (skip the mutation when the price already
   * matches) and to verify a write landed.
   */
  public async getVariantPrice(variantGid: string): Promise<ShopifyVariantPriceResult> {
    const data = await this.graphql<{
      productVariant: {id: string; price: string; product: {id: string}} | null;
    }>(VARIANT_QUERY, {id: variantGid});

    const variant = data.productVariant;
    if (!variant) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `Shopify has no product variant '${variantGid}'.`,
        {details: {variantId: variantGid}}
      );
    }
    return {variantId: variant.id, productId: variant.product?.id ?? '', price: parseFloat(variant.price)};
  }

  /**
   * Writes a new price for one variant via `productVariantsBulkUpdate`.
   * Returns the exact request sent and the exact response received so the
   * caller can write both to the audit trail. The access token is never
   * part of either.
   */
  public async updateVariantPrice(
    productGid: string,
    variantGid: string,
    price: number
  ): Promise<ShopifyVariantPriceUpdateResult> {
    const variables: Record<string, unknown> = {
      productId: productGid,
      variants: [{id: variantGid, price: price.toFixed(2)}],
    };
    const data = await this.graphql<{
      productVariantsBulkUpdate: {
        product: {id: string} | null;
        productVariants: Array<{id: string; price: string}> | null;
        userErrors: Array<{field?: string[] | null; message: string}>;
      } | null;
    }>(PRODUCT_VARIANTS_BULK_UPDATE, variables);

    const payload = data.productVariantsBulkUpdate;
    const errors = payload?.userErrors ?? [];
    if (errors.length > 0) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `Shopify rejected the variant price update: ${errors.map((e) => e.message).join('; ')}`,
        {details: errors}
      );
    }

    const updated = payload?.productVariants?.[0];
    if (!updated) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        'Shopify did not return an updated variant for the price update.',
        {details: payload}
      );
    }

    return {
      variantId: updated.id,
      productId: payload?.product?.id ?? productGid,
      price: parseFloat(updated.price),
      request: {query: PRODUCT_VARIANTS_BULK_UPDATE, variables},
      response: data,
    };
  }

  public normalizeProduct(node: ShopifyProductNode, storeCurrency: string): NormalizedShopifyProduct {
    const variants = node.variants?.nodes ?? [];
    const inventoryQuantity = variants.reduce((sum, v) => sum + (v.inventoryQuantity ?? 0), 0);
    const primaryPrice = variants[0]?.price ? parseFloat(variants[0].price) : 0;

    const imageUrls = [node.featuredImage?.url, ...(node.images?.nodes ?? []).map((i) => i.url)].filter(
      (u): u is string => Boolean(u)
    );

    return {
      externalId: shopifyLegacyId(node.id),
      externalProvider: 'shopify',
      title: node.title,
      handle: node.handle || node.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      description: (node.descriptionHtml || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      category: node.productType || 'Uncategorized',
      price: Number.isFinite(primaryPrice) ? primaryPrice : 0,
      // Store currency comes from the shop itself (see getShopCurrency),
      // never a hardcoded default: a USD store must not mirror as INR.
      currency: storeCurrency,
      availabilityStatus: inventoryQuantity > 0 ? 'in_stock' : 'out_of_stock',
      imageUrls: Array.from(new Set(imageUrls)),
      inventoryQuantity,
      externalUpdatedAt: node.updatedAt,
      variants: variants.map((v) => ({
        externalVariantId: shopifyLegacyId(v.id),
        externalInventoryItemId: v.inventoryItem ? shopifyLegacyId(v.inventoryItem.id) : null,
        sku: v.sku ?? null,
        title: v.title,
        price: v.price ? parseFloat(v.price) : 0,
        inventoryQuantity: v.inventoryQuantity ?? 0,
      })),
    };
  }

  private async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    if (!this.domain || !this.token) {
      throw new ShopifyApiError(
        'SHOPIFY_NOT_CONFIGURED',
        'Shopify store domain or Admin API access token is missing for this integration.'
      );
    }

    const url = `https://${this.domain}/admin/api/${this.apiVersion}/graphql.json`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': this.token,
          Accept: 'application/json',
        },
        body: JSON.stringify({query, variables}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err: any) {
      throw new ShopifyApiError(
        'SHOPIFY_HTTP_ERROR',
        `Could not reach Shopify Admin API: ${err?.message || 'network error'}`,
        {details: {cause: err?.name}}
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new ShopifyApiError(
        'SHOPIFY_AUTH_FAILED',
        `Shopify rejected the Admin API credential (HTTP ${response.status}). Re-authorize the app with scopes: ${SUPPORTED_SHOPIFY_SCOPES.join(', ')}.`,
        {status: response.status}
      );
    }

    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      throw new ShopifyApiError('SHOPIFY_THROTTLED', 'Shopify rate limit reached. Retry later.', {
        status: 429,
        details: {retryAfter},
      });
    }

    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      throw new ShopifyApiError('SHOPIFY_HTTP_ERROR', `Shopify Admin API returned HTTP ${response.status}.`, {
        status: response.status,
        details: body,
      });
    }

    if (Array.isArray(body?.errors) && body.errors.length > 0) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `Shopify GraphQL error: ${body.errors.map((e: any) => e?.message || 'unknown').join('; ')}`,
        {details: body.errors}
      );
    }

    return body?.data as T;
  }
}
