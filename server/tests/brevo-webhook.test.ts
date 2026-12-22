import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

/**
 * Stage 13 — Brevo delivery webhook, hermetic.
 *
 * The route is exercised through the real Express app, the real verifier and
 * the real `email_events` table. No provider call is involved: Brevo only ever
 * *sends* to this endpoint, so a stubbed network is not needed — the webhook
 * payloads below are the exact shapes Brevo documents.
 */

let app: any;

beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});

const SECRET = 'brevo-test-webhook-secret';

async function withSecret<T>(secret: string | undefined, fn: () => Promise<T>): Promise<T> {
  const { config } = await import('../src/config.js');
  const saved = (config as any).BREVO_WEBHOOK_SECRET;
  (config as any).BREVO_WEBHOOK_SECRET = secret;
  try {
    return await fn();
  } finally {
    (config as any).BREVO_WEBHOOK_SECRET = saved;
  }
}

async function eventRows(messageId: string) {
  const { getDatabase } = await import('../src/db/connection.js');
  return getDatabase()
    .prepare(
      `SELECT provider_message_id, event, provider_event, dispatch_id, organization_id,
              recipient_hash, payload_json, status, event_at
       FROM email_events WHERE provider_message_id = ? ORDER BY rowid ASC`
    )
    .all(messageId) as any[];
}

/** Seeds the dispatch lineage row the send route writes on a 201. */
async function seedDispatch(messageId: string) {
  const account = await createTierAccount(app, 'Business');
  const { auditService } = await import('../src/services/audit.service.js');
  const dispatchId = `mail_${crypto.randomUUID()}`;
  auditService.log({
    organizationId: account.organizationId,
    userId: account.userId,
    action: 'email.dispatched',
    entityType: 'email',
    entityId: messageId,
    details: { provider: 'brevo', dispatchId, recipientCount: 1, messageId },
  });
  return { account, dispatchId };
}

describe('POST /api/webhooks/brevo — authentication', () => {
  it('fails closed with 503 when no webhook secret is configured', async () => {
    await withSecret(undefined, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', 'anything')
        .send({ 'message-id': 'm-unconfigured', event: 'delivered' });
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('rejected');
    });
  });

  it('rejects a payload with no credential, and one with the wrong secret', async () => {
    await withSecret(SECRET, async () => {
      const anonymous = await request(app)
        .post('/api/webhooks/brevo')
        .send({ 'message-id': 'm-anon', event: 'delivered' });
      expect(anonymous.status).toBe(401);

      const wrong = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', 'not-the-secret')
        .send({ 'message-id': 'm-wrong', event: 'delivered' });
      expect(wrong.status).toBe(401);

      expect(await eventRows('m-anon')).toHaveLength(0);
      expect(await eventRows('m-wrong')).toHaveLength(0);
    });
  });

  it('accepts the shared secret by header, by query string and as a bearer token', async () => {
    await withSecret(SECRET, async () => {
      const byHeader = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send({ 'message-id': 'm-secret-header', event: 'delivered' });
      expect(byHeader.status).toBe(200);
      expect(byHeader.body.status).toBe('recorded');

      const byQuery = await request(app)
        .post(`/api/webhooks/brevo?secret=${encodeURIComponent(SECRET)}`)
        .send({ 'message-id': 'm-secret-query', event: 'delivered' });
      expect(byQuery.status).toBe(200);

      const byBearer = await request(app)
        .post('/api/webhooks/brevo')
        .set('Authorization', `Bearer ${SECRET}`)
        .send({ 'message-id': 'm-secret-bearer', event: 'delivered' });
      expect(byBearer.status).toBe(200);

      expect(await eventRows('m-secret-header')).toHaveLength(1);
      expect(await eventRows('m-secret-query')).toHaveLength(1);
      expect(await eventRows('m-secret-bearer')).toHaveLength(1);
    });
  });

  it('verifies an HMAC signature over the raw body when one is presented', async () => {
    await withSecret(SECRET, async () => {
      const payload = { 'message-id': 'm-hmac', event: 'delivered', email: 'archivist@example.com' };
      const serialized = JSON.stringify(payload);
      const hex = crypto.createHmac('sha256', SECRET).update(serialized).digest('hex');
      const base64 = crypto.createHmac('sha256', SECRET).update(serialized).digest('base64');

      const tampered = await request(app)
        .post('/api/webhooks/brevo')
        .set('Content-Type', 'application/json')
        .set('brevo-signature', hex)
        .send(JSON.stringify({ ...payload, 'message-id': 'm-hmac-tampered' }));
      expect(tampered.status).toBe(401);

      const signed = await request(app)
        .post('/api/webhooks/brevo')
        .set('Content-Type', 'application/json')
        .set('brevo-signature', hex)
        .send(serialized);
      expect(signed.status).toBe(200);
      expect(signed.body.status).toBe('recorded');

      const signedBase64 = await request(app)
        .post('/api/webhooks/brevo')
        .set('Content-Type', 'application/json')
        .set('brevo-signature', `sha256=${base64}`)
        .send(serialized);
      // Same (message, event) pair is already stored: the signature is valid,
      // so the duplicate is recognised rather than rejected.
      expect(signedBase64.status).toBe(200);
      expect(signedBase64.body.status).toBe('duplicate_ignored');

      expect(await eventRows('m-hmac')).toHaveLength(1);
      expect(await eventRows('m-hmac-tampered')).toHaveLength(0);
    });
  });
});

describe('POST /api/webhooks/brevo — ingestion and lineage', () => {
  it('records a delivered event against the dispatch that produced it', async () => {
    const messageId = '<202611121544.56852159265@smtp-relay.mailin.fr>';
    const { account, dispatchId } = await seedDispatch(messageId);
    const email = 'Archivist@Example.com';

    await withSecret(SECRET, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send({ event: 'delivered', email, 'message-id': messageId, ts_epoch: 1764744251, subject: 'Brandzy Dispatch Drill' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('recorded');
      expect(res.body.recorded).toBe(1);
      expect(res.body.unlinked).toBe(0);
    });

    const [row] = await eventRows(messageId);
    expect(row).toBeTruthy();
    expect(row.event).toBe('delivered');
    expect(row.provider_event).toBe('delivered');
    expect(row.organization_id).toBe(account.organizationId);
    expect(row.dispatch_id).toBe(dispatchId);
    expect(row.status).toBe('processed');
    expect(row.event_at).toBe(new Date(1764744251 * 1000).toISOString());

    // PII: only a hash of the address is retained, never the address itself.
    const expectedHash = crypto.createHash('sha256').update(email.toLowerCase()).digest('hex');
    expect(row.recipient_hash).toBe(expectedHash);
    expect(row.payload_json).not.toContain('Archivist@Example.com');
    expect(row.payload_json.toLowerCase()).not.toContain('archivist@example.com');
  });

  it('maps provider event names onto the Brandzy vocabulary', async () => {
    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['hard_bounce', 'bounced', { reason: 'mailbox does not exist' }],
      ['unique_opened', 'opened', {}],
      ['spam', 'complaint', {}],
      ['click', 'clicked', { link: 'https://brandzy.test/archive' }],
      ['unsubscribed', 'unsubscribed', {}],
    ];

    await withSecret(SECRET, async () => {
      for (const [providerEvent, , extra] of cases) {
        const res = await request(app)
          .post('/api/webhooks/brevo')
          .set('X-Brevo-Webhook-Secret', SECRET)
          .send({ 'message-id': `m-map-${providerEvent}`, event: providerEvent, email: 'x@example.com', ...extra });
        expect(res.status).toBe(200);
      }
    });

    for (const [providerEvent, expectedEvent] of cases) {
      const [row] = await eventRows(`m-map-${providerEvent}`);
      expect(row.event).toBe(expectedEvent);
      expect(row.provider_event).toBe(providerEvent);
    }
  });

  it('treats a repeated event as a duplicate and keeps one row', async () => {
    const payload = { 'message-id': 'm-duplicate', event: 'delivered', email: 'dup@example.com' };
    await withSecret(SECRET, async () => {
      const first = await request(app).post('/api/webhooks/brevo').set('X-Brevo-Webhook-Secret', SECRET).send(payload);
      const second = await request(app).post('/api/webhooks/brevo').set('X-Brevo-Webhook-Secret', SECRET).send(payload);
      const third = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        // A retry may carry a different timestamp; dedupe must not depend on it.
        .send({ ...payload, ts_epoch: 1764744999 });

      expect(first.body.status).toBe('recorded');
      expect(second.body.status).toBe('duplicate_ignored');
      expect(third.body.status).toBe('duplicate_ignored');
      expect(third.body.duplicates).toBe(1);
    });

    expect(await eventRows('m-duplicate')).toHaveLength(1);
  });

  it('accepts Brevo batch deliveries (array payloads) in one request', async () => {
    await withSecret(SECRET, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send([
          { 'message-id': 'm-batch-1', event: 'sent', email: 'a@example.com' },
          { 'message-id': 'm-batch-2', event: 'delivered', email: 'b@example.com' },
          { 'message-id': 'm-batch-3', event: 'opened', email: 'c@example.com' },
        ]);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('accepted');
      expect(res.body).toMatchObject({ received: 3, recorded: 3, duplicates: 0, failed: 0 });
    });

    expect(await eventRows('m-batch-1')).toHaveLength(1);
    expect(await eventRows('m-batch-2')).toHaveLength(1);
    expect(await eventRows('m-batch-3')).toHaveLength(1);
  });

  it('stores an unknown provider event as ignored instead of guessing', async () => {
    await withSecret(SECRET, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send({ 'message-id': 'm-unknown', event: 'some_future_event', email: 'u@example.com' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ignored');
    });

    const [row] = await eventRows('m-unknown');
    expect(row.status).toBe('ignored');
    expect(row.event).toBe('some_future_event');
    expect(row.provider_event).toBe('some_future_event');
  });

  it('records an event for an unknown message id without inventing an organization', async () => {
    await withSecret(SECRET, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send({ 'message-id': 'm-unlinked', event: 'delivered', email: 'orphan@example.com' });
      expect(res.status).toBe(200);
      expect(res.body.unlinked).toBe(1);
    });

    const [row] = await eventRows('m-unlinked');
    expect(row.organization_id).toBeNull();
    expect(row.dispatch_id).toBeNull();
    expect(row.event).toBe('delivered');
  });

  it('rejects a payload that carries no message-id or event name', async () => {
    await withSecret(SECRET, async () => {
      const res = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', SECRET)
        .send({ email: 'noevent@example.com' });
      expect(res.status).toBe(400);
      expect(res.body.status).toBe('rejected');
    });
  });
});
