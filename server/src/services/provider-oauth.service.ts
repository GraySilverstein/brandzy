import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import { sealSecret, openSecret } from '../lib/secret-box.js';
import { auditService } from './audit.service.js';

/**
 * Provider OAuth for the landing-page integrations (Meta Ads, Google Ads).
 *
 * The browser never receives a provider token. A callback stores the sealed
 * credential payload in a single-use hand-off session and returns only a
 * random ticket; the SPA redeems that ticket in the authenticated connect
 * request. State is single-use and expires in ten minutes, so a replayed or
 * forged callback cannot attach an account to another tenant.
 */

export type OAuthProviderId = 'meta_ads' | 'google_ads';

export type ProviderOAuthErrorCode =
  | 'OAUTH_NOT_CONFIGURED'
  | 'INVALID_STATE'
  | 'STATE_EXPIRED'
  | 'STATE_REUSED'
  | 'PROVIDER_REJECTED'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'NO_ACCOUNTS'
  | 'INVALID_TICKET'
  | 'TICKET_EXPIRED'
  | 'TICKET_REUSED'
  | 'TICKET_PROVIDER_MISMATCH';

export class ProviderOAuthError extends Error {
  public readonly code: ProviderOAuthErrorCode;
  public readonly requirements: string[];
  constructor(code: ProviderOAuthErrorCode, message: string, requirements: string[] = []) {
    super(message);
    this.name = 'ProviderOAuthError';
    this.code = code;
    this.requirements = requirements;
  }
}

const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 15 * 60 * 1000;

export interface OAuthAccountChoice {
  id: string;
  name: string;
  currency?: string;
  status?: string;
  timezone?: string;
  detail?: string;
}

export interface OAuthTokenPayload {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: string;
}

export class ProviderOAuthStore {
  public issueState(input: {
    provider: OAuthProviderId;
    organizationId: string;
    userId: string;
    codeVerifier?: string;
  }): string {
    const db = getDatabase();
    const state = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO connector_oauth_states (state, provider, organization_id, user_id, code_verifier, expires_at)
       VALUES (?, ?, ?, ?, ?, datetime('now', '+10 minutes'))`
    ).run(
      state,
      input.provider,
      input.organizationId,
      input.userId,
      input.codeVerifier || null
    );

    try {
      db.prepare(`DELETE FROM connector_oauth_states WHERE expires_at <= datetime('now', '-1 day')`).run();
      db.prepare(`DELETE FROM connector_oauth_sessions WHERE expires_at <= datetime('now', '-1 day')`).run();
    } catch {
      /* pruning must never block an authorization attempt */
    }
    return state;
  }

  /**
   * Atomically consumes a state row. Exactly one callback can win; an expired,
   * replayed or unknown state raises a distinct error without revealing
   * whether the token exists.
   */
  public consumeState(input: {
    provider: OAuthProviderId;
    state: string;
  }): { organizationId: string; userId: string; codeVerifier?: string } {
    const db = getDatabase();
    const updated = db
      .prepare(
        `UPDATE connector_oauth_states SET consumed_at = datetime('now')
         WHERE state = ? AND provider = ? AND consumed_at IS NULL AND expires_at > datetime('now')`
      )
      .run(input.state, input.provider);

    if (Number(updated.changes) === 1) {
      const row = db
        .prepare(
          `SELECT organization_id, user_id, code_verifier FROM connector_oauth_states
           WHERE state = ? AND provider = ?`
        )
        .get(input.state, input.provider) as
        | { organization_id: string; user_id: string; code_verifier: string | null }
        | undefined;
      return {
        organizationId: row!.organization_id,
        userId: row!.user_id,
        codeVerifier: row!.code_verifier || undefined,
      };
    }

    const existing = db
      .prepare(`SELECT expires_at, consumed_at FROM connector_oauth_states WHERE state = ? AND provider = ?`)
      .get(input.state, input.provider) as
      | { expires_at: string; consumed_at: string | null }
      | undefined;

    if (!existing) {
      throw new ProviderOAuthError('INVALID_STATE', 'Unknown or invalid OAuth state.');
    }
    if (existing.consumed_at) {
      throw new ProviderOAuthError('STATE_REUSED', 'This authorization has already been used.');
    }
    throw new ProviderOAuthError('STATE_EXPIRED', 'This authorization has expired. Start the connection again.');
  }

  public createSession(input: {
    provider: OAuthProviderId;
    organizationId: string;
    userId: string;
    payload: OAuthTokenPayload;
    accounts: OAuthAccountChoice[];
  }): string {
    const db = getDatabase();
    const ticket = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO connector_oauth_sessions (
         id, provider, organization_id, user_id, payload_encrypted, accounts_json, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+15 minutes'))`
    ).run(
      ticket,
      input.provider,
      input.organizationId,
      input.userId,
      sealSecret(JSON.stringify(input.payload)),
      JSON.stringify(input.accounts)
    );
    return ticket;
  }

  /**
   * Redeems a ticket for exactly one authenticated connection. The ticket is
   * bound to the organization that started the flow, so a ticket copied to
   * another tenant fails rather than attaching a foreign ad account.
   */
  public consumeSession(input: {
    ticket: string;
    provider: OAuthProviderId;
    organizationId: string;
  }): { userId: string; payload: OAuthTokenPayload; accounts: OAuthAccountChoice[] } {
    const db = getDatabase();
    const updated = db
      .prepare(
        `UPDATE connector_oauth_sessions SET consumed_at = datetime('now')
         WHERE id = ? AND provider = ? AND organization_id = ?
           AND consumed_at IS NULL AND expires_at > datetime('now')`
      )
      .run(input.ticket, input.provider, input.organizationId);

    if (Number(updated.changes) !== 1) {
      const existing = db
        .prepare(
          `SELECT provider, organization_id, expires_at, consumed_at
           FROM connector_oauth_sessions WHERE id = ?`
        )
        .get(input.ticket) as
        | { provider: string; organization_id: string; expires_at: string; consumed_at: string | null }
        | undefined;
      if (!existing || existing.organization_id !== input.organizationId) {
        throw new ProviderOAuthError('INVALID_TICKET', 'Unknown or invalid connection ticket.');
      }
      if (existing.provider !== input.provider) {
        throw new ProviderOAuthError('TICKET_PROVIDER_MISMATCH', 'This ticket belongs to a different provider.');
      }
      if (existing.consumed_at) {
        throw new ProviderOAuthError('TICKET_REUSED', 'This connection ticket has already been used.');
      }
      throw new ProviderOAuthError('TICKET_EXPIRED', 'This connection ticket has expired. Start again.');
    }

    const row = db
      .prepare(`SELECT user_id, payload_encrypted, accounts_json FROM connector_oauth_sessions WHERE id = ?`)
      .get(input.ticket) as { user_id: string; payload_encrypted: string; accounts_json: string };

    const plaintext = openSecret(row.payload_encrypted);
    if (!plaintext) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        'The stored authorization could not be opened. Start the connection again.'
      );
    }
    return {
      userId: row.user_id,
      payload: JSON.parse(plaintext) as OAuthTokenPayload,
      accounts: JSON.parse(row.accounts_json) as OAuthAccountChoice[],
    };
  }
}

export const providerOAuthStore = new ProviderOAuthStore();

// ---------------------------------------------------------------------------
// Meta Ads
// ---------------------------------------------------------------------------

export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUrl: string;
  graphVersion: string;
  appOrigin: string;
}

export function resolveMetaOAuthConfig():
  | { config: MetaOAuthConfig; blockers: [] }
  | { config: null; blockers: string[] } {
  const blockers: string[] = [];
  if (!config.META_APP_ID) blockers.push('META_APP_ID is not configured.');
  if (!config.META_APP_SECRET) blockers.push('META_APP_SECRET is not configured.');
  if (!config.META_OAUTH_REDIRECT_URL) blockers.push('META_OAUTH_REDIRECT_URL is not configured.');
  if (blockers.length > 0) return { config: null, blockers };
  return {
    config: {
      appId: config.META_APP_ID!,
      appSecret: config.META_APP_SECRET!,
      redirectUrl: config.META_OAUTH_REDIRECT_URL!,
      graphVersion: config.META_GRAPH_VERSION,
      appOrigin: config.APP_ORIGIN || '',
    },
    blockers: [],
  };
}

const META_SCOPES = ['ads_read'];
const GRAPH_HOST = 'graph.facebook.com';

function graphBase(version: string): string {
  return `https://${GRAPH_HOST}/${version}`;
}

/**
 * Meta OAuth. Read-only: only `ads_read` is requested, so Brandzy can never
 * modify a campaign even if a token leaks.
 */
export class MetaOAuthService {
  public buildAuthorizationUrl(input: {
    organizationId: string;
    userId: string;
    correlationId?: string;
  }): { authorizeUrl: string } {
    const resolved = resolveMetaOAuthConfig();
    if (!resolved.config) {
      throw new ProviderOAuthError(
        'OAUTH_NOT_CONFIGURED',
        `Meta Ads OAuth is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    const state = providerOAuthStore.issueState({
      provider: 'meta_ads',
      organizationId: input.organizationId,
      userId: input.userId,
    });
    const url = new URL(`https://www.facebook.com/${resolved.config.graphVersion}/dialog/oauth`);
    url.searchParams.set('client_id', resolved.config.appId);
    url.searchParams.set('redirect_uri', resolved.config.redirectUrl);
    url.searchParams.set('state', state);
    url.searchParams.set('scope', META_SCOPES.join(','));
    url.searchParams.set('response_type', 'code');

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'integration.meta_ads_oauth_started',
      entityType: 'connector_oauth_state',
      entityId: 'meta_ads',
      correlationId: input.correlationId,
      details: { scopes: META_SCOPES },
    });
    return { authorizeUrl: url.toString() };
  }

  public async completeAuthorization(input: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  }): Promise<{ ticket: string; accounts: OAuthAccountChoice[]; organizationId: string }> {
    const resolved = resolveMetaOAuthConfig();
    if (!resolved.config) {
      throw new ProviderOAuthError(
        'OAUTH_NOT_CONFIGURED',
        `Meta Ads OAuth is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    if (!input.state) {
      throw new ProviderOAuthError('INVALID_STATE', 'Missing OAuth state.');
    }
    // The state is consumed even when Meta reports a decline, so a declined
    // authorization cannot be replayed later.
    const claimed = providerOAuthStore.consumeState({ provider: 'meta_ads', state: input.state });

    if (input.error || !input.code) {
      throw new ProviderOAuthError(
        'PROVIDER_REJECTED',
        input.errorDescription || input.error || 'Meta did not return an authorization code.'
      );
    }

    const { appId, appSecret, redirectUrl, graphVersion } = resolved.config;

    const exchange = await this.getJson(
      `${graphBase(graphVersion)}/oauth/access_token?` +
        new URLSearchParams({
          client_id: appId,
          client_secret: appSecret,
          redirect_uri: redirectUrl,
          code: input.code,
        }).toString()
    );
    const shortToken = String(exchange.body?.access_token || '');
    if (exchange.status !== 200 || !shortToken) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Meta rejected the authorization code (HTTP ${exchange.status}). No credential was stored.`
      );
    }

    // Exchange the short-lived user token for a long-lived one. Meta only
    // documents success or an error; if it fails, the short token is still
    // valid for ~1 hour, so the connection proceeds and the limitation is
    // recorded in the account metadata by the connector probe.
    const longLived = await this.getJson(
      `${graphBase(graphVersion)}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: shortToken,
        }).toString()
    );
    const accessToken = String(longLived.body?.access_token || shortToken);
    const expiresIn = Number(longLived.body?.expires_in ?? exchange.body?.expires_in ?? 0);

    const accounts = await this.listAdAccounts(accessToken, graphVersion);
    if (accounts.length === 0) {
      throw new ProviderOAuthError(
        'NO_ACCOUNTS',
        'The authorization succeeded but grants access to no Meta ad account. Grant the app an ad account in Meta Business settings.',
        ['Grant the Meta app access to at least one ad account, then reconnect.']
      );
    }

    const ticket = providerOAuthStore.createSession({
      provider: 'meta_ads',
      organizationId: claimed.organizationId,
      userId: claimed.userId,
      payload: {
        accessToken,
        tokenExpiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined,
      },
      accounts,
    });

    auditService.log({
      organizationId: claimed.organizationId,
      userId: claimed.userId,
      action: 'integration.meta_ads_oauth_authorized',
      entityType: 'connector_oauth_session',
      entityId: 'meta_ads',
      correlationId: undefined,
      details: { accounts: accounts.length, longLivedToken: accessToken !== shortToken },
    });

    return { ticket, accounts, organizationId: claimed.organizationId };
  }

  public async listAdAccounts(accessToken: string, graphVersion: string): Promise<OAuthAccountChoice[]> {
    const accounts: OAuthAccountChoice[] = [];
    let next: string | null =
      `${graphBase(graphVersion)}/me/adaccounts?` +
      new URLSearchParams({
        fields: 'id,name,account_status,currency,timezone_name',
        limit: '100',
        access_token: accessToken,
      }).toString();

    // Bounded pagination. A provider-supplied `next` URL is only followed when
    // it still points at graph.facebook.com, so a compromised/malformed
    // response cannot redirect the token to another host.
    for (let page = 0; page < 5 && next; page += 1) {
      const res = await this.getJson(next);
      if (res.status !== 200) {
        throw new ProviderOAuthError(
          'PROVIDER_REJECTED',
          res.body?.error?.message || `Meta rejected the ad account read (HTTP ${res.status}).`
        );
      }
      for (const row of res.body?.data || []) {
        accounts.push({
          id: String(row.id),
          name: String(row.name || row.id),
          currency: row.currency ? String(row.currency) : undefined,
          status: row.account_status !== undefined ? String(row.account_status) : undefined,
          timezone: row.timezone_name ? String(row.timezone_name) : undefined,
        });
      }
      const candidate = res.body?.paging?.next;
      next =
        typeof candidate === 'string' && (() => {
          try {
            return new URL(candidate).host === GRAPH_HOST;
          } catch {
            return false;
          }
        })()
          ? candidate
          : null;
    }
    return accounts;
  }

  /** Best-effort token revocation when a merchant disconnects. */
  public async revokeToken(accessToken: string): Promise<boolean> {
    try {
      const res = await fetch(`${graphBase(config.META_GRAPH_VERSION)}/me/permissions`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async getJson(url: string): Promise<{ status: number; body: any }> {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { raw: text.slice(0, 300) };
      }
      return { status: res.status, body };
    } catch (err: any) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Could not reach Meta: ${err?.message || 'network error'}`
      );
    }
  }
}

export const metaOAuthService = new MetaOAuthService();

// ---------------------------------------------------------------------------
// Google Ads
// ---------------------------------------------------------------------------

export interface GoogleAdsOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
  developerToken: string;
  apiVersion: string;
}

export function resolveGoogleAdsOAuthConfig():
  | { config: GoogleAdsOAuthConfig; blockers: [] }
  | { config: null; blockers: string[] } {
  const blockers: string[] = [];
  if (!config.GOOGLE_ADS_CLIENT_ID) blockers.push('GOOGLE_ADS_CLIENT_ID is not configured.');
  if (!config.GOOGLE_ADS_CLIENT_SECRET) blockers.push('GOOGLE_ADS_CLIENT_SECRET is not configured.');
  if (!config.GOOGLE_ADS_REDIRECT_URL) blockers.push('GOOGLE_ADS_REDIRECT_URL is not configured.');
  if (!config.GOOGLE_ADS_DEVELOPER_TOKEN) {
    blockers.push('GOOGLE_ADS_DEVELOPER_TOKEN is not configured (Google Ads requires an approved developer token).');
  }
  if (blockers.length > 0) return { config: null, blockers };
  return {
    config: {
      clientId: config.GOOGLE_ADS_CLIENT_ID!,
      clientSecret: config.GOOGLE_ADS_CLIENT_SECRET!,
      redirectUrl: config.GOOGLE_ADS_REDIRECT_URL!,
      developerToken: config.GOOGLE_ADS_DEVELOPER_TOKEN!,
      apiVersion: config.GOOGLE_ADS_API_VERSION,
    },
    blockers: [],
  };
}

const GOOGLE_ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';
const GOOGLE_ADS_API = 'https://googleads.googleapis.com';

export class GoogleAdsOAuthService {
  public buildAuthorizationUrl(input: {
    organizationId: string;
    userId: string;
    correlationId?: string;
  }): { authorizeUrl: string } {
    const resolved = resolveGoogleAdsOAuthConfig();
    if (!resolved.config) {
      throw new ProviderOAuthError(
        'OAUTH_NOT_CONFIGURED',
        `Google Ads OAuth is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    // PKCE binds the authorization code to this browser flow. Google still
    // requires the client secret for a web client, so this is defence in depth.
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = providerOAuthStore.issueState({
      provider: 'google_ads',
      organizationId: input.organizationId,
      userId: input.userId,
      codeVerifier,
    });

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', resolved.config.clientId);
    url.searchParams.set('redirect_uri', resolved.config.redirectUrl);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', GOOGLE_ADS_SCOPE);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'integration.google_ads_oauth_started',
      entityType: 'connector_oauth_state',
      entityId: 'google_ads',
      correlationId: input.correlationId,
      details: { scopes: [GOOGLE_ADS_SCOPE] },
    });
    return { authorizeUrl: url.toString() };
  }

  public async completeAuthorization(input: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  }): Promise<{ ticket: string; accounts: OAuthAccountChoice[]; organizationId: string }> {
    const resolved = resolveGoogleAdsOAuthConfig();
    if (!resolved.config) {
      throw new ProviderOAuthError(
        'OAUTH_NOT_CONFIGURED',
        `Google Ads OAuth is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    if (!input.state) {
      throw new ProviderOAuthError('INVALID_STATE', 'Missing OAuth state.');
    }
    const claimed = providerOAuthStore.consumeState({ provider: 'google_ads', state: input.state });

    if (input.error || !input.code) {
      throw new ProviderOAuthError(
        'PROVIDER_REJECTED',
        input.errorDescription || input.error || 'Google did not return an authorization code.'
      );
    }

    const tokens = await this.exchangeCode({
      code: input.code,
      codeVerifier: claimed.codeVerifier,
      cfg: resolved.config,
    });

    const accounts = await this.listCustomers(tokens.accessToken, resolved.config);
    if (accounts.length === 0) {
      throw new ProviderOAuthError(
        'NO_ACCOUNTS',
        'The Google authorization succeeded but no Google Ads customer is accessible to it.',
        ['Grant the authorized Google user access to a Google Ads account, then reconnect.']
      );
    }

    const ticket = providerOAuthStore.createSession({
      provider: 'google_ads',
      organizationId: claimed.organizationId,
      userId: claimed.userId,
      payload: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenExpiresAt: tokens.expiresAt,
      },
      accounts,
    });

    auditService.log({
      organizationId: claimed.organizationId,
      userId: claimed.userId,
      action: 'integration.google_ads_oauth_authorized',
      entityType: 'connector_oauth_session',
      entityId: 'google_ads',
      correlationId: undefined,
      details: {
        accounts: accounts.length,
        refreshTokenIssued: Boolean(tokens.refreshToken),
      },
    });

    return { ticket, accounts, organizationId: claimed.organizationId };
  }

  public async exchangeCode(input: {
    code: string;
    codeVerifier?: string;
    cfg: GoogleAdsOAuthConfig;
  }): Promise<{ accessToken: string; refreshToken?: string; expiresAt?: string }> {
    const body = new URLSearchParams({
      client_id: input.cfg.clientId,
      client_secret: input.cfg.clientSecret,
      code: input.code,
      grant_type: 'authorization_code',
      redirect_uri: input.cfg.redirectUrl,
    });
    if (input.codeVerifier) body.set('code_verifier', input.codeVerifier);

    const res = await this.postForm('https://oauth2.googleapis.com/token', body);
    const accessToken = String(res.body?.access_token || '');
    if (res.status !== 200 || !accessToken) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Google rejected the authorization code (HTTP ${res.status}). No credential was stored.`
      );
    }
    const expiresIn = Number(res.body?.expires_in ?? 0);
    return {
      accessToken,
      refreshToken: res.body?.refresh_token ? String(res.body.refresh_token) : undefined,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined,
    };
  }

  /** Exchanges a stored refresh token for a fresh access token. */
  public async refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt?: string }> {
    const resolved = resolveGoogleAdsOAuthConfig();
    if (!resolved.config) {
      throw new ProviderOAuthError(
        'OAUTH_NOT_CONFIGURED',
        `Google Ads OAuth is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    const body = new URLSearchParams({
      client_id: resolved.config.clientId,
      client_secret: resolved.config.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await this.postForm('https://oauth2.googleapis.com/token', body);
    const accessToken = String(res.body?.access_token || '');
    if (res.status !== 200 || !accessToken) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Google rejected the stored refresh token (HTTP ${res.status}). Reconnect Google Ads.`
      );
    }
    const expiresIn = Number(res.body?.expires_in ?? 0);
    return {
      accessToken,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined,
    };
  }

  public async listCustomers(accessToken: string, cfg: GoogleAdsOAuthConfig): Promise<OAuthAccountChoice[]> {
    const res = await fetch(`${GOOGLE_ADS_API}/${cfg.apiVersion}/customers:listAccessibleCustomers`, {
      method: 'POST',
      headers: this.googleHeaders(accessToken, cfg),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      throw new ProviderOAuthError(
        'PROVIDER_REJECTED',
        body?.error?.message || `Google Ads rejected the customer listing (HTTP ${res.status}).`
      );
    }

    const resourceNames: string[] = Array.isArray(body?.resourceNames) ? body.resourceNames : [];
    const accounts: OAuthAccountChoice[] = [];
    for (const resourceName of resourceNames.slice(0, 50)) {
      const id = resourceName.replace(/^customers\//, '');
      if (!/^\d+$/.test(id)) continue;
      let name = `Google Ads account ${id}`;
      let currency: string | undefined;
      try {
        const detail = await this.search(accessToken, cfg, id,
          'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1'
        );
        const customer = detail.results?.[0]?.customer;
        if (customer?.descriptiveName) name = String(customer.descriptiveName);
        if (customer?.currencyCode) currency = String(customer.currencyCode);
        accounts.push({
          id,
          name,
          currency,
          timezone: customer?.timeZone ? String(customer.timeZone) : undefined,
        });
      } catch (err: any) {
        // A manager account or an account the developer token cannot query is
        // still selectable only if the provider returned it; its display name
        // falls back to the id and the limitation is explicit.
        accounts.push({
          id,
          name,
          detail: `Customer id ${id}. Detail lookup was not permitted: ${String(err?.message || '').slice(0, 160)}`,
        });
      }
    }
    return accounts;
  }

  public async search(
    accessToken: string,
    cfg: GoogleAdsOAuthConfig,
    customerId: string,
    query: string
  ): Promise<any> {
    const res = await fetch(`${GOOGLE_ADS_API}/${cfg.apiVersion}/customers/${customerId}/googleAds:search`, {
      method: 'POST',
      headers: this.googleHeaders(accessToken, cfg),
      body: JSON.stringify({ query, pageSize: 1000 }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      const message = body?.error?.message || `Google Ads query failed (HTTP ${res.status}).`;
      if (res.status === 429) throw new Error(`RATE_LIMITED: ${message}`);
      if (res.status === 401 || res.status === 403) throw new Error(`AUTH: ${message}`);
      throw new Error(message);
    }
    return body;
  }

  public async revokeToken(token: string): Promise<boolean> {
    try {
      const body = new URLSearchParams({ token });
      const res = await this.postForm('https://oauth2.googleapis.com/revoke', body);
      return res.status === 200;
    } catch {
      return false;
    }
  }

  private googleHeaders(accessToken: string, cfg: GoogleAdsOAuthConfig): Record<string, string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      'developer-token': cfg.developerToken,
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (config.GOOGLE_ADS_LOGIN_CUSTOMER_ID) {
      headers['login-customer-id'] = config.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
    }
    return headers;
  }

  private async postForm(url: string, body: URLSearchParams): Promise<{ status: number; body: any }> {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { status: res.status, body: parsed };
    } catch (err: any) {
      throw new ProviderOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Could not reach Google: ${err?.message || 'network error'}`
      );
    }
  }
}

export const googleAdsOAuthService = new GoogleAdsOAuthService();

/**
 * The callback page returned to the provider. It contains no credential; only
 * a single-use ticket and display metadata for the account chooser. It posts
 * to the opener with an explicit target origin and never renders provider
 * error prose as HTML.
 */
export function oauthResultPage(input: {
  ok: boolean;
  provider: OAuthProviderId;
  ticket?: string;
  accounts?: OAuthAccountChoice[];
  message?: string;
}): string {
  const appOrigin = config.APP_ORIGIN || '';
  const payload = JSON.stringify({
    type: 'brandzy-oauth-complete',
    ok: input.ok,
    provider: input.provider,
    ticket: input.ticket,
    accounts: input.accounts || [],
    message: input.message || '',
  }).replace(/</g, '\\u003c');
  const safeMessage = escapeHtml(input.message || (input.ok ? 'Authorization complete.' : 'Authorization failed.'));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Brandzy · authorization</title>
<style>body{background:#060606;color:#f5f1e8;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}div{max-width:32rem;padding:2rem;text-align:center}p{color:#b8b3a8}</style>
</head><body><div><h1>Brandzy</h1><p id="msg">${safeMessage}</p><p>You can close this window.</p></div>
<script>
(function(){var p=${payload};var origin=${JSON.stringify(appOrigin)}||window.location.origin;
try{if(window.opener&&!window.opener.closed){window.opener.postMessage(p,origin);setTimeout(function(){window.close();},60);}}catch(e){}
})();
</script></body></html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
