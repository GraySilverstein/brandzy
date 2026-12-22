import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { openSecret } from '../src/lib/secret-box.js';
import { establishPaidAccess } from './helpers/paid-access.js';

/**
 * Shopify merchant OAuth: initiation, callback verification, code exchange,
 * encrypted persistence, tenant isolation and uninstall handling.
 *
 * Shopify is fully mocked (global fetch stub): no merchant account is
 * contacted. These tests prove the architecture, not a live installation.
 */

const SHOP = 'talos-oauth-test.myshopify.com';
const CLIENT_ID = 'test-shopify-client-id';
const CLIENT_SECRET = 'test-shopify-client-secret';
const REDIRECT_URL = 'https://brandzy.test/api/commerce/shopify/oauth/callback';
const TOKEN = 'shpat_oauth_test_token_abc123';
const FULL_SCOPE = 'read_products,read_inventory,read_orders';
const WEBHOOK_CALLBACK = 'https://brandzy.test/api/webhooks/shopify';

function signCallback(params: Record<string, string>, secret: string): string {
  const message = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function stubShopify(opts: {
  tokenStatus?: number;
  tokenBody?: unknown;
  graphqlStatus?: number;
  graphqlBody?: unknown;
} = {}): void {
  vi.stubGlobal(
    'fetch',
    async (url: unknown) => {
      const u = String(url);
      if (u.includes('/admin/oauth/access_token')) {
        return new Response(
          JSON.stringify(
            opts.tokenBody ?? { access_token: TOKEN, scope: FULL_SCOPE }
          ),
          {
            status: opts.tokenStatus ?? 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      if (u.includes('/admin/api/') && u.endsWith('/graphql.json')) {
        return new Response(
          JSON.stringify(
            opts.graphqlBody ?? {
              data: {
                shop: { name: 'Brandzy OAuth Test Shop', myshopifyDomain: SHOP, currencyCode: 'USD' },
              },
            }
          ),
          {
            status: opts.graphqlStatus ?? 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      throw new Error(`Unexpected outbound fetch in test: ${u}`);
    }
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Stubs the Admin API for webhook registration calls and records the topics the
 * client asked Shopify to create.
 */
function stubShopifyWebhooks(existingTopics: string[]): string[] {
  const created: string[] = [];
  vi.stubGlobal('fetch', async (url: unknown, init?: any) => {
    const u = String(url);
    if (!u.includes('/admin/api/') || !u.endsWith('/graphql.json')) {
      throw new Error(`Unexpected outbound fetch in test: ${u}`);
    }
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (String(body.query).includes('BrandzyWebhookSubscriptions')) {
      return jsonResponse({
        data: {
          webhookSubscriptions: {
            nodes: existingTopics.map((topic, i) => ({
              id: `gid://shopify/WebhookSubscription/${i + 1}`,
              topic,
              endpoint: { __typename: 'WebhookHttpEndpoint', callbackUrl: WEBHOOK_CALLBACK },
            })),
          },
        },
      });
    }
    if (String(body.query).includes('BrandzyWebhookSubscriptionCreate')) {
      created.push(body.variables.topic);
      return jsonResponse({
        data: {
          webhookSubscriptionCreate: {
            webhookSubscription: {
              id: 'gid://shopify/WebhookSubscription/999',
              topic: body.variables.topic,
            },
            userErrors: [],
          },
        },
      });
    }
    return jsonResponse({ data: { shop: { name: 'Brandzy Webhook Shop', myshopifyDomain: 'x.myshopify.com', currencyCode: 'USD' } } });
  });
  return created;
}

describe('Shopify merchant OAuth (mocked Shopify)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let userId: string;

  const prevClientId = config.SHOPIFY_CLIENT_ID;
  const prevClientSecret = config.SHOPIFY_CLIENT_SECRET;
  const prevRedirect = config.SHOPIFY_OAUTH_REDIRECT_URL;
  const prevWebhookSecret = config.SHOPIFY_WEBHOOK_SECRET;
  const prevEncryptionKey = (config as any).INTEGRATION_ENCRYPTION_KEY;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    (config as any).SHOPIFY_CLIENT_ID = CLIENT_ID;
    (config as any).SHOPIFY_CLIENT_SECRET = CLIENT_SECRET;
    (config as any).SHOPIFY_OAUTH_REDIRECT_URL = REDIRECT_URL;
    // Exercise the AES-256-GCM sealed path rather than the dev plaintext prefix.
    (config as any).INTEGRATION_ENCRYPTION_KEY = 'test-oauth-encryption-key-32c!';

    const reg = await request(app).post('/api/auth/register').send({
      email: `oauth_${Date.now()}@aurabotanicals.com`,
      password: 'Password123!',
      fullName: 'OAuth Operator',
      organizationName: 'OAuth Test Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);
    token = reg.body.token;
    orgId = reg.body.organization.id;
    userId = reg.body.user.id;

    await establishPaidAccess(app, token, orgId, ['commerce_integration']);
  });

  afterAll(() => {
    (config as any).SHOPIFY_CLIENT_ID = prevClientId;
    (config as any).SHOPIFY_CLIENT_SECRET = prevClientSecret;
    (config as any).SHOPIFY_OAUTH_REDIRECT_URL = prevRedirect;
    (config as any).SHOPIFY_WEBHOOK_SECRET = prevWebhookSecret;
    (config as any).INTEGRATION_ENCRYPTION_KEY = prevEncryptionKey;
    cleanupTestDatabase();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function authz(t = token, org = orgId) {
    return { Authorization: `Bearer ${t}`, 'X-Organization-Id': org };
  }

  async function startOAuth(shop = SHOP, t = token, org = orgId) {
    return request(app).get(`/api/commerce/shopify/oauth/start?shop=${encodeURIComponent(shop)}`).set(authz(t, org));
  }

  function stateFromUrl(authorizeUrl: string): string {
    return new URL(authorizeUrl).searchParams.get('state') || '';
  }

  function callbackQuery(params: Record<string, string>, secret = CLIENT_SECRET) {
    return { ...params, hmac: signCallback(params, secret) };
  }

  async function getCallback(params: Record<string, string>) {
    const qs = new URLSearchParams(params).toString();
    return request(app).get(`/api/commerce/shopify/oauth/callback?${qs}`).redirects(0);
  }

  it('initiation requires authentication', async () => {
    const res = await request(app).get(`/api/commerce/shopify/oauth/start?shop=${SHOP}`);
    expect(res.status).toBe(401);
  });

  it('initiation requires an owner or admin role', async () => {
    getDatabase().prepare(`UPDATE memberships SET role = 'marketer' WHERE organization_id = ?`).run(orgId);
    const res = await startOAuth();
    expect(res.status).toBe(403);
    getDatabase().prepare(`UPDATE memberships SET role = 'owner' WHERE organization_id = ?`).run(orgId);
  });

  it('initiation rejects an invalid shop domain', async () => {
    for (const bad of ['evil.com', 'https://attacker.example/x', 'not a shop', '']) {
      const res = await startOAuth(bad);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_SHOP');
    }
  });

  it('initiation fails closed when OAuth is unconfigured', async () => {
    (config as any).SHOPIFY_CLIENT_ID = undefined;
    (config as any).SHOPIFY_API_KEY = undefined;
    const res = await startOAuth();
    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('SHOPIFY_OAUTH_NOT_CONFIGURED');
    (config as any).SHOPIFY_CLIENT_ID = CLIENT_ID;
  });

  it('initiation returns an authorization URL with approved scopes only', async () => {
    const res = await startOAuth();
    expect(res.status).toBe(200);
    const url = new URL(res.body.authorizeUrl);
    expect(url.hostname).toBe(SHOP);
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URL);
    const scopes = (url.searchParams.get('scope') || '').split(',');
    expect(scopes.sort()).toEqual(['read_inventory', 'read_orders', 'read_products']);
    expect(scopes).not.toContain('read_customers');
    expect(url.searchParams.get('state')).toMatch(/^[a-f0-9]{64}$/);

    const row = getDatabase()
      .prepare(`SELECT organization_id, user_id, shop_domain, consumed_at FROM shopify_oauth_states WHERE state = ?`)
      .get(url.searchParams.get('state')) as any;
    expect(row.organization_id).toBe(orgId);
    expect(row.user_id).toBe(userId);
    expect(row.shop_domain).toBe(SHOP);
    expect(row.consumed_at).toBeNull();
  });

  it('callback rejects an invalid shop without touching state', async () => {
    const res = await getCallback({ shop: 'evil.com', code: 'x', state: 'y', hmac: 'z' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/?\?shopify_oauth=error&reason=invalid_shop$/);
  });

  it('callback rejects an invalid HMAC and stores nothing', async () => {
    const started = await startOAuth();
    const state = stateFromUrl(started.body.authorizeUrl);
    const res = await getCallback({ shop: SHOP, code: 'code123', state, hmac: 'bogus' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('reason=invalid_signature');
    const count = (
      getDatabase()
        .prepare(`SELECT COUNT(*) AS c FROM integrations WHERE organization_id = ? AND provider = 'shopify'`)
        .get(orgId) as { c: number }
    ).c;
    expect(count).toBe(0);
  });

  it('callback rejects a missing state', async () => {
    const params = { shop: SHOP, code: 'code123', timestamp: '1234567890' };
    const res = await getCallback(callbackQuery(params));
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('reason=');
    expect(res.headers.location).not.toContain('success');
  });

  it('callback rejects an expired state', async () => {
    const started = await startOAuth();
    const state = stateFromUrl(started.body.authorizeUrl);
    getDatabase()
      .prepare(`UPDATE shopify_oauth_states SET expires_at = datetime('now', '-1 minute') WHERE state = ?`)
      .run(state);
    const params = { shop: SHOP, code: 'code123', state, timestamp: '1234567890' };
    stubShopify();
    const res = await getCallback(callbackQuery(params));
    expect(res.headers.location).toContain('reason=expired_state');
  });

  it('completes installation, encrypts the token, and rejects replays', async () => {
    stubShopify();
    const started = await startOAuth();
    const state = stateFromUrl(started.body.authorizeUrl);
    const params = { shop: SHOP, code: 'authcode123', state, timestamp: '1234567890' };

    const first = await getCallback(callbackQuery(params));
    expect(first.status).toBe(302);
    expect(first.headers.location).toBe(`/?shopify_oauth=success&shop=${SHOP}`);

    const row = getDatabase()
      .prepare(
        `SELECT status, verification_status, access_token_encrypted, scopes_json, credential_fingerprint, store_domain
         FROM integrations WHERE organization_id = ? AND provider = 'shopify'`
      )
      .get(orgId) as any;
    expect(row.status).toBe('active');
    expect(row.verification_status).toBe('verified');
    expect(row.store_domain).toBe(SHOP);
    // Sealed at rest: AES-256-GCM envelope, never the raw token, and it round-trips.
    expect(row.access_token_encrypted.startsWith('v1:')).toBe(true);
    expect(row.access_token_encrypted).not.toContain(TOKEN);
    expect(openSecret(row.access_token_encrypted)).toBe(TOKEN);
    expect(JSON.parse(row.scopes_json).sort()).toEqual(['read_inventory', 'read_orders', 'read_products']);
    expect(typeof row.credential_fingerprint).toBe('string');

    const replay = await getCallback(callbackQuery(params));
    expect(replay.headers.location).toContain('reason=reused_state');
  });

  it('binds the installation to the state organization, never the caller', async () => {
    stubShopify();
    const other = await request(app).post('/api/auth/register').send({
      email: `oauth_other_${Date.now()}@aurabotanicals.com`,
      password: 'Password123!',
      fullName: 'Other Operator',
      organizationName: 'Other OAuth Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    const otherToken = other.body.token as string;
    const otherOrg = other.body.organization.id as string;

    const started = await startOAuth();
    const state = stateFromUrl(started.body.authorizeUrl);
    const params = { shop: SHOP, code: 'authcode456', state, timestamp: '1234567890' };
    // Completed from a different organization's session: the state still wins.
    const res = await request(app)
      .get(`/api/commerce/shopify/oauth/callback?${new URLSearchParams(callbackQuery(params)).toString()}`)
      .set(authz(otherToken, otherOrg))
      .redirects(0);
    expect(res.headers.location).toContain('shopify_oauth=success');

    const foreign = getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM integrations WHERE organization_id = ? AND provider = 'shopify'`)
      .get(otherOrg) as { c: number };
    expect(foreign.c).toBe(0);
  });

  it('rejects a failed token exchange and stores nothing', async () => {
    stubShopify({ tokenStatus: 401, tokenBody: { error: 'invalid_code' } });
    const started = await startOAuth();
    const state = stateFromUrl(started.body.authorizeUrl);
    const params = { shop: 'exchange-fail.myshopify.com', code: 'badcode', state, timestamp: '1' };

    // State is bound to SHOP; create a matching one for the failing shop.
    const started2 = await startOAuth('exchange-fail.myshopify.com');
    const state2 = stateFromUrl(started2.body.authorizeUrl);
    const params2 = { shop: 'exchange-fail.myshopify.com', code: 'badcode', state: state2, timestamp: '1' };
    void params;
    const res = await getCallback(callbackQuery(params2));
    expect(res.headers.location).toContain('reason=exchange_failed');
    const row = getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM integrations WHERE organization_id = ? AND store_domain = ?`)
      .get(orgId, 'exchange-fail.myshopify.com') as { c: number };
    expect(row.c).toBe(0);
  });

  it('rejects an under-scoped grant without storing it', async () => {
    stubShopify({ tokenBody: { access_token: 'shpat_narrow', scope: 'read_products' } });
    const started = await startOAuth('narrow-scope.myshopify.com');
    const state = stateFromUrl(started.body.authorizeUrl);
    const params = { shop: 'narrow-scope.myshopify.com', code: 'code789', state, timestamp: '1' };
    const res = await getCallback(callbackQuery(params));
    expect(res.headers.location).toContain('reason=insufficient_scopes');
    const row = getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM integrations WHERE organization_id = ? AND store_domain = ?`)
      .get(orgId, 'narrow-scope.myshopify.com') as { c: number };
    expect(row.c).toBe(0);
  });

  it('never redirects off-origin (open-redirect safe)', async () => {
    const res = await getCallback({
      shop: 'evil.com',
      code: 'x',
      state: 'y',
      hmac: 'z',
      next: 'https://attacker.example/phish',
    });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/?\?shopify_oauth=error&reason=[a-z_]+$/);
    expect(res.headers.location).not.toContain('attacker.example');
  });

  it('marks the store disconnected when Shopify reports app/uninstalled', async () => {
    (config as any).SHOPIFY_WEBHOOK_SECRET = 'test_oauth_webhook_secret';
    const shop = 'uninstall-me.myshopify.com';
    getDatabase()
      .prepare(
        `INSERT INTO integrations
           (id, organization_id, provider, store_domain, access_token_encrypted,
            scopes_json, status, verification_status, verified_at)
         VALUES (?, ?, 'shopify', ?, 'sealed_fixture_token', '[]', 'active', 'verified', datetime('now'))`
      )
      .run(`int_${Date.now()}`, orgId, shop);

    const rawBody = JSON.stringify({ id: 1 });
    const hmac = crypto.createHmac('sha256', 'test_oauth_webhook_secret').update(Buffer.from(rawBody)).digest('base64');
    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('x-shopify-hmac-sha256', hmac)
      .set('x-shopify-topic', 'app/uninstalled')
      .set('x-shopify-shop-domain', shop)
      .set('x-shopify-webhook-id', `wh_${Date.now()}`)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(res.status).toBe(200);

    // Processing is asynchronous: drive it inline through the operator retry
    // endpoint (which refuses already-final deliveries).
    const retry = await request(app)
      .post('/api/integrations/shopify/webhooks/retry')
      .set(authz())
      .send({ webhookEventId: res.body.webhookEventId });
    expect(retry.status).toBe(200);

    const row = getDatabase()
      .prepare(`SELECT status, access_token_encrypted FROM integrations WHERE organization_id = ? AND store_domain = ?`)
      .get(orgId, shop) as any;
    expect(row.status).toBe('disconnected');
    expect(row.access_token_encrypted).toBe('');
  });

  it('webhook registration fails closed without a public callback URL', async () => {
    stubShopify();
    const connected = await request(app)
      .post('/api/commerce/shopify/connect')
      .set(authz())
      .send({ storeDomain: 'webhook-nourl.myshopify.com', accessToken: 'shpat_webhook_token' });
    expect(connected.status).toBe(200);

    (config as any).SHOPIFY_WEBHOOK_CALLBACK_URL = undefined;
    const res = await request(app)
      .post('/api/commerce/shopify/webhooks/register')
      .set(authz())
      .send({ storeDomain: 'webhook-nourl.myshopify.com' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SHOPIFY_NOT_CONFIGURED');
  });

  it('registers the standard topics through the GraphQL Admin API, idempotently', async () => {
    stubShopify();
    const shop = 'webhook-register.myshopify.com';
    const connected = await request(app)
      .post('/api/commerce/shopify/connect')
      .set(authz())
      .send({ storeDomain: shop, accessToken: 'shpat_webhook_register_token' });
    expect(connected.status).toBe(200);

    (config as any).SHOPIFY_WEBHOOK_CALLBACK_URL = WEBHOOK_CALLBACK;
    const created = stubShopifyWebhooks([]);

    const first = await request(app)
      .post('/api/commerce/shopify/webhooks/register')
      .set(authz())
      .send({ storeDomain: shop });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.webhooks.callbackUrl).toBe(WEBHOOK_CALLBACK);
    expect(first.body.webhooks.failed).toEqual([]);
    expect(created.sort()).toEqual(
      [
        'PRODUCTS_CREATE',
        'PRODUCTS_UPDATE',
        'PRODUCTS_DELETE',
        'INVENTORY_LEVELS_UPDATE',
        'ORDERS_CREATE',
        'ORDERS_UPDATED',
        'ORDERS_CANCELLED',
      ].sort()
    );

    // Second run: Shopify already holds every subscription for this URL.
    const createdAgain = stubShopifyWebhooks(created);
    const second = await request(app)
      .post('/api/commerce/shopify/webhooks/register')
      .set(authz())
      .send({ storeDomain: shop });
    expect(second.status).toBe(200);
    expect(second.body.webhooks.registered).toEqual([]);
    expect(second.body.webhooks.existing.length).toBe(7);
    expect(createdAgain).toEqual([]);

    (config as any).SHOPIFY_WEBHOOK_CALLBACK_URL = undefined;
  });

  it('manual token connect still verifies and seals (regression)', async () => {
    stubShopify();
    const res = await request(app)
      .post('/api/commerce/shopify/connect')
      .set(authz())
      .send({ storeDomain: 'manual-regression.myshopify.com', accessToken: 'shpat_manual_regression_token' });
    expect(res.status).toBe(200);
    expect(res.body.integration.storeDomain).toBe('manual-regression.myshopify.com');
    const row = getDatabase()
      .prepare(`SELECT access_token_encrypted FROM integrations WHERE organization_id = ? AND store_domain = ?`)
      .get(orgId, 'manual-regression.myshopify.com') as any;
    expect(row.access_token_encrypted.startsWith('v1:')).toBe(true);
    expect(openSecret(row.access_token_encrypted)).toBe('shpat_manual_regression_token');
  });
});
