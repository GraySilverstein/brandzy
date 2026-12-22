import type { ConnectorDefinition, DataSourceConnector } from './types.js';
import { shopifyConnector } from './shopify.connector.js';
import { wooCommerceConnector } from './woocommerce.connector.js';
import { instagramConnector, facebookConnector } from './meta-social.connector.js';
import { metaAdsConnector } from './meta-ads.connector.js';
import { googleAdsConnector } from './google-ads.connector.js';
import { klaviyoConnector } from './klaviyo.connector.js';
import { manualContextConnector, csvImportConnector } from './manual.connector.js';
import { tiktokConnector, brevoConnector, websiteAnalyticsConnector } from './unavailable.connector.js';

/**
 * The single registry of business data sources.
 *
 * Ordering is intentional: implemented sources first, so the UI lists what a
 * merchant can actually connect before what is still gated.
 */
const CONNECTORS: DataSourceConnector[] = [
  shopifyConnector,
  wooCommerceConnector,
  manualContextConnector,
  csvImportConnector,
  instagramConnector,
  facebookConnector,
  metaAdsConnector,
  googleAdsConnector,
  klaviyoConnector,
  websiteAnalyticsConnector,
  brevoConnector,
  tiktokConnector,
];

const BY_ID = new Map(CONNECTORS.map((c) => [c.definition.id, c]));

export function listConnectorDefinitions(): ConnectorDefinition[] {
  return CONNECTORS.map((c) => c.definition);
}

export function getConnector(id: string): DataSourceConnector | null {
  return BY_ID.get(id) || null;
}

export function requireConnector(id: string): DataSourceConnector {
  const connector = getConnector(id);
  if (!connector) {
    const known = CONNECTORS.map((c) => c.definition.id).join(', ');
    throw new Error(`Unknown connector '${id}'. Known connectors: ${known}`);
  }
  return connector;
}

export function listConnectorIds(): string[] {
  return [...BY_ID.keys()];
}
