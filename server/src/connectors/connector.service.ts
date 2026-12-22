import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { evidenceLedgerService } from '../engine/evidence-ledger.service.js';
import { openSecret, sealSecret, secretFingerprint } from '../lib/secret-box.js';
import { listConnectorDefinitions, requireConnector } from './registry.js';
import {
  ConnectorAuthError,
  ConnectorNotConfiguredError,
  ConnectorRateLimitError,
  type ConnectorAccountRow,
  type ConnectorCategory,
  type ConnectorCredentials,
  type ConnectorDefinition,
  type ConnectorHealth,
  type ConnectorSyncMode,
  type NormalizedMetric,
  type SyncResult,
} from './types.js';

export interface ConnectorStatusView {
  connectorId: string;
  name: string;
  category: ConnectorCategory;
  readiness: ConnectorDefinition['readiness'];
  authMode: ConnectorDefinition['authMode'];
  health: ConnectorHealth;
  detail: string;
  accounts: Array<{
    id: string;
    displayName: string;
    externalAccountId: string;
    status: ConnectorAccountRow['status'];
    verification: ConnectorAccountRow['verification'];
    lastSyncAt?: string;
    lastSyncStatus?: string;
    metadata: Record<string, unknown>;
  }>;
  lastSync?: {
    id: string;
    status: string;
    mode: string;
    startedAt: string;
    finishedAt?: string;
    recordsIngested: number;
    recordsSkipped: number;
    errorMessage?: string;
  };
  requiredScopes: string[];
  operatorRequirements: string[];
  setupInstructions: string[];
  limitations: string[];
  docsUrl?: string;
  providesMetrics: boolean;
}

export interface SyncRunView {
  id: string;
  connectorId: string;
  accountId?: string;
  mode: string;
  status: string;
  startedAt: string;
  finishedAt?: string;
  resources: any[];
  recordsIngested: number;
  recordsSkipped: number;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Owns every connector side effect.
 *
 * A connector implementation only reads a provider and returns normalized
 * data; this service enforces tenant scope, credential sealing, run
 * idempotency, per-resource cursors, evidence recording, audit logging and
 * failure isolation. An exception thrown by a connector leaves previously
 * ingested data untouched.
 */
export class ConnectorService {
  public list(organizationId: string): ConnectorStatusView[] {
    const db = getDatabase();
    return listConnectorDefinitions().map((definition) => {
      const accounts = db
        .prepare(
          `SELECT id, external_account_id, display_name, status, verification, last_sync_at, last_sync_status, metadata_json, error_json
           FROM connector_accounts
           WHERE organization_id = ? AND connector_id = ?
           ORDER BY created_at DESC`
        )
        .all(organizationId, definition.id) as any[];

      const lastRun = db
        .prepare(
          `SELECT id, status, mode, started_at, finished_at, records_ingested, records_skipped, error_message
           FROM connector_sync_runs
           WHERE organization_id = ? AND connector_id = ?
           ORDER BY started_at DESC LIMIT 1`
        )
        .get(organizationId, definition.id) as any;

      const active = accounts.find((a) => a.status !== 'disconnected');
      let health: ConnectorHealth = 'not_connected';
      let detail = 'Not connected yet.';

      if (definition.readiness === 'requires_app_review') {
        health = 'unavailable';
        detail = 'Provider application approval is pending, so no data can be read.';
      } else if (definition.readiness === 'requires_credentials' && !active) {
        // The provider integration exists, but this tenant has no verified
        // account yet. Once one is stored, the account's real state below wins:
        // a connected Meta/Google/Instagram account must never be reported as
        // “needs setup” merely because the definition still needs an app.
        health = 'requires_credentials';
        detail = 'No account is connected yet. Authorize this provider to begin reading its data.';
      } else if (definition.readiness === 'not_implemented') {
        health = 'requires_credentials';
        detail = active
          ? 'Account record exists; provider credentials are still needed before data can be read.'
          : 'Operator credentials are required before this source can be connected.';
      } else if (active) {
        health = active.status === 'connected' ? 'connected' : active.status === 'degraded' ? 'degraded' : 'error';
        detail =
          active.last_sync_status === 'failed'
            ? `Last sync failed: ${JSON.parse(active.error_json || '{}')?.message || 'provider error'}`
            : active.last_sync_at
              ? `Connected. Last successful sync ${active.last_sync_at}.`
              : 'Connected. No sync has run yet.';
      }

      return {
        connectorId: definition.id,
        name: definition.name,
        category: definition.category,
        readiness: definition.readiness,
        authMode: definition.authMode,
        health,
        detail,
        accounts: accounts.map((a) => ({
          id: a.id,
          displayName: a.display_name,
          externalAccountId: a.external_account_id,
          status: a.status,
          verification: a.verification,
          lastSyncAt: a.last_sync_at || undefined,
          lastSyncStatus: a.last_sync_status || undefined,
          metadata: JSON.parse(a.metadata_json || '{}'),
        })),
        lastSync: lastRun
          ? {
              id: lastRun.id,
              status: lastRun.status,
              mode: lastRun.mode,
              startedAt: lastRun.started_at,
              finishedAt: lastRun.finished_at || undefined,
              recordsIngested: lastRun.records_ingested,
              recordsSkipped: lastRun.records_skipped,
              errorMessage: lastRun.error_message || undefined,
            }
          : undefined,
        requiredScopes: definition.requiredScopes,
        operatorRequirements: definition.operatorRequirements,
        setupInstructions: buildSetupInstructions(definition),
        limitations: definition.limitations,
        docsUrl: definition.docsUrl,
        providesMetrics: definition.providesMetrics,
      } satisfies ConnectorStatusView;
    });
  }

  public async connect(input: {
    organizationId: string;
    connectorId: string;
    credentials: ConnectorCredentials;
    actorUserId: string;
    correlationId?: string;
  }): Promise<{ accountId: string; connectorId: string; displayName: string; detail: string }> {
    const connector = requireConnector(input.connectorId);
    const probe = await connector.connect({
      organizationId: input.organizationId,
      credentials: input.credentials,
      correlationId: input.correlationId,
      actorUserId: input.actorUserId,
    });

    const db = getDatabase();
    const token = input.credentials.accessToken || input.credentials.apiKey || null;
    const refreshToken = input.credentials.refreshToken || null;
    const id = `cnx_${crypto.randomUUID()}`;

    db.prepare(
      `INSERT INTO connector_accounts (
         id, organization_id, connector_id, category, external_account_id, display_name,
         credentials_encrypted, refresh_token_encrypted, token_expires_at,
         credential_fingerprint, scopes_json, status, verification,
         verified_at, metadata_json, connected_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, datetime('now'))
       ON CONFLICT(organization_id, connector_id, external_account_id)
       DO UPDATE SET display_name = excluded.display_name,
                     credentials_encrypted = COALESCE(excluded.credentials_encrypted, connector_accounts.credentials_encrypted),
                     refresh_token_encrypted = COALESCE(excluded.refresh_token_encrypted, connector_accounts.refresh_token_encrypted),
                     credential_fingerprint = COALESCE(excluded.credential_fingerprint, connector_accounts.credential_fingerprint),
                     scopes_json = excluded.scopes_json,
                     status = excluded.status,
                     verification = excluded.verification,
                     verified_at = excluded.verified_at,
                     metadata_json = excluded.metadata_json,
                     error_json = NULL,
                     updated_at = datetime('now')`
    ).run(
      id,
      input.organizationId,
      connector.definition.id,
      connector.definition.category,
      probe.externalAccountId,
      probe.displayName,
      token ? sealSecret(token) : null,
      refreshToken ? sealSecret(refreshToken) : null,
      input.credentials.tokenExpiresAt || null,
      token ? secretFingerprint(token) : null,
      JSON.stringify(probe.scopes),
      'connected',
      probe.verified ? 'verified' : 'unverified',
      JSON.stringify(probe.metadata || {}),
      input.actorUserId
    );

    const account = db
      .prepare(
        `SELECT id FROM connector_accounts WHERE organization_id = ? AND connector_id = ? AND external_account_id = ?`
      )
      .get(input.organizationId, connector.definition.id, probe.externalAccountId) as { id: string };

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'connector.connected',
      entityType: 'connector_account',
      entityId: account.id,
      correlationId: input.correlationId,
      details: {
        connectorId: connector.definition.id,
        externalAccountId: probe.externalAccountId,
        verified: probe.verified,
        // Never the credential itself, only whether one was stored.
        credentialStored: Boolean(token),
        credentialFingerprint: token ? secretFingerprint(token) : null,
      },
    });

    return {
      accountId: account.id,
      connectorId: connector.definition.id,
      displayName: probe.displayName,
      detail: probe.detail || 'Connection verified.',
    };
  }

  /**
   * Runs a sync. Replaying the same idempotency key returns the original run
   * instead of reading the provider twice.
   */
  public async sync(input: {
    organizationId: string;
    connectorId: string;
    accountId?: string;
    mode?: ConnectorSyncMode;
    actorUserId: string;
    correlationId?: string;
    idempotencyKey?: string;
    fixture?: unknown;
  }): Promise<SyncRunView> {
    const db = getDatabase();
    const connector = requireConnector(input.connectorId);
    const mode: ConnectorSyncMode = input.mode || 'incremental';

    if (input.idempotencyKey) {
      const existing = db
        .prepare(
          `SELECT * FROM connector_sync_runs WHERE organization_id = ? AND idempotency_key = ? LIMIT 1`
        )
        .get(input.organizationId, input.idempotencyKey) as any;
      if (existing) return mapRun(existing);
    }

    const account = db
      .prepare(
        `SELECT * FROM connector_accounts
         WHERE organization_id = ? AND connector_id = ? AND status <> 'disconnected'
         ${input.accountId ? 'AND id = ?' : ''}
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(
        ...(input.accountId
          ? [input.organizationId, input.connectorId, input.accountId]
          : [input.organizationId, input.connectorId])
      ) as any;

    if (!account) {
      throw new ConnectorNotConfiguredError(
        `${connector.definition.name} is not connected for this business. Connect it before syncing.`,
        connector.definition.operatorRequirements
      );
    }

    const runId = `run_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO connector_sync_runs (
         id, organization_id, connector_id, account_id, mode, status, idempotency_key, triggered_by
       ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`
    ).run(
      runId,
      input.organizationId,
      input.connectorId,
      account.id,
      mode,
      input.idempotencyKey || null,
      input.actorUserId
    );

    const storedToken = account.credentials_encrypted ? openSecret(account.credentials_encrypted) : null;
    const storedRefresh = account.refresh_token_encrypted
      ? openSecret(account.refresh_token_encrypted)
      : null;
    const metadata = JSON.parse(account.metadata_json || '{}');
    const credentials: ConnectorCredentials = {
      accessToken: storedToken || undefined,
      refreshToken: storedRefresh || undefined,
      tokenExpiresAt: account.token_expires_at || undefined,
      extras: {
        ...(metadata.adAccountId ? { adAccountId: String(metadata.adAccountId) } : {}),
        ...(metadata.customerId ? { customerId: String(metadata.customerId) } : {}),
        ...(metadata.storeUrl ? { storeUrl: String(metadata.storeUrl) } : {}),
        ...(account.last_sync_at ? { lastSyncAt: String(account.last_sync_at) } : {}),
        ...(input.connectorId === 'shopify' ? { storeDomain: String(account.external_account_id) } : {}),
      },
    };

    try {
      const result = await connector.sync({
        organizationId: input.organizationId,
        account: mapAccountRow(account),
        mode,
        correlationId: input.correlationId,
        credentials,
        fixture: input.fixture,
      });

      const evidenceIds = this.persistResult(input.organizationId, account.id, connector.definition.id, result);

      db.prepare(
        `UPDATE connector_sync_runs
         SET status = ?, finished_at = datetime('now'), resources_json = ?,
             records_ingested = ?, records_skipped = ?, evidence_ids_json = ?, error_message = ?
         WHERE id = ? AND organization_id = ?`
      ).run(
        result.status,
        JSON.stringify(result.resources),
        result.resources.reduce((sum, r) => sum + r.recordsWritten, 0),
        result.resources.reduce((sum, r) => sum + r.recordsSkipped, 0),
        JSON.stringify(evidenceIds),
        result.skippedReason || null,
        runId,
        input.organizationId
      );

      for (const resource of result.resources) {
        this.recordResourceState(input.organizationId, account.id, connector.definition.id, resource);
      }

      db.prepare(
        `UPDATE connector_accounts
         SET last_sync_at = datetime('now'), last_sync_status = ?, status = ?, error_json = NULL, updated_at = datetime('now')
         WHERE id = ? AND organization_id = ?`
      ).run(result.status === 'succeeded' ? 'succeeded' : 'partial', result.status === 'succeeded' ? 'connected' : 'degraded', account.id, input.organizationId);

      auditService.log({
        organizationId: input.organizationId,
        userId: input.actorUserId,
        action: 'connector.synced',
        entityType: 'connector_sync_run',
        entityId: runId,
        correlationId: input.correlationId,
        details: {
          connectorId: connector.definition.id,
          mode,
          status: result.status,
          resources: result.resources.map((r) => ({ resource: r.resource, status: r.status, written: r.recordsWritten })),
          skippedReason: result.skippedReason || null,
        },
      });

      return mapRun(
        db.prepare(`SELECT * FROM connector_sync_runs WHERE id = ?`).get(runId) as any
      );
    } catch (err: any) {
      const code =
        err instanceof ConnectorNotConfiguredError
          ? err.code
          : err instanceof ConnectorAuthError
            ? err.code
            : err instanceof ConnectorRateLimitError
              ? err.code
              : 'CONNECTOR_SYNC_FAILED';

      db.prepare(
        `UPDATE connector_sync_runs
         SET status = 'failed', finished_at = datetime('now'), error_code = ?, error_message = ?
         WHERE id = ? AND organization_id = ?`
      ).run(code, String(err?.message || err).slice(0, 500), runId, input.organizationId);

      // A failed read must not be presented as freshness. Only the failure
      // counters move; cursors and last_success_at are untouched.
      db.prepare(
        `UPDATE connector_accounts
         SET last_sync_status = 'failed', status = 'error', updated_at = datetime('now'),
             error_json = ?
         WHERE id = ? AND organization_id = ?`
      ).run(
        JSON.stringify({ code, message: String(err?.message || err).slice(0, 300) }),
        account.id,
        input.organizationId
      );

      for (const resource of JSON.parse(account_resources(connector.definition.id))) {
        db.prepare(
          `INSERT INTO connector_sync_state (account_id, organization_id, connector_id, resource, last_attempt_at, consecutive_failures, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'), 1, datetime('now'))
           ON CONFLICT(account_id, resource) DO UPDATE SET
             last_attempt_at = datetime('now'),
             consecutive_failures = connector_sync_state.consecutive_failures + 1,
             updated_at = datetime('now')`
        ).run(account.id, input.organizationId, connector.definition.id, resource);
      }

      auditService.log({
        organizationId: input.organizationId,
        userId: input.actorUserId,
        action: 'connector.sync_failed',
        entityType: 'connector_sync_run',
        entityId: runId,
        correlationId: input.correlationId,
        details: { connectorId: connector.definition.id, code, message: String(err?.message || err).slice(0, 300) },
      });

      return mapRun(db.prepare(`SELECT * FROM connector_sync_runs WHERE id = ?`).get(runId) as any);
    }
  }

  public async disconnect(input: {
    organizationId: string;
    connectorId: string;
    accountId: string;
    actorUserId: string;
    correlationId?: string;
  }): Promise<{ disconnected: boolean; detail: string }> {
    const db = getDatabase();
    const account = db
      .prepare(
        `SELECT * FROM connector_accounts WHERE id = ? AND organization_id = ? AND connector_id = ?`
      )
      .get(input.accountId, input.organizationId, input.connectorId) as any;

    if (!account) {
      throw new Error('Connector account not found for this business.');
    }

    // Remove stored credentials first; the account row keeps only metadata so
    // history stays interpretable without retaining access.
    db.prepare(
      `UPDATE connector_accounts
       SET status = 'disconnected', verification = 'unverified',
           credentials_encrypted = NULL, refresh_token_encrypted = NULL,
           token_expires_at = NULL, credential_fingerprint = NULL,
           last_sync_status = 'disconnected', updated_at = datetime('now')
       WHERE id = ? AND organization_id = ?`
    ).run(input.accountId, input.organizationId);

    db.prepare(`DELETE FROM connector_sync_state WHERE account_id = ? AND organization_id = ?`).run(
      input.accountId,
      input.organizationId
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'connector.disconnected',
      entityType: 'connector_account',
      entityId: input.accountId,
      correlationId: input.correlationId,
      details: { connectorId: input.connectorId, credentialRevoked: true, cursorStateCleared: true },
    });

    return {
      disconnected: true,
      detail: 'Credential revoked, sync cursors cleared, and ingested data retained for historical accuracy.',
    };
  }

  public listRuns(organizationId: string, connectorId?: string, limit = 20): SyncRunView[] {
    const db = getDatabase();
    const rows = connectorId
      ? db
          .prepare(
            `SELECT * FROM connector_sync_runs WHERE organization_id = ? AND connector_id = ?
             ORDER BY started_at DESC LIMIT ?`
          )
          .all(organizationId, connectorId, limit)
      : db
          .prepare(`SELECT * FROM connector_sync_runs WHERE organization_id = ? ORDER BY started_at DESC LIMIT ?`)
          .all(organizationId, limit);
    return (rows as any[]).map(mapRun);
  }

  /** Metric source facts for the unified context (freshness + completeness). */
  public getSourceSummary(organizationId: string): Array<{
    connectorId: string;
    status: string;
    lastSyncAt?: string;
    metrics: number;
    lastMetricAt?: string;
  }> {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT ca.connector_id AS connector_id,
                MAX(CASE WHEN ca.status = 'connected' THEN 1 ELSE 0 END) AS connected,
                MAX(ca.last_sync_at) AS last_sync_at,
                (SELECT COUNT(*) FROM metric_observations m
                  WHERE m.organization_id = ca.organization_id AND m.connector_id = ca.connector_id) AS metric_count,
                (SELECT MAX(observed_at) FROM metric_observations m
                  WHERE m.organization_id = ca.organization_id AND m.connector_id = ca.connector_id) AS last_metric_at
         FROM connector_accounts ca
         WHERE ca.organization_id = ? AND ca.status <> 'disconnected'
         GROUP BY ca.connector_id`
      )
      .all(organizationId) as any[];

    return rows.map((r) => ({
      connectorId: r.connector_id,
      status: Number(r.connected) === 1 ? 'connected' : 'not_connected',
      lastSyncAt: r.last_sync_at || undefined,
      metrics: Number(r.metric_count ?? 0),
      lastMetricAt: r.last_metric_at || undefined,
    }));
  }

  /** Writes normalized data and returns the evidence ids it produced. */
  private persistResult(
    organizationId: string,
    accountId: string,
    connectorId: string,
    result: SyncResult
  ): string[] {
    const db = getDatabase();
    const evidenceIds: string[] = [];

    for (const metric of result.metrics) {
      upsertMetric(organizationId, accountId, connectorId, metric, db);
    }

    for (const observation of result.observations) {
      const evidence = evidenceLedgerService.recordEvidence({
        organizationId,
        entityType: observation.entityType,
        entityId: observation.entityId,
        source: connectorId,
        observationText: observation.text,
        metrics: observation.metrics,
        confidence: observation.reliability === 'high' ? 0.95 : observation.reliability === 'medium' ? 0.7 : 0.4,
        reliability: observation.reliability || 'high',
        freshnessExpiryHours: observation.freshnessHours ?? 48,
      });
      evidenceIds.push(evidence.id);
    }

    return evidenceIds;
  }

  private recordResourceState(
    organizationId: string,
    accountId: string,
    connectorId: string,
    resource: SyncResult['resources'][number]
  ): void {
    const db = getDatabase();
    const succeeded = resource.status === 'succeeded';
    db.prepare(
      `INSERT INTO connector_sync_state (
         account_id, organization_id, connector_id, resource, cursor, watermark_at,
         last_success_at, last_attempt_at, consecutive_failures, records_total, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, datetime('now'))
       ON CONFLICT(account_id, resource) DO UPDATE SET
         cursor = COALESCE(excluded.cursor, connector_sync_state.cursor),
         watermark_at = COALESCE(excluded.watermark_at, connector_sync_state.watermark_at),
         last_success_at = CASE WHEN ? THEN datetime('now') ELSE connector_sync_state.last_success_at END,
         last_attempt_at = datetime('now'),
         consecutive_failures = CASE WHEN ? THEN 0 ELSE connector_sync_state.consecutive_failures + 1 END,
         records_total = connector_sync_state.records_total + ?,
         updated_at = datetime('now')`
    ).run(
      accountId,
      organizationId,
      connectorId,
      resource.resource,
      resource.cursor ?? null,
      succeeded ? new Date().toISOString() : null,
      succeeded ? new Date().toISOString() : null,
      succeeded ? 0 : 1,
      resource.recordsWritten,
      succeeded ? 1 : 0,
      succeeded ? 1 : 0,
      resource.recordsWritten
    );
  }
}

function upsertMetric(
  organizationId: string,
  accountId: string,
  connectorId: string,
  metric: NormalizedMetric,
  db: ReturnType<typeof getDatabase>
): void {
  db.prepare(
    `INSERT INTO metric_observations (
       id, organization_id, connector_id, account_id, entity_type, entity_external_id,
       entity_local_id, metric, value, unit, window_start, window_end, dimensions_json, source_reliability
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(organization_id, connector_id, entity_type, entity_external_id, metric, window_start, window_end)
     DO UPDATE SET value = excluded.value, dimensions_json = excluded.dimensions_json,
                   source_reliability = excluded.source_reliability, observed_at = datetime('now')`
  ).run(
    `met_${crypto.randomUUID()}`,
    organizationId,
    connectorId,
    accountId,
    metric.entityType,
    metric.entityExternalId ?? '',
    metric.entityLocalId ?? null,
    metric.metric,
    metric.value,
    metric.unit,
    metric.windowStart,
    metric.windowEnd,
    JSON.stringify(metric.dimensions || {}),
    metric.reliability || 'high'
  );
}

function account_resources(connectorId: string): string {
  return JSON.stringify(requireConnector(connectorId).definition.resources.map((r) => r.key));
}

function mapAccountRow(row: any): ConnectorAccountRow {
  return {
    id: row.id,
    organizationId: row.organization_id,
    connectorId: row.connector_id,
    category: row.category,
    externalAccountId: row.external_account_id,
    displayName: row.display_name,
    status: row.status,
    verification: row.verification,
    scopes: JSON.parse(row.scopes_json || '[]'),
    lastSyncAt: row.last_sync_at || undefined,
    lastSyncStatus: row.last_sync_status || undefined,
    metadata: JSON.parse(row.metadata_json || '{}'),
    error: row.error_json ? JSON.parse(row.error_json) : undefined,
  };
}

function mapRun(row: any): SyncRunView {
  return {
    id: row.id,
    connectorId: row.connector_id,
    accountId: row.account_id || undefined,
    mode: row.mode,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at || undefined,
    resources: JSON.parse(row.resources_json || '[]'),
    recordsIngested: row.records_ingested,
    recordsSkipped: row.records_skipped,
    errorCode: row.error_code || undefined,
    errorMessage: row.error_message || undefined,
  };
}

function buildSetupInstructions(definition: ConnectorDefinition): string[] {
  const steps: string[] = [];
  if (definition.readiness === 'requires_app_review') {
    steps.push('Apply for the provider application and wait for approval before attempting a connection.');
  }
  if (definition.operatorRequirements.length > 0) {
    steps.push(...definition.operatorRequirements.map((r) => `Operator: ${r}`));
  }
  if (definition.requiredScopes.length > 0) {
    steps.push(`Merchant grants: ${definition.requiredScopes.join(', ')}`);
  }
  steps.push('Brandzy verifies the credential against the provider before storing it.');
  return steps;
}

export const connectorService = new ConnectorService();
