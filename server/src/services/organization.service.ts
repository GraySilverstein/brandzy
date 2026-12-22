import { getDatabase, runTransaction } from '../db/connection.js';
import { monetizationService } from './monetization.service.js';
import { auditService } from './audit.service.js';

/**
 * Workspace (organization) management.
 *
 * Workspace deletion is a THIRD operation, separate from account deletion
 * (auth.service) and subscription cancellation (billing.service):
 * - Account deletion removes a person's access, never a shared workspace.
 * - Subscription cancellation ends paid entitlement, never deletes data.
 * - Workspace closure deletes org-operational data and removes all
 *   memberships, while retaining financial/audit/security rows under the
 * privacy retention schedule (docs/privacy-retention.md).
 *
 * The organization row itself is never deleted (financial and audit rows
 * reference it); it is marked closed and rejected by tenant middleware.
 */

export interface CloseWorkspaceInput {
  typedName: string;
  acknowledge: boolean;
  /** Required when other active members exist: removes their memberships (users kept). */
  removeMembers?: boolean;
}

/** Org-operational tables cleared on closure. Financial, audit, security,
// consent-proof, DSR, terms and spend-ledger rows are retained by policy. */
const OPERATIONAL_TABLES = [
  'action_plans',
  'ai_budgets',
  'ai_generation_jobs',
  'analytics_observations',
  'brain_facts',
  'brain_turns',
  'business_facts',
  'business_profiles',
  'calendar_events',
  'campaign_plan_versions',
  'campaigns',
  'canonical_business_contexts',
  'commerce_orders',
  'connector_accounts',
  'connector_oauth_sessions',
  'connector_oauth_states',
  'connector_sync_runs',
  'connector_sync_state',
  'conversation_messages',
  'conversations',
  'cost_telemetry',
  'creative_asset_versions',
  'creative_assets',
  'discovery_assessments',
  'discovery_objective_progress',
  'discovery_objectives',
  'discovery_report_citations',
  'discovery_reports',
  'email_events',
  'evidence_records',
  'integrations',
  'intelligence_recommendations',
  'intelligence_task_results',
  'intelligence_traces',
  'marketing_strategies',
  'merchant_memory',
  'merchant_memory_events',
  'metric_observations',
  'opportunities',
  'opportunity_actions',
  'organization_settings',
  'outcome_evaluations',
  'product_import_jobs',
  'product_variants',
  'products',
  'profile_history',
  'provider_orders',
  'provider_products',
  'recommendation_outcomes',
  'shopify_oauth_states',
  'shopify_webhook_subscriptions',
  'social_accounts',
  'store_audits',
  'uplift_proposals',
  'user_context_corrections',
];

function fail(statusCode: number, code: string, message: string): never {
  const err: any = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  throw err;
}

export function requireOwnerOrAdmin(organizationId: string, userId: string): string {
  const db = getDatabase();
  const row = db
    .prepare(`SELECT role FROM memberships WHERE organization_id = ? AND user_id = ? AND status = 'active'`)
    .get(organizationId, userId) as { role: string } | undefined;
  if (!row || (row.role !== 'owner' && row.role !== 'admin')) {
    fail(403, 'WORKSPACE_ROLE_REQUIRED', 'Only workspace owners or admins can do this.');
  }
  return row!.role;
}

export function requireOwner(organizationId: string, userId: string): void {
  const db = getDatabase();
  const row = db
    .prepare(`SELECT role FROM memberships WHERE organization_id = ? AND user_id = ? AND status = 'active'`)
    .get(organizationId, userId) as { role: string } | undefined;
  if (!row || row.role !== 'owner') {
    fail(403, 'WORKSPACE_OWNER_ONLY', 'Only the workspace owner can do this.');
  }
}

export function listMembers(organizationId: string) {
  const db = getDatabase();
  return db
    .prepare(
      `SELECT u.id, u.email, u.full_name, m.role, m.status, m.created_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = ? ORDER BY m.created_at ASC`
    )
    .all(organizationId);
}

export function renameWorkspace(organizationId: string, userId: string, name: string, correlationId?: string) {
  const role = requireOwnerOrAdmin(organizationId, userId);
  const clean = (name || '').trim();
  if (clean.length < 2 || clean.length > 120) {
    fail(400, 'INVALID_WORKSPACE_NAME', 'Workspace name must be between 2 and 120 characters.');
  }
  const db = getDatabase();
  const slugBase = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'workspace';
  const slug = `${slugBase}-${organizationId.substring(0, 6)}`;
  try {
    db.prepare(`UPDATE organizations SET name = ?, slug = ?, updated_at = datetime('now') WHERE id = ?`).run(clean, slug, organizationId);
  } catch {
    fail(409, 'WORKSPACE_SLUG_TAKEN', 'That workspace name is already in use. Try a variation.');
  }
  auditService.log({
    organizationId,
    userId,
    action: 'workspace.renamed',
    entityType: 'organization',
    entityId: organizationId,
    correlationId,
    details: { name: clean, byRole: role },
  });
  return db.prepare(`SELECT id, name, slug, tier, status FROM organizations WHERE id = ?`).get(organizationId);
}

export async function closeWorkspace(organizationId: string, userId: string, input: CloseWorkspaceInput, correlationId?: string) {
  requireOwner(organizationId, userId);
  const db = getDatabase();
  const org = db.prepare(`SELECT id, name, status FROM organizations WHERE id = ?`).get(organizationId) as
    | { id: string; name: string; status: string }
    | undefined;
  if (!org) fail(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
  if ((org as any).status === 'closed') fail(400, 'WORKSPACE_ALREADY_CLOSED', 'This workspace is already closed.');

  if (!input.acknowledge) {
    fail(400, 'CLOSE_ACKNOWLEDGEMENT_REQUIRED', 'Closing a workspace is permanent for its operational data. Confirm you understand the consequences.');
  }
  if (input.typedName.trim() !== (org as any).name) {
    fail(400, 'WORKSPACE_NAME_MISMATCH', 'Type the exact workspace name to confirm closure.');
  }

  const others = db
    .prepare(`SELECT COUNT(*) AS c FROM memberships WHERE organization_id = ? AND user_id != ? AND status = 'active'`)
    .get(organizationId, userId) as { c: number };
  if (others.c > 0 && !input.removeMembers) {
    fail(
      409,
      'OWNERSHIP_TRANSFER_REQUIRED',
      `This workspace has ${others.c} other active member(s). Transfer ownership or confirm their removal before closing. Their user accounts are kept; only workspace access and workspace data are affected.`
    );
  }

  const sub = monetizationService.getSubscription(organizationId);
  if (!sub.is_provisional && sub.is_paid) {
    fail(
      409,
      'SUBSCRIPTION_ACTIVE',
      `This workspace has paid access until ${sub.current_period_end}. Cancel the subscription first (it stays usable until the period ends); workspace deletion never cancels billing on your behalf.`
    );
  }

  // Best-effort upstream revocation through the connector service (which
  // clears stored credentials per account). Local credential rows are
  // destroyed in the closure transaction regardless; failures are recorded
  // for administrator follow-up, never fatal.
  const upstreamFailures: string[] = [];
  try {
    const { connectorService } = await import('../connectors/connector.service.js');
    const accounts = db
      .prepare(`SELECT id, connector_id FROM connector_accounts WHERE organization_id = ? AND status <> 'disconnected'`)
      .all(organizationId) as { id: string; connector_id: string }[];
    for (const a of accounts) {
      try {
        await connectorService.disconnect({
          organizationId,
          connectorId: a.connector_id,
          accountId: a.id,
          actorUserId: userId,
          correlationId,
        });
      } catch {
        upstreamFailures.push(a.connector_id);
      }
    }
  } catch {
    // Connector subsystem unavailable; rows are still destroyed below.
  }

  const deletedCounts: Record<string, number> = {};
  runTransaction(db, () => {
    for (const table of OPERATIONAL_TABLES) {
      try {
        const r = db.prepare(`DELETE FROM ${table} WHERE organization_id = ?`).run(organizationId);
        if (Number(r.changes) > 0) deletedCounts[table] = Number(r.changes);
      } catch {
        // Table may not exist on partially migrated databases; never abort closure.
      }
    }
    // Pending automation stops; history is retained as a security record.
    try {
      db.prepare(`UPDATE background_jobs SET status = 'cancelled', updated_at = datetime('now') WHERE organization_id = ? AND status IN ('queued', 'processing')`).run(organizationId);
    } catch { /* ignore */ }
    try {
      db.prepare(`UPDATE publishing_jobs SET status = 'cancelled' WHERE organization_id = ? AND status IN ('queued', 'processing', 'scheduled')`).run(organizationId);
    } catch { /* ignore */ }
    // Consents are withdrawn, never deleted (proof retained by policy).
    try {
      db.prepare(`UPDATE consent_records SET is_granted = 0, withdrawn_at = datetime('now') WHERE organization_id = ? AND is_granted = 1`).run(organizationId);
    } catch { /* ignore */ }
    // All sessions for this workspace are revoked; users keep other workspaces.
    db.prepare(`DELETE FROM sessions WHERE organization_id = ?`).run(organizationId);
    db.prepare(`DELETE FROM memberships WHERE organization_id = ?`).run(organizationId);
    db.prepare(`UPDATE organizations SET status = 'closed', closed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(organizationId);
  });

  auditService.log({
    organizationId,
    userId,
    action: 'workspace.closed',
    entityType: 'organization',
    entityId: organizationId,
    correlationId,
    details: {
      removedMembers: others.c,
      upstreamRevokeFailures: upstreamFailures as string[],
      retained: ['users', 'billing_orders', 'payment_transactions', 'subscriptions', 'audit_logs', 'consent_records (withdrawn)', 'data_subject_requests'],
    },
  });

  return {
    status: 'closed',
    removedMembers: others.c,
    upstreamRevokeFailures: upstreamFailures,
    retained: 'Financial, audit, security and consent-proof records are retained under the privacy retention schedule.',
  };
}


