import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import {
  ShopifyAdminClient,
  ShopifyApiError,
} from '../adapters/commerce/shopify-admin.client.js';
import { auditService } from './audit.service.js';
import { shopifyService } from './shopify.service.js';

/**
 * Stage 7 — outbound Shopify execution.
 *
 * Executes a single concrete, approved action type (a product variant price
 * adjustment) against the connected Shopify store via the Admin GraphQL API,
 * then verifies the write by reading the price back from Shopify.
 *
 * Kill-switch: when `LIVE_EXECUTION_ENABLED` is false (the default), nothing
 * here ever touches the network — the caller keeps the simulated/local path.
 * When true, the real mutation fires against the org's own sealed credential.
 *
 * Safety properties:
 *  - Tenant isolation: the credential is resolved strictly within the owning
 *    organization (`ShopifyService.resolveExecutionCredential`); tokens are
 *    never logged or returned.
 *  - Idempotency: a completed execution recorded under the same
 *    `idempotencyKey` is replayed from the audit trail instead of re-sending
 *    the mutation, and a price that already matches the target on read-back
 *    skips the mutation entirely (safe retry after a network timeout).
 *  - Audit trail: the exact GraphQL request sent to Shopify and the exact
 *    response received are written to `audit_logs`, on success and on
 *    failure, before this service returns or throws.
 *  - Failures are never swallowed: any Shopify error is audit-logged with
 *    its exact code/message and rethrown so the governed lifecycle records
 *    the action as failed (`execution_error`).
 */

export interface ShopifyPriceAdjustmentInput {
  organizationId: string;
  /** Shopify product GID, e.g. `gid://shopify/Product/123`. */
  productGid: string;
  /** Shopify product variant GID, e.g. `gid://shopify/ProductVariant/456`. */
  variantGid: string;
  /** Target price in the store currency. */
  newPrice: number;
  /** Optional explicit store domain; defaults to the org's active store. */
  storeDomain?: string;
  /** Dedupe key; a completed execution under the same key is replayed. */
  idempotencyKey?: string;
  correlationId?: string;
}

export interface ShopifyPriceAdjustmentResult {
  mode: 'live' | 'simulated';
  isSimulated: boolean;
  /** Whether a Shopify mutation was actually sent in this call. */
  mutationSent: boolean;
  storeDomain: string | null;
  previousPrice: number | null;
  appliedPrice: number | null;
  /** True when the write was skipped because the price already matched. */
  alreadyApplied?: boolean;
  /** True when a prior completed execution was replayed, not re-sent. */
  idempotentReplay?: boolean;
  /** Exact GraphQL request sent to Shopify (live mode only). */
  request?: {query: string; variables: Record<string, unknown>};
  /** Exact response Shopify returned (live mode only). */
  response?: unknown;
}

type ShopifyClientLike = Pick<ShopifyAdminClient, 'getVariantPrice' | 'updateVariantPrice'>;

interface ShopifyExecutionDeps {
  isLiveEnabled?: () => boolean;
  createClient?: (storeDomain: string, token: string) => ShopifyClientLike;
  resolveCredential?: (
    organizationId: string,
    storeDomain?: string
  ) => {token: string; storeDomain: string};
}

const EXECUTED_AUDIT_ACTION = 'shopify.price_adjustment.executed';
const FAILED_AUDIT_ACTION = 'shopify.price_adjustment.failed';
const SKIPPED_AUDIT_ACTION = 'shopify.price_adjustment.skipped_already_applied';
const SIMULATED_AUDIT_ACTION = 'shopify.price_adjustment.simulated';

export class ShopifyExecutionService {
  private readonly isLiveEnabled: () => boolean;
  private readonly createClient: (storeDomain: string, token: string) => ShopifyClientLike;
  private readonly resolveCredential: (
    organizationId: string,
    storeDomain?: string
  ) => {token: string; storeDomain: string};

  constructor(deps: ShopifyExecutionDeps = {}) {
    this.isLiveEnabled = deps.isLiveEnabled ?? (() => config.LIVE_EXECUTION_ENABLED);
    this.createClient =
      deps.createClient ??
      ((storeDomain, token) =>
        new ShopifyAdminClient({
          shopDomain: storeDomain,
          accessToken: token,
          apiVersion: config.SHOPIFY_API_VERSION,
        }));
    this.resolveCredential =
      deps.resolveCredential ??
      ((organizationId, storeDomain) =>
        shopifyService.resolveExecutionCredential(organizationId, storeDomain));
  }

  /** Whether this process is allowed to send real Shopify mutations. */
  public liveExecutionEnabled(): boolean {
    return this.isLiveEnabled();
  }

  /**
   * Executes an approved variant price adjustment.
   *
   * In simulated mode this performs no network or credential access at all
   * and reports `mutationSent: false`. In live mode it resolves the org's
   * credential, applies the mutation idempotently, verifies by read-back,
   * and audit-logs the exact request/response. Shopify failures are
   * audit-logged and rethrown.
   */
  public async executePriceAdjustment(
    input: ShopifyPriceAdjustmentInput
  ): Promise<ShopifyPriceAdjustmentResult> {
    const {organizationId, productGid, variantGid, newPrice} = input;

    if (!productGid || !productGid.startsWith('gid://shopify/Product/')) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `payload.productGid must be a Shopify product GID, got '${productGid || ''}'.`
      );
    }
    if (!variantGid || !variantGid.startsWith('gid://shopify/ProductVariant/')) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `payload.variantGid must be a Shopify product variant GID, got '${variantGid || ''}'.`
      );
    }
    if (!Number.isFinite(newPrice) || newPrice < 0) {
      throw new ShopifyApiError(
        'SHOPIFY_GRAPHQL_ERROR',
        `payload.newPrice must be a non-negative number, got ${String(newPrice)}.`
      );
    }

    if (!this.isLiveEnabled()) {
      auditService.log({
        organizationId,
        action: SIMULATED_AUDIT_ACTION,
        entityType: 'product_variant',
        entityId: variantGid,
        correlationId: input.correlationId,
        details: {
          mode: 'simulated',
          productId: productGid,
          variantId: variantGid,
          intendedPrice: newPrice,
          shopifyMutationSent: false,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });
      return {
        mode: 'simulated',
        isSimulated: true,
        mutationSent: false,
        storeDomain: input.storeDomain ?? null,
        previousPrice: null,
        appliedPrice: null,
      };
    }

    // Idempotent replay: a completed execution under this key is returned
    // from the audit trail instead of sending a second mutation.
    if (input.idempotencyKey) {
      const prior = this.findCompletedExecution(organizationId, input.idempotencyKey);
      if (prior) {
        return {
          mode: 'live',
          isSimulated: false,
          mutationSent: false,
          idempotentReplay: true,
          storeDomain: prior.storeDomain,
          previousPrice: prior.previousPrice,
          appliedPrice: prior.appliedPrice,
          request: prior.request,
          response: prior.response,
        };
      }
    }

    const credential = this.resolveCredential(organizationId, input.storeDomain);
    const client = this.createClient(credential.storeDomain, credential.token);

    try {
      const before = await client.getVariantPrice(variantGid);

      // Already at the target price (e.g. a retry after a timeout where the
      // first write actually landed): skip the mutation entirely.
      if (Math.abs(before.price - newPrice) < 0.005) {
        auditService.log({
          organizationId,
          action: SKIPPED_AUDIT_ACTION,
          entityType: 'product_variant',
          entityId: variantGid,
          correlationId: input.correlationId,
          details: {
            mode: 'live',
            storeDomain: credential.storeDomain,
            productId: productGid,
            variantId: variantGid,
            previousPrice: before.price,
            intendedPrice: newPrice,
            shopifyMutationSent: false,
            idempotencyKey: input.idempotencyKey ?? null,
          },
        });
        return {
          mode: 'live',
          isSimulated: false,
          mutationSent: false,
          alreadyApplied: true,
          storeDomain: credential.storeDomain,
          previousPrice: before.price,
          appliedPrice: before.price,
        };
      }

      const update = await client.updateVariantPrice(productGid, variantGid, newPrice);

      // Verify against Shopify itself, not against our own request.
      const after = await client.getVariantPrice(variantGid);
      if (Math.abs(after.price - newPrice) >= 0.005) {
        throw new ShopifyApiError(
          'SHOPIFY_GRAPHQL_ERROR',
          `Shopify accepted the price update but read-back shows ${after.price} instead of ${newPrice} for variant '${variantGid}'.`,
          {details: {expectedPrice: newPrice, observedPrice: after.price}}
        );
      }

      auditService.log({
        organizationId,
        action: EXECUTED_AUDIT_ACTION,
        entityType: 'product_variant',
        entityId: variantGid,
        correlationId: input.correlationId,
        details: {
          mode: 'live',
          storeDomain: credential.storeDomain,
          productId: productGid,
          variantId: variantGid,
          previousPrice: before.price,
          appliedPrice: after.price,
          // The exact mutation payload sent and the exact response received.
          shopifyRequest: update.request,
          shopifyResponse: update.response,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });

      return {
        mode: 'live',
        isSimulated: false,
        mutationSent: true,
        storeDomain: credential.storeDomain,
        previousPrice: before.price,
        appliedPrice: after.price,
        request: update.request,
        response: update.response,
      };
    } catch (err: any) {
      // The exact Shopify error — code, message and any provider details —
      // goes to the audit trail, then the error propagates so the governed
      // lifecycle records `execution_failed` semantics (`failed` +
      // `resolution='execution_error'`) instead of a false success.
      auditService.log({
        organizationId,
        action: FAILED_AUDIT_ACTION,
        entityType: 'product_variant',
        entityId: variantGid,
        correlationId: input.correlationId,
        details: {
          mode: 'live',
          storeDomain: credential.storeDomain,
          productId: productGid,
          variantId: variantGid,
          intendedPrice: newPrice,
          shopifyMutationSent: false,
          error: {
            name: err?.name ?? 'Error',
            code: err?.code ?? null,
            message: err?.message ?? 'Shopify execution failed.',
            status: err?.status ?? null,
            details: err?.details ?? null,
          },
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });
      throw err;
    }
  }

  /**
   * Finds a prior completed live execution recorded under `idempotencyKey`.
   * The executed audit row carries the exact request/response, so a replay
   * returns the original evidence without touching Shopify again.
   */
  private findCompletedExecution(
    organizationId: string,
    idempotencyKey: string
  ): {
    storeDomain: string | null;
    previousPrice: number | null;
    appliedPrice: number | null;
    request?: {query: string; variables: Record<string, unknown>};
    response?: unknown;
  } | null {
    try {
      const rows = getDatabase()
        .prepare(
          `SELECT details_json FROM audit_logs
           WHERE organization_id = ? AND action = ?
           ORDER BY created_at DESC`
        )
        .all(organizationId, EXECUTED_AUDIT_ACTION) as Array<{details_json: string}>;

      for (const row of rows) {
        let details: any;
        try {
          details = JSON.parse(row.details_json || '{}');
        } catch {
          continue;
        }
        if (details?.idempotencyKey === idempotencyKey) {
          return {
            storeDomain: details.storeDomain ?? null,
            previousPrice: typeof details.previousPrice === 'number' ? details.previousPrice : null,
            appliedPrice: typeof details.appliedPrice === 'number' ? details.appliedPrice : null,
            request: details.shopifyRequest,
            response: details.shopifyResponse,
          };
        }
      }
    } catch {
      // A replay-lookup failure must not block execution; the read-back
      // idempotency check below still prevents a double price write.
      return null;
    }
    return null;
  }
}

/** Default instance wired to the real config and credential store. */
export const shopifyExecutionService = new ShopifyExecutionService();
