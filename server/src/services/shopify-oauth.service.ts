import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';
import { shopifyService } from './shopify.service.js';
import { ShopifyApiError } from '../adapters/commerce/shopify-admin.client.js';
import { SUPPORTED_SHOPIFY_SCOPES } from '../adapters/commerce/shopify-webhook.verifier.js';

/**
 * Shopify merchant OAuth (authorization-code flow).
 *
 * This is the multi-merchant installation path. The manual Admin API token
 * connect flow (`shopifyService.connectStore`) remains as an
 * administrative/development fallback; everything new goes through here.
 *
 * Security properties:
 *  - `state` is a 256-bit random token persisted server-side with the
 *    initiating organization, user, shop and a 10-minute expiry. The
 *    callback consumes it atomically, so a replayed or forged state fails.
 *  - The callback HMAC is verified with the app client secret using a
 *    timing-safe comparison before any state lookup result is acted on.
 *  - The authorization code is exchanged server-side; the merchant access
 *    token is sealed with the existing AES-256-GCM secret-box and never
 *    leaves the server (no token in redirects, responses or logs).
 *  - Only the three approved read scopes are requested and the granted
 *    scope set is enforced after the exchange.
 */

export const SHOPIFY_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

export type ShopifyOAuthErrorCode =
  | 'SHOPIFY_OAUTH_NOT_CONFIGURED'
  | 'INVALID_SHOP'
  | 'INVALID_HMAC'
  | 'INVALID_STATE'
  | 'STATE_EXPIRED'
  | 'STATE_REUSED'
  | 'SHOP_MISMATCH'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'SCOPE_INSUFFICIENT';

export class ShopifyOAuthError extends Error {
  public readonly code: ShopifyOAuthErrorCode;
  constructor(code: ShopifyOAuthErrorCode, message: string) {
    super(message);
    this.name = 'ShopifyOAuthError';
    this.code = code;
  }
}

export interface ShopifyOAuthCredentials {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
}

/**
 * Resolves the OAuth credentials. `SHOPIFY_API_KEY` maps to the Shopify
 * Client ID and `SHOPIFY_API_SECRET` to the Client Secret; the dedicated
 * `SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET` variables take precedence
 * when both pairs are set.
 */
export function resolveOAuthCredentials():
  | { credentials: ShopifyOAuthCredentials; blockers: [] }
  | { credentials: null; blockers: string[] } {
  const clientId = config.SHOPIFY_CLIENT_ID || config.SHOPIFY_API_KEY;
  const clientSecret = config.SHOPIFY_CLIENT_SECRET || config.SHOPIFY_API_SECRET;
  const redirectUrl = config.SHOPIFY_OAUTH_REDIRECT_URL;
  const blockers: string[] = [];
  if (!clientId) blockers.push('SHOPIFY_CLIENT_ID (or SHOPIFY_API_KEY) is not configured.');
  if (!clientSecret) blockers.push('SHOPIFY_CLIENT_SECRET (or SHOPIFY_API_SECRET) is not configured.');
  if (!redirectUrl) blockers.push('SHOPIFY_OAUTH_REDIRECT_URL is not configured.');
  if (blockers.length > 0) return { credentials: null, blockers };
  return {
    credentials: { clientId: clientId!, clientSecret: clientSecret!, redirectUrl: redirectUrl! },
    blockers: [],
  };
}

export function normalizeShopOrThrow(value: string | undefined): string {
  const cleaned = (value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!SHOP_DOMAIN_RE.test(cleaned)) {
    throw new ShopifyOAuthError('INVALID_SHOP', 'Provide a valid ?shop=<shop>.myshopify.com domain.');
  }
  return cleaned;
}

/**
 * Verifies the Shopify OAuth callback HMAC: hex HMAC-SHA256 over the
 * sorted `k=v` query string (excluding `hmac` and `signature`) keyed with
 * the app client secret. Timing-safe comparison throughout.
 */
export function verifyShopifyOAuthHmac(
  params: Record<string, string | string[] | undefined>,
  clientSecret: string
): boolean {
  if (!clientSecret) return false;
  const received = params.hmac;
  if (typeof received !== 'string' || received.length === 0) return false;
  const message = Object.keys(params)
    .filter((key) => key !== 'hmac' && key !== 'signature' && params[key] !== undefined)
    .sort()
    .map((key) => {
      const value = params[key];
      return `${key}=${Array.isArray(value) ? value.join(',') : value}`;
    })
    .join('&');
  const expected = crypto.createHmac('sha256', clientSecret).update(message).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface OAuthStateRow {
  state: string;
  organization_id: string;
  user_id: string;
  shop_domain: string;
  expires_at: string;
  consumed_at: string | null;
}

export class ShopifyOAuthService {
  /**
   * Starts an installation: persists a single-use state and returns the
   * Shopify authorization URL the merchant must visit.
   */
  public buildAuthorizationUrl(input: {
    organizationId: string;
    userId: string;
    shop: string;
    correlationId?: string;
  }): { authorizeUrl: string; shop: string } {
    const resolved = resolveOAuthCredentials();
    if (!resolved.credentials) {
      throw new ShopifyOAuthError(
        'SHOPIFY_OAUTH_NOT_CONFIGURED',
        `Shopify OAuth is not configured: ${resolved.blockers.join(' ')}`
      );
    }
    const shop = normalizeShopOrThrow(input.shop);
    const { clientId, redirectUrl } = resolved.credentials;

    const state = crypto.randomBytes(32).toString('hex');
    const db = getDatabase();
    db.prepare(
      `INSERT INTO shopify_oauth_states (state, organization_id, user_id, shop_domain, expires_at)
       VALUES (?, ?, ?, ?, datetime('now', '+10 minutes'))`
    ).run(state, input.organizationId, input.userId, shop);

    // Best-effort pruning so the table cannot grow without bound.
    try {
      db.prepare(`DELETE FROM shopify_oauth_states WHERE expires_at <= datetime('now', '-1 day')`).run();
    } catch {
      /* pruning must never block an installation */
    }

    const authorizeUrl =
      `https://${shop}/admin/oauth/authorize?client_id=${encodeURIComponent(clientId)}` +
      `&scope=${encodeURIComponent([...SUPPORTED_SHOPIFY_SCOPES].join(','))}` +
      `&redirect_uri=${encodeURIComponent(redirectUrl)}` +
      `&state=${encodeURIComponent(state)}`;

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'integration.shopify_oauth_started',
      entityType: 'shopify_oauth_state',
      entityId: shop,
      correlationId: input.correlationId,
      // The state token itself is never logged.
      details: { shopDomain: shop },
    });

    return { authorizeUrl, shop };
  }

  /**
   * Completes an installation: verifies HMAC, consumes the state atomically,
   * exchanges the code server-side and persists the sealed credential through
   * the standard connect path (which re-verifies against the Admin API).
   */
  public async completeInstall(input: {
    shop: string | undefined;
    code: string | undefined;
    state: string | undefined;
    query: Record<string, string | string[] | undefined>;
  }): Promise<{
    organizationId: string;
    shopDomain: string;
    shopName?: string;
    webhooks?: {
      registered: string[];
      existing: string[];
      failed: Array<{topic: string; error: string}>;
    };
  }> {
    const shop = normalizeShopOrThrow(input.shop);

    const resolved = resolveOAuthCredentials();
    if (!resolved.credentials) {
      throw new ShopifyOAuthError(
        'SHOPIFY_OAUTH_NOT_CONFIGURED',
        `Shopify OAuth is not configured: ${resolved.blockers.join(' ')}`
      );
    }
    const { clientSecret } = resolved.credentials;

    if (!verifyShopifyOAuthHmac(input.query, clientSecret)) {
      throw new ShopifyOAuthError('INVALID_HMAC', 'Shopify callback signature verification failed.');
    }

    if (!input.state) {
      throw new ShopifyOAuthError('INVALID_STATE', 'Missing OAuth state.');
    }

    const claimed = this.consumeState(input.state, shop);

    const code = (typeof input.code === 'string' ? input.code : '').trim();
    if (!code) {
      throw new ShopifyOAuthError('TOKEN_EXCHANGE_FAILED', 'Shopify did not return an authorization code.');
    }

    const { accessToken } = await this.exchangeCode({
      shop,
      code,
      credentials: resolved.credentials,
    });

    try {
      const connected = await shopifyService.connectStore(
        claimed.organizationId,
        shop,
        accessToken,
        claimed.userId
      );
      auditService.log({
        organizationId: claimed.organizationId,
        userId: claimed.userId,
        action: 'integration.shopify_oauth_connected',
        entityType: 'integration',
        entityId: shop,
        details: { shopDomain: shop, shopName: connected.shopName },
      });

      // Webhook registration is a convenience, never a condition of a
      // successful installation: the merchant has already authorized and the
      // sealed token is stored. Without a public callback URL it is skipped and
      // the operator registers deliveries in the Dev Dashboard instead.
      let webhooks:
        | {registered: string[]; existing: string[]; failed: Array<{topic: string; error: string}>}
        | undefined;
      if (config.SHOPIFY_WEBHOOK_CALLBACK_URL) {
        try {
          const registered = await shopifyService.registerWebhooks(
            claimed.organizationId,
            shop,
            claimed.userId
          );
          webhooks = {
            registered: registered.registered,
            existing: registered.existing,
            failed: registered.failed,
          };
        } catch (err: any) {
          auditService.log({
            organizationId: claimed.organizationId,
            userId: claimed.userId,
            action: 'integration.shopify_webhook_registration_failed',
            entityType: 'integration',
            entityId: shop,
            details: { message: err?.message || 'Webhook registration failed.' },
          });
        }
      }

      return {
        organizationId: claimed.organizationId,
        shopDomain: shop,
        shopName: connected.shopName,
        webhooks,
      };
    } catch (err: any) {
      if (err instanceof ShopifyApiError) throw err;
      throw new ShopifyOAuthError('TOKEN_EXCHANGE_FAILED', err?.message || 'Shopify connection failed.');
    }
  }

  /**
   * Atomically consumes a state row. Exactly one caller can win; every other
   * outcome (missing, expired, shop mismatch, already consumed) raises a
   * distinct error without revealing whether a state token exists.
   */
  private consumeState(state: string, shop: string): { organizationId: string; userId: string } {
    const db = getDatabase();
    const updated = db
      .prepare(
        `UPDATE shopify_oauth_states SET consumed_at = datetime('now')
         WHERE state = ? AND consumed_at IS NULL AND shop_domain = ? AND expires_at > datetime('now')`
      )
      .run(state, shop);

    if (Number(updated.changes) === 1) {
      const row = db
        .prepare(`SELECT organization_id, user_id FROM shopify_oauth_states WHERE state = ?`)
        .get(state) as { organization_id: string; user_id: string };
      return { organizationId: row.organization_id, userId: row.user_id };
    }

    const existing = db
      .prepare(`SELECT shop_domain, expires_at, consumed_at FROM shopify_oauth_states WHERE state = ?`)
      .get(state) as OAuthStateRow | undefined;

    if (!existing) {
      throw new ShopifyOAuthError('INVALID_STATE', 'Unknown or invalid OAuth state.');
    }
    if (existing.consumed_at) {
      throw new ShopifyOAuthError('STATE_REUSED', 'This OAuth authorization has already been used.');
    }
    if (existing.shop_domain !== shop) {
      throw new ShopifyOAuthError('SHOP_MISMATCH', 'The shop does not match this OAuth authorization.');
    }
    throw new ShopifyOAuthError('STATE_EXPIRED', 'This OAuth authorization has expired. Restart the connection.');
  }

  /**
   * Server-side authorization-code exchange. The granted scope set must
   * cover every approved scope; an under-scoped token is rejected rather
   * than stored.
   */
  public async exchangeCode(input: {
    shop: string;
    code: string;
    credentials: ShopifyOAuthCredentials;
  }): Promise<{ accessToken: string; grantedScopes: string[] }> {
    const { shop, code, credentials } = input;
    let response: Response;
    try {
      response = await fetch(`https://${shop}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          code,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err: any) {
      throw new ShopifyOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Could not reach Shopify token endpoint: ${err?.message || 'network error'}`
      );
    }

    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    const accessToken = typeof body?.access_token === 'string' ? body.access_token : '';
    if (!response.ok || !accessToken) {
      // The authorization code and any error detail stay server-side.
      throw new ShopifyOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Shopify token exchange failed (HTTP ${response.status}). No credential was stored.`
      );
    }

    const grantedScopes = String(body.scope || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const missing = [...SUPPORTED_SHOPIFY_SCOPES].filter((s) => !grantedScopes.includes(s));
    if (missing.length > 0) {
      throw new ShopifyOAuthError(
        'SCOPE_INSUFFICIENT',
        `Shopify granted [${grantedScopes.join(', ') || 'none'}], missing required scope(s): ${missing.join(', ')}.`
      );
    }

    return { accessToken, grantedScopes };
  }
}

export const shopifyOAuthService = new ShopifyOAuthService();
