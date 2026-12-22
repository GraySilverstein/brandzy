import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import { EmailService, EmailProviderError } from '../src/services/email.service.js';
import type { Express } from 'express';

/**
 * Brevo email (key-gated) + password-reset lifecycle tests.
 * Provider HTTP is stubbed — no live delivery is ever attempted.
 */
describe('Email service and password reset', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    cleanupTestDatabase();
  });

  it('reports unconfigured status without secrets and refuses to queue', () => {
    const prevKey = (config as any).BREVO_API_KEY;
    const prevSender = (config as any).BREVO_SENDER_EMAIL;
    (config as any).BREVO_API_KEY = undefined;
    (config as any).BREVO_SENDER_EMAIL = undefined;
    try {
      expect(EmailService.isConfigured()).toBe(false);
      expect(EmailService.configStatus().blockers.length).toBeGreaterThan(0);
      expect(() =>
        EmailService.queueEmail('org_x', { to: 'a@b.c', template: 'welcome', vars: {} })
      ).toThrow(/not configured/);
    } finally {
      (config as any).BREVO_API_KEY = prevKey;
      (config as any).BREVO_SENDER_EMAIL = prevSender;
    }
  });

  it('sends through Brevo with a stubbed provider and returns the message id', async () => {
    const prevKey = (config as any).BREVO_API_KEY;
    const prevSender = (config as any).BREVO_SENDER_EMAIL;
    (config as any).BREVO_API_KEY = 'test-key';
    (config as any).BREVO_SENDER_EMAIL = 'ops@example.com';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messageId: 'msg_123' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const out = await EmailService.sendQueued({ to: 'user@example.com', template: 'welcome', vars: { businessName: 'Acme <Ltd>' } });
      expect(out.messageId).toBe('msg_123');
      const body = JSON.parse(((fetchMock.mock.calls[0] as unknown as any[])[1] as any).body);
      expect(body.sender.email).toBe('ops@example.com');
      // Business-name HTML is escaped, never raw.
      expect(body.htmlContent).toContain('Acme &lt;Ltd&gt;');
    } finally {
      (config as any).BREVO_API_KEY = prevKey;
      (config as any).BREVO_SENDER_EMAIL = prevSender;
      vi.unstubAllGlobals();
    }
  });

  it('classifies Brevo delivery failures without ever claiming success', async () => {
    // Regression coverage for the failure taxonomy in sendBrevo: every
    // provider-side failure must surface as an EmailProviderError (never a
    // silent drop, never a fabricated message id), with retryability that
    // matches the cause. Provider HTTP is stubbed — no live delivery.
    const prevKey = (config as any).BREVO_API_KEY;
    const prevSender = (config as any).BREVO_SENDER_EMAIL;
    (config as any).BREVO_API_KEY = 'test-key';
    (config as any).BREVO_SENDER_EMAIL = 'ops@example.com';
    const run = async (stub: () => Promise<Response>) => {
      vi.stubGlobal('fetch', vi.fn(stub));
      try {
        await EmailService.sendQueued({ to: 'user@example.com', template: 'password_reset', vars: { resetUrl: 'https://app/x?token=t' } });
      } catch (err) {
        return err as EmailProviderError;
      } finally {
        vi.unstubAllGlobals();
      }
      throw new Error('sendQueued should have thrown for a failing provider');
    };
    try {
      const invalidKey = await run(async () => new Response('unauthorized', { status: 401 }));
      expect(invalidKey).toBeInstanceOf(EmailProviderError);
      expect(invalidKey.message).toMatch(/invalid API key/i);
      expect(invalidKey.retryable).toBe(false);

      const rateLimited = await run(async () => new Response('slow down', { status: 429 }));
      expect(rateLimited).toBeInstanceOf(EmailProviderError);
      expect(rateLimited.retryable).toBe(true);

      const serverError = await run(async () => new Response('bad gateway', { status: 502 }));
      expect(serverError).toBeInstanceOf(EmailProviderError);
      expect(serverError.retryable).toBe(true);

      const noMessageId = await run(
        async () => new Response(JSON.stringify({}), { status: 201 })
      );
      expect(noMessageId).toBeInstanceOf(EmailProviderError);
      expect(noMessageId.message).toMatch(/no message id/i);

      const networkDown = await run(async () => { throw new Error('socket hang up'); });
      expect(networkDown).toBeInstanceOf(EmailProviderError);
      expect(networkDown.retryable).toBe(true);
    } finally {
      (config as any).BREVO_API_KEY = prevKey;
      (config as any).BREVO_SENDER_EMAIL = prevSender;
      vi.unstubAllGlobals();
    }
  });

  it('always answers forgot-password 200, even for unknown emails', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(res.status).toBe(200);
  });

  it('reports delivery capability without revealing whether an account exists', async () => {
    // Regression: the native client used to fake this call with a timeout and
    // then claim instructions were on the way, so recovery never reached the
    // backend and delivery was never queued.
    const email = `forgot_capability_${Date.now()}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'OldPassword1!',
      fullName: 'Forgot Capability',
      organizationName: `Forgot Capability ${Date.now()}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);

    const known = await request(app).post('/api/auth/forgot-password').send({ email });
    const unknown = await request(app).post('/api/auth/forgot-password').send({
      email: `definitely_absent_${Date.now()}@example.com`,
    });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    // Same shape and same capability flag for both, so it cannot be used to
    // enumerate accounts. Tests run without an email provider, so it is false.
    expect(known.body.deliveryConfigured).toBe(false);
    expect(unknown.body.deliveryConfigured).toBe(false);
    expect(known.body.message).toBe(unknown.body.message);

    // The request really did reach the backend: a live token exists for the
    // known account and none for the absent one.
    const { getDatabase } = await import('../src/db/connection.js');
    const db = getDatabase();
    const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as any;
    const tokens = db
      .prepare('SELECT count(*) AS n FROM password_reset_tokens WHERE user_id = ?')
      .get(userRow.id) as any;
    expect(tokens.n).toBe(1);
  });

  it('completes reset with a valid token, then rejects reuse and bad tokens', async () => {
    const ts = Date.now();
    const email = `reset_${ts}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'OldPassword1!',
      fullName: 'Reset User',
      organizationName: `Reset Org ${ts}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(reg.status).toBe(201);
    const oldToken = reg.body.token;

    // Mint a token through the real service path (email key-gated in tests).
    const { authService } = await import('../src/services/auth.service.js');
    await authService.requestPasswordReset(email);

    const { getDatabase } = await import('../src/db/connection.js');
    const crypto = await import('node:crypto');
    const db = getDatabase();
    const userRow = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as any;

    // Fixture a known token (raw value known only to this test, as an email
    // would carry it in production).
    const rawKnown = `known_${ts}_token_value_padded__`;
    const knownHash = crypto.createHash('sha256').update(rawKnown).digest('hex');
    db.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ?`).run(userRow.id);
    db.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, datetime('now', '+60 minutes'))`
    ).run(`rst_${ts}`, userRow.id, knownHash);

    // Invalid token rejected.
    const bad = await request(app).post('/api/auth/reset-password').send({ token: 'deadbeef'.repeat(8), newPassword: 'NewPassword1!' });
    expect(bad.status).toBe(400);

    // Weak password rejected even with a valid token.
    const weak = await request(app).post('/api/auth/reset-password').send({ token: rawKnown, newPassword: 'short' });
    expect(weak.status).toBe(400);

    // Valid reset succeeds, kills the old session, and cannot be replayed.
    const ok = await request(app).post('/api/auth/reset-password').send({ token: rawKnown, newPassword: 'NewPassword1!' });
    expect(ok.status).toBe(200);
    const stale = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldToken}`);
    expect(stale.status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'NewPassword1!' });
    expect(login.status).toBe(200);
    const replay = await request(app).post('/api/auth/reset-password').send({ token: rawKnown, newPassword: 'Another1!' });
    expect(replay.status).toBe(400);
  });

  it('rejects expired and malformed reset tokens with a stated reason', async () => {
    const ts = Date.now();
    const email = `expired_${ts}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'OldPassword1!',
      fullName: 'Expired User',
      organizationName: `Expired Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);

    const { getDatabase } = await import('../src/db/connection.js');
    const crypto = await import('node:crypto');
    const db = getDatabase();
    const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as any;

    const rawExpired = `expired_${ts}_token_value_padded__`;
    const expiredHash = crypto.createHash('sha256').update(rawExpired).digest('hex');
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userRow.id);
    db.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, datetime('now', '-5 minutes'))`
    ).run(`rst_exp_${ts}`, userRow.id, expiredHash);

    const expired = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawExpired, newPassword: 'NewPassword1!' });
    expect(expired.status).toBe(400);
    expect(expired.body.error.code).toBe('RESET_TOKEN_EXPIRED');

    // A token shorter than the schema minimum never reaches the service.
    const malformed = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: 'tooshort', newPassword: 'NewPassword1!' });
    expect(malformed.status).toBe(400);

    // The old password still works: a rejected reset changes nothing.
    const login = await request(app).post('/api/auth/login').send({ email, password: 'OldPassword1!' });
    expect(login.status).toBe(200);
  });

  it('queues a reset link that targets the route the app actually serves', async () => {
    // Regression: recovery mails used to point at a page the SPA did not serve,
    // so a reset could never be completed. The link must open /reset-password
    // with the single-use token, and the token must never come back in the API
    // response.
    const ts = Date.now();
    const email = `link_${ts}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'OldPassword1!',
      fullName: 'Link User',
      organizationName: `Link Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);

    const prevKey = (config as any).BREVO_API_KEY;
    const prevSender = (config as any).BREVO_SENDER_EMAIL;
    const prevOrigin = (config as any).APP_ORIGIN;
    (config as any).BREVO_API_KEY = 'test-key';
    (config as any).BREVO_SENDER_EMAIL = 'ops@example.com';
    (config as any).APP_ORIGIN = 'https://app.brandzy.test/';
    try {
      const res = await request(app).post('/api/auth/forgot-password').send({ email });
      expect(res.status).toBe(200);
      expect(res.body.deliveryConfigured).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/token=/);

      const { getDatabase } = await import('../src/db/connection.js');
      const row = getDatabase()
        .prepare(
          `SELECT payload_json FROM background_jobs
           WHERE type = 'email_send' AND payload_json LIKE ?
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(`%${email}%`) as any;
      expect(row).toBeTruthy();
      const payload = JSON.parse(row.payload_json);
      expect(payload.template).toBe('password_reset');
      // Trailing slash on APP_ORIGIN must not double up in the path.
      expect(payload.vars.resetUrl).toMatch(/^https:\/\/app\.brandzy\.test\/reset-password\?token=[a-f0-9]{64}$/);
    } finally {
      (config as any).BREVO_API_KEY = prevKey;
      (config as any).BREVO_SENDER_EMAIL = prevSender;
      (config as any).APP_ORIGIN = prevOrigin;
    }
  });

  it('never claims delivery when no public origin is configured', async () => {
    const ts = Date.now();
    const email = `noorigin_${ts}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'OldPassword1!',
      fullName: 'No Origin',
      organizationName: `No Origin Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);

    const prevKey = (config as any).BREVO_API_KEY;
    const prevSender = (config as any).BREVO_SENDER_EMAIL;
    const prevOrigin = (config as any).APP_ORIGIN;
    (config as any).BREVO_API_KEY = 'test-key';
    (config as any).BREVO_SENDER_EMAIL = 'ops@example.com';
    (config as any).APP_ORIGIN = '';
    try {
      const res = await request(app).post('/api/auth/forgot-password').send({ email });
      expect(res.status).toBe(200);
      // A provider key alone is not enough: without an origin the link would be
      // relative, so the surface must say recovery is unavailable.
      expect(res.body.deliveryConfigured).toBe(false);

      const { getDatabase } = await import('../src/db/connection.js');
      const queued = getDatabase()
        .prepare(`SELECT count(*) AS n FROM background_jobs WHERE type = 'email_send' AND payload_json LIKE ?`)
        .get(`%${email}%`) as any;
      expect(queued.n).toBe(0);
    } finally {
      (config as any).BREVO_API_KEY = prevKey;
      (config as any).BREVO_SENDER_EMAIL = prevSender;
      (config as any).APP_ORIGIN = prevOrigin;
    }
  });

  it('answers an unknown address exactly like a known one', async () => {
    const ts = Date.now();
    const known = `known_${ts}@example.com`;
    await request(app).post('/api/auth/register').send({
      email: known,
      password: 'OldPassword1!',
      fullName: 'Known User',
      organizationName: `Known Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });

    const knownRes = await request(app).post('/api/auth/forgot-password').send({ email: known });
    const unknownRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: `missing_${ts}@example.com` });

    expect(knownRes.status).toBe(200);
    expect(unknownRes.status).toBe(200);
    // Identical bodies: no timing/field/message difference to enumerate with.
    expect(unknownRes.body).toEqual(knownRes.body);
  });

  it('rejects Brevo webhooks without the shared secret (fail closed)', async () => {
    const prev = (config as any).BREVO_WEBHOOK_SECRET;
    (config as any).BREVO_WEBHOOK_SECRET = undefined;
    try {
      const res = await request(app).post('/api/webhooks/brevo').send({ 'message-id': 'm1', event: 'delivered' });
      expect(res.status).toBe(503);
    } finally {
      (config as any).BREVO_WEBHOOK_SECRET = prev;
    }
  });

  it('records Brevo deliveries idempotently with the secret', async () => {
    const prev = (config as any).BREVO_WEBHOOK_SECRET;
    (config as any).BREVO_WEBHOOK_SECRET = 's3cret';
    try {
      const first = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', 's3cret')
        .send({ 'message-id': 'm-dedupe', event: 'delivered', email: 'User@Example.com' });
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('recorded');
      const second = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', 's3cret')
        .send({ 'message-id': 'm-dedupe', event: 'delivered', email: 'User@Example.com' });
      expect(second.body.status).toBe('duplicate_ignored');
      const wrong = await request(app)
        .post('/api/webhooks/brevo')
        .set('X-Brevo-Webhook-Secret', 'wrong')
        .send({ 'message-id': 'm-x', event: 'delivered' });
      expect(wrong.status).toBe(401);
    } finally {
      (config as any).BREVO_WEBHOOK_SECRET = prev;
    }
  });
});
