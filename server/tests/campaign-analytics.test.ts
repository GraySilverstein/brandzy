import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

/**
 * Stage 14 — campaign delivery analytics, hermetic.
 *
 * Telemetry is seeded through the *real* ingestion path: an `email.dispatched`
 * audit row (exactly what the send route writes) plus Brevo-shaped webhook
 * deliveries posted to `/api/webhooks/brevo`. No rows are hand-written into
 * `email_events`, so the test measures the pipeline rather than the fixture.
 */

let app: any;
const SECRET = 'analytics-webhook-secret';

beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});

function auth(account: { token: string; organizationId: string }) {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-Organization-Id': account.organizationId,
  };
}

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

/** Seeds the dispatch lineage the send route writes on a successful 201. */
async function seedDispatch(
  account: { organizationId: string; userId: string },
  input: { dispatchId: string; messageId: string; recipientCount: number; subject: string }
) {
  const { auditService } = await import('../src/services/audit.service.js');
  auditService.log({
    organizationId: account.organizationId,
    userId: account.userId,
    action: 'email.dispatched',
    entityType: 'email',
    entityId: input.messageId,
    details: {
      provider: 'brevo',
      dispatchId: input.dispatchId,
      recipientCount: input.recipientCount,
      subjectHash: 'test',
      messageId: input.messageId,
    },
  });
}

async function sendEvent(
  messageId: string,
  event: string,
  extra: Record<string, unknown> = {}
) {
  const res = await request(app)
    .post('/api/webhooks/brevo')
    .set('X-Brevo-Webhook-Secret', SECRET)
    .send({ 'message-id': messageId, event, email: 'recipient@example.com', ts_epoch: 1764744251, ...extra });
  if (res.status !== 200) throw new Error(`webhook seed failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res;
}

describe('GET /api/creative/analytics', () => {
  it('rejects unauthenticated callers with 401', async () => {
    const res = await request(app).get('/api/creative/analytics');
    expect(res.status).toBe(401);
  });

  it('returns empty totals for an organization with no recorded events', async () => {
    const account = await createTierAccount(app, 'Business');
    const res = await request(app).get('/api/creative/analytics').set(auth(account));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.organizationId).toBe(account.organizationId);
    expect(res.body.dispatches).toEqual([]);
    expect(res.body.totals).toMatchObject({
      events: 0,
      dispatches: 0,
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      complaints: 0,
      unsubscribed: 0,
    });
  });

  it('aggregates per dispatch from real webhook ingestion', async () => {
    const account = await createTierAccount(app, 'Business');
    const subject = 'The quiet season, in slate and platinum';

    await seedDispatch(account, {
      dispatchId: 'mail_analytics_a',
      messageId: '<m-analytics-a1@smtp-relay.mailin.fr>',
      recipientCount: 2,
      subject,
    });
    await seedDispatch(account, {
      dispatchId: 'mail_analytics_a',
      messageId: '<m-analytics-a2@smtp-relay.mailin.fr>',
      recipientCount: 2,
      subject,
    });

    await withSecret(SECRET, async () => {
      // Message 1: delivered, opened twice, clicked, then unsubscribed.
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'sent', { subject });
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'delivered', { subject });
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'opened', { subject });
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'unique_opened', { subject });
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'click', { subject });
      await sendEvent('<m-analytics-a1@smtp-relay.mailin.fr>', 'unsubscribed', { subject });
      // Message 2: delivered then hard bounce reported for the other recipient.
      await sendEvent('<m-analytics-a2@smtp-relay.mailin.fr>', 'delivered', { subject });
      await sendEvent('<m-analytics-a2@smtp-relay.mailin.fr>', 'hard_bounce', { subject, reason: 'mailbox full' });
      await sendEvent('<m-analytics-a2@smtp-relay.mailin.fr>', 'spam', { subject });
    });

    const res = await request(app).get('/api/creative/analytics').set(auth(account));
    expect(res.status).toBe(200);

    expect(res.body.totals).toMatchObject({
      events: 9,
      dispatches: 1,
      sent: 1,
      delivered: 2,
      opened: 2,
      clicked: 1,
      bounced: 1,
      complaints: 1,
      unsubscribed: 1,
    });

    expect(res.body.dispatches).toHaveLength(1);
    const [row] = res.body.dispatches;
    expect(row.dispatchId).toBe('mail_analytics_a');
    expect(row.subject).toBe(subject);
    expect(row.recipientCount).toBe(2);
    expect(row.eventCount).toBe(9);
    expect(row.counts).toMatchObject({ delivered: 2, opened: 2, clicked: 1, bounced: 1, complaints: 1 });
    // Unique messages, not event counts: one message opened twice is one opener.
    expect(row.uniqueMessages).toMatchObject({ delivered: 2, opened: 1, clicked: 1, bounced: 1 });
    expect(row.lastEventAt).toBeTruthy();
  });

  it('never shows another organization its neighbour’s metrics', async () => {
    const alpha = await createTierAccount(app, 'Business');
    const beta = await createTierAccount(app, 'Business');

    await seedDispatch(alpha, {
      dispatchId: 'mail_alpha_only',
      messageId: '<m-alpha@smtp-relay.mailin.fr>',
      recipientCount: 1,
      subject: 'Alpha private subject',
    });
    await seedDispatch(beta, {
      dispatchId: 'mail_beta_only',
      messageId: '<m-beta@smtp-relay.mailin.fr>',
      recipientCount: 1,
      subject: 'Beta private subject',
    });

    await withSecret(SECRET, async () => {
      await sendEvent('<m-alpha@smtp-relay.mailin.fr>', 'delivered', { subject: 'Alpha private subject' });
      await sendEvent('<m-alpha@smtp-relay.mailin.fr>', 'opened', { subject: 'Alpha private subject' });
      await sendEvent('<m-beta@smtp-relay.mailin.fr>', 'delivered', { subject: 'Beta private subject' });
    });

    const alphaRes = await request(app).get('/api/creative/analytics').set(auth(alpha));
    const betaRes = await request(app).get('/api/creative/analytics').set(auth(beta));

    expect(alphaRes.status).toBe(200);
    expect(betaRes.status).toBe(200);

    const alphaIds = (alphaRes.body.dispatches as any[]).map((d) => d.dispatchId);
    const betaIds = (betaRes.body.dispatches as any[]).map((d) => d.dispatchId);

    expect(alphaIds).toContain('mail_alpha_only');
    expect(alphaIds).not.toContain('mail_beta_only');
    expect(betaIds).toContain('mail_beta_only');
    expect(betaIds).not.toContain('mail_alpha_only');

    expect(alphaRes.body.totals).toMatchObject({ events: 2, dispatches: 1, delivered: 1, opened: 1 });
    expect(betaRes.body.totals).toMatchObject({ events: 1, dispatches: 1, delivered: 1, opened: 0 });

    // No subject text or identifier from the other tenant leaks into the body.
    expect(JSON.stringify(alphaRes.body)).not.toContain('Beta private subject');
    expect(JSON.stringify(betaRes.body)).not.toContain('Alpha private subject');
    expect(alphaRes.body.organizationId).toBe(alpha.organizationId);
    expect(betaRes.body.organizationId).toBe(beta.organizationId);
  });

  it('keeps an event with no dispatch lineage out of every tenant’s metrics', async () => {
    const account = await createTierAccount(app, 'Business');

    // No `email.dispatched` row exists for this message id, so the event cannot
    // be attributed to an organization — and an unattributable event must never
    // be shown to a tenant, even one whose own metrics are empty.
    await withSecret(SECRET, async () => {
      await sendEvent('<m-orphan-analytics@smtp-relay.mailin.fr>', 'delivered', { subject: 'Orphan send' });
    });

    const res = await request(app).get('/api/creative/analytics').set(auth(account));
    expect(res.status).toBe(200);
    expect(res.body.dispatches).toEqual([]);
    expect(res.body.totals).toMatchObject({ events: 0, dispatches: 0, delivered: 0 });

    const { getDatabase } = await import('../src/db/connection.js');
    const stored = getDatabase()
      .prepare('SELECT organization_id, dispatch_id FROM email_events WHERE provider_message_id = ?')
      .get('<m-orphan-analytics@smtp-relay.mailin.fr>') as any;
    // It was recorded (ingestion succeeded) but carries no tenant.
    expect(stored).toBeTruthy();
    expect(stored.organization_id).toBeNull();
    expect(stored.dispatch_id).toBeNull();
  });

  it('validates the page limit', async () => {
    const account = await createTierAccount(app, 'Business');
    for (const limit of ['0', '101', 'abc']) {
      const res = await request(app).get(`/api/creative/analytics?limit=${limit}`).set(auth(account));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const ok = await request(app).get('/api/creative/analytics?limit=10').set(auth(account));
    expect(ok.status).toBe(200);
    expect(ok.body.limit).toBe(10);
  });
});
