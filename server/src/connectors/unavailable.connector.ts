import {
  ConnectorNotConfiguredError,
  type ConnectionProbe,
  type ConnectorAccountRow,
  type ConnectorDefinition,
  type ConnectorHealth,
  type DataSourceConnector,
  type SyncInput,
  type SyncResult,
} from './types.js';

/**
 * A connector whose provider integration is not built yet.
 *
 * It exists so the platform can (a) list the source honestly, (b) tell the
 * operator exactly what approval or credential is missing, and (c) refuse to
 * sync instead of returning invented data. `connect` and `sync` throw with the
 * unmet requirement; nothing is ever written to the metric store from here.
 */
export class UnavailableConnector implements DataSourceConnector {
  constructor(public readonly definition: ConnectorDefinition) {}

  public async connect(): Promise<ConnectionProbe> {
    throw new ConnectorNotConfiguredError(
      `${this.definition.name} cannot be connected yet: ${
        this.definition.readiness === 'requires_app_review'
          ? 'the provider application is still under review'
          : 'the required credentials are not configured'
      }.`,
      this.definition.operatorRequirements
    );
  }

  public async sync(_input: SyncInput): Promise<SyncResult> {
    throw new ConnectorNotConfiguredError(
      `${this.definition.name} sync is not available. Brandzy will not substitute sample or estimated data.`,
      this.definition.operatorRequirements
    );
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    if (account.status === 'disconnected') {
      return { health: 'disconnected', detail: 'Disconnected.' };
    }
    return {
      health: this.definition.readiness === 'requires_app_review' ? 'unavailable' : 'requires_credentials',
      detail:
        this.definition.readiness === 'requires_app_review'
          ? `${this.definition.name} requires provider application approval before any data can be read.`
          : `${this.definition.name} requires operator credentials before any data can be read.`,
    };
  }
}

const TIKTOK: ConnectorDefinition = {
  id: 'tiktok',
  name: 'TikTok Business',
  category: 'social',
  authMode: 'oauth',
  readiness: 'requires_app_review',
  operatorRequirements: [
    'TikTok for Business developer app approved for the Business API',
    'TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET configured server-side',
    'Merchant authorizes the app for their TikTok account',
  ],
  requiredScopes: ['user.info.basic', 'video.list'],
  resources: [
    { key: 'videos', label: 'Published videos', description: 'Video performance for authorized accounts' },
  ],
  providesMetrics: true,
  supportsIncremental: true,
  docsUrl: 'https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info',
  limitations: [
    'TikTok Business API access requires app review and an approved use case; until then no read is possible',
    'Audience insights are restricted to approved advertiser accounts',
  ],
};

const BREVO: ConnectorDefinition = {
  id: 'brevo',
  name: 'Brevo Email Campaigns',
  category: 'email',
  authMode: 'api_key',
  readiness: 'requires_credentials',
  operatorRequirements: [
    'BREVO_API_KEY configured server-side with campaign read access',
    'At least one sent campaign in the Brevo account',
  ],
  requiredScopes: [],
  resources: [
    { key: 'campaigns', label: 'Email campaigns', description: 'Sent campaigns and their aggregate statistics' },
  ],
  providesMetrics: true,
  supportsIncremental: true,
  docsUrl: 'https://developers.brevo.com/reference/get-email-campaigns',
  limitations: [
    'Transactional email statistics are separate from marketing campaign statistics in Brevo',
    'Open rates are affected by provider privacy proxies; Brandzy reports them as provider-reported',
  ],
};

const WEBSITE_ANALYTICS: ConnectorDefinition = {
  id: 'website_analytics',
  name: 'Website Analytics (GA4)',
  category: 'analytics',
  authMode: 'oauth',
  readiness: 'requires_credentials',
  operatorRequirements: [
    'GA4 OAuth client configured server-side',
    'Merchant grants read access to the GA4 property id',
  ],
  requiredScopes: ['https://www.googleapis.com/auth/analytics.readonly'],
  resources: [{ key: 'traffic', label: 'Traffic', description: 'Sessions, users and conversion events' }],
  providesMetrics: true,
  supportsIncremental: true,
  docsUrl: 'https://developers.google.com/analytics/devguides/reporting/data/v1',
  limitations: [
    'GA4 Data API access requires an OAuth client and property-level read grant',
    'Event-level personal identifiers are never requested',
  ],
};

export const tiktokConnector = new UnavailableConnector(TIKTOK);
export const brevoConnector = new UnavailableConnector(BREVO);
export const websiteAnalyticsConnector = new UnavailableConnector(WEBSITE_ANALYTICS);
