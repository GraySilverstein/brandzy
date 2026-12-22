import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

/**
 * Stage 12 — Brevo dispatch, hermetic.
 *
 * The Brevo SDK transport is stubbed at global `fetch`, so the exact request
 * Brevo would receive (endpoint, `api-key` header, sender, recipients,
 * subject, HTML body) is asserted offline. No live network call is made.
 * Audit lineage is read back from the real `audit_logs` table.
 */

let app: any;
const realFetch = globalThis.fetch;

beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function auth(account: { token: string; organizationId: string }) {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-Organization-Id': account.organizationId,
  };
}

async function withBrevoConfig(
  values: { apiKey?: string; senderEmail?: string; senderName?: string },
  fn: () => Promise<void>
) {
  const { config } = await import('../src/config.js');
  const saved = {
    key: (config as any).BREVO_API_KEY,
    email: (config as any).BREVO_SENDER_EMAIL,
    name: (config as any).BREVO_SENDER_NAME,
  };
  (config as any).BREVO_API_KEY = values.apiKey;
  (config as any).BREVO_SENDER_EMAIL = values.senderEmail;
  if (values.senderName !== undefined) (config as any).BREVO_SENDER_NAME = values.senderName;
  try {
    await fn();
  } finally {
    (config as any).BREVO_API_KEY = saved.key;
    (config as any).BREVO_SENDER_EMAIL = saved.email;
    (config as any).BREVO_SENDER_NAME = saved.name;
  }
}

async function latestAuditRow(organizationId: string, action: string) {
  const { getDatabase } = await import('../src/db/connection.js');
  const row = getDatabase()
    .prepare(
      `SELECT id, action, entity_type, entity_id, details_json
       FROM audit_logs
       WHERE organization_id = ? AND action = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`
    )
    .get(organizationId, action) as
    | { id: string; action: string; entity_type: string; entity_id: string; details_json: string }
    | undefined;
  return row ? { ...row, details: JSON.parse(row.details_json) } : undefined;
}

const DRAFT = {
  subject: 'The quiet season, in slate and platinum',
  htmlContent: '<h1>Quiet season</h1><p>Objects built for edge control, not noise.</p>',
  textContent: 'Quiet season. Objects built for edge control, not noise.',
  recipients: ['archivist@brandzy.test'],
  tags: ['stage12', 'launch'],
};

describe('POST /api/creative/send (Brevo dispatch)', () => {
  it('rejects unauthenticated callers with 401 and never reaches Brevo', async () => {
    const fetchStub = vi.fn(async () => {
      throw new Error('Brevo must not be called');
    });
    vi.stubGlobal('fetch', fetchStub);

    const res = await request(app).post('/api/creative/send').send(DRAFT);
    expect(res.status).toBe(401);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('rejects a malformed recipient with 400 before contacting Brevo', async () => {
    const account = await createTierAccount(app, 'Business');
    const fetchStub = vi.fn(async () => {
      throw new Error('Brevo must not be called');
    });
    vi.stubGlobal('fetch', fetchStub);

    await withBrevoConfig({ apiKey: 'test-brevo-key', senderEmail: 'studio@brandzy.test' }, async () => {
      const res = await request(app)
        .post('/api/creative/send')
        .set(auth(account))
        .send({ ...DRAFT, recipients: ['not-an-address'] });

      expect(res.status).toBe(400);
      expect(fetchStub).not.toHaveBeenCalled();
    });
  });

  it('fails closed with 503 when BREVO_API_KEY is absent and still writes an audit row', async () => {
    const account = await createTierAccount(app, 'Business');

    await withBrevoConfig({ apiKey: undefined, senderEmail: 'studio@brandzy.test' }, async () => {
      const res = await request(app).post('/api/creative/send').set(auth(account)).send(DRAFT);

      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('BREVO_NOT_CONFIGURED');

      const audit = await latestAuditRow(account.organizationId, 'email.dispatch_failed');
      expect(audit).toBeTruthy();
      expect(audit!.entity_type).toBe('email');
      expect(audit!.details.errorCode).toBe('BREVO_NOT_CONFIGURED');
      expect(audit!.details.recipientCount).toBe(1);
      // The recipient address is PII: it must not appear in the trail.
      expect(audit!.details_json).not.toContain('archivist@brandzy.test');
    });
  });

  it('sends through the Brevo SDK and audits email.dispatched with the message id', async () => {
    const account = await createTierAccount(app, 'Business');
    const seen: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
    const brevoMessageId = '<202611122000.1234567890@smtp-relay.mailin.fr>';

    const fetchStub = vi.fn(async (url: any, init?: any) => {
      if (!String(url).includes('api.brevo.com')) return realFetch(url, init);
      const normalized = init?.headers instanceof Headers ? init.headers : new Headers(init?.headers ?? {});
      seen.push({
        url: String(url),
        headers: Object.fromEntries(normalized.entries()),
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return new Response(JSON.stringify({ messageId: brevoMessageId }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchStub);

    let res: any;
    await withBrevoConfig(
      { apiKey: 'test-brevo-key', senderEmail: 'studio@brandzy.test', senderName: 'Brandzy Studio' },
      async () => {
        res = await request(app).post('/api/creative/send').set(auth(account)).send(DRAFT);
      }
    );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.provider).toBe('brevo');
    expect(res.body.messageId).toBe(brevoMessageId);
    expect(res.body.recipientCount).toBe(1);

    // Exactly one provider call, against the documented transactional endpoint.
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(seen[0].headers['api-key']).toBe('test-brevo-key');
    expect(seen[0].body.sender).toMatchObject({ email: 'studio@brandzy.test', name: 'Brandzy Studio' });
    expect(seen[0].body.to).toEqual([{ email: 'archivist@brandzy.test' }]);
    expect(seen[0].body.subject).toBe(DRAFT.subject);
    expect(seen[0].body.htmlContent).toContain('Quiet season');
    expect(seen[0].body.textContent).toContain('edge control');
    expect(seen[0].body.tags).toEqual(['stage12', 'launch']);

    const audit = await latestAuditRow(account.organizationId, 'email.dispatched');
    expect(audit).toBeTruthy();
    expect(audit!.entity_type).toBe('email');
    expect(audit!.entity_id).toBe(brevoMessageId);
    expect(audit!.details.messageId).toBe(brevoMessageId);
    expect(audit!.details.provider).toBe('brevo');
    expect(audit!.details.recipientCount).toBe(1);
    expect(audit!.details_json).not.toContain('archivist@brandzy.test');
  });

  it('surfaces a Brevo authentication failure as 502 and audits the failed attempt', async () => {
    const account = await createTierAccount(app, 'Business');

    const fetchStub = vi.fn(async (url: any, init?: any) => {
      if (!String(url).includes('api.brevo.com')) return realFetch(url, init);
      return new Response(JSON.stringify({ code: 'unauthorized', message: 'Key not found' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchStub);

    let res: any;
    await withBrevoConfig({ apiKey: 'invalid-key', senderEmail: 'studio@brandzy.test' }, async () => {
      res = await request(app).post('/api/creative/send').set(auth(account)).send(DRAFT);
    });

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('BREVO_AUTH_FAILED');
    // The provider's own 401 wording must reach the operator: a bad key and an
    // unlisted source IP are both 401, and they need different fixes.
    expect(res.body.error.message).toContain('HTTP 401');
    // The server stayed up: a subsequent request still answers.
    expect(fetchStub).toHaveBeenCalled();

    const audit = await latestAuditRow(account.organizationId, 'email.dispatch_failed');
    expect(audit).toBeTruthy();
    expect(audit!.details.errorCode).toBe('BREVO_AUTH_FAILED');
    expect(audit!.details.failureReason).toContain('authentication failed');
  });

  it('treats a provider acceptance without a message id as a failure (no false lineage)', async () => {
    const account = await createTierAccount(app, 'Business');

    const fetchStub = vi.fn(async (url: any, init?: any) => {
      if (!String(url).includes('api.brevo.com')) return realFetch(url, init);
      return new Response(JSON.stringify({}), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchStub);

    let res: any;
    await withBrevoConfig({ apiKey: 'test-brevo-key', senderEmail: 'studio@brandzy.test' }, async () => {
      res = await request(app).post('/api/creative/send').set(auth(account)).send(DRAFT);
    });

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('BREVO_NO_MESSAGE_ID');

    const audit = await latestAuditRow(account.organizationId, 'email.dispatch_failed');
    expect(audit).toBeTruthy();
    expect(audit!.details.errorCode).toBe('BREVO_NO_MESSAGE_ID');
  });
});
