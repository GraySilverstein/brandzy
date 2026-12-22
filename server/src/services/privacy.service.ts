import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { FirestoreService } from './firestore.service.js';

export type ConsentPurpose =
  | 'marketing_planning'
  | 'ai_strategy_generation'
  | 'voice_processing'
  | 'analytics_tracking'
  | 'commerce_integration';

export interface RecordConsentDTO {
  purpose: ConsentPurpose;
  consentNoticeVersion: string;
  ipAddress?: string;
}

/** Maximum rows per collection in a portability export (safe handling). */
const EXPORT_CAP = 500;

function cap<T>(rows: T[]): { rows: T[]; truncated: boolean } {
  if (rows.length > EXPORT_CAP) return { rows: rows.slice(0, EXPORT_CAP), truncated: true };
  return { rows, truncated: false };
}

export class PrivacyService {
  /**
   * Record explicit DPDP consent for a specific purpose
   */
  async recordConsent(
    organizationId: string,
    userId: string,
    dto: RecordConsentDTO,
    correlationId?: string
  ) {
    const db = getDatabase();
    const id = `cns_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO consent_records (
        id, organization_id, user_id, purpose, is_granted,
        consent_notice_version, ip_address, granted_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      id,
      organizationId,
      userId,
      dto.purpose,
      dto.consentNoticeVersion,
      dto.ipAddress || null,
      now
    );

    auditService.log({
      organizationId,
      userId,
      action: 'dpdp.consent_granted',
      entityType: 'consent_record',
      entityId: id,
      correlationId,
      ipAddress: dto.ipAddress,
      details: {
        purpose: dto.purpose,
        noticeVersion: dto.consentNoticeVersion,
      },
    });

    return {
      id,
      purpose: dto.purpose,
      isGranted: true,
      noticeVersion: dto.consentNoticeVersion,
      grantedAt: now,
    };
  }

  /**
   * Withdraw consent for a specific purpose under DPDP Act
   */
  async withdrawConsent(
    organizationId: string,
    userId: string,
    purpose: ConsentPurpose,
    correlationId?: string
  ) {
    const db = getDatabase();
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE consent_records
      SET is_granted = 0, withdrawn_at = ?
      WHERE organization_id = ? AND user_id = ? AND purpose = ? AND is_granted = 1
    `).run(now, organizationId, userId, purpose);

    auditService.log({
      organizationId,
      userId,
      action: 'dpdp.consent_withdrawn',
      entityType: 'consent_record',
      entityId: `${userId}_${purpose}`,
      correlationId,
      details: { purpose, withdrawnAt: now },
    });

    return {
      organizationId,
      userId,
      purpose,
      isGranted: false,
      withdrawnAt: now,
    };
  }

  /**
   * Get active consents for a user
   */
  async getActiveConsents(organizationId: string, userId: string) {
    const db = getDatabase();
    const rows = db.prepare(`
      SELECT purpose, consent_notice_version, is_granted, granted_at, withdrawn_at
      FROM consent_records
      WHERE organization_id = ? AND user_id = ?
      ORDER BY created_at DESC
    `).all(organizationId, userId) as any[];

    return rows.map((r) => ({
      purpose: r.purpose,
      noticeVersion: r.consent_notice_version,
      isGranted: r.is_granted === 1,
      grantedAt: r.granted_at,
      withdrawnAt: r.withdrawn_at,
    }));
  }

  /**
   * Submit a Data Subject Request (DSR) under DPDP Act
   */
  async submitDataSubjectRequest(
    organizationId: string,
    userId: string,
    requestType: 'access' | 'correction' | 'erasure',
    details?: Record<string, any>,
    correlationId?: string
  ) {
    const db = getDatabase();
    const id = `dsr_${crypto.randomUUID()}`;

    db.prepare(`
      INSERT INTO data_subject_requests (
        id, organization_id, user_id, request_type, status, details_json
      ) VALUES (?, ?, ?, ?, 'submitted', ?)
    `).run(id, organizationId, userId, requestType, JSON.stringify(details || {}));

    auditService.log({
      organizationId,
      userId,
      action: `dpdp.dsr_${requestType}_submitted`,
      entityType: 'data_subject_request',
      entityId: id,
      correlationId,
      details: { requestType },
    });

    return {
      id,
      organizationId,
      userId,
      requestType,
      status: 'submitted',
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Export all user data under DSR Access request (Data Portability).
   * Scoped to the caller's organization + user. Never includes password
   * hashes, session token hashes, integration credentials, gateway
   * signatures, or raw session tokens.
   */
  async exportUserData(organizationId: string, userId: string) {
    const db = getDatabase();
    const user = db.prepare(`
      SELECT id, email, full_name, created_at FROM users WHERE id = ?
    `).get(userId) as any;

    if (!user) throw new Error('User not found');

    const memberships = db.prepare(`
      SELECT o.id as organization_id, o.name, o.slug, o.tier, m.role, m.status
      FROM memberships m JOIN organizations o ON m.organization_id = o.id
      WHERE m.user_id = ? AND m.organization_id = ?
    `).all(userId, organizationId) as any[];

    const consents = db.prepare(`
      SELECT purpose, consent_notice_version, is_granted, granted_at, withdrawn_at
      FROM consent_records WHERE organization_id = ? AND user_id = ?
    `).all(organizationId, userId);

    const dsrs = db.prepare(`
      SELECT id, request_type, status, created_at, resolved_at
      FROM data_subject_requests WHERE organization_id = ? AND user_id = ?
    `).all(organizationId, userId);

    const userProfile = db.prepare(`
      SELECT * FROM business_profiles WHERE organization_id = ?
    `).get(organizationId) as any;

    const facts = cap(db.prepare(`SELECT id, category, statement, fact_type, confidence, source, is_active, created_at FROM business_facts WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const campaigns = cap(db.prepare(`SELECT id, strategy_id, name, objective, lifecycle_status, target_channels_json, budget_allocated, currency, start_date, end_date, source, approved_plan_version, created_at FROM campaigns WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const planVersions = cap(db.prepare(`SELECT id, campaign_id, version, input_text, plan_json, assumptions_json, questions_json, evidence_refs_json, created_by, created_at FROM campaign_plan_versions WHERE campaign_id IN (SELECT id FROM campaigns WHERE organization_id = ?) ORDER BY campaign_id, version`).all(organizationId) as any[]);
    const strategies = cap(db.prepare(`SELECT id, title, status, version, profile_version, created_at FROM marketing_strategies WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const evidence = cap(db.prepare(`SELECT id, entity_type, entity_id, source, observation_text, metrics_json, confidence, reliability, observed_at, context_version FROM evidence_records WHERE organization_id = ? ORDER BY observed_at DESC`).all(organizationId) as any[]);
    const traces = cap(db.prepare(`SELECT id, correlation_id, intent_objective, status, context_version, execution_time_ms, created_at FROM intelligence_traces WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const taskResults = cap(db.prepare(`SELECT id, trace_id, specialist_name, layer, status, created_at FROM intelligence_task_results WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const opportunities = cap(db.prepare(`SELECT id, title, category, priority_score, confidence, status, created_at FROM opportunities WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    const actions = cap(db.prepare(`SELECT id, opportunity_id, action_type, target_resource, status, created_at FROM opportunity_actions WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[]);
    // Provider-mirrored orders: org-scoped, no customer PII by schema (customer_ref is provider-only).
    const mirroredOrders = cap(db.prepare(`SELECT id, provider, external_id, order_number, currency, total_price, financial_status, fulfillment_status, cancelled_at, customer_ref, line_items_json, provider_updated_at, received_at FROM commerce_orders WHERE organization_id = ? ORDER BY received_at DESC`).all(organizationId) as any[]);
    // Financial records: metadata only. Gateway signatures and raw provider
    // secrets are never exported.
    const billingOrders = db.prepare(`SELECT id, plan_id, amount_minor_units, currency, status, created_at FROM billing_orders WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[];
    const transactions = db.prepare(`SELECT id, billing_order_id, gateway_payment_id, amount_minor_units, currency, status, receipt_number, refunded_amount_minor_units, is_test_mode, created_at FROM payment_transactions WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[];
    const subscriptions = db.prepare(`SELECT id, plan_id, status, current_period_start, current_period_end, created_at FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[];
    // Integrations: redacted — never export encrypted credentials.
    const integrations = (db.prepare(`SELECT id, provider, store_domain, scopes_json, status, last_sync_at, created_at FROM integrations WHERE organization_id = ?`).all(organizationId) as any[]).map((r) => ({ ...r, credentials: 'redacted' }));
    const ownAudit = cap(db.prepare(`SELECT id, action, entity_type, entity_id, correlation_id, created_at FROM audit_logs WHERE organization_id = ? AND user_id = ? ORDER BY created_at DESC`).all(organizationId, userId) as any[]);

    const truncated: string[] = [];
    const collections: Record<string, { rows: any[]; truncated: boolean }> = {
      facts, campaigns: campaigns as any, campaignPlanVersions: planVersions as any, strategies,
      evidence, intelligenceTraces: traces as any, intelligenceTaskResults: taskResults as any,
      opportunities, opportunityActions: actions as any, mirroredOrders: mirroredOrders as any, ownAuditLogs: ownAudit as any,
    };
    for (const [k, v] of Object.entries(collections)) if (v.truncated) truncated.push(k);

    return {
      exportedAt: new Date().toISOString(),
      scope: { organizationId, userId },
      user,
      memberships,
      consents,
      dataSubjectRequests: dsrs,
      businessProfile: userProfile ? { ...userProfile, metadata_json: undefined } : null,
      facts: facts.rows,
      campaigns: campaigns.rows,
      campaignPlanVersions: planVersions.rows,
      strategies: strategies.rows,
      evidence: evidence.rows,
      intelligenceTraces: traces.rows,
      intelligenceTaskResults: taskResults.rows,
      opportunities: opportunities.rows,
      opportunityActions: actions.rows,
      mirroredOrders: mirroredOrders.rows,
      billing: { orders: billingOrders, transactions, subscriptions },
      integrations,
      ownAuditLogs: ownAudit.rows,
      metadata: {
        truncatedCollections: truncated,
        omitted: [
          'password_hash (credentials never exported)',
          'sessions.token_hash and raw session tokens',
          'integrations.access_token_encrypted',
          'payment_transactions.gateway_signature',
          'other tenants and other users in this organization',
        ],
        // Financial, security and audit records are retained under policy even
        // after erasure; see docs/privacy-retention.md.
        retentionExceptions: [
          'billing_orders', 'payment_transactions', 'subscriptions', 'gateway_refunds',
          'audit_logs', 'webhook_events', 'platform_events', 'consent_records (withdrawn proof)',
        ],
      },
    };
  }

  /**
   * Execute DPDP Right to Erasure.
   * - Caller must be the subject or an owner/admin of the organization.
   * - Always: anonymize the user row, revoke sessions, withdraw consents,
   *   delete user-authored corrections.
   * - Organization-owned operational rows (campaigns, plan versions,
   *   strategies, evidence, intelligence, opportunities, mirrored orders)
   *   are deleted only when the subject is the last active member; otherwise
   *   they are retained and reported, never silently destroyed.
   * - Financial/audit/security rows are always retained minimized (policy).
   * - Idempotent: re-executing a completed request returns success.
   */
  async executeErasureRequest(
    organizationId: string,
    requestId: string,
    callerUserId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const request = db.prepare(`
      SELECT * FROM data_subject_requests WHERE organization_id = ? AND id = ?
    `).get(organizationId, requestId) as any;

    if (!request) {
      throw new Error(`Data subject request ${requestId} not found`);
    }
    if (request.request_type !== 'erasure') {
      throw new Error(`Request ${requestId} is not an erasure request`);
    }
    if (request.status === 'completed') {
      return { success: true, requestId, status: 'completed', resolvedAt: request.resolved_at, idempotent: true, retried: true };
    }

    const targetUserId: string = request.user_id;
    const callerMembership = db.prepare(`
      SELECT role FROM memberships WHERE organization_id = ? AND user_id = ? AND status = 'active'
    `).get(organizationId, callerUserId) as { role: string } | undefined;
    const isSelf = callerUserId === targetUserId;
    const isPrivileged = callerMembership && (callerMembership.role === 'owner' || callerMembership.role === 'admin');
    if (!isSelf && !isPrivileged) {
      throw new Error('Only the subject or an owner/admin may execute an erasure request');
    }

    const others = db.prepare(`
      SELECT COUNT(*) as c FROM memberships
      WHERE organization_id = ? AND user_id != ? AND status = 'active'
    `).get(organizationId, targetUserId) as { c: number };
    const soleMember = (others?.c ?? 0) === 0;

    const pseudonym = `erased_user_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    const tx = (db as any).transaction(() => {
      // 1. Anonymize user record (retain row for FK/retention integrity).
      db.prepare(`
        UPDATE users
        SET email = ?,
            full_name = 'DPDP Anonymized User',
            password_hash = 'REDACTED'
        WHERE id = ?
      `).run(`${pseudonym}@anonymized.local`, targetUserId);

      // 2. Revoke all sessions.
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetUserId);

      // 3. Withdraw all consents (rows retained as legal proof).
      db.prepare(`
        UPDATE consent_records
        SET is_granted = 0, withdrawn_at = ?
        WHERE user_id = ?
      `).run(now, targetUserId);

      // 4. Delete user-authored corrections.
      db.prepare(`DELETE FROM user_context_corrections WHERE organization_id = ? AND user_id = ?`).run(organizationId, targetUserId);

      if (soleMember) {
        // Organization-owned operational data: safe to remove only because no
        // other active member depends on it. Financial/audit/security rows are
        // intentionally NOT deleted (retention exceptions).
        db.prepare(`DELETE FROM intelligence_task_results WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM intelligence_traces WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM campaign_plan_versions WHERE campaign_id IN (SELECT id FROM campaigns WHERE organization_id = ?)`).run(organizationId);
        db.prepare(`DELETE FROM creative_asset_versions WHERE asset_id IN (SELECT id FROM creative_assets WHERE organization_id = ?)`).run(organizationId);
        db.prepare(`DELETE FROM creative_assets WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM calendar_events WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM publishing_jobs WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM campaigns WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM marketing_strategies WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM opportunities WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM opportunity_actions WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM action_plans WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM evidence_records WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM outcome_evaluations WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM commerce_orders WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM product_variants WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM products WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM business_facts WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM profile_history WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM business_profiles WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM canonical_business_contexts WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM store_audits WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM uplift_proposals WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM analytics_observations WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM integrations WHERE organization_id = ?`).run(organizationId);
        db.prepare(`DELETE FROM social_accounts WHERE organization_id = ?`).run(organizationId);
        // Provider OAuth/credential store: purge secrets in place (metadata rows
        // stay for audit readability, mirroring connector.disconnect semantics),
        // drop sync cursors, and cancel outstanding jobs so no scheduled sync
        // can run against a revoked credential after erasure.
        db.prepare(`
          UPDATE connector_accounts
          SET status = 'disconnected', verification = 'unverified',
              credentials_encrypted = NULL, refresh_token_encrypted = NULL,
              token_expires_at = NULL, credential_fingerprint = NULL,
              last_sync_status = 'disconnected', error_json = NULL,
              updated_at = datetime('now')
          WHERE organization_id = ?
        `).run(organizationId);
        db.prepare(`DELETE FROM connector_sync_state WHERE organization_id = ?`).run(organizationId);
        db.prepare(`
          UPDATE background_jobs
          SET status = 'cancelled', updated_at = datetime('now')
          WHERE organization_id = ? AND status IN ('queued', 'processing')
        `).run(organizationId);
        db.prepare(`DELETE FROM early_access_leads WHERE email = (SELECT email FROM users WHERE id = ?) OR email LIKE '%anonymized.local'`).run(targetUserId);
      }

      // 5. Mark the DSR completed (external-mirror outcome recorded below).
      db.prepare(`
        UPDATE data_subject_requests
        SET status = 'completed', resolved_at = ?
        WHERE id = ?
      `).run(now, requestId);
    });

    tx();

    // Firebase Authentication identity: delete best-effort when the Admin SDK
    // is configured. A native Brandzy user id is never a Firebase uid, so this
    // only fires when the erased account was provisioned through Firebase
    // (password_hash = 'FIREBASE_AUTH_MANAGED'). Outcome is recorded; failure
    // is retryable through the same background-job mechanism as below.
    let firebaseIdentity: 'not_applicable' | 'deleted' | 'failed_retryable' = 'not_applicable';
    try {
      const { getAdminAuth } = await import('../lib/firebase-admin.js');
      const adminAuth = getAdminAuth();
      const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(targetUserId) as { password_hash: string } | undefined;
      if (adminAuth && row?.password_hash === 'FIREBASE_AUTH_MANAGED') {
        try {
          await adminAuth.deleteUser(targetUserId);
          firebaseIdentity = 'deleted';
        } catch {
          firebaseIdentity = 'failed_retryable';
        }
      }
    } catch {
      firebaseIdentity = 'failed_retryable';
    }

    // External mirrors: Firestore is the only configured mirror. When it is
    // not configured there is nothing to delete; when configured, attempt
    // tenant deletion best-effort and record the outcome without leaking PII.
    let externalDeletion: 'skipped_unconfigured' | 'completed' | 'failed_retryable' = 'skipped_unconfigured';
    if (FirestoreService.isAvailable()) {
      try {
        const ok = await FirestoreService.deleteTenantData(organizationId, targetUserId, soleMember);
        externalDeletion = ok ? 'completed' : 'failed_retryable';
      } catch {
        externalDeletion = 'failed_retryable';
      }
      if (externalDeletion === 'failed_retryable' || firebaseIdentity === 'failed_retryable') {
        // Durable retry: enqueue a retryable job and leave the DSR in_review
        // so the failure stays visible instead of claiming completion.
        try {
          db.prepare(`
            INSERT INTO background_jobs (id, organization_id, type, payload_json, status, attempts, max_attempts)
            VALUES (?, ?, 'privacy_external_erasure', ?, 'queued', 0, 5)
          `).run(`job_${crypto.randomUUID()}`, organizationId, JSON.stringify({ requestId, targetUserId, soleMember, firebaseIdentity, externalDeletion }));
        } catch { /* best-effort */ }
        db.prepare(`UPDATE data_subject_requests SET status = 'in_review', details_json = ? WHERE id = ?`).run(
          JSON.stringify({ externalDeletion, firebaseIdentity, retriedVia: 'background_jobs:privacy_external_erasure' }), requestId
        );
        auditService.log({
          organizationId,
          userId: callerUserId,
          action: 'dpdp.erasure_external_pending',
          entityType: 'data_subject_request',
          entityId: requestId,
          correlationId,
          details: { externalDeletion, firebaseIdentity },
        });
        return { success: false, requestId, status: 'in_review', externalDeletion, firebaseIdentity, resolvedAt: null as any };
      }
    }

    auditService.log({
      organizationId,
      userId: callerUserId,
      action: 'dpdp.erasure_executed',
      entityType: 'data_subject_request',
      entityId: requestId,
      correlationId,
      // Never log emails, tokens or PII: only stable identifiers + policy flags.
      details: { targetUserId, soleMember, orgOperationalDataDeleted: soleMember, externalDeletion, firebaseIdentity },
    });

    return {
      success: true,
      requestId,
      status: 'completed',
      resolvedAt: now,
      soleMember,
      orgOperationalDataDeleted: soleMember,
      retainedUnderPolicy: [
        'billing_orders', 'payment_transactions', 'subscriptions', 'gateway_refunds',
        'audit_logs', 'webhook_events', 'platform_events', 'consent_records (withdrawn proof)',
        ...(soleMember ? [] : ['organization operational data shared with remaining members']),
      ],
      externalDeletion,
    };
  }
}

export const privacyService = new PrivacyService();
