import { config } from '../config.js';
import { googleAdsOAuthService, resolveGoogleAdsOAuthConfig } from '../services/provider-oauth.service.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
  ConnectorRateLimitError,
  type ConnectionProbe,
  type ConnectorAccountRow,
  type ConnectorCredentials,
  type ConnectorDefinition,
  type ConnectorHealth,
  type ConnectorHttp,
  type DataSourceConnector,
  type NormalizedMetric,
  type NormalizedObservation,
  type SyncInput,
  type SyncResult,
} from './types.js';
import { daysAgo, fetchJsonTransport, isoDay } from './http.js';

const API_HOST = 'https://googleads.googleapis.com';

/**
 * Google Ads connector (read-only campaign performance).
 *
 * Reads campaign structure and daily campaign metrics through the Google Ads
 * search API. Everything the API returns is in the customer account currency;
 * Brandzy never converts it and never invents conversions.
 *
 * The connector is honest about the two independent gates Google imposes:
 *  - an OAuth grant for the authorized user, and
 *  - an approved developer token for the application.
 * Without either, the connector refuses to connect rather than reporting a
 * credential error that looks like bad merchant input.
 */
export class GoogleAdsConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'google_ads',
    name: 'Google Ads',
    category: 'advertising',
    authMode: 'oauth',
    readiness: 'requires_credentials',
    operatorRequirements: [
      'Google Ads developer token approved by Google for this application',
      'GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET and GOOGLE_ADS_REDIRECT_URL configured server-side',
      'GOOGLE_ADS_DEVELOPER_TOKEN configured server-side',
      'The merchant authorizes the app with the adwords scope for an accessible customer id',
    ],
    requiredScopes: ['https://www.googleapis.com/auth/adwords'],
    resources: [
      { key: 'campaigns', label: 'Campaigns', description: 'Campaign names, status, channel type and budgets' },
      { key: 'performance', label: 'Campaign performance', description: 'Daily cost, impressions, clicks and conversions' },
    ],
    providesMetrics: true,
    supportsIncremental: true,
    docsUrl: 'https://developers.google.com/google-ads/api/docs/start',
    limitations: [
      'Google Ads API requires an approved developer token; without it every call is rejected by Google',
      'Cost is reported in the customer account currency, never converted by Brandzy',
      'Only campaigns the authorized user can access are read; manager-account hierarchies may need GOOGLE_ADS_LOGIN_CUSTOMER_ID',
      'Read-only: campaign creation, edits and budget changes are not performed',
    ],
  };

  constructor(private readonly http: ConnectorHttp = fetchJsonTransport) {}

  private requireConfig(): { developerToken: string; apiVersion: string } {
    const resolved = resolveGoogleAdsOAuthConfig();
    if (!resolved.config) {
      throw new ConnectorNotConfiguredError(
        `Google Ads is not configured: ${resolved.blockers.join(' ')}`,
        resolved.blockers
      );
    }
    return { developerToken: resolved.config.developerToken, apiVersion: resolved.config.apiVersion };
  }

  /**
   * Resolves a usable access token. A stored refresh token is exchanged at the
   * start of every operation, so a token that expired since the last sync can
   * never produce a misleading "credential rejected" error.
   */
  private async accessToken(input: {
    credentials: ConnectorCredentials;
    fixture?: unknown;
  }): Promise<string> {
    const fixtureToken = (input.fixture as { accessToken?: string } | undefined)?.accessToken;
    if (fixtureToken) return fixtureToken;

    if (input.credentials.refreshToken) {
      const refreshed = await googleAdsOAuthService.refreshAccessToken(input.credentials.refreshToken);
      return refreshed.accessToken;
    }
    const token = input.credentials.accessToken?.trim();
    if (!token) {
      throw new ConnectorNotConfiguredError(
        'A Google Ads access token or refresh token is required. Connect through Google OAuth.',
        this.definition.operatorRequirements
      );
    }
    return token;
  }

  public async connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const fixture = input.fixture as { account?: ConnectionProbe } | undefined;
    if (fixture?.account) return fixture.account;

    const customerId = input.credentials.extras?.customerId?.replace(/-/g, '').trim();
    if (!customerId || !/^\d{5,20}$/.test(customerId)) {
      throw new ConnectorNotConfiguredError(
        'A numeric Google Ads customer id is required to connect.',
        ['Select a customer id discovered from the authorized Google account']
      );
    }

    const { developerToken, apiVersion } = this.requireConfig();
    const token = await this.accessToken(input);

    const res = await this.post(
      `${API_HOST}/${apiVersion}/customers/${customerId}/googleAds:search`,
      {
        query:
          'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1',
      },
      token,
      developerToken
    );

    if (res.status !== 200) {
      throw this.mapError(res, 'customer read');
    }
    const row = res.body?.results?.[0]?.customer || {};
    if (!row.id) {
      throw new ConnectorAuthError(
        'Google returned no customer row for this id. The authorized user may not have access to it.'
      );
    }

    return {
      externalAccountId: String(row.id),
      displayName: String(row.descriptiveName || `Google Ads ${row.id}`),
      scopes: this.definition.requiredScopes,
      verified: true,
      metadata: {
        customerId: String(row.id),
        currency: row.currencyCode || null,
        timezone: row.timeZone || null,
        manager: Boolean(row.manager),
        loginCustomerId: config.GOOGLE_ADS_LOGIN_CUSTOMER_ID || null,
        apiVersion,
      },
      detail: `Verified Google Ads customer ${row.descriptiveName || row.id} (${
        row.currencyCode || 'unknown currency'
      }).`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const { developerToken, apiVersion } = this.requireConfig();
    const customerId =
      input.credentials.extras?.customerId?.replace(/-/g, '').trim() ||
      input.account.metadata?.customerId?.toString();
    if (!customerId) {
      throw new ConnectorNotConfiguredError('A Google Ads customer id is required to sync.');
    }
    const token = await this.accessToken(input);

    const resources: SyncResult['resources'] = [];
    const metrics: NormalizedMetric[] = [];

    // 1. Campaign structure. Budget is attached-resource currency in micros.
    const campaignRows = await this.searchAll(
      apiVersion,
      customerId,
      'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ' +
        'campaign.start_date, campaign.end_date, campaign_budget.amount_micros ' +
        'FROM campaign WHERE campaign.status != \'REMOVED\'',
      token,
      developerToken,
      2
    );
    resources.push({
      resource: 'campaigns',
      status: 'succeeded',
      recordsRead: campaignRows.rows.length,
      recordsWritten: campaignRows.rows.length,
      recordsSkipped: campaignRows.rowsSkipped,
      detail: campaignRows.rowsSkipped
        ? `${campaignRows.rowsSkipped} additional row(s) were not read to stay within the request budget.`
        : undefined,
    });

    // 2. Daily campaign performance for a bounded 30-day window.
    const since = isoDay(daysAgo(30));
    const until = isoDay(new Date());
    const perfRows = await this.searchAll(
      apiVersion,
      customerId,
      'SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros, ' +
        'metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value ' +
        'FROM campaign ' +
        `WHERE segments.date BETWEEN '${since}' AND '${until}' ` +
        'AND campaign.status != \'REMOVED\'',
      token,
      developerToken,
      3
    );

    let spend = 0;
    let impressions = 0;
    let clicks = 0;
    let conversions = 0;
    let conversionsValue = 0;
    let conversionRows = 0;
    for (const row of perfRows.rows) {
      const date = String(row.segments?.date || since);
      const common = {
        entityType: 'ad_campaign' as const,
        entityExternalId: String(row.campaign?.id || ''),
        windowStart: date,
        windowEnd: date,
        reliability: 'high' as const,
        dimensions: {
          campaignName: String(row.campaign?.name || ''),
          provider: 'google_ads',
          customerId,
        },
      };
      const cost = Number(row.metrics?.costMicros ?? 0) / 1_000_000;
      const impressionsRow = Number(row.metrics?.impressions ?? 0);
      const clicksRow = Number(row.metrics?.clicks ?? 0);
      const conversionsRow = Number(row.metrics?.conversions ?? 0);
      const conversionValueRow = Number(row.metrics?.conversionsValue ?? 0);

      spend += cost;
      impressions += impressionsRow;
      clicks += clicksRow;
      conversions += conversionsRow;
      conversionsValue += conversionValueRow;
      if (conversionsRow > 0) conversionRows += 1;

      metrics.push(
        { ...common, metric: 'spend', value: cost, unit: 'account_currency' },
        { ...common, metric: 'impressions', value: impressionsRow, unit: 'count' },
        { ...common, metric: 'clicks', value: clicksRow, unit: 'count' }
      );
      // Availability, not zero: conversions are only recorded when the
      // provider actually returned a conversion metric for that day.
      if (conversionsRow > 0) {
        metrics.push({ ...common, metric: 'conversions', value: conversionsRow, unit: 'count' });
      }
      if (conversionValueRow > 0) {
        metrics.push({
          ...common,
          metric: 'conversion_value',
          value: conversionValueRow,
          unit: 'account_currency',
        });
      }
    }

    resources.push({
      resource: 'performance',
      status: perfRows.rows.length > 0 ? 'succeeded' : 'skipped',
      recordsRead: perfRows.rows.length,
      recordsWritten: perfRows.rows.length,
      recordsSkipped: perfRows.rowsSkipped,
      detail:
        perfRows.rows.length === 0
          ? 'Google returned no campaign performance rows for the window; nothing is recorded as zero.'
          : conversionRows === 0
            ? 'No conversion metric was returned for this window; conversions are reported as absent, not zero.'
            : undefined,
    });

    const observations: NormalizedObservation[] = [];
    if (perfRows.rows.length > 0) {
      observations.push({
        entityType: 'ad_account',
        entityId: customerId,
        text:
          `Google Ads reported ${spend.toFixed(2)} cost, ${impressions} impressions and ${clicks} clicks ` +
          `across ${perfRows.rows.length} campaign-day rows.` +
          (conversionRows > 0
            ? ` ${conversions.toFixed(2)} conversions worth ${conversionsValue.toFixed(2)} were reported.`
            : ' No conversion metric was reported for this window.'),
        metrics: {
          spend,
          impressions,
          clicks,
          campaigns: campaignRows.rows.length,
          ...(conversionRows > 0 ? { conversions, conversionsValue } : {}),
        },
        reliability: 'high',
        freshnessHours: 12,
      });
    }

    return {
      status: resources.some((r) => r.status === 'skipped') ? 'partial' : 'succeeded',
      resources,
      metrics,
      observations,
    };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    if (account.status === 'disconnected') {
      return { health: 'disconnected', detail: 'Disconnected; stored credential removed.' };
    }
    if (account.status === 'error') {
      return {
        health: 'error',
        detail: account.error?.message || 'The last Google Ads read failed. Retry the sync or reconnect.',
      };
    }
    return { health: 'connected', detail: 'Credential stored. Run a sync to verify provider access.' };
  }

  private async searchAll(
    apiVersion: string,
    customerId: string,
    query: string,
    accessToken: string,
    developerToken: string,
    maxPages: number
  ): Promise<{ rows: any[]; rowsSkipped: number }> {
    const rows: any[] = [];
    let pageToken: string | undefined;
    let pages = 0;
    let rowsSkipped = 0;
    while (pages < maxPages) {
      const res = await this.post(
        `${API_HOST}/${apiVersion}/customers/${customerId}/googleAds:search`,
        { query, pageSize: 1000, ...(pageToken ? { pageToken } : {}) },
        accessToken,
        developerToken
      );
      if (res.status !== 200) throw this.mapError(res, 'campaign query');
      rows.push(...(res.body?.results || []));
      pages += 1;
      pageToken = typeof res.body?.nextPageToken === 'string' ? res.body.nextPageToken : undefined;
      if (!pageToken) break;
      if (pages === maxPages) rowsSkipped = 1;
    }
    return { rows, rowsSkipped };
  }

  private async post(
    url: string,
    body: unknown,
    accessToken: string,
    developerToken: string
  ): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      'developer-token': developerToken,
    };
    if (config.GOOGLE_ADS_LOGIN_CUSTOMER_ID) {
      headers['login-customer-id'] = config.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
    }
    try {
      if (this.http.postJson) {
        return await this.http.postJson(url, body, { headers });
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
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
      if (err instanceof ConnectorAuthError || err instanceof ConnectorRateLimitError) throw err;
      throw new ConnectorAuthError(`Could not reach Google Ads: ${err?.message || 'network error'}`);
    }
  }

  private mapError(
    res: { status: number; body: any },
    read: string
  ): ConnectorAuthError | ConnectorRateLimitError {
    const message = res.body?.error?.message || `Google Ads ${read} failed (HTTP ${res.status}).`;
    if (res.status === 429 || /RESOURCE_EXHAUSTED|rate.?limit/i.test(message)) {
      return new ConnectorRateLimitError(message);
    }
    return new ConnectorAuthError(message);
  }
}

export const googleAdsConnector = new GoogleAdsConnector();
