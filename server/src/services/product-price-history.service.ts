import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';

export type PriceHistorySource = 'shopify_sync' | 'shopify_webhook' | 'csv_import' | 'manual';

/**
 * Append-only product price ledger (migration 042).
 *
 * Writers only INSERT: no UPDATE/DELETE path exists here or in any caller,
 * so the temporal record can never be rewritten. Every entry pins the
 * before/after price, currency, source pipeline and triggering event. Must
 * be called from inside the caller's transaction (sync and webhook paths
 * both already run in one) so a ledger row can never exist without its
 * canonical price write, or vice versa.
 */
export class ProductPriceHistoryService {
  public record(input: {
    organizationId: string;
    productId: string;
    variantId?: string | null;
    priceOld: number | null;
    priceNew: number;
    currency?: string | null;
    changeType: 'initial' | 'change';
    source: PriceHistorySource;
    externalEventId?: string | null;
  }): string {
    const id = `pph_${crypto.randomUUID()}`;
    getDatabase()
      .prepare(
        `INSERT INTO product_price_history (
           id, organization_id, product_id, variant_id, price_old, price_new,
           currency, change_type, source, external_event_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.organizationId,
        input.productId,
        input.variantId ?? null,
        input.priceOld,
        input.priceNew,
        input.currency || 'INR',
        input.changeType,
        input.source,
        input.externalEventId ?? null
      );
    return id;
  }

  public historyForProduct(organizationId: string, productId: string, limit = 50): any[] {
    return getDatabase()
      .prepare(
        `SELECT * FROM product_price_history
         WHERE organization_id = ? AND product_id = ?
         ORDER BY recorded_at DESC, rowid DESC LIMIT ?`
      )
      .all(organizationId, productId, limit) as any[];
  }
}

export const productPriceHistoryService = new ProductPriceHistoryService();
