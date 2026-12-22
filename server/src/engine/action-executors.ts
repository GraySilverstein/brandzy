import { getDatabase } from '../db/connection.js';
import { evidenceLedgerService } from './evidence-ledger.service.js';
import { shopifyExecutionService } from '../services/shopify-execution.service.js';
import type { GovernedExecutionService } from './governed-execution.service.js';

/**
 * Real, registered executors for consequential actions.
 *
 * Each executor performs an actual state change and then re-reads the target to
 * prove the intended post-condition holds. Verification is therefore evidence,
 * not an assertion: an action is only 'verified' when the read-back matched.
 *
 * Only actions whose effect Brandzy can genuinely apply and observe are
 * registered. External provider writes exist for exactly one connector so
 * far: `shopify.product_variant_price_update`, which fires the Shopify Admin
 * GraphQL mutation only when LIVE_EXECUTION_ENABLED is on and otherwise
 * keeps the simulated/local path. Other provider writes remain absent, so
 * proposing one fails validation instead of silently "succeeding".
 */

interface ProductRow {
  id: string;
  title: string;
  price: number;
  availability_status: string;
  description: string;
}

function readProduct(organizationId: string, productId: string): ProductRow | undefined {
  const db = getDatabase();
  return db
    .prepare(
      `SELECT id, title, price, availability_status, description
       FROM products WHERE organization_id = ? AND id = ?`
    )
    .get(organizationId, productId) as ProductRow | undefined;
}

export function registerDefaultActionExecutors(service: GovernedExecutionService): void {
  service.registerExecutor('product.price_update', async ({organizationId, payload, correlationId}) => {
    const productId = String(payload.productId || '');
    const nextPrice = Number(payload.price);

    if (!productId) throw new Error('payload.productId is required');
    if (!Number.isFinite(nextPrice) || nextPrice < 0) throw new Error('payload.price must be a positive number');

    const before = readProduct(organizationId, productId);
    if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

    const db = getDatabase();
    db.prepare(
      `UPDATE products SET price = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(nextPrice, organizationId, productId);

    const after = readProduct(organizationId, productId);
    const verified = Boolean(after) && Math.abs((after as ProductRow).price - nextPrice) < 0.005;

    const evidence = evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'governed_action_executor',
      observationText: `Product price for '${before.title}' changed from ${before.price} to ${
        after?.price ?? 'unknown'
      }; read-back ${verified ? 'confirmed' : 'did not confirm'} the intended value.`,
      metrics: { previousPrice: before.price, intendedPrice: nextPrice, observedPrice: after?.price ?? -1 },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    return {
      execution: {
        operation: 'product.price_update',
        productId,
        previousPrice: before.price,
        appliedPrice: nextPrice,
        executedAt: new Date().toISOString(),
      },
      verification: {
        verified,
        method: 'database_read_back',
        observation: verified
          ? `Re-read product ${productId} and confirmed price ${nextPrice}.`
          : `Re-read product ${productId} and observed price ${after?.price ?? 'missing'} instead of ${nextPrice}.`,
        evidenceRefs: [evidence.id],
        metrics: { correlationId: correlationId || '' },
      },
    };
  });

  service.registerExecutor(
    'product.availability_update',
    async ({organizationId, payload}) => {
      const productId = String(payload.productId || '');
      const status = String(payload.availabilityStatus || '');
      const allowed = ['in_stock', 'out_of_stock', 'discontinued'];

      if (!productId) throw new Error('payload.productId is required');
      if (!allowed.includes(status)) {
        throw new Error(`payload.availabilityStatus must be one of: ${allowed.join(', ')}`);
      }

      const before = readProduct(organizationId, productId);
      if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

      const db = getDatabase();
      db.prepare(
        `UPDATE products SET availability_status = ?, updated_at = datetime('now')
         WHERE organization_id = ? AND id = ?`
      ).run(status, organizationId, productId);

      const after = readProduct(organizationId, productId);
      const verified = after?.availability_status === status;

      const evidence = evidenceLedgerService.recordEvidence({
        organizationId,
        entityType: 'product',
        entityId: productId,
        source: 'governed_action_executor',
        observationText: `Availability for '${before.title}' changed from '${before.availability_status}' to '${
          after?.availability_status ?? 'unknown'
        }'.`,
        metrics: { intendedStatus: status },
        confidence: 1,
        reliability: 'high',
        freshnessExpiryHours: 24,
      });

      return {
        execution: {
          operation: 'product.availability_update',
          productId,
          previousStatus: before.availability_status,
          appliedStatus: status,
          executedAt: new Date().toISOString(),
        },
        verification: {
          verified,
          method: 'database_read_back',
          observation: verified
            ? `Re-read product ${productId} and confirmed availability '${status}'.`
            : `Re-read product ${productId} and observed '${after?.availability_status ?? 'missing'}'.`,
          evidenceRefs: [evidence.id],
        },
      };
    }
  );

  service.registerExecutor('product.description_update', async ({organizationId, payload}) => {
    const productId = String(payload.productId || '');
    const description = String(payload.description ?? '');

    if (!productId) throw new Error('payload.productId is required');
    if (description.trim().length === 0) throw new Error('payload.description must not be empty');

    const before = readProduct(organizationId, productId);
    if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

    const db = getDatabase();
    db.prepare(
      `UPDATE products SET description = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(description, organizationId, productId);

    const after = readProduct(organizationId, productId);
    const verified = after?.description === description;

    const evidence = evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'governed_action_executor',
      observationText: `Description for '${before.title}' was rewritten (${description.length} characters).`,
      metrics: { intendedLength: description.length, observedLength: after?.description?.length ?? -1 },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    return {
      execution: {
        operation: 'product.description_update',
        productId,
        // The prior text is captured so a rollback can restore it verbatim
        // instead of guessing from a length.
        previousDescription: before.description,
        previousLength: before.description?.length ?? 0,
        appliedLength: description.length,
        executedAt: new Date().toISOString(),
      },
      verification: {
        verified,
        method: 'database_read_back',
        observation: verified
          ? `Re-read product ${productId} and confirmed the new description.`
          : `Re-read product ${productId} and the description did not match.`,
        evidenceRefs: [evidence.id],
      },
    };
  });

  /**
   * Stage 7 — Shopify variant price write.
   *
   * Payload: {productGid, variantGid, newPrice, productId?, storeDomain?}
   * where `productId` is the local Brandzy product mirrored for read-back.
   *
   * Routing (kill-switch):
   *  - LIVE_EXECUTION_ENABLED=false -> ShopifyExecutionService runs its
   *    simulated path: no credential is resolved, no network call is made,
   *    and the local mirror update below is the only state change. The
   *    execution record is explicitly labelled `isSimulated: true`.
   *  - LIVE_EXECUTION_ENABLED=true -> the real `productVariantsBulkUpdate`
   *    mutation fires against the org's connected store, is verified by a
   *    Shopify read-back, and only then is the local mirror updated.
   *
   * A Shopify failure throws: the governed lifecycle records the action as
   * `failed` / `resolution='execution_error'` with the exact error, and
   * both the execution service and the lifecycle write audit rows.
   */
  service.registerExecutor(
    'shopify.product_variant_price_update',
    async ({organizationId, payload, idempotencyKey, correlationId}) => {
      const productGid = String(payload.productGid || '');
      const variantGid = String(payload.variantGid || '');
      const newPrice = Number(payload.newPrice);
      const localProductId = payload.productId ? String(payload.productId) : null;
      const storeDomain = payload.storeDomain ? String(payload.storeDomain) : undefined;

      const result = await shopifyExecutionService.executePriceAdjustment({
        organizationId,
        productGid,
        variantGid,
        newPrice,
        storeDomain,
        idempotencyKey,
        correlationId,
      });

      const appliedPrice = result.mode === 'live' ? result.appliedPrice : newPrice;

      // Mirror the confirmed price into the local catalogue row. In live
      // mode this happens only after Shopify confirmed the write; in
      // simulated mode it is the (labelled) simulated effect.
      let localVerified = false;
      let localObservation = 'No local product mirror was provided.';
      if (localProductId && appliedPrice !== null) {
        const before = readProduct(organizationId, localProductId);
        if (!before) {
          throw new Error(
            `Local product '${localProductId}' was not found for this organization`
          );
        }
        const db = getDatabase();
        db.prepare(
          `UPDATE products SET price = ?, updated_at = datetime('now')
           WHERE organization_id = ? AND id = ?`
        ).run(appliedPrice, organizationId, localProductId);
        const after = readProduct(organizationId, localProductId);
        localVerified = Boolean(after) && Math.abs((after as ProductRow).price - appliedPrice) < 0.005;
        localObservation = localVerified
          ? `Local mirror product ${localProductId} confirmed at price ${appliedPrice}.`
          : `Local mirror product ${localProductId} read back ${after?.price ?? 'missing'} instead of ${appliedPrice}.`;
      }

      const verified =
        result.mode === 'live'
          ? appliedPrice !== null && Math.abs(appliedPrice - newPrice) < 0.005 && (localProductId ? localVerified : true)
          : localProductId
            ? localVerified
            : false;

      const evidence = evidenceLedgerService.recordEvidence({
        organizationId,
        entityType: 'product_variant',
        entityId: variantGid,
        source: 'governed_action_executor',
        observationText:
          result.mode === 'live'
            ? `Shopify variant ${variantGid} price set to ${appliedPrice} (was ${result.previousPrice}); Shopify read-back ${verified ? 'confirmed' : 'did not confirm'} the intended value.`
            : `Simulated Shopify price adjustment for variant ${variantGid} to ${newPrice}; no Shopify mutation was sent. ${localObservation}`,
        metrics: {
          intendedPrice: newPrice,
          appliedPrice: appliedPrice ?? -1,
          previousPrice: result.previousPrice ?? -1,
        },
        confidence: 1,
        reliability: 'high',
        freshnessExpiryHours: 24,
      });

      return {
        execution: {
          operation: 'shopify.product_variant_price_update',
          mode: result.mode,
          isSimulated: result.isSimulated,
          shopifyMutationSent: result.mutationSent,
          storeDomain: result.storeDomain,
          productGid,
          variantGid,
          // Which local mirror row to restore on rollback, if one exists.
          localProductId,
          previousPrice: result.previousPrice,
          appliedPrice,
          alreadyApplied: result.alreadyApplied ?? false,
          idempotentReplay: result.idempotentReplay ?? false,
          // Exact Shopify request/response when a live mutation ran.
          shopifyRequest: result.request ?? null,
          shopifyResponse: result.response ?? null,
          executedAt: new Date().toISOString(),
        },
        verification: {
          verified,
          method: result.mode === 'live' ? 'shopify_read_back' : 'database_read_back',
          observation:
            result.mode === 'live'
              ? verified
                ? `Shopify read-back confirmed variant ${variantGid} at price ${appliedPrice}. ${localObservation}`
                : `Shopify read-back did not confirm price ${newPrice} for variant ${variantGid}.`
              : localProductId
                ? `Simulated mode (LIVE_EXECUTION_ENABLED=false): no Shopify mutation sent. ${localObservation}`
                : 'Simulated mode (LIVE_EXECUTION_ENABLED=false): nothing was sent to Shopify and no local target was provided, so there is no read-back to verify.',
          evidenceRefs: [evidence.id],
        },
      };
    }
  );

  // -------------------------------------------------------------------------
  // Rollback handlers.
  //
  // Each one reverses the change recorded in the *execution record* and then
  // re-reads the target to prove the prior state is back. There is no path
  // here that returns `verified: true` without an observation: if the target
  // cannot be addressed, the prior value was not captured, or the read-back
  // disagrees, the handler throws or reports verified:false and the governed
  // lifecycle records a failed rollback with the change still applied.
  // -------------------------------------------------------------------------

  service.registerRollbackHandler('product.price_update', async ({organizationId, executionRecord}) => {
    const productId = String(executionRecord?.productId || '');
    const previousPrice = Number(executionRecord?.previousPrice);

    if (!productId) {
      throw new Error('Execution record has no productId, so the prior price cannot be resolved.');
    }
    if (!Number.isFinite(previousPrice) || previousPrice < 0) {
      throw new Error('Execution record has no usable previousPrice; refusing to guess the prior price.');
    }

    const before = readProduct(organizationId, productId);
    if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

    const db = getDatabase();
    db.prepare(
      `UPDATE products SET price = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(previousPrice, organizationId, productId);

    const after = readProduct(organizationId, productId);
    const verified = Boolean(after) && Math.abs((after as ProductRow).price - previousPrice) < 0.005;

    const evidence = evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'governed_action_rollback',
      observationText: `Rollback restored the price of '${before.title}' to ${previousPrice} (was ${before.price}); read-back ${
        verified ? 'confirmed' : 'did not confirm'
      } the restored value.`,
      metrics: { revertedFrom: before.price, restoredPrice: previousPrice, observedPrice: after?.price ?? -1 },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    return {
      rollback: {
        operation: 'product.price_update.revert',
        productId,
        revertedFrom: before.price,
        restoredPrice: previousPrice,
        executedAt: new Date().toISOString(),
      },
      verification: {
        verified,
        method: 'database_read_back',
        observation: verified
          ? `Re-read product ${productId} and confirmed the price was restored to ${previousPrice}.`
          : `Re-read product ${productId} and observed ${after?.price ?? 'missing'} instead of ${previousPrice}.`,
        evidenceRefs: [evidence.id],
      },
    };
  });

  service.registerRollbackHandler('product.availability_update', async ({organizationId, executionRecord}) => {
    const productId = String(executionRecord?.productId || '');
    const previousStatus = String(executionRecord?.previousStatus || '');
    const allowed = ['in_stock', 'out_of_stock', 'discontinued'];

    if (!productId) {
      throw new Error('Execution record has no productId, so the prior availability cannot be resolved.');
    }
    if (!allowed.includes(previousStatus)) {
      throw new Error('Execution record has no valid previousStatus; refusing to guess the prior availability.');
    }

    const before = readProduct(organizationId, productId);
    if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

    const db = getDatabase();
    db.prepare(
      `UPDATE products SET availability_status = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(previousStatus, organizationId, productId);

    const after = readProduct(organizationId, productId);
    const verified = after?.availability_status === previousStatus;

    const evidence = evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'governed_action_rollback',
      observationText: `Rollback restored availability of '${before.title}' to '${previousStatus}' (was '${before.availability_status}'); read-back ${
        verified ? 'confirmed' : 'did not confirm'
      } the restored value.`,
      metrics: { revertedFrom: before.availability_status, restoredStatus: previousStatus },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    return {
      rollback: {
        operation: 'product.availability_update.revert',
        productId,
        revertedFrom: before.availability_status,
        restoredStatus: previousStatus,
        executedAt: new Date().toISOString(),
      },
      verification: {
        verified,
        method: 'database_read_back',
        observation: verified
          ? `Re-read product ${productId} and confirmed availability '${previousStatus}'.`
          : `Re-read product ${productId} and observed '${after?.availability_status ?? 'missing'}'.`,
        evidenceRefs: [evidence.id],
      },
    };
  });

  service.registerRollbackHandler('product.description_update', async ({organizationId, executionRecord}) => {
    const productId = String(executionRecord?.productId || '');
    const previousDescription = executionRecord?.previousDescription;

    if (!productId) {
      throw new Error('Execution record has no productId, so the prior description cannot be resolved.');
    }
    if (typeof previousDescription !== 'string') {
      throw new Error(
        'Execution record did not capture the previous description, so the rewrite cannot be reversed automatically.'
      );
    }

    const before = readProduct(organizationId, productId);
    if (!before) throw new Error(`Product '${productId}' was not found for this organization`);

    const db = getDatabase();
    db.prepare(
      `UPDATE products SET description = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(previousDescription, organizationId, productId);

    const after = readProduct(organizationId, productId);
    const verified = after?.description === previousDescription;

    const evidence = evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'governed_action_rollback',
      observationText: `Rollback restored the description of '${before.title}' (${previousDescription.length} characters); read-back ${
        verified ? 'confirmed' : 'did not confirm'
      } the restored text.`,
      metrics: { revertedLength: before.description?.length ?? 0, restoredLength: previousDescription.length },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    return {
      rollback: {
        operation: 'product.description_update.revert',
        productId,
        restoredLength: previousDescription.length,
        executedAt: new Date().toISOString(),
      },
      verification: {
        verified,
        method: 'database_read_back',
        observation: verified
          ? `Re-read product ${productId} and confirmed the previous description was restored.`
          : `Re-read product ${productId} and the description did not match the recorded previous text.`,
        evidenceRefs: [evidence.id],
      },
    };
  });

  /**
   * Shopify variant price rollback.
   *
   * The prior price comes from the execution record (what Shopify actually
   * read back before the write), never from the request. When the original
   * execution ran live, the revert must also run live: the same
   * `executePriceAdjustment` path sends the mutation and verifies by reading
   * the price back from Shopify. If the kill-switch has since been turned off,
   * the handler refuses — it cannot send or verify the store change, so
   * claiming success would be false.
   *
   * A simulated original execution never touched Shopify, so only the local
   * mirror is restored, and the observation says so explicitly.
   */
  service.registerRollbackHandler(
    'shopify.product_variant_price_update',
    async ({organizationId, executionRecord, idempotencyKey, correlationId}) => {
      const mode = String(executionRecord?.mode || '');
      const productGid = String(executionRecord?.productGid || '');
      const variantGid = String(executionRecord?.variantGid || '');
      const previousPrice = Number(executionRecord?.previousPrice);
      const localProductId = executionRecord?.localProductId ? String(executionRecord.localProductId) : null;
      const storeDomain = executionRecord?.storeDomain ? String(executionRecord.storeDomain) : undefined;

      if (!productGid || !variantGid) {
        throw new Error('Execution record is missing the Shopify product/variant identifiers; the revert cannot be addressed.');
      }
      if (!Number.isFinite(previousPrice) || previousPrice < 0) {
        throw new Error('Execution record has no usable previousPrice; refusing to guess the prior Shopify price.');
      }

      const db = getDatabase();
      const restoreLocalMirror = (): { verified: boolean; observation: string } => {
        if (!localProductId) return { verified: true, observation: 'No local product mirror was provided.' };
        const before = readProduct(organizationId, localProductId);
        if (!before) return { verified: false, observation: `Local mirror ${localProductId} was not found.` };
        db.prepare(
          `UPDATE products SET price = ?, updated_at = datetime('now')
           WHERE organization_id = ? AND id = ?`
        ).run(previousPrice, organizationId, localProductId);
        const after = readProduct(organizationId, localProductId);
        const ok = Boolean(after) && Math.abs((after as ProductRow).price - previousPrice) < 0.005;
        return {
          verified: ok,
          observation: ok
            ? `Local mirror product ${localProductId} confirmed restored to ${previousPrice}.`
            : `Local mirror product ${localProductId} read back ${after?.price ?? 'missing'} instead of ${previousPrice}.`,
        };
      };

      if (mode === 'live') {
        if (!shopifyExecutionService.liveExecutionEnabled()) {
          throw new Error(
            'The original execution was applied live, but LIVE_EXECUTION_ENABLED is now off. Brandzy cannot send or verify the Shopify revert, so the store price is unchanged.'
          );
        }

        const result = await shopifyExecutionService.executePriceAdjustment({
          organizationId,
          productGid,
          variantGid,
          newPrice: previousPrice,
          storeDomain,
          // Distinct key: a rollback must never be confused with a replay of
          // the original write.
          idempotencyKey: `${idempotencyKey}:rollback`,
          correlationId,
        });

        if (result.mode !== 'live') {
          throw new Error('Shopify revert did not run in live mode, so no revert was applied.');
        }

        const shopifyVerified =
          result.appliedPrice !== null && Math.abs(result.appliedPrice - previousPrice) < 0.005;
        const mirror = restoreLocalMirror();
        const verified = shopifyVerified && mirror.verified;

        const evidence = evidenceLedgerService.recordEvidence({
          organizationId,
          entityType: 'product_variant',
          entityId: variantGid,
          source: 'governed_action_rollback',
          observationText: `Shopify variant ${variantGid} restored to ${previousPrice}; Shopify read-back ${
            shopifyVerified ? 'confirmed' : 'did not confirm'
          } the restored value. ${mirror.observation}`,
          metrics: { restoredPrice: previousPrice, observedPrice: result.appliedPrice ?? -1 },
          confidence: 1,
          reliability: 'high',
          freshnessExpiryHours: 24,
        });

        return {
          rollback: {
            operation: 'shopify.product_variant_price_update.revert',
            mode: 'live',
            storeDomain: result.storeDomain,
            productGid,
            variantGid,
            restoredPrice: previousPrice,
            observedPrice: result.appliedPrice,
            shopifyMutationSent: result.mutationSent,
            alreadyReverted: result.alreadyApplied ?? false,
            idempotentReplay: result.idempotentReplay ?? false,
            shopifyRequest: result.request ?? null,
            shopifyResponse: result.response ?? null,
            executedAt: new Date().toISOString(),
          },
          verification: {
            verified,
            method: 'shopify_read_back',
            observation: verified
              ? `Shopify read-back confirmed variant ${variantGid} restored to ${previousPrice}. ${mirror.observation}`
              : `Shopify read-back did not confirm the revert of variant ${variantGid} to ${previousPrice}. ${mirror.observation}`,
            evidenceRefs: [evidence.id],
          },
        };
      }

      if (mode !== 'simulated') {
        throw new Error(
          `Execution record has an unrecognised mode '${mode || 'unknown'}'; refusing to claim a Shopify revert.`
        );
      }

      // Simulated original: no Shopify mutation ever existed to undo.
      if (!localProductId) {
        throw new Error('The simulated execution had no local mirror, so there is no state to revert.');
      }
      const mirror = restoreLocalMirror();
      const evidence = evidenceLedgerService.recordEvidence({
        organizationId,
        entityType: 'product_variant',
        entityId: variantGid,
        source: 'governed_action_rollback',
        observationText: `Simulated execution rollback: no Shopify mutation had been sent, so none was reverted. ${mirror.observation}`,
        metrics: { restoredPrice: previousPrice },
        confidence: 1,
        reliability: 'high',
        freshnessExpiryHours: 24,
      });

      return {
        rollback: {
          operation: 'shopify.product_variant_price_update.revert',
          mode: 'simulated',
          productGid,
          variantGid,
          localProductId,
          restoredPrice: previousPrice,
          shopifyMutationSent: false,
          executedAt: new Date().toISOString(),
        },
        verification: {
          verified: mirror.verified,
          method: 'database_read_back',
          observation: mirror.verified
            ? `Original execution was simulated (LIVE_EXECUTION_ENABLED=false): no Shopify mutation was ever sent, so none was reverted. ${mirror.observation}`
            : `Simulated rollback could not restore the local mirror. ${mirror.observation}`,
          evidenceRefs: [evidence.id],
        },
      };
    }
  );
}
