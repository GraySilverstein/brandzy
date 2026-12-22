import { getDatabase } from '../db/connection.js';
import {
  type ConnectionProbe,
  type ConnectorAccountRow,
  type ConnectorDefinition,
  type ConnectorHealth,
  type DataSourceConnector,
  type SyncInput,
  type SyncResult,
} from './types.js';

/**
 * Merchant-entered business context.
 *
 * This connector has no remote provider by design: the merchant is the source
 * of truth. It validates that verified context actually exists and reports how
 * much, so the intelligence layer can distinguish "the owner told us" from
 * "we inferred it".
 */
export class ManualContextConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'manual_context',
    name: 'Merchant Business Context',
    category: 'manual',
    authMode: 'none',
    readiness: 'implemented',
    operatorRequirements: [],
    requiredScopes: [],
    resources: [{ key: 'facts', label: 'Business facts', description: 'Owner-confirmed identity, positioning and constraints' }],
    providesMetrics: false,
    supportsIncremental: true,
    limitations: [
      'Only facts the merchant explicitly confirmed are treated as verified; assumptions stay assumptions',
    ],
  };

  public async connect(input: {
    organizationId: string;
    credentials: Record<string, never> | any;
    correlationId?: string;
    actorUserId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    const org = getDatabase().prepare('SELECT name FROM organizations WHERE id = ?').get(input.organizationId) as
      | { name: string }
      | undefined;
    if (!org) throw new Error('Organization not found for this tenant.');
    return {
      externalAccountId: input.organizationId,
      displayName: org.name,
      scopes: [],
      verified: true,
      detail: 'Merchant-entered context is always available; no provider credential is involved.',
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT
           SUM(CASE WHEN fact_type = 'confirmed_fact' THEN 1 ELSE 0 END) AS confirmed,
           SUM(CASE WHEN fact_type = 'working_assumption' THEN 1 ELSE 0 END) AS assumptions
         FROM business_facts WHERE organization_id = ? AND is_active = 1`
      )
      .get(input.organizationId) as { confirmed: number | null; assumptions: number | null } | undefined;

    const confirmed = Number(row?.confirmed ?? 0);
    const assumptions = Number(row?.assumptions ?? 0);

    if (confirmed === 0) {
      return {
        status: 'skipped',
        resources: [
          {
            resource: 'facts',
            status: 'skipped',
            recordsRead: 0,
            recordsWritten: 0,
            recordsSkipped: 0,
            detail: 'No owner-confirmed business facts exist yet.',
          },
        ],
        metrics: [],
        observations: [],
        skippedReason:
          'The merchant has not confirmed any business facts. Brandzy will not infer identity or positioning in their place.',
      };
    }

    return {
      status: 'succeeded',
      resources: [
        {
          resource: 'facts',
          status: 'succeeded',
          recordsRead: confirmed + assumptions,
          recordsWritten: 0,
          recordsSkipped: 0,
          detail: `${confirmed} confirmed fact(s), ${assumptions} working assumption(s).`,
        },
      ],
      metrics: [],
      observations: [
        {
          entityType: 'business_profile',
          entityId: input.organizationId,
          text: `The owner confirmed ${confirmed} business fact(s) and recorded ${assumptions} working assumption(s).`,
          metrics: { confirmedFacts: confirmed, workingAssumptions: assumptions },
          reliability: 'high',
          freshnessHours: 24 * 30,
        },
      ],
    };
  }

  public async health(): Promise<{ health: ConnectorHealth; detail: string }> {
    return { health: 'connected', detail: 'Merchant-entered context is available without a provider connection.' };
  }
}

/**
 * CSV catalogue import. The import pipeline itself is unchanged (existing
 * product import route/jobs); this exposes its outcome as a source so the
 * context layer knows the catalogue came from a merchant file.
 */
export class CsvImportConnector implements DataSourceConnector {
  public readonly definition: ConnectorDefinition = {
    id: 'csv_import',
    name: 'CSV Catalogue Import',
    category: 'manual',
    authMode: 'csv',
    readiness: 'implemented',
    operatorRequirements: [],
    requiredScopes: [],
    resources: [{ key: 'import', label: 'Import job', description: 'Latest catalogue import outcome' }],
    providesMetrics: true,
    supportsIncremental: false,
    limitations: ['CSV rows are merchant-supplied; Brandzy records them as merchant data, not provider-verified'],
  };

  public async connect(input: {
    organizationId: string;
    credentials: any;
    actorUserId?: string;
    correlationId?: string;
    fixture?: unknown;
  }): Promise<ConnectionProbe> {
    return {
      externalAccountId: input.organizationId,
      displayName: 'CSV catalogue import',
      scopes: [],
      verified: true,
      detail: 'CSV import is available; upload a catalogue file to populate products.',
    };
  }

  public async sync(input: SyncInput): Promise<SyncResult> {
    const db = getDatabase();
    const job = db
      .prepare(
        `SELECT id, filename, total_rows, successful_rows, failed_rows, status, created_at
         FROM product_import_jobs WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`
      )
      .get(input.organizationId) as
      | {
          id: string;
          filename: string;
          total_rows: number;
          successful_rows: number;
          failed_rows: number;
          status: string;
          created_at: string;
        }
      | undefined;

    if (!job) {
      return {
        status: 'skipped',
        resources: [
          {
            resource: 'import',
            status: 'skipped',
            recordsRead: 0,
            recordsWritten: 0,
            recordsSkipped: 0,
            detail: 'No catalogue import has been run for this business.',
          },
        ],
        metrics: [],
        observations: [],
        skippedReason: 'No CSV catalogue import exists yet.',
      };
    }

    const succeeded = Number(job.successful_rows ?? 0);
    const failed = Number(job.failed_rows ?? 0);
    return {
      status: job.status === 'completed' ? (failed > 0 ? 'partial' : 'succeeded') : 'partial',
      resources: [
        {
          resource: 'import',
          status: job.status === 'completed' ? 'succeeded' : 'failed',
          recordsRead: Number(job.total_rows ?? 0),
          recordsWritten: succeeded,
          recordsSkipped: failed,
          detail: `Import '${job.filename}' is '${job.status}' with ${succeeded} imported and ${failed} failed row(s).`,
        },
      ],
      metrics: [
        {
          entityType: 'catalog',
          entityExternalId: job.id,
          metric: 'products_imported',
          value: succeeded,
          unit: 'count',
          windowStart: job.created_at.slice(0, 10),
          windowEnd: new Date().toISOString().slice(0, 10),
          reliability: 'medium',
          dimensions: { filename: job.filename, jobStatus: job.status },
        },
      ],
      observations: [
        {
          entityType: 'catalog',
          entityId: job.id,
          text: `The merchant supplied a catalogue file '${job.filename}': ${succeeded} row(s) imported, ${failed} rejected.`,
          metrics: { imported: succeeded, rejected: failed },
          reliability: 'medium',
          freshnessHours: 24 * 7,
        },
      ],
    };
  }

  public async health(account: ConnectorAccountRow): Promise<{ health: ConnectorHealth; detail: string }> {
    return { health: account.status === 'disconnected' ? 'disconnected' : 'connected', detail: 'No external credential required.' };
  }
}

export const manualContextConnector = new ManualContextConnector();
export const csvImportConnector = new CsvImportConnector();
