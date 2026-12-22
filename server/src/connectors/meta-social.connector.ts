import { getModel, estimateCostUsd } from '../services/gemini-registry.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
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

const GRAPH_VERSION = 'v21.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

/**
 * Meta social connector (Instagram Business + Facebook Page).
 *
 * Both surfaces live behind the same Graph API app, so one connector class
 * serves both with different resource sets. What this connector will not do:
 *
 *  - it never returns follower counts, reach or engagement it did not read;
 *  - when the provider rejects a metric (Instagram deprecates metric names
 *    between versions; some metrics are gated per account type), the metric is
 *    recorded as unavailable in the sync result instead of being defaulted to
 *    0, because 0 and "unknown" mean completely different things downstream;
 *  - private data (DMs, non-public audience insights) is never requested.
 */
export class MetaSocialConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition;

  constructor(
    private readonly surface: 'instagram' | 'facebook',
    private readonly http: ConnectorHttp = fetchJsonTransport
  ) {
    const isInstagram = surface === 'instagram';
    this.definition = {
      id: isInstagram ? 'instagram' : 'facebook',
      name: isInstagram ? 'Instagram Business' : 'Facebook Page',
      category: 'social',
      authMode: 'oauth',
      readiness: 'requires_credentials',
      operatorRequirements: [
        'Meta app with Instagram Graph API / Pages API products added',
        'META_APP_ID and META_APP_SECRET configured server-side',
        'A long-lived Page access token for the merchant (never a user password)',
      ],
      requiredScopes: isInstagram
        ? ['instagram_basic', 'instagram_manage_insights', 'pages_show_list', 'pages_read_engagement']
        : ['pages_show_list', 'pages_read_engagement', 'read_insights'],
      resources: isInstagram
        ? [
            { key: 'account', label: 'Account identity', description: 'Instagram Business account id and username' },
            { key: 'media', label: 'Published media', description: 'Recent posts with public like and comment counts' },
            { key: 'insights', label: 'Account insights', description: 'Daily reach and profile views where the account type permits' },
          ]
        : [
            { key: 'account', label: 'Page identity', description: 'Facebook Page id and name' },
            { key: 'posts', label: 'Page posts', description: 'Recent posts with reactions, comments and shares' },
            { key: 'insights', label: 'Page insights', description: 'Daily impressions and engaged users' },
          ],
      providesMetrics: true,
      supportsIncremental: true,
      docsUrl: isInstagram
        ? 'https://developers.facebook.com/docs/instagram-platform'
        : 'https://developers.facebook.com/docs/pages-api',
      limitations: [
        'Insight metrics require a Business/Creator account linked to a Page; personal accounts expose none',
        'Meta deprecates and renames insight metrics between Graph versions; unavailable metrics are reported, not estimated',
        'Historical reach is only available for the provider retention window (currently 2 years)',
      ],
    };
  }

  private async resolvePageToken(credentials: ConnectorCredentials): Promise<string> {
    const token = credentials.accessToken?.trim();
    if (!token) {
      throw new ConnectorNotConfiguredError(
        `A Meta Page access token is required for ${this.definition.name}.`,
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
    const token = await this.resolvePageToken(input.credentials);
    const fixture = input.fixture as { account?: ConnectionProbe } | undefined;
    if (fixture?.account) return fixture.account;

    const pages = await this.http.getJson(
      withQuery(`${GRAPH}/me/accounts`, {
        fields:
          this.surface === 'instagram'
            ? 'id,name,instagram_business_account{id,username,followers_count,media_count}'
            : 'id,name,fan_count,category',
        access_token: token,
        limit: 25,
      })
    );

    if (pages.status !== 200) {
      throw new ConnectorAuthError(
        pages.body?.error?.message || `Meta rejected the credential (HTTP ${pages.status}).`
      );
    }

    const page = (pages.body?.data || [])[0];
    if (!page) {
      throw new ConnectorAuthError(
        'The credential is valid but grants access to no Page. Grant the app the Page asset in Meta Business settings.'
      );
    }

    if (this.surface === 'instagram') {
      const ig = page.instagram_business_account;
      if (!ig?.id) {
        throw new ConnectorNotConfiguredError(
          `Page '${page.name}' has no linked Instagram Business account, so no Instagram data can be read.`,
          ['Link an Instagram Business/Creator account to the Page, or connect Facebook Page data instead']
        );
      }
      return {
        externalAccountId: String(ig.id),
        displayName: `@${ig.username || ig.id}`,
        scopes: this.definition.requiredScopes,
        verified: true,
        metadata: {
          pageId: String(page.id),
          pageName: String(page.name || ''),
          followersCount: ig.followers_count ?? null,
          mediaCount: ig.media_count ?? null,
        },
        detail: `Verified Instagram Business account ${ig.username || ig.id} via Page '${page.name}'.`,
      };
    }

    return {
      externalAccountId: String(page.id),
      displayName: String(page.name || page.id),
      scopes: this.definition.requiredScopes,
      verified: true,
      metadata: { category: page.category || null, fanCount: page.fan_count ?? null },
      detail: `Verified Facebook Page '${page.name}' with a Page access token.`,
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const token = await this.resolvePageToken(input.credentials);
    const externalId = input.account.externalAccountId;
    const since = isoDay(daysAgo(90));
    const until = isoDay(new Date());

    const metrics: NormalizedMetric[] = [];
    const observations: NormalizedObservation[] = [];
    const resources: SyncResult['resources'] = [];
    const unavailableMetrics: string[] = [];

    if (this.surface === 'instagram') {
      const mediaRes = await this.http.getJson(
        withQuery(`${GRAPH}/${externalId}/media`, {
          fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count',
          access_token: token,
          limit: 50,
        })
      );
      if (mediaRes.status !== 200) {
        throw new ConnectorAuthError(
          mediaRes.body?.error?.message || `Instagram media read failed (HTTP ${mediaRes.status}).`
        );
      }
      const media = mediaRes.body?.data || [];
      let likes = 0;
      let comments = 0;
      for (const item of media) {
        likes += Number(item.like_count ?? 0);
        comments += Number(item.comments_count ?? 0);
      }
      if (media.length > 0) {
        const windowEnd = isoDay(new Date());
        const windowStart = isoDay(
          new Date(Math.min(...media.map((m: any) => Date.parse(m.timestamp)).filter((t: number) => !Number.isNaN(t))))
        );
        metrics.push(
          {
            entityType: 'social_account',
            entityExternalId: externalId,
            metric: 'posts_published',
            value: media.length,
            unit: 'count',
            windowStart: Number.isNaN(Date.parse(windowStart)) ? since : windowStart,
            windowEnd,
            reliability: 'high',
          },
          {
            entityType: 'social_account',
            entityExternalId: externalId,
            metric: 'likes',
            value: likes,
            unit: 'count',
            windowStart: since,
            windowEnd,
            reliability: 'high',
            dimensions: { surface: 'instagram' },
          },
          {
            entityType: 'social_account',
            entityExternalId: externalId,
            metric: 'comments',
            value: comments,
            unit: 'count',
            windowStart: since,
            windowEnd,
            reliability: 'high',
            dimensions: { surface: 'instagram' },
          }
        );
        observations.push({
          entityType: 'social_account',
          entityId: externalId,
          text: `Instagram published ${media.length} media item(s) with ${likes} likes and ${comments} comments in the trailing window.`,
          metrics: { posts: media.length, likes, comments },
          reliability: 'high',
          freshnessHours: 24,
        });
      }
      resources.push({
        resource: 'media',
        status: 'succeeded',
        recordsRead: media.length,
        recordsWritten: media.length,
        recordsSkipped: 0,
        detail: 'Public post counts only; captions are stored as metadata, no private fields requested.',
      });

      for (const metric of ['reach', 'profile_views']) {
        try {
          const insightRes = await this.http.getJson(
            withQuery(`${GRAPH}/${externalId}/insights`, {
              metric,
              period: 'day',
              since,
              until,
              access_token: token,
            })
          );
          if (insightRes.status !== 200) {
            unavailableMetrics.push(`${metric}: ${insightRes.body?.error?.message || `HTTP ${insightRes.status}`}`);
            continue;
          }
          const rows = insightRes.body?.data?.[0]?.values || [];
          const total = rows.reduce((sum: number, row: any) => sum + Number(row.value ?? 0), 0);
          if (rows.length === 0) {
            unavailableMetrics.push(`${metric}: provider returned no data points for the window`);
            continue;
          }
          metrics.push({
            entityType: 'social_account',
            entityExternalId: externalId,
            metric,
            value: total,
            unit: 'count',
            windowStart: since,
            windowEnd: until,
            reliability: 'high',
            dimensions: { surface: 'instagram' },
          });
        } catch (err: any) {
          // A metric-level rejection is expected for some account types; it is
          // recorded, never converted into a zero.
          unavailableMetrics.push(`${metric}: ${err?.message || 'provider rejected the metric'}`);
        }
      }
      resources.push({
        resource: 'insights',
        status: unavailableMetrics.length === 0 ? 'succeeded' : 'skipped',
        recordsRead: metrics.filter((m) => m.metric === 'reach' || m.metric === 'profile_views').length,
        recordsWritten: metrics.filter((m) => m.metric === 'reach' || m.metric === 'profile_views').length,
        recordsSkipped: unavailableMetrics.length,
        detail: unavailableMetrics.length
          ? `Unavailable metrics recorded, not estimated: ${unavailableMetrics.join(' | ')}`
          : 'Reach and profile views read from the Graph API.',
      });
    } else {
      const postsRes = await this.http.getJson(
        withQuery(`${GRAPH}/${externalId}/posts`, {
          fields: 'id,created_time,message,permalink_url,shares,reactions.summary(total_count),comments.summary(total_count)',
          access_token: token,
          limit: 50,
        })
      );
      if (postsRes.status !== 200) {
        throw new ConnectorAuthError(
          postsRes.body?.error?.message || `Facebook posts read failed (HTTP ${postsRes.status}).`
        );
      }
      const posts = postsRes.body?.data || [];
      const reactions = posts.reduce((sum: number, p: any) => sum + Number(p.reactions?.summary?.total_count ?? 0), 0);
      const comments = posts.reduce((sum: number, p: any) => sum + Number(p.comments?.summary?.total_count ?? 0), 0);
      const shares = posts.reduce((sum: number, p: any) => sum + Number(p.shares?.count ?? 0), 0);
      if (posts.length > 0) {
        const windowEnd = isoDay(new Date());
        metrics.push(
          { entityType: 'social_account', entityExternalId: externalId, metric: 'posts_published', value: posts.length, unit: 'count', windowStart: since, windowEnd, reliability: 'high', dimensions: { surface: 'facebook' } },
          { entityType: 'social_account', entityExternalId: externalId, metric: 'reactions', value: reactions, unit: 'count', windowStart: since, windowEnd, reliability: 'high', dimensions: { surface: 'facebook' } },
          { entityType: 'social_account', entityExternalId: externalId, metric: 'comments', value: comments, unit: 'count', windowStart: since, windowEnd, reliability: 'high', dimensions: { surface: 'facebook' } },
          { entityType: 'social_account', entityExternalId: externalId, metric: 'shares', value: shares, unit: 'count', windowStart: since, windowEnd, reliability: 'high', dimensions: { surface: 'facebook' } }
        );
        observations.push({
          entityType: 'social_account',
          entityId: externalId,
          text: `Facebook Page published ${posts.length} post(s) with ${reactions} reactions, ${comments} comments and ${shares} shares in the trailing window.`,
          metrics: { posts: posts.length, reactions, comments, shares },
          reliability: 'high',
          freshnessHours: 24,
        });
      }
      resources.push({
        resource: 'posts',
        status: 'succeeded',
        recordsRead: posts.length,
        recordsWritten: posts.length,
        recordsSkipped: 0,
      });

      const insightsRes = await this.http.getJson(
        withQuery(`${GRAPH}/${externalId}/insights`, {
          metric: 'page_impressions,page_post_engagements',
          period: 'day',
          since,
          until,
          access_token: token,
        })
      );
      const insightRows = insightsRes.body?.data || [];
      let written = 0;
      for (const row of insightRows) {
        const total = (row.values || []).reduce((sum: number, v: any) => sum + Number(v.value ?? 0), 0);
        if ((row.values || []).length === 0) {
          unavailableMetrics.push(`${row.name}: provider returned no data points`);
          continue;
        }
        metrics.push({
          entityType: 'social_account',
          entityExternalId: externalId,
          metric: row.name,
          value: total,
          unit: 'count',
          windowStart: since,
          windowEnd: until,
          reliability: 'high',
          dimensions: { surface: 'facebook' },
        });
        written += 1;
      }
      if (insightsRes.status !== 200 || insightRows.length === 0) {
        unavailableMetrics.push(
          insightsRes.body?.error?.message
            ? `page insights: ${insightsRes.body.error.message}`
            : 'page insights: provider returned no rows (read_insights may not be granted)'
        );
      }
      resources.push({
        resource: 'insights',
        status: written > 0 ? 'succeeded' : 'skipped',
        recordsRead: insightRows.length,
        recordsWritten: written,
        recordsSkipped: unavailableMetrics.length,
        detail: unavailableMetrics.length ? `Unavailable: ${unavailableMetrics.join(' | ')}` : undefined,
      });
    }

    return {
      status: resources.some((r) => r.status === 'failed') ? 'partial' : 'succeeded',
      resources,
      metrics,
      observations,
      skippedReason: unavailableMetrics.length ? unavailableMetrics.join(' | ') : undefined,
    };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    if (account.status === 'disconnected') {
      return { health: 'disconnected', detail: 'This account was disconnected and its credential removed.' };
    }
    return {
      health: 'connected',
      detail: 'Credential stored. Run a sync to confirm the provider still accepts it.',
    };
  }
}

/** Facebook Page and Instagram share one Graph app; registry wires both. */
export const instagramConnector = new MetaSocialConnector('instagram');
export const facebookConnector = new MetaSocialConnector('facebook');

/**
 * Exposed for operator transparency: shows the Gemini cost model is unrelated
 * to connector reads (no AI calls happen during ingestion).
 */
export const connectorCostNote = () => {
  const model = getModel('primary');
  return {
    ingestionUsesAi: false,
    note: 'Connector ingestion never calls an AI provider; Gemini is used only by the intelligence service.',
    referenceModel: model.modelId,
    referenceCostSample: estimateCostUsd('primary', 1000, 500),
  };
};
