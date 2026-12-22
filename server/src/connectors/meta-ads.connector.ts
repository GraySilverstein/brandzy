import { config } from '../config.js';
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
import { daysAgo, fetchJsonTransport, isoDay, withQuery } from './http.js';

function graphBase(): string {
  return `https://graph.facebook.com/${config.META_GRAPH_VERSION}`;
}

/**
 * Meta Ads connector (read-only campaign performance).
 *
 * Only `ads_read` data is read: campaign/ad set/ad structure and campaign-level
 * spend, impressions, clicks and provider-reported purchase actions for a
 * bounded window. There are no writes to the ad account, no audience targeting
 * data and no conversion values the API did not return.
 *
 * Honesty properties:
 *  - Missing purchase actions are reported as absent, never as zero sales.
 *  - Attribution windows are provider-defined and named in the limitation list.
 *  - Spend is in the ad account currency and is never converted here.
 */
export class MetaAdsConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'meta_ads',
    name: 'Meta Ads Manager',
    category: 'advertising',
    authMode: 'oauth',
    readiness: 'requires_credentials',
    operatorRequirements: [
      'Meta app with Marketing API access approved for the account',
      'META_APP_ID, META_APP_SECRET and META_OAUTH_REDIRECT_URL configured server-side',
      'The merchant authorizes the app with ads_read for at least one ad account',
    ],
    requiredScopes: ['ads_read'],
    resources: [
      { key: 'campaigns', label: 'Campaigns', description: 'Campaign names, objectives, status and budgets' },
      { key: 'ad_sets', label: 'Ad sets', description: 'Ad set names, status, optimisation goal and budgets' },
      { key: 'ads', label: 'Ads', description: 'Ad names, status and creative identity' },
      { key: 'insights', label: 'Campaign performance', description: 'Daily spend, impressions, clicks and reported actions' },
    ],
    providesMetrics: true,
    supportsIncremental: true,
    docsUrl: 'https://developers.facebook.com/docs/marketing-apis',
    limitations: [
      'Attribution windows are provider-defined; Brandzy reports the provider window it read',
      'Conversion values are only available when the account has Meta Pixel/CAPI purchase events',
      'Spend is returned in the ad account currency; Brandzy does not convert it',
      'Read-only: campaign creation, edits, pausing and budget changes are not performed',
    ],
  };

  constructor(private readonly http: ConnectorHttp = fetchJsonTransport) {}

  private requireAds(input: { credentials: ConnectorCredentials }): { token: string; adAccountId: string } {
    const token = input.credentials.accessToken?.trim();
    const adAccountId = input.credentials.extras?.adAccountId?.trim();
    if (!token) {
      throw new ConnectorNotConfiguredError(
        'A Meta access token with ads_read is required. Connect through Meta OAuth.',
        this.definition.operatorRequirements
      );
    }
    if (!adAccountId) {
      throw new ConnectorNotConfiguredError(
        'An ad account id (act_<digits>) is required to read Meta Ads data.',
        this.definition.operatorRequirements
      );
    }
    if (!/^act_\d+$/.test(adAccountId)) {
      throw new ConnectorNotConfiguredError(
        `Ad account id '${adAccountId}' is not in the expected form act_<digits>.`,
        ['Use the Ads Manager account id including the act_ prefix']
      );
    }
    return { token, adAccountId };
  }

  public async connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const { token, adAccountId } = this.requireAds(input);
    const fixture = input.fixture as { account?: ConnectionProbe } | undefined;
    if (fixture?.account) return fixture.account;

    const res = await this.request(
      withQuery(`${graphBase()}/${adAccountId}`, {
        fields: 'id,name,account_status,currency,timezone_name',
        access_token: token,
      })
    );
    if (res.status !== 200) {
      throw this.mapError(res, 'ad account read');
    }
    const account = res.body || {};
    const active = Number(account.account_status) === 1;
    return {
      externalAccountId: adAccountId,
      displayName: `${account.name || adAccountId}`,
      scopes: this.definition.requiredScopes,
      verified: true,
      metadata: {
        adAccountId,
        accountStatus: account.account_status ?? null,
        currency: account.currency || null,
        timezone: account.timezone_name || null,
        active,
        graphVersion: config.META_GRAPH_VERSION,
      },
      detail: active
        ? `Verified ad account ${account.name || adAccountId} (${account.currency || 'unknown currency'}).`
        : `Ad account read succeeded, but the account status is ${account.account_status} (not active).`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const { token, adAccountId } = this.requireAds(input);
    const since = isoDay(daysAgo(30));
    const until = isoDay(new Date());
    const metrics: NormalizedMetric[] = [];
    const observations: NormalizedObservation[] = [];
    const resources: SyncResult['resources'] = [];

    const campaigns = await this.readEdge(
      `${graphBase()}/${adAccountId}/campaigns`,
      {
        fields: 'id,name,objective,status,daily_budget,lifetime_budget,start_time,stop_time',
        access_token: token,
        limit: '100',
      },
      3
    );
    resources.push({
      resource: 'campaigns',
      status: 'succeeded',
      recordsRead: campaigns.rows.length,
      recordsWritten: campaigns.rows.length,
      recordsSkipped: campaigns.pagesSkipped,
      detail: campaigns.pagesSkipped
        ? `${campaigns.pagesSkipped} additional page(s) were not read to stay within the request budget.`
        : undefined,
    });

    const adSets = await this.readEdge(
      `${graphBase()}/${adAccountId}/adsets`,
      {
        fields: 'id,name,status,optimization_goal,daily_budget,lifetime_budget,campaign_id',
        access_token: token,
        limit: '100',
      },
      3
    );
    resources.push({
      resource: 'ad_sets',
      status: 'succeeded',
      recordsRead: adSets.rows.length,
      recordsWritten: adSets.rows.length,
      recordsSkipped: adSets.pagesSkipped,
    });

    const ads = await this.readEdge(
      `${graphBase()}/${adAccountId}/ads`,
      {
        fields: 'id,name,status,adset_id,campaign_id,creative{id}',
        access_token: token,
        limit: '100',
      },
      3
    );
    resources.push({
      resource: 'ads',
      status: 'succeeded',
      recordsRead: ads.rows.length,
      recordsWritten: ads.rows.length,
      recordsSkipped: ads.pagesSkipped,
    });

    const insightsRes = await this.request(
      withQuery(`${graphBase()}/${adAccountId}/insights`, {
        level: 'campaign',
        fields: 'campaign_id,campaign_name,spend,impressions,clicks,actions',
        time_range: JSON.stringify({ since, until }),
        time_increment: 1,
        access_token: token,
        limit: 200,
      })
    );
    if (insightsRes.status !== 200) {
      throw this.mapError(insightsRes, 'insights read');
    }
    const rows: any[] = insightsRes.body?.data || [];
    let conversionsReported = 0;
    for (const row of rows) {
      const common = {
        entityType: 'ad_campaign' as const,
        entityExternalId: String(row.campaign_id),
        windowStart: String(row.date_start || since),
        windowEnd: String(row.date_stop || until),
        reliability: 'high' as const,
        dimensions: { campaignName: String(row.campaign_name || ''), provider: 'meta_ads' },
      };
      metrics.push(
        { ...common, metric: 'spend', value: Number(row.spend ?? 0), unit: 'account_currency' },
        { ...common, metric: 'impressions', value: Number(row.impressions ?? 0), unit: 'count' },
        { ...common, metric: 'clicks', value: Number(row.clicks ?? 0), unit: 'count' }
      );
      // `actions` is the provider's conversion report; only explicit purchase
      // actions are counted, and absence is not treated as zero conversions.
      const actions: any[] = Array.isArray(row.actions) ? row.actions : [];
      const purchase = actions.find((a) =>
        /^(offsite_conversion\.fb_pixel_purchase|purchase|omni_purchase)$/i.test(String(a.action_type))
      );
      if (purchase) {
        conversionsReported += 1;
        metrics.push({
          ...common,
          metric: 'purchases',
          value: Number(purchase.value ?? 0),
          unit: 'count',
        });
      }
    }

    const spend = metrics.filter((m) => m.metric === 'spend').reduce((s, m) => s + m.value, 0);
    const impressions = metrics.filter((m) => m.metric === 'impressions').reduce((s, m) => s + m.value, 0);
    const clicks = metrics.filter((m) => m.metric === 'clicks').reduce((s, m) => s + m.value, 0);
    const purchases = metrics.filter((m) => m.metric === 'purchases').reduce((s, m) => s + m.value, 0);
    if (rows.length > 0) {
      observations.push({
        entityType: 'ad_account',
        entityId: adAccountId,
        text: `Meta Ads reported ${spend.toFixed(2)} spend, ${impressions} impressions and ${clicks} clicks across ${rows.length} campaign-day rows.`,
        metrics: {
          spend,
          impressions,
          clicks,
          campaignDayRows: rows.length,
          purchasesReported: conversionsReported,
          ...(conversionsReported > 0 ? { purchases } : {}),
          campaigns: campaigns.rows.length,
          adSets: adSets.rows.length,
          ads: ads.rows.length,
        },
        reliability: 'high',
        freshnessHours: 12,
      });
    }
    resources.push({
      resource: 'insights',
      status: 'succeeded',
      recordsRead: rows.length,
      recordsWritten: rows.length,
      recordsSkipped: 0,
      detail:
        conversionsReported === 0
          ? 'No purchase action was reported by the provider for this window; conversion data is reported as absent, not zero.'
          : undefined,
    });

    return { status: 'succeeded', resources, metrics, observations };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    if (account.status === 'disconnected') {
      return { health: 'disconnected', detail: 'Disconnected; stored credential removed.' };
    }
    if (account.status === 'error') {
      return {
        health: 'error',
        detail: account.error?.message || 'The last provider read failed. Reconnect or retry the sync.',
      };
    }
    return { health: 'connected', detail: 'Credential stored. Run a sync to verify provider access.' };
  }

  /** Bounded page reader: never follows a `next` link to another host. */
  private async readEdge(
    base: string,
    params: Record<string, string | number | undefined>,
    maxPages: number
  ): Promise<{ rows: any[]; pagesSkipped: number }> {
    let next: string | null = withQuery(base, params);
    const rows: any[] = [];
    let pages = 0;
    let pagesSkipped = 0;
    while (next && pages < maxPages) {
      const res = await this.request(next);
      if (res.status !== 200) throw this.mapError(res, 'edge read');
      rows.push(...(res.body?.data || []));
      pages += 1;
      const candidate = res.body?.paging?.next;
      next =
        typeof candidate === 'string' && (() => {
          try {
            return new URL(candidate).host === 'graph.facebook.com';
          } catch {
            return false;
          }
        })()
          ? candidate
          : null;
    }
    if (next) pagesSkipped = 1;
    return { rows, pagesSkipped };
  }

  /**
   * One retry for provider throttling/transient 5xx. Authentication failures
   * are never retried: a bad token cannot become valid by asking again.
   */
  private async request(url: string): Promise<{ status: number; body: any }> {
    const res = await this.http.getJson(url);
    if ((res.status === 429 || res.status >= 500) && res.status !== 501) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return this.http.getJson(url);
    }
    return res;
  }

  private mapError(
    res: { status: number; body: any },
    read: string
  ): ConnectorAuthError | ConnectorRateLimitError {
    const message = res.body?.error?.message || `Meta ${read} failed (HTTP ${res.status}).`;
    if (res.status === 429) return new ConnectorRateLimitError(message);
    return new ConnectorAuthError(message);
  }
}

export const metaAdsConnector = new MetaAdsConnector();
