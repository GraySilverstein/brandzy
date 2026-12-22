import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * WooCommerce normalisation.
 *
 * One implementation is shared by the scheduled sync and verified webhooks so
 * an order delivered twice (once by webhook, once by the next sync) is the
 * same row, with the same privacy posture. No customer name, email, phone or
 * address is ever stored: `customer_ref` is a one-way hash scoped to the
 * organization, and guest orders carry no reference at all.
 */

export interface WooProductRow {
  id: string;
  organization_id: string;
  provider: 'woocommerce';
  external_id: string;
  title: string;
  handle: string;
  description: string;
  category: string;
  price: number;
  currency: string;
  availability_status: 'in_stock' | 'out_of_stock' | 'discontinued';
  image_urls_json: string;
  inventory_quantity: number;
  metadata_json: string;
  external_updated_at: string | null;
}

export interface WooOrderRow {
  id: string;
  organization_id: string;
  provider: 'woocommerce';
  external_id: string;
  order_number: string | null;
  currency: string;
  total_price: number;
  financial_status: string | null;
  fulfillment_status: string | null;
  cancelled_at: string | null;
  customer_ref: string | null;
  line_items_json: string;
  provider_updated_at: string | null;
}

const MAX_IMAGES = 5;
const MAX_LINE_ITEMS = 100;
const MAX_DESCRIPTION = 4000;

function text(value: unknown, max = 500): string {
  return String(value ?? '').slice(0, max);
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  return value.length > 10 ? value : `${value}T00:00:00`;
}

function stripHtml(value: unknown): string {
  return text(value, MAX_DESCRIPTION)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DESCRIPTION);
}

export function wooHandle(slug: unknown, name: unknown, externalId: string): string {
  const candidate = text(slug, 200).trim();
  if (candidate) return candidate;
  const derived = text(name, 200)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return derived || `woo-product-${externalId}`;
}

/** Stable, non-reversible customer reference. Guest orders carry none. */
export function wooCustomerRef(organizationId: string, customerId: unknown): string | null {
  const id = Number(customerId ?? 0);
  if (!Number.isFinite(id) || id <= 0) return null;
  return crypto
    .createHash('sha256')
    .update(`woocommerce:${organizationId}:${id}`)
    .digest('hex')
    .slice(0, 40);
}

export function normalizeWooProduct(input: {
  organizationId: string;
  currency: string;
  product: any;
}): WooProductRow {
  const p = input.product || {};
  const externalId = text(p.id, 40);
  const stockStatus = String(p.stock_status || '');
  const availability: WooProductRow['availability_status'] =
    stockStatus === 'outofstock' ? 'out_of_stock' : 'in_stock';
  const images = Array.isArray(p.images)
    ? p.images
        .map((image: any) => (typeof image?.src === 'string' ? image.src : null))
        .filter((src: string | null): src is string => Boolean(src))
        .slice(0, MAX_IMAGES)
    : [];
  const categories = Array.isArray(p.categories) ? p.categories : [];

  return {
    id: `wpp_${crypto.randomUUID()}`,
    organization_id: input.organizationId,
    provider: 'woocommerce',
    external_id: externalId,
    title: text(p.name, 300) || `WooCommerce product ${externalId}`,
    handle: wooHandle(p.slug, p.name, externalId),
    description: stripHtml(p.description || p.short_description),
    category: text(categories[0]?.name, 120) || 'Uncategorized',
    price: num(p.price ?? p.regular_price),
    currency: text(input.currency, 8).toUpperCase() || 'USD',
    availability_status: availability,
    image_urls_json: JSON.stringify(images),
    inventory_quantity: Math.max(0, Math.trunc(num(p.stock_quantity))),
    metadata_json: JSON.stringify({
      sku: p.sku ? text(p.sku, 120) : null,
      type: p.type ? text(p.type, 40) : null,
      stockStatus: stockStatus || null,
      featured: Boolean(p.featured),
      provider: 'woocommerce',
    }),
    external_updated_at: isoOrNull(p.date_modified),
  };
}

export function normalizeWooOrder(input: {
  organizationId: string;
  order: any;
}): WooOrderRow {
  const o = input.order || {};
  const externalId = text(o.id, 40);
  const items = Array.isArray(o.line_items) ? o.line_items.slice(0, MAX_LINE_ITEMS) : [];
  const lineItems = items.map((item: any) => {
    const quantity = Math.max(0, num(item?.quantity));
    const total = num(item?.total);
    const unitPrice = quantity > 0 ? total / quantity : num(item?.price);
    return {
      // Prefix disambiguates a WooCommerce product id from a Shopify product id
      // when both are joined into the shared product-performance view.
      productExternalId: item?.product_id ? `woocommerce:${String(item.product_id)}` : null,
      variantExternalId: item?.variation_id ? String(item.variation_id) : null,
      name: text(item?.name, 200),
      sku: item?.sku ? text(item.sku, 120) : null,
      quantity,
      price: Number(unitPrice.toFixed(4)),
      total: Number(total.toFixed(4)),
    };
  });

  const status = text(o.status, 40) || null;
  const cancelled =
    status === 'cancelled' || status === 'refunded' || status === 'failed'
      ? isoOrNull(o.date_modified) || new Date().toISOString()
      : null;

  return {
    id: `wor_${crypto.randomUUID()}`,
    organization_id: input.organizationId,
    provider: 'woocommerce',
    external_id: externalId,
    order_number: o.number ? text(o.number, 40) : null,
    currency: text(o.currency, 8).toUpperCase() || 'USD',
    total_price: Number(num(o.total).toFixed(4)),
    financial_status: status,
    fulfillment_status: o.date_completed ? 'completed' : null,
    cancelled_at: cancelled,
    customer_ref: wooCustomerRef(input.organizationId, o.customer_id),
    line_items_json: JSON.stringify(lineItems),
    provider_updated_at: isoOrNull(o.date_modified) || isoOrNull(o.date_created),
  };
}

export function upsertWooProduct(db: DatabaseSync, row: WooProductRow): void {
  db.prepare(
    `INSERT INTO provider_products (
       id, organization_id, provider, external_id, title, handle, description,
       category, price, currency, availability_status, image_urls_json,
       inventory_quantity, metadata_json, external_updated_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(organization_id, provider, external_id) DO UPDATE SET
       title = excluded.title,
       handle = excluded.handle,
       description = excluded.description,
       category = excluded.category,
       price = excluded.price,
       currency = excluded.currency,
       availability_status = excluded.availability_status,
       image_urls_json = excluded.image_urls_json,
       inventory_quantity = excluded.inventory_quantity,
       metadata_json = excluded.metadata_json,
       external_updated_at = excluded.external_updated_at,
       updated_at = datetime('now')`
  ).run(
    row.id,
    row.organization_id,
    row.provider,
    row.external_id,
    row.title,
    row.handle,
    row.description,
    row.category,
    row.price,
    row.currency,
    row.availability_status,
    row.image_urls_json,
    row.inventory_quantity,
    row.metadata_json,
    row.external_updated_at
  );
}

export function upsertWooOrder(db: DatabaseSync, row: WooOrderRow): void {
  db.prepare(
    `INSERT INTO provider_orders (
       id, organization_id, provider, external_id, order_number, currency,
       total_price, financial_status, fulfillment_status, cancelled_at,
       customer_ref, line_items_json, provider_updated_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(organization_id, provider, external_id) DO UPDATE SET
       order_number = excluded.order_number,
       currency = excluded.currency,
       total_price = excluded.total_price,
       financial_status = excluded.financial_status,
       fulfillment_status = excluded.fulfillment_status,
       cancelled_at = excluded.cancelled_at,
       customer_ref = excluded.customer_ref,
       line_items_json = excluded.line_items_json,
       provider_updated_at = excluded.provider_updated_at,
       updated_at = datetime('now')`
  ).run(
    row.id,
    row.organization_id,
    row.provider,
    row.external_id,
    row.order_number,
    row.currency,
    row.total_price,
    row.financial_status,
    row.fulfillment_status,
    row.cancelled_at,
    row.customer_ref,
    row.line_items_json,
    row.provider_updated_at
  );
}
