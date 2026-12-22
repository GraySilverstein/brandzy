import crypto from 'node:crypto';

/**
 * Shopify webhook verification and topic handling.
 *
 * Reference: https://shopify.dev/docs/apps/build/webhooks/verify-deliveries
 *
 * - Signature header: `X-Shopify-Hmac-Sha256`
 * - Algorithm: HMAC-SHA256, Base64-encoded digest
 * - Message: the **raw request body bytes** (never a re-serialized object)
 * - Key: the app's client secret
 *
 * Any 2xx response is treated as success by Shopify; non-2xx (including 3xx)
 * triggers retries, up to eight times over roughly four hours.
 */

export const SHOPIFY_HMAC_HEADER = 'x-shopify-hmac-sha256';
export const SHOPIFY_TOPIC_HEADER = 'x-shopify-topic';
export const SHOPIFY_SHOP_DOMAIN_HEADER = 'x-shopify-shop-domain';
export const SHOPIFY_WEBHOOK_ID_HEADER = 'x-shopify-webhook-id';
export const SHOPIFY_EVENT_ID_HEADER = 'x-shopify-event-id';
export const SHOPIFY_TRIGGERED_AT_HEADER = 'x-shopify-triggered-at';
export const SHOPIFY_API_VERSION_HEADER = 'x-shopify-api-version';

/**
 * Topics Brandzy actually processes. Anything else is acknowledged and recorded
 * as ignored rather than guessed at or silently coerced into another topic.
 */
export const SUPPORTED_SHOPIFY_TOPICS = [
  'products/create',
  'products/update',
  'products/delete',
  'inventory_levels/update',
  'orders/create',
  'orders/updated',
  'orders/cancelled',
] as const;

export type ShopifyTopic = (typeof SUPPORTED_SHOPIFY_TOPICS)[number];

/**
 * App lifecycle topic. Handled separately from catalogue/order sync: it
 * revokes the stored credential instead of mutating business data. It is
 * accepted by the pipeline even though it is not a sync topic.
 */
export const SHOPIFY_APP_UNINSTALLED_TOPIC = 'app/uninstalled';

/**
 * Mandatory privacy-law compliance topics.
 *
 * Shopify requires every app distributed through the App Store to respond to
 * these three topics, whether or not it collects personal data
 * (https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance).
 * They are configured as `compliance_topics` in `shopify.app.toml` — Shopify
 * does not accept them in `webhookSubscriptionCreate`, so they are never part
 * of automatic registration.
 *
 * Contract enforced by this codebase:
 *  - invalid HMAC -> 401 (Shopify explicitly requires this);
 *  - valid request -> 2xx acknowledgement and a durable local record;
 *  - redaction is applied to whatever pseudonymous references Brandzy holds.
 */
export const SHOPIFY_COMPLIANCE_TOPICS = [
  'customers/data_request',
  'customers/redact',
  'shop/redact',
] as const;

export type ShopifyComplianceTopic = (typeof SHOPIFY_COMPLIANCE_TOPICS)[number];

export function isShopifyComplianceTopic(topic: string): topic is ShopifyComplianceTopic {
  return (SHOPIFY_COMPLIANCE_TOPICS as readonly string[]).includes(topic);
}

/** Payload shape shared by the three compliance topics. */
export interface ShopifyCompliancePayload {
  shop_id?: number | string;
  shop_domain?: string;
  /** Present on `customers/*` topics; `email`/`phone` are never persisted. */
  customer?: { id?: number | string; email?: string; phone?: string } | null;
  orders_requested?: Array<number | string>;
  orders_to_redact?: Array<number | string>;
  data_request?: { id?: number | string };
}

export const SUPPORTED_SHOPIFY_SCOPES = ['read_products', 'read_inventory', 'read_orders'] as const;

/**
 * Shop-scoped webhook topics Brandzy registers after installation. Compliance
 * topics are deliberately excluded: Shopify accepts those only through the app
 * configuration (`compliance_topics`), not the Admin API.
 */
export const SHOPIFY_REGISTRABLE_TOPICS = SUPPORTED_SHOPIFY_TOPICS;

export function isSupportedShopifyTopic(topic: string): topic is ShopifyTopic {
  return (SUPPORTED_SHOPIFY_TOPICS as readonly string[]).includes(topic);
}

/**
 * Verifies a Shopify webhook signature against the raw request body.
 *
 * Returns false for every failure mode (missing header, missing secret,
 * malformed base64) so callers must treat false as "reject".
 */
export function verifyShopifyWebhookHmac(
  rawBody: Buffer | string | undefined,
  hmacHeader: string | undefined,
  clientSecret: string | undefined
): boolean {
  if (!rawBody || !hmacHeader || !clientSecret) return false;

  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  if (body.length === 0) return false;

  const expected = crypto.createHmac('sha256', clientSecret).update(body).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(hmacHeader, 'base64');
  } catch {
    return false;
  }

  // timingSafeEqual requires identical lengths; a length mismatch is a mismatch.
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

/**
 * Normalizes a shop domain header value into the canonical `*.myshopify.com`
 * form used as the integration association key. Rejects anything that is not a
 * plausible myshopify domain so a forged header cannot address another tenant.
 */
export function normalizeShopDomain(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(cleaned)) return null;
  return cleaned;
}

/** Extracts the variant/product identifiers from a product webhook payload. */
export interface ShopifyProductWebhookPayload {
  id: number | string;
  title?: string;
  handle?: string;
  body_html?: string;
  product_type?: string;
  status?: string;
  updated_at?: string;
  variants?: Array<{
    id: number | string;
    title?: string;
    price?: string;
    sku?: string | null;
    inventory_quantity?: number;
    inventory_item_id?: number | string;
  }>;
  images?: Array<{ id: number | string; src: string }>;
}

export interface ShopifyInventoryLevelPayload {
  inventory_item_id: number | string;
  location_id: number | string;
  available: number;
  updated_at?: string;
}

export interface ShopifyOrderPayload {
  id: number | string;
  admin_graphql_api_id?: string;
  name?: string;
  order_number?: number;
  currency?: string;
  total_price?: string;
  financial_status?: string;
  fulfillment_status?: string | null;
  cancelled_at?: string | null;
  updated_at?: string;
  customer?: { id: number | string } | null;
  line_items?: Array<{
    id: number | string;
    title?: string;
    quantity?: number;
    sku?: string | null;
    price?: string;
    product_id?: number | string | null;
    variant_id?: number | string | null;
  }>;
}

export const VARIANT_MAPPING_MISS = 'variant_not_mapped';
