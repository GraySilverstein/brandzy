import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { evidenceLedgerService } from './evidence-ledger.service.js';
import { telemetryService } from '../services/telemetry.service.js';
import { AppError } from '../middleware/errorHandler.js';

export type GovernedActionStatus =
  | 'proposed'
  | 'validated'
  | 'awaiting_approval'
  | 'authorized'
  | 'executing'
  | 'verification_pending'
  | 'verified'
  | 'rejected'
  | 'cancelled'
  | 'failed'
  | 'rolled_back';

/**
 * Terminal human decisions are distinguished from technical failures by an
 * explicit resolution value. The `status` column keeps its original CHECK
 * domain; a rejection therefore reads as status='failed', resolution='rejected'
 * instead of being indistinguishable from an execution error.
 */
export type ActionResolution =
  | 'rejected_by_owner'
  | 'cancelled_by_owner'
  | 'verification_failed'
  | 'execution_error'
  | 'unsupported_action'
  | null;

export interface VerificationResult {
  verified: boolean;
  method: string;
  observation: string;
  evidenceRefs?: string[];
  metrics?: Record<string, string | number>;
}

export interface ExecutorResult {
  /** What the executor actually did, recorded verbatim. */
  execution: Record<string, unknown>;
  /** Post-condition check performed against real state. */
  verification: VerificationResult;
}

export type ActionExecutor = (context: {
  organizationId: string;
  actionId: string;
  actionType: string;
  targetResource: string;
  payload: Record<string, any>;
  /** Stable per-action dedupe key, for idempotent external writes. */
  idempotencyKey: string;
  correlationId?: string;
}) => Promise<ExecutorResult>;

export interface RollbackResult {
  /** What the compensating operation actually did, recorded verbatim. */
  rollback: Record<string, unknown>;
  /** Post-condition check against real state after the compensating write. */
  verification: VerificationResult;
}

/**
 * Reverses an applied action. Receives the *execution record* the executor
 * wrote, because that is the only trustworthy source for the prior state: a
 * rollback must restore what was actually applied, never what the request
 * hoped to apply.
 *
 * A handler that cannot address the target, cannot reach the provider, or
 * cannot prove the revert must throw or report `verified: false`. Returning
 * success without evidence is exactly the defect this contract exists to
 * prevent.
 */
export type RollbackExecutor = (context: {
  organizationId: string;
  actionId: string;
  actionType: string;
  targetResource: string;
  payload: Record<string, any>;
  executionRecord: Record<string, any>;
  idempotencyKey: string;
  correlationId?: string;
}) => Promise<RollbackResult>;

export interface GovernedActionRecord {
  id: string;
  organizationId: string;
  opportunityId: string;
  actionType: string;
  targetResource: string;
  payload: Record<string, any>;
  status: GovernedActionStatus;
  resolution: ActionResolution;
  idempotencyKey: string;
  authorizedBy?: string;
  authorizedAt?: string;
  executedAt?: string;
  verifiedAt?: string;
  executionRecord?: Record<string, any>;
  verificationResult?: Record<string, any>;
  verificationMethod?: string;
  errorDetails?: string;
  rollbackSupported: boolean;
  rollbackData?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export class GovernedExecutionService {
  private readonly executors = new Map<string, ActionExecutor>();
  private readonly rollbackExecutors = new Map<string, RollbackExecutor>();

  /**
   * Registers a real executor for an action type. Only registered action types
   * can be executed; anything else fails closed rather than pretending.
   */
  public registerExecutor(actionType: string, executor: ActionExecutor): void {
    this.executors.set(actionType, executor);
  }

  public hasExecutor(actionType: string): boolean {
    return this.executors.has(actionType);
  }

  public listSupportedActionTypes(): string[] {
    return Array.from(this.executors.keys()).sort();
  }

  /**
   * Registers the compensating operation for an action type. An action type
   * with no registered rollback handler cannot be rolled back: the lifecycle
   * refuses the request and records the refusal, rather than flipping a status
   * the target does not support.
   */
  public registerRollbackHandler(actionType: string, handler: RollbackExecutor): void {
    this.rollbackExecutors.set(actionType, handler);
  }

  public hasRollbackHandler(actionType: string): boolean {
    return this.rollbackExecutors.has(actionType);
  }

  public listSupportedRollbackTypes(): string[] {
    return Array.from(this.rollbackExecutors.keys()).sort();
  }

  public proposeAction(input: {
    organizationId: string;
    opportunityId: string;
    actionType: string;
    targetResource: string;
    payload: Record<string, any>;
    idempotencyKey?: string;
    rollbackSupported?: boolean;
    rollbackData?: Record<string, any>;
  }): GovernedActionRecord {
    const db = getDatabase();
    const id = `act_${crypto.randomUUID()}`;
    const idempotencyKey = input.idempotencyKey || `idemp_${crypto.randomUUID()}`;

    const existing = db
      .prepare(`SELECT * FROM opportunity_actions WHERE organization_id = ? AND idempotency_key = ?`)
      .get(input.organizationId, idempotencyKey) as any;

    if (existing) {
      return this.formatActionRow(existing);
    }

    // The opportunity must belong to the same tenant. Without this check an
    // action could be attached to another organization's opportunity id.
    const opportunity = db
      .prepare(`SELECT id FROM opportunities WHERE organization_id = ? AND id = ?`)
      .get(input.organizationId, input.opportunityId) as { id: string } | undefined;

    if (!opportunity) {
      throw new AppError(
        404,
        'OPPORTUNITY_NOT_FOUND',
        `Opportunity '${input.opportunityId}' was not found for this organization.`
      );
    }

    db.prepare(
      `INSERT INTO opportunity_actions (
        id, organization_id, opportunity_id, action_type, target_resource,
        payload_json, status, idempotency_key, rollback_supported, rollback_data_json
      ) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)`
    ).run(
      id,
      input.organizationId,
      input.opportunityId,
      input.actionType,
      input.targetResource,
      JSON.stringify(input.payload),
      idempotencyKey,
      input.rollbackSupported ? 1 : 0,
      input.rollbackData ? JSON.stringify(input.rollbackData) : null
    );

    auditService.log({
      organizationId: input.organizationId,
      action: 'governed_action.proposed',
      entityType: 'governed_action',
      entityId: id,
      details: {
        actionType: input.actionType,
        targetResource: input.targetResource,
        hasRegisteredExecutor: this.hasExecutor(input.actionType),
      },
    });

    return this.getActionById(input.organizationId, id)!;
  }

  /**
   * Validates an action against target constraints, then opens the approval gate.
   */
  public validateAction(organizationId: string, actionId: string): GovernedActionRecord {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status !== 'proposed') {
      throw new AppError(400, 'INVALID_STATE', `Cannot validate action in '${action.status}' state`);
    }

    if (!action.targetResource || action.targetResource.trim().length === 0) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Target resource is missing or empty');
    }

    // An action whose effect cannot be applied or verified by this backend is
    // rejected at validation time rather than being approved and then faked.
    if (!this.hasExecutor(action.actionType)) {
      throw new AppError(
        422,
        'UNSUPPORTED_ACTION_TYPE',
        `No execution handler is registered for action type '${action.actionType}'. Supported: ${this.listSupportedActionTypes().join(', ') || 'none'}.`
      );
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE opportunity_actions SET status = 'awaiting_approval', updated_at = datetime('now') WHERE id = ?`
    ).run(actionId);

    telemetryService.recordApproval({
      organizationId,
      actionId,
      outcome: 'requested',
    });

    return this.getActionById(organizationId, actionId)!;
  }

  /**
   * Human owner authorization. This is a decision, not an execution.
   */
  public authorizeAction(
    organizationId: string,
    actionId: string,
    userId: string,
    correlationId?: string
  ): GovernedActionRecord {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status !== 'awaiting_approval') {
      throw new AppError(
        400,
        'UNAUTHORIZED_STATE',
        `Action must be in 'awaiting_approval' before authorization. Current: '${action.status}'.`
      );
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE opportunity_actions
       SET status = 'authorized', authorized_by = ?, authorized_at = datetime('now'),
           resolution = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(userId, actionId);

    auditService.log({
      organizationId,
      userId,
      action: 'governed_action.authorized',
      entityType: 'governed_action',
      entityId: actionId,
      correlationId,
      details: {
        authorizedBy: userId,
        actionType: action.actionType,
        targetResource: action.targetResource,
        // Binding: the authorization applies to this exact payload.
        payloadFingerprint: this.payloadFingerprint(action),
      },
    });

    return this.getActionById(organizationId, actionId)!;
  }

  /**
   * Executes an authorized action through its registered executor and records
   * the executor's own post-condition verification.
   *
   * The previous implementation fabricated a successful execution record and a
   * `isVerified: true` result whenever no executor was supplied, which marked
   * actions verified without anything having happened. That fallback is gone:
   * without an executor the call fails with 422 and the action stays authorized.
   */
  public async executeAndVerifyAction(
    organizationId: string,
    actionId: string,
    correlationId?: string
  ): Promise<GovernedActionRecord> {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status !== 'authorized') {
      throw new AppError(
        403,
        'AUTHORIZATION_REQUIRED',
        `Action requires owner authorization before execution. Current: '${action.status}'`
      );
    }

    const executor = this.executors.get(action.actionType);
    if (!executor) {
      throw new AppError(
        422,
        'EXECUTION_HANDLER_UNAVAILABLE',
        `No execution handler is registered for action type '${action.actionType}'. Nothing was executed.`
      );
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE opportunity_actions
       SET status = 'executing', executed_at = datetime('now'), resolution = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(actionId);

    telemetryService.recordEvent({
      organizationId,
      eventName: 'action.executed',
      correlationId,
      subjectType: 'governed_action',
      subjectId: actionId,
      outcome: 'executing',
      dedupeKey: `action:${organizationId}:${actionId}:executing`,
    });

    try {
      const result = await executor({
        organizationId,
        actionId: action.id,
        actionType: action.actionType,
        targetResource: action.targetResource,
        payload: action.payload,
        idempotencyKey: action.idempotencyKey,
        correlationId,
      });

      if (!result || typeof result.verification?.verified !== 'boolean') {
        throw new Error('Executor did not return a verification result.');
      }

      if (result.verification.verified) {
        db.prepare(
          `UPDATE opportunity_actions
           SET status = 'verified', verified_at = datetime('now'),
               execution_record_json = ?, verification_result_json = ?,
               verification_method = ?, error_details = NULL, resolution = NULL,
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          JSON.stringify(result.execution),
          JSON.stringify(result.verification),
          result.verification.method,
          actionId
        );

        db.prepare(`UPDATE opportunities SET status = 'completed', updated_at = datetime('now') WHERE id = ?`).run(
          action.opportunityId
        );

        auditService.log({
          organizationId,
          action: 'governed_action.executed_and_verified',
          entityType: 'governed_action',
          entityId: actionId,
          correlationId,
          details: {
            verificationMethod: result.verification.method,
            observation: result.verification.observation,
          },
        });
      } else {
        // Execution happened but the post-condition did not hold. Record it as
        // failed with an explicit resolution; never as verified.
        db.prepare(
          `UPDATE opportunity_actions
           SET status = 'failed', resolution = 'verification_failed',
               execution_record_json = ?, verification_result_json = ?,
               verification_method = ?, error_details = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          JSON.stringify(result.execution),
          JSON.stringify(result.verification),
          result.verification.method,
          `Verification did not confirm the intended state: ${result.verification.observation}`,
          actionId
        );

        auditService.log({
          organizationId,
          action: 'governed_action.verification_failed',
          entityType: 'governed_action',
          entityId: actionId,
          correlationId,
          details: { observation: result.verification.observation },
        });
      }

      return this.getActionById(organizationId, actionId)!;
    } catch (err: any) {
      db.prepare(
        `UPDATE opportunity_actions
         SET status = 'failed', resolution = 'execution_error', error_details = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(err?.message || 'Execution error', actionId);

      // The exact error is part of the tenant audit trail, not only the
      // action row: a failed external write must be reconstructible after
      // the fact without relying on the `error_details` column alone.
      auditService.log({
        organizationId,
        action: 'governed_action.execution_failed',
        entityType: 'governed_action',
        entityId: actionId,
        correlationId,
        details: {
          actionType: action.actionType,
          targetResource: action.targetResource,
          error: {
            name: err?.name ?? 'Error',
            code: err?.code ?? null,
            message: err?.message || 'Execution error',
            status: err?.status ?? null,
            details: err?.details ?? null,
          },
        },
      });

      telemetryService.recordEvent({
        organizationId,
        eventName: 'action.failed',
        correlationId,
        subjectType: 'governed_action',
        subjectId: actionId,
        outcome: 'execution_error',
        metadata: { actionType: action.actionType },
        dedupeKey: `action:${organizationId}:${actionId}:execution_error`,
      });

      throw err;
    }
  }

  /**
   * Reverses a verified action by running its registered compensating
   * operation and re-reading the target.
   *
   * The previous implementation only flipped `status` to 'rolled_back' and
   * wrote an audit row: the external change stayed in place while the record
   * claimed it had been undone. That is a falsified audit trail, so the state
   * transition now happens only after a handler has actually reverted the
   * change and its read-back proved the prior state was restored.
   *
   * Fail-closed contract:
   *  - no registered handler            -> 422, action stays 'verified'
   *  - no execution record to restore   -> 422, action stays 'verified'
   *  - handler throws (provider/network) -> 502, action stays 'verified'
   *  - read-back does not confirm       -> 502, action stays 'verified'
   * Every failure sets an explicit `resolution`, keeps the truthful status,
   * and writes a `governed_action.rollback_failed` audit row. A success writes
   * `governed_action.rolled_back` with the executor's own evidence.
   */
  public async rollbackAction(
    organizationId: string,
    actionId: string,
    userId?: string,
    correlationId?: string
  ): Promise<GovernedActionRecord> {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status !== 'verified') {
      throw new AppError(
        400,
        'CANNOT_ROLLBACK',
        `Cannot rollback action with status '${action.status}'. Only verified actions can be rolled back.`
      );
    }

    if (!action.rollbackSupported) {
      throw new AppError(400, 'ROLLBACK_UNSUPPORTED', 'Rollback is not supported for this action type.');
    }

    const handler = this.rollbackExecutors.get(action.actionType);
    if (!handler) {
      const message = `No rollback handler is registered for action type '${action.actionType}'. Nothing was reverted; the applied change is still in place.`;
      this.recordRollbackFailure({
        organizationId,
        action,
        userId,
        correlationId,
        resolution: 'unsupported_action',
        code: 'ROLLBACK_HANDLER_UNAVAILABLE',
        message,
      });
      throw new AppError(422, 'ROLLBACK_HANDLER_UNAVAILABLE', message);
    }

    const executionRecord = action.executionRecord;
    if (!executionRecord) {
      const message =
        'This action has no execution record, so the state it changed cannot be identified. Nothing was reverted.';
      this.recordRollbackFailure({
        organizationId,
        action,
        userId,
        correlationId,
        resolution: 'execution_error',
        code: 'ROLLBACK_EVIDENCE_MISSING',
        message,
      });
      throw new AppError(422, 'ROLLBACK_EVIDENCE_MISSING', message);
    }

    let result: RollbackResult;
    try {
      result = await handler({
        organizationId,
        actionId: action.id,
        actionType: action.actionType,
        targetResource: action.targetResource,
        payload: action.payload,
        executionRecord,
        idempotencyKey: action.idempotencyKey,
        correlationId,
      });
    } catch (err: any) {
      const reason = err?.message || 'Rollback handler failed.';
      const message = `Rollback failed: ${reason} The applied change was left in place.`;
      this.recordRollbackFailure({
        organizationId,
        action,
        userId,
        correlationId,
        resolution: 'execution_error',
        code: 'ROLLBACK_FAILED',
        message,
        error: err,
      });
      throw new AppError(502, 'ROLLBACK_FAILED', message);
    }

    if (!result || typeof result.verification?.verified !== 'boolean') {
      const message =
        'Rollback handler did not return a verification result. The revert is unproven, so the action remains applied.';
      this.recordRollbackFailure({
        organizationId,
        action,
        userId,
        correlationId,
        resolution: 'verification_failed',
        code: 'ROLLBACK_UNVERIFIED',
        message,
      });
      throw new AppError(502, 'ROLLBACK_UNVERIFIED', message);
    }

    if (!result.verification.verified) {
      const message = `Rollback could not be verified: ${result.verification.observation} The applied change was left in place.`;
      this.recordRollbackFailure({
        organizationId,
        action,
        userId,
        correlationId,
        resolution: 'verification_failed',
        code: 'ROLLBACK_UNVERIFIED',
        message,
      });
      throw new AppError(502, 'ROLLBACK_UNVERIFIED', message);
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE opportunity_actions
       SET status = 'rolled_back', resolution = NULL, error_details = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(actionId);

    auditService.log({
      organizationId,
      userId,
      action: 'governed_action.rolled_back',
      entityType: 'governed_action',
      entityId: actionId,
      correlationId,
      details: {
        actionType: action.actionType,
        targetResource: action.targetResource,
        // The handler's compensating operation, exactly as performed.
        rollback: result.rollback,
        verification: {
          verified: true,
          method: result.verification.method,
          observation: result.verification.observation,
          evidenceRefs: result.verification.evidenceRefs ?? [],
        },
        // The pre-action state, kept for the record even though the handler
        // derives the restore value from the execution record.
        declaredRollbackData: action.rollbackData ?? null,
      },
    });

    return this.getActionById(organizationId, actionId)!;
  }

  /**
   * Records a rollback that did not happen. The action keeps its real status
   * (still 'verified' — the change is applied) and gains an explicit
   * resolution, so a failed revert is never indistinguishable from a
   * successful one.
   */
  private recordRollbackFailure(params: {
    organizationId: string;
    action: GovernedActionRecord;
    userId?: string;
    correlationId?: string;
    resolution: ActionResolution;
    code: string;
    message: string;
    error?: unknown;
  }): void {
    const { organizationId, action, userId, correlationId } = params;
    const db = getDatabase();
    try {
      db.prepare(
        `UPDATE opportunity_actions
         SET resolution = ?, error_details = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(params.resolution, params.message, action.id);
    } catch {
      // The audit row below is the durable record even if this write fails.
    }

    const err = params.error as any;
    auditService.log({
      organizationId,
      userId,
      action: 'governed_action.rollback_failed',
      entityType: 'governed_action',
      entityId: action.id,
      correlationId,
      details: {
        actionType: action.actionType,
        targetResource: action.targetResource,
        resolution: params.resolution,
        errorCode: params.code,
        message: params.message,
        actionStatus: action.status,
        changeStillApplied: true,
        handlerError: err ? { name: err?.name ?? 'Error', code: err?.code ?? null, message: err?.message ?? String(err) } : null,
      },
    });
  }

  /**
   * Owner rejection. Stored as a terminal decision, not as a silent failure.
   */
  public rejectAction(
    organizationId: string,
    actionId: string,
    userId: string,
    reason?: string
  ): GovernedActionRecord {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status === 'verified' || action.status === 'executing') {
      throw new AppError(400, 'CANNOT_REJECT', `Cannot reject action currently in '${action.status}' state`);
    }

    const db = getDatabase();
    const rejectionReason = reason || 'Rejected by owner';
    db.prepare(
      `UPDATE opportunity_actions
       SET status = 'failed', resolution = 'rejected_by_owner', error_details = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(rejectionReason, actionId);

    auditService.log({
      organizationId,
      userId,
      action: 'governed_action.rejected',
      entityType: 'governed_action',
      entityId: actionId,
      details: { rejectedBy: userId, reason: rejectionReason },
    });

    return this.getActionById(organizationId, actionId)!;
  }

  public cancelAction(
    organizationId: string,
    actionId: string,
    userId: string,
    reason?: string
  ): GovernedActionRecord {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');

    if (action.status === 'executing' || action.status === 'verified') {
      throw new AppError(400, 'CANNOT_CANCEL', `Cannot cancel action with status '${action.status}'`);
    }

    const db = getDatabase();
    const cancelReason = reason || 'Cancelled by user';
    db.prepare(
      `UPDATE opportunity_actions
       SET status = 'failed', resolution = 'cancelled_by_owner', error_details = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(cancelReason, actionId);

    auditService.log({
      organizationId,
      userId,
      action: 'governed_action.cancelled',
      entityType: 'governed_action',
      entityId: actionId,
      details: { cancelledBy: userId, reason: cancelReason },
    });

    return this.getActionById(organizationId, actionId)!;
  }

  public listActions(organizationId: string): GovernedActionRecord[] {
    const db = getDatabase();
    const rows = db
      .prepare(`SELECT * FROM opportunity_actions WHERE organization_id = ? ORDER BY created_at DESC`)
      .all(organizationId) as any[];
    return rows.map((r) => this.formatActionRow(r));
  }

  public getActionById(organizationId: string, id: string): GovernedActionRecord | null {
    const db = getDatabase();
    const row = db
      .prepare(`SELECT * FROM opportunity_actions WHERE organization_id = ? AND id = ?`)
      .get(organizationId, id) as any;

    return row ? this.formatActionRow(row) : null;
  }

  private parseJsonRecord(value: unknown): Record<string, any> | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === '{}' || trimmed === 'null') return undefined;
    try {
      return JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }

  private payloadFingerprint(action: GovernedActionRecord): string {
    return crypto
      .createHash('sha256')
      .update(`${action.actionType}|${action.targetResource}|${JSON.stringify(action.payload)}`)
      .digest('hex')
      .slice(0, 32);
  }

  private formatActionRow(r: any): GovernedActionRecord {
    return {
      id: r.id,
      organizationId: r.organization_id,
      opportunityId: r.opportunity_id,
      actionType: r.action_type,
      targetResource: r.target_resource,
      payload: JSON.parse(r.payload_json || '{}'),
      status: r.status as GovernedActionStatus,
      resolution: (r.resolution || null) as ActionResolution,
      idempotencyKey: r.idempotency_key,
      authorizedBy: r.authorized_by,
      authorizedAt: r.authorized_at,
      executedAt: r.executed_at,
      verifiedAt: r.verified_at,
      // Columns default to '{}', which must not be presented as though an
      // execution or verification actually produced a record.
      executionRecord: this.parseJsonRecord(r.execution_record_json),
      verificationResult: this.parseJsonRecord(r.verification_result_json),
      verificationMethod: r.verification_method || undefined,
      errorDetails: r.error_details,
      rollbackSupported: Boolean(r.rollback_supported),
      rollbackData: r.rollback_data_json ? JSON.parse(r.rollback_data_json) : undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }
}

export const governedExecutionService = new GovernedExecutionService();
