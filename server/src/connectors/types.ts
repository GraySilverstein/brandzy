/**
 * Brandzy multi-source connector contract.
 *
 * One interface, one lifecycle for every business data source. A connector is
 * responsible only for talking to its provider and returning NORMALIZED data;
 * persistence, tenant scoping, idempotency, audit and evidence recording are
 * owned by ConnectorService so no connector can bypass them.
 *
 * Honesty rules encoded in the types (not just in prose):
 *  - `readiness` states whether the provider integration is actually
 *    implemented, not whether the merchant has credentials.
 *  - `ConnectorHealth` distinguishes "no credential", "not implemented" and
 *    "provider error"; a connector can never report `connected` without a
 *    verified credential.
 *  - a sync either returns data it actually read, or throws
 *    `ConnectorNotConfiguredError` / `ConnectorAuthError`. It must never
 *    return sample data.
 */

export type ConnectorCategory =
  | 'commerce'
  | 'social'
  | 'advertising'
  | 'email'
  | 'analytics'
  | 'manual';

export type ConnectorAuthMode = 'oauth' | 'admin_token' | 'api_key' | 'csv' | 'none';

/** Whether the provider integration exists in this codebase. */
export type ConnectorReadiness =
  | 'implemented'
  | 'requires_credentials'
  | 'requires_app_review'
  | 'not_implemented';

/** Merchant-facing connection state. Never inferred from a stored token alone. */
export type ConnectorHealth =
  | 'connected'
  | 'degraded'
  | 'not_connected'
  | 'requires_credentials'
  | 'unavailable'
  | 'error'
  | 'disconnected';

export type ConnectorSyncMode = 'initial' | 'incremental' | 'manual' | 'webhook';

export type ConnectorSyncStatus = 'running' | 'succeeded' | 'partial' | 'failed' | 'skipped';

export type SourceReliability = 'high' | 'medium' | 'low' | 'unverified';

export interface ConnectorResourceSpec {
  /** Stable key used in sync state and run results (e.g. 'products'). */
  key: string;
  label: string;
  description: string;
}

export interface ConnectorDefinition {
  id: string;
  name: string;
  category: ConnectorCategory;
  authMode: ConnectorAuthMode;
  readiness: ConnectorReadiness;
  /** What the connector needs from the operator (app, API key, approval). */
  operatorRequirements: string[];
  /** Scopes requested from the merchant, exactly as the provider names them. */
  requiredScopes: string[];
  resources: ConnectorResourceSpec[];
  providesMetrics: boolean;
  supportsIncremental: boolean;
  docsUrl?: string;
  /** Honest, provider-specific limitations (approval gates, metric coverage). */
  limitations: string[];
}

export interface ConnectorCredentials {
  accessToken?: string;
  refreshToken?: string;
  /** ISO timestamp at which accessToken is expected to expire (Google). */
  tokenExpiresAt?: string;
  apiKey?: string;
  /** Provider-specific extras (ad account id, customer id, domain...). */
  extras?: Record<string, string>;
}

export interface ConnectorAccountRow {
  id: string;
  organizationId: string;
  connectorId: string;
  category: ConnectorCategory;
  externalAccountId: string;
  displayName: string;
  status: 'pending' | 'connected' | 'degraded' | 'error' | 'disconnected';
  verification: 'verified' | 'unverified' | 'failed';
  scopes: string[];
  lastSyncAt?: string;
  lastSyncStatus?: string;
  metadata: Record<string, unknown>;
  error?: { code: string; message: string };
}

export interface NormalizedMetric {
  entityType: string;
  entityExternalId?: string;
  entityLocalId?: string;
  metric: string;
  value: number;
  unit: string;
  windowStart: string;
  windowEnd: string;
  dimensions?: Record<string, string | number>;
  reliability?: SourceReliability;
}

export interface NormalizedObservation {
  entityType: string;
  entityId: string;
  text: string;
  metrics?: Record<string, number | string>;
  reliability?: SourceReliability;
  freshnessHours?: number;
}

export interface ResourceSyncResult {
  resource: string;
  status: 'succeeded' | 'skipped' | 'failed';
  recordsRead: number;
  recordsWritten: number;
  recordsSkipped: number;
  cursor?: string | null;
  detail?: string;
}

export interface ConnectionProbe {
  externalAccountId: string;
  displayName: string;
  scopes: string[];
  /** Provider-verified identity, not merely presence of a token. */
  verified: boolean;
  metadata?: Record<string, unknown>;
  detail?: string;
}

export interface SyncResult {
  status: Exclude<ConnectorSyncStatus, 'running' | 'failed'>;
  resources: ResourceSyncResult[];
  metrics: NormalizedMetric[];
  observations: NormalizedObservation[];
  skippedReason?: string;
}

export interface SyncInput {
  organizationId: string;
  account: ConnectorAccountRow;
  mode: ConnectorSyncMode;
  correlationId?: string;
  credentials: ConnectorCredentials;
  /** Test injection only — never populated from a request body. */
  fixture?: unknown;
}

export interface DataSourceConnector {
  readonly definition: ConnectorDefinition;

  /**
   * Proves the credential works and returns the provider identity.
   * Must throw when the credential is invalid; never a success stub.
   */
  connect(input: {
    organizationId: string;
    credentials: ConnectorCredentials;
    correlationId?: string;
    /** Authenticated user performing the connection (audit attribution). */
    actorUserId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe>;

  /** Reads authoritative data and returns it normalized. */
  sync(input: SyncInput): Promise<SyncResult>;

  /** Reports whether the stored account still works (used by status/sweep). */
  health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }>;
}

export class ConnectorNotConfiguredError extends Error {
  public readonly code = 'CONNECTOR_NOT_CONFIGURED';
  public readonly requirements: string[];
  constructor(message: string, requirements: string[] = []) {
    super(message);
    this.name = 'ConnectorNotConfiguredError';
    this.requirements = requirements;
  }
}

export class ConnectorAuthError extends Error {
  public readonly code = 'CONNECTOR_AUTH_FAILED';
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorAuthError';
  }
}

export class ConnectorRateLimitError extends Error {
  public readonly code = 'CONNECTOR_RATE_LIMITED';
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorRateLimitError';
  }
}

/** Minimal transport seam so provider clients are testable without network. */
export interface ConnectorHttp {
  getJson(url: string, init?: { headers?: Record<string, string>; timeoutMs?: number }): Promise<{
    status: number;
    body: any;
  }>;
  /** Providers that use POST-based query APIs (Google Ads) opt in here. */
  postJson?(
    url: string,
    body: unknown,
    init?: { headers?: Record<string, string>; timeoutMs?: number }
  ): Promise<{ status: number; body: any }>;
}
