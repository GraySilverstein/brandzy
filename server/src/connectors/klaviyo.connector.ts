import crypto from 'node:crypto';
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
import { daysAgo, fetchJsonTransport, isoDay } from './http.js';

const KLAVIYO_API = 'https://a.klaviyo.com/api';
const KLAVIYO_HOST = 'a.klaviyo.com';

/**
 * Klaviyo connector (read-only email/SMS marketing intelligence).
 *
 * A Klaviyo private API key with read scopes is verified against the campaigns
 * endpoint before it is stored. Only aggregate campaign and audience numbers
 * are read: no profile records, email addresses, phone numbers or message
 * bodies are requested or stored.
 */
export class KlaviyoConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'klaviyo',
    name: 'Klaviyo',
    category: 'email',
    authMode: 'api_key',
    readiness: 'implemented',
    operatorRequirements: [
      'A Klaviyo private API key with read access to Campaigns, Lists and Metrics',
      'At least one campaign or list in the Klaviyo account for a useful first sync',
    ],
    requiredScopes: ['campaigns:read', 'lists:read', 'metrics:read'],
    resources: [
      { key: 'campaigns', label: 'Campaigns', description: 'Campaign names, status and send times' },
      { key: 'audiences', label: 'Audiences', description: 'List names and provider-reported profile counts' },
      { key: 'performance', label: 'Campaign performance', description: 'Provider-reported open, click and conversion rates' },
    ],
    providesMetrics: true,
    supportsIncremental: true,
    docsUrl: 'https://developers.klaviyo.com/en/reference/api-overview',
    limitations: [
      'Klaviyo reporting requires a conversion metric id; without one, performance is reported as unavailable rather than zero',
      'Open rates are affected by provider privacy proxies and are reported exactly as Klaviyo returns them',
      'Profile-level data (emails, phone numbers, segments membership) is never requested',
    ],
  };

  constructor(private readonly http: ConnectorHttp = fetchJsonTransport) {}

  private headers(apiKey: string): Record<string, string> {
    return {
      authorization: `Klaviyo-API-Key ${apiKey}`,
      revision: config.KLAVIYO_API_REVISION,
      accept: 'application/json',
    };
  }

  private key(input: { credentials: ConnectorCredentials }): string {
    const key = (input.credentials.accessToken || input.credentials.apiKey || '').trim();
    if (!key) {
      throw new ConnectorNotConfiguredError(
        'A Klaviyo private API key is required.',
        this.definition.operatorRequirements
      );
    }
    return key;
  }

  public async connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const fixture = input.fixture as { account?: ConnectionProbe } | undefined;
    if (fixture?.account) return fixture.account;

    const apiKey = this.key(input);
    const res = await this.http.getJson(`${KLAVIYO_API}/campaigns?page[size]=1`, {
      headers: this.headers(apiKey),
    });
    if (res.status !== 200) {
      throw this.mapError(res, 'campaign read');
    }

    let displayName = 'Klaviyo account';
    let accountId: string | undefined;
    try {
      const account = await this.http.getJson(`${KLAVIYO_API}/accounts`, {
        headers: this.headers(apiKey),
      });
      if (account.status === 200) {
        const first = Array.isArray(account.body?.data) ? account.body.data[0] : undefined;
        if (first?.id) accountId = String(first.id);
        const name =
          first?.attributes?.contact_information?.organization_name ||
          first?.attributes?.contact_information?.default_sender_name;
        if (name) displayName = String(name);
      }
    } catch {
      /* name is cosmetic; the verified key is what matters */
    }

    const fingerprint = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
    return {
      externalAccountId: accountId || `klaviyo_${fingerprint}`,
      displayName,
      scopes: this.definition.requiredScopes,
      verified: true,
      metadata: {
        apiRevision: config.KLAVIYO_API_REVISION,
        keyFingerprint: fingerprint,
      },
      detail: `Verified Klaviyo read access (${config.KLAVIYO_API_REVISION}).`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const apiKey = this.key(input);
    const headers = this.headers(apiKey);
    const resources: SyncResult['resources'] = [];
    const metrics: NormalizedMetric[] = [];
    const observations: NormalizedObservation[] = [];
    const accountId = input.account.externalAccountId;
    const since = isoDay(daysAgo(30));
    const until = isoDay(new Date());

    // ---- Campaigns -------------------------------------------------------
    const campaigns = await this.readAll(
      `${KLAVIYO_API}/campaigns?page[size]=50&sort=-created_at`,
      headers,
      3
    );
    resources.push({
      resource: 'campaigns',
      status: 'succeeded',
      recordsRead: campaigns.rows.length,
      recordsWritten: campaigns.rows.length,
      recordsSkipped: campaigns.pagesSkipped,
      detail: campaigns.pagesSkipped
        ? `Additional page(s) were not read to stay within the request budget.`
        : undefined,
    });

    const campaignRows = campaigns.rows.map((row: any) => {
      const attributes = row?.attributes || {};
      return {
        id: String(row?.id || ''),
        name: String(attributes.name || 'Campaign'),
        status: String(attributes.status || 'unknown'),
        sendTime: attributes.send_time ? String(attributes.send_time) : null,
        createdAt: attributes.created_at ? String(attributes.created_at) : null,
      };
    });

    const sent = campaignRows.filter((c) => c.status === 'Sent').length;
    const draft = campaignRows.filter((c) => c.status === 'Draft').length;
    const scheduled = campaignRows.filter((c) => c.status === 'Scheduled').length;

    if (campaignRows.length > 0) {
      const common = {
        entityType: 'email_account' as const,
        entityExternalId: accountId,
        windowStart: since,
        windowEnd: until,
        reliability: 'high' as const,
        dimensions: { provider: 'klaviyo' },
      };
      metrics.push(
        { ...common, metric: 'email_campaigns_total', value: campaignRows.length, unit: 'count' },
        { ...common, metric: 'email_campaigns_sent', value: sent, unit: 'count' },
        { ...common, metric: 'email_campaigns_draft', value: draft, unit: 'count' },
        { ...common, metric: 'email_campaigns_scheduled', value: scheduled, unit: 'count' }
      );
      observations.push({
        entityType: 'email_account',
        entityId: accountId,
        text:
          `Klaviyo returned ${campaignRows.length} campaign(s): ${sent} sent, ${draft} draft, ${scheduled} scheduled. ` +
          `No profile-level data was requested.`,
        metrics: { total: campaignRows.length, sent, draft, scheduled },
        reliability: 'high',
        freshnessHours: 24,
      });
    }

    // ---- Audiences -------------------------------------------------------
    const lists = await this.readAll(
      `${KLAVIYO_API}/lists?additional-fields[list]=profile_count&page[size]=50`,
      headers,
      2
    );
    let audienceMembers = 0;
    let audienceCount = 0;
    for (const row of lists.rows) {
      const count = Number(row?.attributes?.profile_count ?? NaN);
      if (Number.isFinite(count)) audienceMembers += count;
      if (row?.id) audienceCount += 1;
    }
    resources.push({
      resource: 'audiences',
      status: lists.rows.length > 0 ? 'succeeded' : 'skipped',
      recordsRead: lists.rows.length,
      recordsWritten: lists.rows.length,
      recordsSkipped: lists.pagesSkipped,
      detail:
        lists.rows.length === 0
          ? 'Klaviyo returned no lists; audience size is reported as absent.'
          : `${audienceCount} list(s) with ${audienceMembers} total profile count reported by Klaviyo.`,
    });
    if (lists.rows.length > 0) {
      const common = {
        entityType: 'email_account' as const,
        entityExternalId: accountId,
        windowStart: since,
        windowEnd: until,
        reliability: 'high' as const,
        dimensions: { provider: 'klaviyo' },
      };
      metrics.push(
        { ...common, metric: 'email_lists', value: audienceCount, unit: 'count' },
        { ...common, metric: 'audience_members', value: audienceMembers, unit: 'count' }
      );
    }

    // ---- Performance (best effort, never invented) -----------------------
    const conversionMetricId = await this.findConversionMetric(headers);
    if (!conversionMetricId) {
      resources.push({
        resource: 'performance',
        status: 'skipped',
        recordsRead: 0,
        recordsWritten: 0,
        recordsSkipped: 0,
        detail:
          'No conversion metric (for example "Placed Order") was returned by Klaviyo, so campaign performance is unavailable rather than zero.',
      });
    } else {
      const report = await this.campaignReport(headers, conversionMetricId);
      if (!report) {
        resources.push({
          resource: 'performance',
          status: 'skipped',
          recordsRead: 0,
          recordsWritten: 0,
          recordsSkipped: 0,
          detail:
            'Klaviyo did not return a campaign values report for the last 30 days; performance is unavailable.',
        });
      } else {
        let opens = 0;
        let clicks = 0;
        let recipients = 0;
        let revenue = 0;
        let reported = 0;
        for (const result of report) {
          const stats = result?.statistics || {};
          recipients += Number(stats.recipients ?? 0);
          if (stats.open_rate !== undefined) opens += Number(stats.open_rate ?? 0);
          if (stats.click_rate !== undefined) clicks += Number(stats.click_rate ?? 0);
          if (stats.conversion_value !== undefined) revenue += Number(stats.conversion_value ?? 0);
          reported += 1;
        }
        const common = {
          entityType: 'email_account' as const,
          entityExternalId: accountId,
          windowStart: since,
          windowEnd: until,
          reliability: 'high' as const,
          dimensions: { provider: 'klaviyo', conversionMetricId },
        };
        metrics.push(
          { ...common, metric: 'email_recipients', value: recipients, unit: 'count' },
          { ...common, metric: 'email_open_rate', value: reported > 0 ? Number((opens / reported).toFixed(4)) : 0, unit: 'ratio' },
          { ...common, metric: 'email_click_rate', value: reported > 0 ? Number((clicks / reported).toFixed(4)) : 0, unit: 'ratio' },
          { ...common, metric: 'email_revenue', value: Number(revenue.toFixed(2)), unit: 'account_currency' }
        );
        observations.push({
          entityType: 'email_account',
          entityId: accountId,
          text:
            `Klaviyo reported ${recipients} campaign recipient(s) and ${revenue.toFixed(2)} conversion value ` +
            `across ${reported} campaign grouping(s) in the last 30 days.`,
          metrics: { recipients, conversionValue: Number(revenue.toFixed(2)), groupings: reported },
          reliability: 'high',
          freshnessHours: 24,
        });
        resources.push({
          resource: 'performance',
          status: 'succeeded',
          recordsRead: report.length,
          recordsWritten: report.length,
          recordsSkipped: 0,
        });
      }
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
      return { health: 'disconnected', detail: 'Disconnected; the stored API key was removed.' };
    }
    if (account.status === 'error') {
      return {
        health: 'error',
        detail: account.error?.message || 'The last Klaviyo read failed. Retry the sync or reconnect.',
      };
    }
    return { health: 'connected', detail: 'API key stored. Run a sync to verify Klaviyo still accepts it.' };
  }

  private async findConversionMetric(headers: Record<string, string>): Promise<string | null> {
    try {
      const res = await this.http.getJson(`${KLAVIYO_API}/metrics?page[size]=50`, { headers });
      if (res.status !== 200) return null;
      const rows: any[] = Array.isArray(res.body?.data) ? res.body.data : [];
      const preferred = rows.find((row) => /placed order/i.test(String(row?.attributes?.name || '')));
      return preferred?.id ? String(preferred.id) : null;
    } catch {
      return null;
    }
  }

  private async campaignReport(
    headers: Record<string, string>,
    conversionMetricId: string
  ): Promise<any[] | null> {
    if (!this.http.postJson) return null;
    try {
      const res = await this.http.postJson(
        `${KLAVIYO_API}/campaign-values-reports`,
        {
          data: {
            type: 'campaign-values-report',
            attributes: {
              timeframe: { key: 'last_30_days' },
              conversion_metric_id: conversionMetricId,
              statistics: ['recipients', 'open_rate', 'click_rate', 'conversion_value'],
              group_by: ['campaign_id'],
            },
          },
        },
        { headers }
      );
      if (res.status !== 200) return null;
      const results = res.body?.data?.attributes?.results;
      return Array.isArray(results) ? results : null;
    } catch {
      return null;
    }
  }

  private async readAll(
    url: string,
    headers: Record<string, string>,
    maxPages: number
  ): Promise<{ rows: any[]; pagesSkipped: number }> {
    let next: string | null = url;
    const rows: any[] = [];
    let pages = 0;
    let pagesSkipped = 0;
    while (next && pages < maxPages) {
      const res = await this.http.getJson(next, { headers });
      if (res.status !== 200) throw this.mapError(res, 'listing read');
      rows.push(...(Array.isArray(res.body?.data) ? res.body.data : []));
      pages += 1;
      const candidate = res.body?.links?.next;
      next =
        typeof candidate === 'string' && (() => {
          try {
            return new URL(candidate).host === KLAVIYO_HOST;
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

  private mapError(
    res: { status: number; body: any },
    read: string
  ): ConnectorAuthError | ConnectorRateLimitError {
    const message =
      res.body?.errors?.[0]?.detail ||
      res.body?.message ||
      `Klaviyo ${read} failed (HTTP ${res.status}).`;
    if (res.status === 429) return new ConnectorRateLimitError(message);
    return new ConnectorAuthError(message);
  }
}

export const klaviyoConnector = new KlaviyoConnector();
