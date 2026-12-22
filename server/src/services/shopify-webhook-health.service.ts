import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import {
  SUPPORTED_SHOPIFY_TOPICS,
  type ShopifyTopic,
} from '../adapters/commerce/shopify-webhook.verifier.js';

/**
 * Persistence for Shopify webhook subscription health.
 *
 * Registration is only half the story: a merchant can remove a subscription, an
 * app reinstall can drop it, or Shopify can reject one topic while accepting the
 * rest. This module records the last known state per (organization, shop, topic)
 * so the drift is visible through the API instead of being discovered when an
 * order silently never arrives.
 *
 * Deliberately has no network calls: the Admin API work lives in
 * `shopifyService` so credential handling stays in one place.
 */

export type SubscriptionState = 'registered' | 'existing' | 'failed' | 'missing';

export interface SubscriptionRow {
  topic: string;
  state: SubscriptionState;
  subscriptionId: string | null;
  attempts: number;
  lastError: string | null;
  lastCheckedAt: string | null;
}

export interface WebhookHealthSummary {
  storeDomain: string;
  callbackUrl: string | null;
  healthy: boolean;
  required: string[];
  registered: string[];
  missing: string[];
  failed: Array<{topic: string; error: string | null; attempts: number}>;
  lastCheckedAt: string | null;
}

/** Maximum automatic retries per topic before an operator must intervene. */
export const WEBHOOK_REGISTRATION_MAX_ATTEMPTS = 3;

class ShopifyWebhookHealthService {
  /**
   * Records the outcome of a registration run. Topics absent from all three
   * lists are left untouched: registration is asked for a specific topic set,
   * so silence about a topic is not evidence that it disappeared.
   */
  public recordRegistration(
    organizationId: string,
    storeDomain: string,
    callbackUrl: string,
    outcome: {
      registered: string[];
      existing: string[];
      failed: Array<{topic: string; error: string}>;
    }
  ): void {
    const db = getDatabase();

    const upsert = (
      topic: string,
      state: SubscriptionState,
      error: string | null,
      countAttempt: boolean
    ) => {
      const attemptIncrement = countAttempt ? 1 : 0;
      db.prepare(
        `INSERT INTO shopify_webhook_subscriptions (
           id, organization_id, store_domain, topic, state, callback_url,
           attempts, last_error, last_checked_at, last_synced_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(organization_id, store_domain, topic) DO UPDATE SET
           state = excluded.state,
           callback_url = excluded.callback_url,
           last_error = excluded.last_error,
           last_checked_at = datetime('now'),
           last_synced_at = datetime('now'),
           attempts = shopify_webhook_subscriptions.attempts + excluded.attempts,
           updated_at = datetime('now')`
      ).run(
        `sws_${crypto.randomUUID()}`,
        organizationId,
        storeDomain,
        topic,
        state,
        callbackUrl,
        attemptIncrement,
        error
      );
    };

    for (const topic of outcome.registered) upsert(topic, 'registered', null, true);
    for (const topic of outcome.existing) upsert(topic, 'existing', null, false);
    for (const failure of outcome.failed) upsert(failure.topic, 'failed', failure.error, true);
  }

  /**
   * Reconciles the recorded state with what Shopify actually reports. A topic
   * that is configured but not present (or present but pointing elsewhere) is
   * marked `missing` rather than trusted.
   */
  public reconcile(
    organizationId: string,
    storeDomain: string,
    callbackUrl: string,
    activeTopics: string[]
  ): void {
    const db = getDatabase();
    const active = new Set(activeTopics);

    for (const topic of SUPPORTED_SHOPIFY_TOPICS) {
      const isActive = active.has(topic);
      db.prepare(
        `INSERT INTO shopify_webhook_subscriptions (
           id, organization_id, store_domain, topic, state, callback_url, last_checked_at
         ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(organization_id, store_domain, topic) DO UPDATE SET
           state = CASE
             WHEN ? = 1 THEN 'existing'
             WHEN shopify_webhook_subscriptions.state IN ('registered', 'existing') THEN 'missing'
             ELSE shopify_webhook_subscriptions.state
           END,
           callback_url = excluded.callback_url,
           last_checked_at = datetime('now'),
           updated_at = datetime('now')`
      ).run(
        `sws_${crypto.randomUUID()}`,
        organizationId,
        storeDomain,
        topic,
        isActive ? 'existing' : 'missing',
        callbackUrl,
        isActive ? 1 : 0
      );
    }
  }

  public summary(organizationId: string, storeDomain: string): WebhookHealthSummary {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT topic, state, subscription_id, attempts, last_error, last_checked_at
         FROM shopify_webhook_subscriptions
         WHERE organization_id = ? AND store_domain = ?
         ORDER BY topic`
      )
      .all(organizationId, storeDomain) as Array<{
      topic: string;
      state: SubscriptionState;
      subscription_id: string | null;
      attempts: number;
      last_error: string | null;
      last_checked_at: string | null;
    }>;

    const byTopic = new Map(rows.map((r) => [r.topic, r]));
    const registered: string[] = [];
    const missing: string[] = [];
    const failed: WebhookHealthSummary['failed'] = [];
    let lastCheckedAt: string | null = null;

    for (const topic of SUPPORTED_SHOPIFY_TOPICS) {
      const row = byTopic.get(topic);
      if (!row) {
        missing.push(topic);
        continue;
      }
      if (row.last_checked_at && (!lastCheckedAt || row.last_checked_at > lastCheckedAt)) {
        lastCheckedAt = row.last_checked_at;
      }
      if (row.state === 'registered' || row.state === 'existing') {
        registered.push(topic);
      } else if (row.state === 'failed') {
        failed.push({topic, error: row.last_error, attempts: row.attempts});
      } else {
        missing.push(topic);
      }
    }

    const callbackUrl =
      (
        db
          .prepare(
            `SELECT callback_url FROM shopify_webhook_subscriptions
             WHERE organization_id = ? AND store_domain = ? AND callback_url IS NOT NULL
             LIMIT 1`
          )
          .get(organizationId, storeDomain) as {callback_url: string} | undefined
      )?.callback_url ?? null;

    return {
      storeDomain,
      callbackUrl,
      healthy: missing.length === 0 && failed.length === 0,
      required: [...SUPPORTED_SHOPIFY_TOPICS],
      registered,
      missing,
      failed,
      lastCheckedAt,
    };
  }

  /** Topics that are still absent and have not exhausted their retry budget. */
  public retryableTopics(organizationId: string, storeDomain: string): ShopifyTopic[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT topic, state, attempts FROM shopify_webhook_subscriptions
         WHERE organization_id = ? AND store_domain = ?`
      )
      .all(organizationId, storeDomain) as Array<{topic: string; state: SubscriptionState; attempts: number}>;

    const byTopic = new Map(rows.map((r) => [r.topic, r]));
    return SUPPORTED_SHOPIFY_TOPICS.filter((topic) => {
      const row = byTopic.get(topic);
      if (!row) return true;
      if (row.state === 'registered' || row.state === 'existing') return false;
      return row.attempts < WEBHOOK_REGISTRATION_MAX_ATTEMPTS;
    });
  }
}

export const shopifyWebhookHealthService = new ShopifyWebhookHealthService();
export type { ShopifyWebhookHealthService };
