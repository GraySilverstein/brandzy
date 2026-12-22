import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { establishPaidAccess } from './helpers/paid-access.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { openSecret } from '../src/lib/secret-box.js';
import { canonicalContextService } from '../src/engine/canonical-context.service.js';
import { providerOAuthStore } from '../src/services/provider-oauth.service.js';

/**
 * Landing-page provider integrations.
 *
 * Every provider advertised in the "Channels & Ecosystem" grid must either work
 * through its real API contract or report exactly what is missing. These tests
 * exercise the HTTP surface, credential handling, sync persistence, webhook
 * verification, tenant isolation and the Business Brain read path.
 *
 * Provider responses are mocked: this proves the integration and its failure
 * handling, not that Meta/Google/WooCommerce/Klaviyo are reachable with live
 * credentials.
 */

const WOO_STORE = 'https://woo.brandzy-test.example';
const WOO_KEY = 'ck_brandzy_test_key';
const WOO_SECRET = 'cs_brandzy_test_secret';
const KLAVIYO_KEY = 'pk_brandzy_test_private_key';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function auth(token: string, organizationId: string) {
  return { Authorization: `Bearer ${token}`, 'X-Organization-Id': organizationId };
}

async function registerOrganization(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Goods`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

/** Minimal WooCommerce store: one product, one order, verified key pair. */
function stubWooCommerce(options: { rejectKey?: boolean } = {}) {
  const expected = `Basic ${Buffer.from(`${WOO_KEY}:${WOO_SECRET}`).toString('base64')}`;
  const calls = { products: 0, orders: 0 };
  vi.stubGlobal('fetch', async (url: unknown, init?: any) => {
    const u = String(url);
    const headers = (init?.headers || {}) as Record<string, string>;
    if (u.includes('/wp-json/wc/v3/')) {
      if (options.rejectKey || headers.authorization !== expected) {
        return jsonResponse({ code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.' }, 401);
      }
      if (u.includes('/system_status')) {
        return jsonResponse({
          settings: { currency: 'USD' },
          environment: { site_url: WOO_STORE },
        });
      }
      if (u.includes('/products')) {
        calls.products += 1;
        return jsonResponse([
          {
            id: 101,
            name: 'Ceramic Pour-Over',
            slug: 'ceramic-pour-over',
            description: '<p>Hand-thrown brewer.</p>',
            price: '42.00',
            currency: 'USD',
            stock_status: 'instock',
            stock_quantity: 18,
            categories: [{ name: 'Brewing' }],
            images: [{ src: 'https://cdn.example.com/pour-over.jpg' }],
            date_modified: '2026-11-01T08:00:00',
          },
        ]);
      }
      if (u.includes('/orders')) {
        calls.orders += 1;
        return jsonResponse([
          {
            id: 9001,
            number: '9001',
            status: 'processing',
            total: '84.00',
            currency: 'USD',
            customer_id: 77,
            date_modified: '2026-11-02T09:30:00',
            line_items: [
              { product_id: 101, name: 'Ceramic Pour-Over', quantity: 2, total: '84.00' },
            ],
          },
        ]);
      }
      return jsonResponse({ message: 'not found' }, 404);
    }
    throw new Error(`Unexpected outbound fetch in WooCommerce test: ${u}`);
  });
  return calls;
}

/** Providers do not need to be reachable; only the adapter contract is under test. */
function stubKlaviyo(options: { rejectKey?: boolean } = {}) {
  vi.stubGlobal('fetch', async (url: unknown, init?: any) => {
    const u = String(url);
    const headers = (init?.headers || {}) as Record<string, string>;
    const presented = headers.authorization || headers.Authorization || '';
    if (u.startsWith('https://a.klaviyo.com/api/')) {
      if (options.rejectKey || presented !== `Klaviyo-API-Key ${KLAVIYO_KEY}`) {
        return jsonResponse({ errors: [{ detail: 'Invalid private API key.' }] }, 401);
      }
      if (u.includes('/accounts')) {
        return jsonResponse({
          data: [
            {
              id: 'klaviyo_account_1',
              attributes: { contact_information: { organization_name: 'Brandzy Test Brand' } },
            },
          ],
        });
      }
      if (u.includes('/campaigns')) {
        return jsonResponse({
          data: [
            { id: 'camp_1', attributes: { name: 'Autumn restock', status: 'Sent', send_time: '2026-10-20T10:00:00Z' } },
            { id: 'camp_2', attributes: { name: 'Winter preview', status: 'Draft' } },
          ],
          links: {},
        });
      }
      if (u.includes('/lists')) {
        return jsonResponse({
          data: [{ id: 'list_1', attributes: { name: 'Newsletter', profile_count: 1250 } }],
          links: {},
        });
      }
      if (u.includes('/metrics')) {
        // No "Placed Order" metric: performance must be reported unavailable,
        // never as zero conversion value.
        return jsonResponse({ data: [{ id: 'metric_1', attributes: { name: 'Opened Email' } }] });
      }
      return jsonResponse({ errors: [{ detail: 'not found' }] }, 404);
    }
    throw new Error(`Unexpected outbound fetch in Klaviyo test: ${u}`);
  });
}

let app: any;

describe('Landing-page provider integrations', () => {
  let orgA: { token: string; organizationId: string; userId: string };
  let orgB: { token: string; organizationId: string; userId: string };

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await registerOrganization('Sable Studio');
    orgB = await registerOrganization('Rival Roasters');
    await establishPaidAccess(app, orgA.token, orgA.organizationId, ['commerce_integration']);
    await establishPaidAccess(app, orgB.token, orgB.organizationId, ['commerce_integration']);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('advertised provider registry', () => {
    it('lists every landing-page platform with an honest readiness state', async () => {
      const res = await request(app).get('/api/sources').set(auth(orgA.token, orgA.organizationId));
      expect(res.status).toBe(200);
      const byId = new Map<string, any>(res.body.connectors.map((c: any) => [c.connectorId, c]));
      for (const id of ['shopify', 'instagram', 'meta_ads', 'klaviyo', 'google_ads', 'tiktok', 'woocommerce']) {
        expect(byId.has(id), `missing advertised connector ${id}`).toBe(true);
      }
      expect(byId.get('meta_ads').readiness).toBe('requires_credentials');
      expect(byId.get('google_ads').readiness).toBe('requires_credentials');
      expect(byId.get('woocommerce').readiness).toBe('implemented');
      expect(byId.get('klaviyo').readiness).toBe('implemented');
      // TikTok is advertised but cannot be connected before app review; it must
      // not claim otherwise.
      expect(byId.get('tiktok').readiness).toBe('requires_app_review');
      expect(byId.get('tiktok').health).toBe('unavailable');
    });
  });

  describe('OAuth safety for Meta Ads and Google Ads', () => {
    it('reports the exact missing configuration instead of faking an authorization URL', async () => {
      const res = await request(app)
        .get('/api/sources/meta_ads/oauth/start')
        .set(auth(orgA.token, orgA.organizationId));
      // Either the operator configured Meta (a real URL is returned) or the
      // route fails closed with the requirements. Never a fabricated success.
      if (res.status === 412) {
        expect(res.body.code).toBe('OAUTH_NOT_CONFIGURED');
        expect(res.body.requirements.length).toBeGreaterThan(0);
      } else {
        expect(res.status).toBe(200);
        expect(new URL(res.body.authorizeUrl).host).toBe('www.facebook.com');
        expect(res.body.authorizeUrl).not.toMatch(/client_secret|access_token/i);
      }
    });

    it('keeps Google Ads authorization read-only and configuration-gated', async () => {
      const res = await request(app)
        .get('/api/sources/google_ads/oauth/start')
        .set(auth(orgA.token, orgA.organizationId));
      if (res.status === 412) {
        expect(res.body.code).toBe('OAUTH_NOT_CONFIGURED');
        expect(res.body.requirements.join(' ')).toMatch(/GOOGLE_ADS_/);
      } else {
        expect(res.status).toBe(200);
        const url = new URL(res.body.authorizeUrl);
        expect(url.host).toBe('accounts.google.com');
        expect(url.searchParams.get('scope')).toContain('/auth/adwords');
        expect(url.searchParams.get('access_type')).toBe('offline');
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      }
    });

    it('consumes OAuth state exactly once and binds tickets to the issuing tenant', () => {
      const state = providerOAuthStore.issueState({
        provider: 'meta_ads',
        organizationId: orgA.organizationId,
        userId: orgA.userId,
      });
      const claimed = providerOAuthStore.consumeState({ provider: 'meta_ads', state });
      expect(claimed.organizationId).toBe(orgA.organizationId);

      expect(() => providerOAuthStore.consumeState({ provider: 'meta_ads', state })).toThrowError(
        expect.objectContaining({ code: 'STATE_REUSED' })
      );

      expect(() =>
        providerOAuthStore.consumeState({ provider: 'meta_ads', state: 'not-a-real-state' })
      ).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }));

      const ticket = providerOAuthStore.createSession({
        provider: 'meta_ads',
        organizationId: orgA.organizationId,
        userId: orgA.userId,
        payload: { accessToken: 'mock-access-token' },
        accounts: [{ id: 'act_123', name: 'Sable Ads' }],
      });

      // A ticket copied to another tenant is unusable.
      expect(() =>
        providerOAuthStore.consumeSession({
          ticket,
          provider: 'meta_ads',
          organizationId: orgB.organizationId,
        })
      ).toThrowError(expect.objectContaining({ code: 'INVALID_TICKET' }));

      const claimedTicket = providerOAuthStore.consumeSession({
        ticket,
        provider: 'meta_ads',
        organizationId: orgA.organizationId,
      });
      expect(claimedTicket.payload.accessToken).toBe('mock-access-token');
      expect(claimedTicket.accounts[0].id).toBe('act_123');

      expect(() =>
        providerOAuthStore.consumeSession({
          ticket,
          provider: 'meta_ads',
          organizationId: orgA.organizationId,
        })
      ).toThrowError(expect.objectContaining({ code: 'TICKET_REUSED' }));
    });

    it('expires a state row rather than accepting it forever', () => {
      const state = providerOAuthStore.issueState({
        provider: 'google_ads',
        organizationId: orgA.organizationId,
        userId: orgA.userId,
      });
      getDatabase()
        .prepare(`UPDATE connector_oauth_states SET expires_at = datetime('now', '-1 minute') WHERE state = ?`)
        .run(state);
      expect(() => providerOAuthStore.consumeState({ provider: 'google_ads', state })).toThrowError(
        expect.objectContaining({ code: 'STATE_EXPIRED' })
      );
    });

    it('never accepts a real provider token from the browser for OAuth connectors', async () => {
      const res = await request(app)
        .post('/api/sources/meta_ads/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ accessToken: 'not-a-ticket-and-too-short' });
      expect([400, 401, 412]).toContain(res.status);
    });
  });

  describe('WooCommerce', () => {
    it('refuses an invalid store URL without contacting it', async () => {
      const res = await request(app)
        .post('/api/sources/woocommerce/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          apiKey: WOO_KEY,
          extras: { storeUrl: 'http://woo.example.com', consumerSecret: WOO_SECRET },
        });
      expect(res.status).toBe(412);
      expect(res.body.error).toMatch(/HTTPS/i);
    });

    it('rejects a key pair the store does not accept', async () => {
      stubWooCommerce({ rejectKey: true });
      const res = await request(app)
        .post('/api/sources/woocommerce/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          apiKey: WOO_KEY,
          extras: { storeUrl: WOO_STORE, consumerSecret: WOO_SECRET },
        });
      expect(res.status).toBe(401);
      const row = getDatabase()
        .prepare(`SELECT COUNT(*) AS cnt FROM connector_accounts WHERE organization_id = ? AND connector_id = 'woocommerce'`)
        .get(orgA.organizationId) as { cnt: number };
      expect(row.cnt).toBe(0);
    });

    it('stores the verified key pair sealed and never returns it', async () => {
      stubWooCommerce();
      const res = await request(app)
        .post('/api/sources/woocommerce/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({
          apiKey: WOO_KEY,
          extras: { storeUrl: WOO_STORE, consumerSecret: WOO_SECRET },
        });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(JSON.stringify(res.body)).not.toContain(WOO_SECRET);
      expect(JSON.stringify(res.body)).not.toContain(WOO_KEY);

      const row = getDatabase()
        .prepare(
          `SELECT credentials_encrypted, verification, external_account_id
           FROM connector_accounts WHERE organization_id = ? AND connector_id = 'woocommerce'`
        )
        .get(orgA.organizationId) as { credentials_encrypted: string; verification: string; external_account_id: string };
      expect(row.verification).toBe('verified');
      expect(row.external_account_id).toBe(WOO_STORE);
      // With an encryption key configured the value is ciphertext; without one
      // (development/test) it is explicitly marked as plaintext and never
      // mistaken for ciphertext. Either way the stored value round-trips and
      // the API response above did not disclose it.
      if (!row.credentials_encrypted.startsWith('plain:')) {
        expect(row.credentials_encrypted.startsWith('v1:')).toBe(true);
        expect(row.credentials_encrypted).not.toContain(WOO_SECRET);
      }
      expect(openSecret(row.credentials_encrypted)).toBe(`${WOO_KEY}:${WOO_SECRET}`);
    });

    it('syncs catalogue and orders once, then de-duplicates on repeat sync', async () => {
      const calls = stubWooCommerce();
      const first = await request(app)
        .post('/api/sources/woocommerce/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ mode: 'manual' });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.status).toBe('succeeded');
      expect(calls.products).toBeGreaterThan(0);
      expect(calls.orders).toBeGreaterThan(0);

      const db = getDatabase();
      const products = db
        .prepare(`SELECT COUNT(*) AS cnt FROM provider_products WHERE organization_id = ? AND provider = 'woocommerce'`)
        .get(orgA.organizationId) as { cnt: number };
      const orders = db
        .prepare(`SELECT COUNT(*) AS cnt FROM provider_orders WHERE organization_id = ? AND provider = 'woocommerce'`)
        .get(orgA.organizationId) as { cnt: number };
      expect(products.cnt).toBe(1);
      expect(orders.cnt).toBe(1);

      const second = await request(app)
        .post('/api/sources/woocommerce/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ mode: 'incremental' });
      expect(second.status).toBe(200);

      const productsAfter = db
        .prepare(`SELECT COUNT(*) AS cnt FROM provider_products WHERE organization_id = ? AND provider = 'woocommerce'`)
        .get(orgA.organizationId) as { cnt: number };
      const ordersAfter = db
        .prepare(`SELECT COUNT(*) AS cnt FROM provider_orders WHERE organization_id = ? AND provider = 'woocommerce'`)
        .get(orgA.organizationId) as { cnt: number };
      expect(productsAfter.cnt).toBe(1);
      expect(ordersAfter.cnt).toBe(1);

      // Customer PII is never mirrored.
      const stored = db
        .prepare(`SELECT * FROM provider_orders WHERE organization_id = ? AND provider = 'woocommerce'`)
        .get(orgA.organizationId) as Record<string, unknown>;
      expect(JSON.stringify(stored)).not.toMatch(/@|billing|shipping|phone|address/i);
      // The customer reference is a one-way hash, not the provider customer id.
      expect(String(stored.customer_ref || '')).not.toBe('77');
      expect(String(stored.customer_ref || '')).toHaveLength(40);
    });

    it('feeds measured WooCommerce data into the Business Brain context with provenance', async () => {
      const context = canonicalContextService.getContext(orgA.organizationId);
      const metricSources = (context.metrics || []).map((m: any) => m.source);
      expect(metricSources).toContain('woocommerce');
      const revenue = (context.metrics || []).find((m: any) => m.source === 'woocommerce' && m.metric === 'revenue');
      expect(revenue, 'revenue metric missing').toBeTruthy();
      expect(revenue.value).toBe(84);
      expect(revenue.unit).toBe('store_currency');

      const source = (context.sources || []).find((s: any) => s.connectorId === 'woocommerce');
      expect(source.status).toBe('connected');
      expect(source.lastSyncAt).toBeTruthy();
      expect(source.metricsAvailable).toBeGreaterThan(0);
      const product = context.productsSummary.find((p) => p.title === 'Ceramic Pour-Over');
      expect(product, 'WooCommerce product missing from the context').toBeTruthy();
      expect(product!.unitsSold).toBe(2);
      expect(product!.revenue).toBe(84);
    });

    it('keeps one tenant’s WooCommerce connection invisible to another tenant', async () => {
      const res = await request(app).get('/api/sources').set(auth(orgB.token, orgB.organizationId));
      const view = res.body.connectors.find((c: any) => c.connectorId === 'woocommerce');
      expect(view.accounts).toEqual([]);
      expect(view.health).toBe('not_connected');

      const sync = await request(app)
        .post('/api/sources/woocommerce/sync')
        .set(auth(orgB.token, orgB.organizationId))
        .send({ mode: 'manual' });
      expect(sync.status).toBe(412);
      const count = getDatabase()
        .prepare(`SELECT COUNT(*) AS cnt FROM provider_products WHERE organization_id = ?`)
        .get(orgB.organizationId) as { cnt: number };
      expect(count.cnt).toBe(0);
    });

    it('verifies webhook signatures, applies once, and rejects forged deliveries', async () => {
      const previousSecret = config.WOOCOMMERCE_WEBHOOK_SECRET;
      (config as any).WOOCOMMERCE_WEBHOOK_SECRET = 'whsec_brandzy_test';
      try {
        const account = getDatabase()
          .prepare(`SELECT id FROM connector_accounts WHERE organization_id = ? AND connector_id = 'woocommerce'`)
          .get(orgA.organizationId) as { id: string };
        const raw = JSON.stringify({
          id: 9002,
          number: '9002',
          status: 'completed',
          total: '42.00',
          currency: 'USD',
          date_modified: '2026-11-03T09:30:00',
          line_items: [{ product_id: 101, quantity: 1, total: '42.00' }],
        });
        const signature = crypto
          .createHmac('sha256', 'whsec_brandzy_test')
          .update(Buffer.from(raw, 'utf8'))
          .digest('base64');
        const headers = {
          'Content-Type': 'application/json',
          'X-WC-Webhook-Topic': 'order.created',
          'X-WC-Webhook-Delivery-ID': 'delivery_brandzy_1',
          'X-WC-Webhook-Signature': signature,
        };

        const forged = await request(app)
          .post(`/api/webhooks/woocommerce?accountId=${account.id}`)
          .set({ ...headers, 'X-WC-Webhook-Signature': 'forged' })
          .send(raw);
        expect(forged.status).toBe(401);

        const accepted = await request(app)
          .post(`/api/webhooks/woocommerce?accountId=${account.id}`)
          .set(headers)
          .send(raw);
        expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
        expect(accepted.body.status).toBe('accepted');

        const duplicate = await request(app)
          .post(`/api/webhooks/woocommerce?accountId=${account.id}`)
          .set(headers)
          .send(raw);
        expect(duplicate.status).toBe(200);
        expect(duplicate.body.status).toBe('duplicate_ignored');

        const order = getDatabase()
          .prepare(`SELECT COUNT(*) AS cnt FROM provider_orders WHERE organization_id = ? AND external_id = '9002'`)
          .get(orgA.organizationId) as { cnt: number };
        expect(order.cnt).toBe(1);
      } finally {
        (config as any).WOOCOMMERCE_WEBHOOK_SECRET = previousSecret;
      }
    });

    it('revokes the local credential on disconnect and refuses further syncs', async () => {
      const account = getDatabase()
        .prepare(`SELECT id FROM connector_accounts WHERE organization_id = ? AND connector_id = 'woocommerce'`)
        .get(orgA.organizationId) as { id: string };
      const res = await request(app)
        .post('/api/sources/woocommerce/disconnect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ accountId: account.id });
      expect(res.status).toBe(200);
      expect(res.body.disconnected).toBe(true);

      const row = getDatabase()
        .prepare(`SELECT status, credentials_encrypted FROM connector_accounts WHERE id = ?`)
        .get(account.id) as { status: string; credentials_encrypted: string | null };
      expect(row.status).toBe('disconnected');
      expect(row.credentials_encrypted).toBeNull();

      const sync = await request(app)
        .post('/api/sources/woocommerce/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ mode: 'manual' });
      expect(sync.status).toBe(412);
    });
  });

  describe('Klaviyo', () => {
    it('rejects an invalid private key without storing it', async () => {
      stubKlaviyo({ rejectKey: true });
      const res = await request(app)
        .post('/api/sources/klaviyo/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ apiKey: KLAVIYO_KEY });
      expect(res.status).toBe(401);
    });

    it('connects with a verified key and reports missing performance honestly', async () => {
      stubKlaviyo();
      const connect = await request(app)
        .post('/api/sources/klaviyo/connect')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ apiKey: KLAVIYO_KEY });
      expect(connect.status, JSON.stringify(connect.body)).toBe(201);
      expect(JSON.stringify(connect.body)).not.toContain(KLAVIYO_KEY);

      const sync = await request(app)
        .post('/api/sources/klaviyo/sync')
        .set(auth(orgA.token, orgA.organizationId))
        .send({ mode: 'manual' });
      expect(sync.status).toBe(200);
      // No conversion metric was returned, so performance is skipped.
      expect(sync.body.status).toBe('partial');
      const performance = sync.body.resources.find((r: any) => r.resource === 'performance');
      expect(performance.status).toBe('skipped');
      expect(performance.detail).toMatch(/unavailable rather than zero/i);

      const metric = getDatabase()
        .prepare(
          `SELECT value FROM metric_observations
           WHERE organization_id = ? AND connector_id = 'klaviyo' AND metric = 'email_campaigns_total'`
        )
        .get(orgA.organizationId) as { value: number } | undefined;
      expect(metric?.value).toBe(2);
    });

    it('never persists profile-level data', async () => {
      const db = getDatabase();
      const tables = db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name)).not.toContain('klaviyo_profiles');
      const observations = db
        .prepare(`SELECT observation_text FROM evidence_records WHERE organization_id = ? AND source = 'klaviyo'`)
        .all(orgA.organizationId) as Array<{ observation_text: string }>;
      expect(observations.length).toBeGreaterThan(0);
      for (const row of observations) {
        expect(row.observation_text).not.toMatch(/@|email|phone/i);
      }
    });
  });
});
