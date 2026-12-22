import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb, runTransaction } from '../db/connection.js';
import { buildDeterministicReport } from './engine.js';
import { enrichReportNarrative } from './ai.js';
import { buildGovernanceBlock, buildSourceUsage, recordReportCitations } from './context.js';
import {
  AssessmentRequestSchema,
  BusinessAnswersSchema,
  DiscoveryReportSchema,
  IdeaAnswersSchema,
  ObjectiveInputSchema,
  ObjectiveProgressInputSchema,
  ObjectiveUpdateSchema,
  type AssessmentComparison,
  type AssessmentView,
  type DiscoveryInsights,
  type DiscoveryObjective,
  type DiscoveryReport,
  type GovernanceBlock,
  type GovernanceCitation,
  type ObjectiveProgressEntry,
  type SourceUsage,
} from './types.js';

/**
 * Persistence, ownership and quotas for Business Discovery.
 *
 * Security posture:
 *  - Anonymous assessments are readable only by presenting the opaque token
 *    whose SHA-256 hash is stored. The raw token is returned once and never
 *    persisted or logged.
 *  - Organization assessments are always scoped by organization_id supplied by
 *    verified membership, never by a client-supplied assessment owner.
 *  - A claim transfers an anonymous assessment only when the token matches, the
 *    row has no owner and it has not expired.
 *  - Every generation inserts a new version; nothing is overwritten.
 *  - Quotas are counted from persisted rows, so they survive a restart and are
 *    shared by every instance serving the same database.
 */

export class DiscoveryError extends Error {
  public statusCode: number;
  public code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const MAX_INPUT_CHARS = config.DISCOVERY_MAX_INPUT_CHARS;

export interface DiscoveryScope {
  userId: string | null;
  organizationId: string | null;
  /** sha256 of the anonymous token presented by the caller, when any. */
  tokenHash: string | null;
  /** Salted hash of the caller address, used only for anonymous quotas. */
  ipHash: string | null;
  correlationId?: string;
}

export interface CreateResult {
  assessmentId: string;
  /** Present once, only for anonymous creations. */
  anonymousToken?: string;
  view: AssessmentView;
  /**
   * True when an identical submission inside the replay window reused the row
   * that already existed instead of generating a second report.
   */
  duplicate?: boolean;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Hash a presented discovery token for lookup. Never log the input. */
export function discoveryTokenHash(token: string): string {
  return hashToken(token);
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function parseAnswers(type: 'idea' | 'business', raw: unknown): Record<string, unknown> {
  const schema = type === 'idea' ? IdeaAnswersSchema : BusinessAnswersSchema;
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new DiscoveryError(
      400,
      'INVALID_ANSWERS',
      first ? `${first.path.join('.') || 'answers'}: ${first.message}` : 'Answers did not match the expected shape'
    );
  }
  return parsed.data as Record<string, unknown>;
}

function assertInputSize(answers: unknown, goals: unknown, customGoal: unknown): void {
  const size = JSON.stringify({ answers, goals, customGoal }).length;
  if (size > MAX_INPUT_CHARS) {
    throw new DiscoveryError(
      413,
      'INPUT_TOO_LARGE',
      `Assessment input is ${size} characters; the maximum is ${MAX_INPUT_CHARS}. Shorten the answers and try again.`
    );
  }
}

function windowCount(sql: string, ...params: unknown[]): number {
  const row = getDb()
    .prepare(`${sql} AND created_at >= datetime('now', '-1 day') AND status != 'deleted'`)
    .get(...(params as any[])) as { n: number } | undefined;
  return Number(row?.n ?? 0);
}

function enforceQuota(scope: DiscoveryScope): void {
  if (scope.organizationId) {
    const used = windowCount(
      'SELECT COUNT(*) AS n FROM discovery_assessments WHERE organization_id = ?',
      scope.organizationId
    );
    if (used >= config.DISCOVERY_ORG_DAILY_MAX) {
      throw new DiscoveryError(
        429,
        'DISCOVERY_ORG_QUOTA',
        `This organization has reached its daily assessment limit (${config.DISCOVERY_ORG_DAILY_MAX}). Existing reports remain available.`
      );
    }
  }
  if (scope.userId) {
    const used = windowCount(
      'SELECT COUNT(*) AS n FROM discovery_assessments WHERE owner_user_id = ?',
      scope.userId
    );
    if (used >= config.DISCOVERY_USER_DAILY_MAX) {
      throw new DiscoveryError(
        429,
        'DISCOVERY_USER_QUOTA',
        `You have reached the daily assessment limit (${config.DISCOVERY_USER_DAILY_MAX}). Saved reports remain available.`
      );
    }
    return;
  }
  if (scope.ipHash) {
    const used = windowCount(
      'SELECT COUNT(*) AS n FROM discovery_assessments WHERE anonymous_ip_hash = ? AND owner_user_id IS NULL',
      scope.ipHash
    );
    if (used >= config.DISCOVERY_ANON_DAILY_MAX) {
      throw new DiscoveryError(
        429,
        'DISCOVERY_ANON_QUOTA',
        `Anonymous assessments are limited to ${config.DISCOVERY_ANON_DAILY_MAX} per day. Create a free account to continue.`
      );
    }
  }
}

function parseReport(raw: string): DiscoveryReport | null {
  try {
    const parsed = DiscoveryReportSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function mapObjective(row: any): DiscoveryObjective {
  let pillars: string[] = [];
  try {
    const parsed = JSON.parse(row.pillars_json || '[]');
    if (Array.isArray(parsed)) pillars = parsed.filter((p): p is string => typeof p === 'string');
  } catch {
    pillars = [];
  }

  return {
    id: row.id,
    organizationId: row.organization_id,
    assessmentId: row.assessment_id ?? null,
    title: row.title,
    detail: row.detail ?? null,
    horizon: row.horizon ?? null,
    metric: row.metric ?? null,
    status: row.status,
    baselineValue: row.baseline_value ?? null,
    targetValue: row.target_value ?? null,
    unit: row.unit ?? null,
    deadline: row.deadline ?? null,
    ownerUserId: row.owner_user_id ?? null,
    progress: Number(row.progress ?? 0),
    evidence: row.evidence ?? null,
    pillars,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProgress(row: any): ObjectiveProgressEntry {
  return {
    id: row.id,
    objectiveId: row.objective_id,
    progress: Number(row.progress ?? 0),
    value: row.value ?? null,
    note: row.note ?? null,
    evidence: row.evidence ?? null,
    recordedBy: row.recorded_by ?? null,
    recordedAt: row.recorded_at,
  };
}

function mapView(row: any): AssessmentView {
  const db = getDb();
  const reportRow = db
    .prepare('SELECT report_json FROM discovery_reports WHERE assessment_id = ? ORDER BY version DESC LIMIT 1')
    .get(row.id) as { report_json: string } | undefined;
  const countRow = db
    .prepare('SELECT COUNT(*) AS n FROM discovery_reports WHERE assessment_id = ?')
    .get(row.id) as { n: number } | undefined;

  return {
    id: row.id,
    type: row.assessment_type,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    organizationId: row.organization_id ?? null,
    latestReport: reportRow ? parseReport(reportRow.report_json) : null,
    reportCount: Number(countRow?.n ?? 0),
    expiresAt: row.expires_at ?? null,
  };
}

/**
 * Fingerprint of a submission plus the identity that submitted it.
 * The identity is part of the hash so two organizations asking the same
 * question can never be collapsed into one assessment.
 */
function fingerprintFor(
  scope: DiscoveryScope,
  request: { type: string; answers: unknown; goals: string[]; customGoal: string; horizon: string }
): string {
  const identity = scope.organizationId
    ? `org:${scope.organizationId}`
    : scope.userId
      ? `user:${scope.userId}`
      : `ip:${scope.ipHash ?? 'unknown'}`;
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ identity, ...request }))
    .digest('hex');
}

/**
 * The assessment this caller already created from the same input, if it happened
 * inside the configured replay window. Anonymous callers keep the token they
 * were given the first time; it is never re-issued, because only its hash exists.
 */
function findRecentDuplicate(scope: DiscoveryScope, fingerprint: string): CreateResult | null {
  const windowSeconds = config.DISCOVERY_DUPLICATE_WINDOW_SECONDS;
  if (windowSeconds <= 0) return null;

  const row = getDb()
    .prepare(
      `SELECT * FROM discovery_assessments
       WHERE request_fingerprint = ?
         AND status = 'complete'
         AND created_at >= datetime('now', ?)
         AND (
           (organization_id IS NOT NULL AND organization_id = ?)
           OR (organization_id IS NULL AND owner_user_id IS NULL AND anonymous_ip_hash = ?)
         )
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(fingerprint, `-${windowSeconds} seconds`, scope.organizationId, scope.ipHash) as any;

  if (!row) return null;
  return { assessmentId: row.id, view: mapView(row), duplicate: true };
}

let inFlightGenerations = 0;

export class DiscoveryService {
  /**
   * Create an assessment and its first report version.
   * Anonymous callers receive an opaque token they must present to read it.
   */
  public static async create(
    scope: DiscoveryScope,
    body: unknown
  ): Promise<CreateResult> {
    const parsed = AssessmentRequestSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new DiscoveryError(
        400,
        'INVALID_REQUEST',
        first ? `${first.path.join('.') || 'request'}: ${first.message}` : 'Request did not match the expected shape'
      );
    }
    const request = parsed.data;
    const answers = parseAnswers(request.type, request.answers);
    assertInputSize(answers, request.goals, request.customGoal);

    // Compliance and provenance are decided once, deterministically, from the
    // stored library and the caller's organization. AI never sees or changes
    // them (see discovery/ai.ts: enrichment only rewrites prose).
    const governance = buildGovernanceBlock({ type: request.type, answers });
    const sourceUsage = buildSourceUsage(scope.organizationId);

    // A repeat of the same submission (double click, client retry) must not
    // cost a second generation, so it is matched before quotas are charged.
    const fingerprint = fingerprintFor(scope, {
      type: request.type,
      answers,
      goals: request.goals,
      customGoal: request.customGoal,
      horizon: request.horizon,
    });
    const existing = findRecentDuplicate(scope, fingerprint);
    if (existing) return existing;

    enforceQuota(scope);
    this.purgeExpired();

    const db = getDb();
    const id = newId('da');
    const anonymousToken = scope.userId ? undefined : crypto.randomBytes(32).toString('base64url');
    const tokenHash = anonymousToken ? hashToken(anonymousToken) : null;
    const retentionDays = config.DISCOVERY_ANONYMOUS_RETENTION_DAYS;

    const provider =
      scope.userId && scope.organizationId
        ? await this.generateWithOptionalAi(
            {
              type: request.type,
              version: 1,
              answers,
              goals: request.goals,
              customGoal: request.customGoal,
              horizon: request.horizon,
            },
            scope,
            { governance, sourceUsage }
          )
        : // Anonymous runs are deterministic by default: a public, unauthenticated
          // surface must never be able to spend provider credits.
          {
            report: buildDeterministicReport({
              type: request.type,
              version: 1,
              answers,
              goals: request.goals,
              customGoal: request.customGoal,
              horizon: request.horizon,
              provider: { name: 'deterministic-engine', model: null, aiUsed: false },
              governance,
              sourceUsage,
            }),
            provider: 'deterministic-engine',
            model: null as string | null,
            aiUsed: false,
          };

    const reportId = newId('dr');
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO discovery_assessments
         (id, assessment_type, status, owner_user_id, organization_id, anonymous_token_hash, anonymous_ip_hash,
          input_json, goals_json, custom_goal, horizon, consent_at, retention_days, expires_at, request_fingerprint)
         VALUES (?, ?, 'complete', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?)`
      ).run(
        id,
        request.type,
        scope.userId ?? null,
        scope.organizationId ?? null,
        tokenHash,
        scope.userId ? null : scope.ipHash,
        JSON.stringify({
          answers,
          goals: request.goals,
          customGoal: request.customGoal,
          horizon: request.horizon,
        }),
        JSON.stringify(request.goals),
        request.customGoal || null,
        request.horizon || null,
        retentionDays,
        scope.userId ? null : new Date(Date.now() + retentionDays * 86_400_000).toISOString().slice(0, 19).replace('T', ' '),
        fingerprint
      );

      db.prepare(
        `INSERT INTO discovery_reports (id, assessment_id, version, report_json, provider, model, ai_used)
         VALUES (?, ?, 1, ?, ?, ?, ?)`
      ).run(
        reportId,
        id,
        JSON.stringify(provider.report),
        provider.provider,
        provider.model,
        provider.aiUsed ? 1 : 0
      );
    });

    // Provenance for impact tracking: which verified provisions this report
    // cited. Written after the report exists; failure here never fails the
    // assessment because the report already carries the citation.
    recordReportCitations(reportId, id, scope.organizationId, governance);

    const row = db.prepare('SELECT * FROM discovery_assessments WHERE id = ?').get(id) as any;
    return { assessmentId: id, anonymousToken, view: mapView(row), duplicate: false };
  }

  /**
   * Generate a new report version from the stored input snapshot.
   * Only organization members may regenerate, and only for their organization.
   */
  public static async regenerate(
    scope: DiscoveryScope,
    assessmentId: string
  ): Promise<AssessmentView> {
    if (!scope.organizationId) {
      throw new DiscoveryError(
        403,
        'ORG_REQUIRED',
        'Regenerating an assessment requires an organization context. Claim an anonymous assessment first.'
      );
    }
    const db = getDb();
    const row = db
      .prepare(
        `SELECT * FROM discovery_assessments
         WHERE id = ? AND organization_id = ? AND status != 'deleted'`
      )
      .get(assessmentId, scope.organizationId) as any;
    if (!row) throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');

    const snapshot = JSON.parse(row.input_json || '{}');
    const answers = parseAnswers(row.assessment_type, snapshot.answers);
    const nextRow = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS v FROM discovery_reports WHERE assessment_id = ?')
      .get(assessmentId) as { v: number };
    const version = Number(nextRow.v) + 1;
    const governance = buildGovernanceBlock({ type: row.assessment_type, answers });

    const generated = await this.generateWithOptionalAi(
      {
        type: row.assessment_type,
        version,
        answers,
        goals: JSON.parse(row.goals_json || '[]'),
        customGoal: row.custom_goal ?? '',
        horizon: row.horizon ?? '',
      },
      scope,
      {
        governance,
        sourceUsage: buildSourceUsage(scope.organizationId),
      }
    );

    const reportId = newId('dr');
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO discovery_reports (id, assessment_id, version, report_json, provider, model, ai_used)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        reportId,
        assessmentId,
        version,
        JSON.stringify(generated.report),
        generated.provider,
        generated.model,
        generated.aiUsed ? 1 : 0
      );
      db.prepare("UPDATE discovery_assessments SET updated_at = datetime('now') WHERE id = ?").run(assessmentId);
    });
    recordReportCitations(reportId, assessmentId, scope.organizationId, governance);

    const refreshed = db.prepare('SELECT * FROM discovery_assessments WHERE id = ?').get(assessmentId) as any;
    return mapView(refreshed);
  }

  /** Read an assessment for its organization, or for its anonymous token. */
  public static get(scope: DiscoveryScope, assessmentId: string): AssessmentView {
    const db = getDb();
    let row: any;

    if (scope.organizationId) {
      row = db
        .prepare(
          `SELECT * FROM discovery_assessments
           WHERE id = ? AND organization_id = ? AND status != 'deleted'`
        )
        .get(assessmentId, scope.organizationId);
    } else if (scope.tokenHash) {
      row = db
        .prepare(
          `SELECT * FROM discovery_assessments
           WHERE id = ? AND anonymous_token_hash = ? AND owner_user_id IS NULL AND status = 'complete'
             AND (expires_at IS NULL OR expires_at > datetime('now'))`
        )
        .get(assessmentId, scope.tokenHash);
    } else {
      throw new DiscoveryError(401, 'DISCOVERY_TOKEN_REQUIRED', 'A discovery token is required for this assessment.');
    }

    // One response for "does not exist" and "not yours": no existence oracle.
    if (!row) throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found.');
    return mapView(row);
  }

  /** Organization history, newest first. */
  public static list(organizationId: string, limit = 25): AssessmentView[] {
    const db = getDb();
    const bounded = Math.min(Math.max(limit, 1), 100);
    const rows = db
      .prepare(
        `SELECT * FROM discovery_assessments
         WHERE organization_id = ? AND status != 'deleted'
         ORDER BY created_at DESC, id DESC LIMIT ?`
      )
      .all(organizationId, bounded) as any[];
    return rows.map(mapView);
  }

  /** Report history for one assessment, newest version first. */
  public static versions(organizationId: string, assessmentId: string): Array<{ version: number; report: DiscoveryReport; generatedAt: string }> {
    const db = getDb();
    const owned = db
      .prepare(`SELECT id FROM discovery_assessments WHERE id = ? AND organization_id = ? AND status != 'deleted'`)
      .get(assessmentId, organizationId);
    if (!owned) throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');

    const rows = db
      .prepare(
        `SELECT version, report_json, generated_at FROM discovery_reports
         WHERE assessment_id = ? ORDER BY version DESC`
      )
      .all(assessmentId) as any[];

    return rows
      .map((row) => {
        const report = parseReport(row.report_json);
        return report ? { version: row.version, report, generatedAt: row.generated_at } : null;
      })
      .filter((value): value is { version: number; report: DiscoveryReport; generatedAt: string } => value !== null);
  }

  /**
   * Transfer an anonymous assessment to the signed-in organization.
   * Refuses expired tokens, unknown tokens and rows that already have an owner.
   */
  public static claim(assessmentId: string, token: string, userId: string, organizationId: string): AssessmentView {
    if (!token || token.length > 200) {
      throw new DiscoveryError(400, 'INVALID_TOKEN', 'A discovery token is required.');
    }
    const db = getDb();
    const tokenHash = hashToken(token);

    runTransaction(db, () => {
      const row = db
        .prepare(
          `SELECT id FROM discovery_assessments
           WHERE id = ? AND anonymous_token_hash = ? AND owner_user_id IS NULL AND status = 'complete'
             AND (expires_at IS NULL OR expires_at > datetime('now'))`
        )
        .get(assessmentId, tokenHash);
      if (!row) {
        throw new DiscoveryError(
          404,
          'CLAIM_NOT_ALLOWED',
          'This assessment cannot be claimed. It may have expired, already belong to an account, or the token may be invalid.'
        );
      }
      db.prepare(
        `UPDATE discovery_assessments
         SET owner_user_id = ?, organization_id = ?, anonymous_token_hash = NULL, anonymous_ip_hash = NULL,
             expires_at = NULL, updated_at = datetime('now')
         WHERE id = ? AND owner_user_id IS NULL`
      ).run(userId, organizationId, assessmentId);
    });

    const row = db.prepare('SELECT * FROM discovery_assessments WHERE id = ?').get(assessmentId) as any;
    return mapView(row);
  }

  /** Soft delete: hidden from every read, retained for the retention window. */
  public static delete(organizationId: string, assessmentId: string): void {
    const db = getDb();
    const result = db
      .prepare(
        `UPDATE discovery_assessments SET status = 'deleted', updated_at = datetime('now')
         WHERE id = ? AND organization_id = ? AND status != 'deleted'`
      )
      .run(assessmentId, organizationId);
    if (Number((result as any).changes ?? 0) === 0) {
      throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');
    }
  }

  /**
   * Delete expired anonymous assessments (bounded per call). Their reports are
   * removed by the foreign-key cascade. Organization records are never touched.
   */
  public static purgeExpired(): number {
    try {
      const db = getDb();
      const result = db
        .prepare(
          `DELETE FROM discovery_assessments
           WHERE id IN (
             SELECT id FROM discovery_assessments
             WHERE owner_user_id IS NULL AND expires_at IS NOT NULL AND expires_at < datetime('now')
             LIMIT 200
           )`
        )
        .run();
      return Number((result as any).changes ?? 0);
    } catch {
      return 0;
    }
  }

  public static objectives(organizationId: string): DiscoveryObjective[] {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM discovery_objectives WHERE organization_id = ?
         ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'achieved' THEN 1 ELSE 2 END, created_at DESC`
      )
      .all(organizationId) as any[];
    return rows.map(mapObjective);
  }

  public static createObjective(
    organizationId: string,
    userId: string,
    body: unknown
  ): DiscoveryObjective {
    const parsed = ObjectiveInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new DiscoveryError(400, 'INVALID_OBJECTIVE', parsed.error.issues[0]?.message ?? 'Invalid objective');
    }
    const db = getDb();

    // A report may seed an objective, but only one that belongs to this tenant.
    if (parsed.data.assessmentId) {
      const owned = db
        .prepare(`SELECT id FROM discovery_assessments WHERE id = ? AND organization_id = ?`)
        .get(parsed.data.assessmentId, organizationId);
      if (!owned) throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');
    }

    // A target without a real starting measurement is not a measurable
    // objective, and Brandzy will not invent the baseline to fill the gap.
    if (parsed.data.targetValue && !parsed.data.baselineValue) {
      throw new DiscoveryError(
        400,
        'BASELINE_REQUIRED',
        'Record the baseline you are starting from before setting a target. Brandzy will not estimate it for you.'
      );
    }
    if (parsed.data.ownerUserId) {
      this.assertActiveMember(organizationId, parsed.data.ownerUserId);
    }

    const id = newId('do');
    db.prepare(
      `INSERT INTO discovery_objectives
         (id, organization_id, assessment_id, title, detail, horizon, metric, created_by,
          baseline_value, target_value, unit, deadline, owner_user_id, evidence, pillars_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      organizationId,
      parsed.data.assessmentId ?? null,
      parsed.data.title,
      parsed.data.detail ?? null,
      parsed.data.horizon ?? null,
      parsed.data.metric ?? null,
      userId,
      parsed.data.baselineValue ?? null,
      parsed.data.targetValue ?? null,
      parsed.data.unit ?? null,
      parsed.data.deadline ?? null,
      parsed.data.ownerUserId ?? null,
      parsed.data.evidence ?? null,
      JSON.stringify(parsed.data.pillars ?? [])
    );

    const row = db.prepare('SELECT * FROM discovery_objectives WHERE id = ?').get(id) as any;
    return mapObjective(row);
  }

  public static updateObjective(
    organizationId: string,
    objectiveId: string,
    body: unknown
  ): DiscoveryObjective {
    const parsed = ObjectiveUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new DiscoveryError(400, 'INVALID_OBJECTIVE', parsed.error.issues[0]?.message ?? 'Invalid objective update');
    }
    const db = getDb();
    const existing = db
      .prepare('SELECT * FROM discovery_objectives WHERE id = ? AND organization_id = ?')
      .get(objectiveId, organizationId) as any;
    if (!existing) throw new DiscoveryError(404, 'OBJECTIVE_NOT_FOUND', 'Objective not found.');

    const pick = <T>(next: T | undefined | null, current: T): T => (next === undefined ? current : (next as T));

    const baseline = pick(parsed.data.baselineValue, existing.baseline_value ?? null);
    const target = pick(parsed.data.targetValue, existing.target_value ?? null);
    if (target && !baseline) {
      throw new DiscoveryError(
        400,
        'BASELINE_REQUIRED',
        'Record the baseline you are starting from before setting a target. Brandzy will not estimate it for you.'
      );
    }
    if (parsed.data.ownerUserId) {
      this.assertActiveMember(organizationId, parsed.data.ownerUserId);
    }

    db.prepare(
      `UPDATE discovery_objectives
       SET title = ?, detail = ?, metric = ?, status = ?, horizon = ?,
           baseline_value = ?, target_value = ?, unit = ?, deadline = ?, owner_user_id = ?,
           evidence = ?, pillars_json = ?, updated_at = datetime('now')
       WHERE id = ? AND organization_id = ?`
    ).run(
      pick(parsed.data.title, existing.title),
      pick(parsed.data.detail, existing.detail),
      pick(parsed.data.metric, existing.metric),
      pick(parsed.data.status, existing.status),
      pick(parsed.data.horizon, existing.horizon),
      baseline,
      target,
      pick(parsed.data.unit, existing.unit),
      pick(parsed.data.deadline, existing.deadline),
      pick(parsed.data.ownerUserId, existing.owner_user_id),
      pick(parsed.data.evidence, existing.evidence),
      parsed.data.pillars !== undefined ? JSON.stringify(parsed.data.pillars) : existing.pillars_json,
      objectiveId,
      organizationId
    );

    const row = db.prepare('SELECT * FROM discovery_objectives WHERE id = ?').get(objectiveId) as any;
    return mapObjective(row);
  }

  /**
   * Record one reading against an objective. The entry is appended, and the
   * objective's current percentage is moved to the same value. Nothing is
   * inferred: a progress number only exists because a person entered it.
   */
  public static addObjectiveProgress(
    organizationId: string,
    objectiveId: string,
    userId: string,
    body: unknown
  ): { objective: DiscoveryObjective; entry: ObjectiveProgressEntry } {
    const parsed = ObjectiveProgressInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new DiscoveryError(400, 'INVALID_PROGRESS', parsed.error.issues[0]?.message ?? 'Invalid progress entry');
    }
    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM discovery_objectives WHERE id = ? AND organization_id = ?')
      .get(objectiveId, organizationId);
    if (!existing) throw new DiscoveryError(404, 'OBJECTIVE_NOT_FOUND', 'Objective not found.');

    const entryId = newId('dp');
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO discovery_objective_progress
           (id, objective_id, organization_id, progress, value, note, evidence, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        entryId,
        objectiveId,
        organizationId,
        parsed.data.progress,
        parsed.data.value ?? null,
        parsed.data.note ?? null,
        parsed.data.evidence ?? null,
        userId
      );
      db.prepare(
        "UPDATE discovery_objectives SET progress = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?"
      ).run(parsed.data.progress, objectiveId, organizationId);
    });

    const objective = db.prepare('SELECT * FROM discovery_objectives WHERE id = ?').get(objectiveId) as any;
    const entry = db.prepare('SELECT * FROM discovery_objective_progress WHERE id = ?').get(entryId) as any;
    return { objective: mapObjective(objective), entry: mapProgress(entry) };
  }

  public static objectiveProgress(organizationId: string, objectiveId: string): ObjectiveProgressEntry[] {
    const db = getDb();
    const owned = db
      .prepare('SELECT id FROM discovery_objectives WHERE id = ? AND organization_id = ?')
      .get(objectiveId, organizationId);
    if (!owned) throw new DiscoveryError(404, 'OBJECTIVE_NOT_FOUND', 'Objective not found.');

    const rows = db
      .prepare(
        `SELECT * FROM discovery_objective_progress
         WHERE objective_id = ? AND organization_id = ?
         -- recorded_at has second precision, so rowid (monotonic per insert) is
         -- the tie-break that actually keeps two readings in submission order.
         ORDER BY recorded_at DESC, rowid DESC LIMIT 100`
      )
      .all(objectiveId, organizationId) as any[];
    return rows.map(mapProgress);
  }

  /**
   * Compare two stored reports. Both sides must belong to the caller's
   * organization; the comparison never reaches across tenants and never
   * extrapolates a value that was not in a report.
   */
  public static compare(
    organizationId: string,
    assessmentId: string,
    againstAssessmentId?: string
  ): AssessmentComparison {
    const db = getDb();
    const owned = (id: string) =>
      db
        .prepare(`SELECT id FROM discovery_assessments WHERE id = ? AND organization_id = ? AND status != 'deleted'`)
        .get(id, organizationId);

    if (!owned(assessmentId)) {
      throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');
    }

    let baseId = assessmentId;
    let baseRow: any;
    let compareRow: any;

    if (againstAssessmentId) {
      if (againstAssessmentId === assessmentId) {
        throw new DiscoveryError(400, 'SAME_ASSESSMENT', 'Choose a different assessment to compare against.');
      }
      if (!owned(againstAssessmentId)) {
        throw new DiscoveryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found for this organization.');
      }
      baseId = againstAssessmentId;
      baseRow = db
        .prepare('SELECT version, report_json, generated_at FROM discovery_reports WHERE assessment_id = ? ORDER BY version DESC LIMIT 1')
        .get(againstAssessmentId);
      compareRow = db
        .prepare('SELECT version, report_json, generated_at FROM discovery_reports WHERE assessment_id = ? ORDER BY version DESC LIMIT 1')
        .get(assessmentId);
    } else {
      const rows = db
        .prepare(
          'SELECT version, report_json, generated_at FROM discovery_reports WHERE assessment_id = ? ORDER BY version DESC LIMIT 2'
        )
        .all(assessmentId) as any[];
      if (rows.length < 2) {
        throw new DiscoveryError(
          400,
          'NO_HISTORY',
          'This assessment has one report so far. Generate a new version, or compare it with another saved assessment.'
        );
      }
      compareRow = rows[0];
      baseRow = rows[1];
    }

    const base = baseRow ? parseReport(baseRow.report_json) : null;
    const compare = compareRow ? parseReport(compareRow.report_json) : null;
    if (!base || !compare) {
      throw new DiscoveryError(422, 'REPORT_UNREADABLE', 'One of the stored reports could not be read for comparison.');
    }

    const baseDims = new Map(base.score.dimensions.map((d) => [d.key, d]));
    const dimensions = compare.score.dimensions
      .filter((d) => baseDims.has(d.key))
      .map((d) => {
        const from = baseDims.get(d.key)!.score;
        return { key: d.key, label: d.label, from, to: d.score, delta: d.score - from };
      });

    const setOf = (values: string[]) => new Set(values.map((v) => v.trim().toLowerCase()));
    const baseRisks = setOf(base.risks);
    const compareRisks = setOf(compare.risks);
    const baseOpps = setOf(base.opportunities);
    const compareOpps = setOf(compare.opportunities);

    const citations = (report: DiscoveryReport) =>
      new Set(
        (report.governance?.checks ?? []).flatMap((check) =>
          check.citations.map((citation) => `${citation.sourceTitle} §${citation.sectionRef}`)
        )
      );
    const baseCitations = citations(base);
    const compareCitations = citations(compare);

    // When the same section is cited by both reports but the stored evidence
    // differs (a new provision was verified, or the text changed after review),
    // both records are kept and the difference is surfaced. Brandzy never quietly
    // picks one version as "the truth".
    const citationIndex = (report: DiscoveryReport) => {
      const index = new Map<string, GovernanceCitation>();
      for (const check of report.governance?.checks ?? []) {
        for (const citation of check.citations) {
          index.set(`${citation.sourceId ?? citation.sourceTitle}::${citation.sectionRef}::${citation.clauseRef ?? ''}`, citation);
        }
      }
      return index;
    };
    const baseIndex = citationIndex(base);
    const compareIndex = citationIndex(compare);
    const evidenceConflicts: string[] = [];
    for (const [key, before] of baseIndex) {
      const after = compareIndex.get(key);
      if (!after) continue;
      if (
        before.provisionId !== after.provisionId ||
        (before.excerpt ?? '') !== (after.excerpt ?? '') ||
        before.obligationClass !== after.obligationClass
      ) {
        evidenceConflicts.push(
          `${before.sourceTitle} §${before.sectionRef} is cited with different evidence in each report. Both records are preserved; review the source history before relying on either.`
        );
      }
    }

    const objectiveRows = db
      .prepare(
        `SELECT status, progress FROM discovery_objectives WHERE organization_id = ? AND assessment_id = ?`
      )
      .all(organizationId, assessmentId) as any[];
    const total = objectiveRows.length;
    const averageProgress = total
      ? Math.round(objectiveRows.reduce((sum, row) => sum + Number(row.progress ?? 0), 0) / total)
      : 0;

    return {
      base: {
        assessmentId: baseId,
        version: baseRow.version,
        generatedAt: baseRow.generated_at,
        overall: base.score.overall,
        band: base.score.band,
      },
      compare: {
        assessmentId,
        version: compareRow.version,
        generatedAt: compareRow.generated_at,
        overall: compare.score.overall,
        band: compare.score.band,
      },
      overallDelta: compare.score.overall - base.score.overall,
      dimensions,
      risksAdded: compare.risks.filter((risk) => !baseRisks.has(risk.trim().toLowerCase())),
      risksResolved: base.risks.filter((risk) => !compareRisks.has(risk.trim().toLowerCase())),
      opportunitiesAdded: compare.opportunities.filter((opp) => !baseOpps.has(opp.trim().toLowerCase())),
      opportunitiesResolved: base.opportunities.filter((opp) => !compareOpps.has(opp.trim().toLowerCase())),
      governance: {
        citationsGained: [...compareCitations].filter((c) => !baseCitations.has(c)),
        citationsLost: [...baseCitations].filter((c) => !compareCitations.has(c)),
      },
      evidenceConflicts,
      objectives: {
        total,
        active: objectiveRows.filter((row) => row.status === 'active').length,
        achieved: objectiveRows.filter((row) => row.status === 'achieved').length,
        averageProgress,
      },
      note: 'Every difference above comes from two stored reports. Nothing was extrapolated, and a score movement is a change in the evidence you supplied — not proof that the business improved.',
    };
  }

  /** Continuous intelligence: report history and objective progress in one view. */
  public static insights(organizationId: string): DiscoveryInsights {
    const db = getDb();
    const assessmentRows = db
      .prepare(
        `SELECT id, assessment_type, created_at FROM discovery_assessments
         WHERE organization_id = ? AND status != 'deleted'
         ORDER BY created_at DESC LIMIT 25`
      )
      .all(organizationId) as any[];

    const assessments = assessmentRows.map((row) => {
      const reportRow = db
        .prepare('SELECT report_json, version FROM discovery_reports WHERE assessment_id = ? ORDER BY version DESC LIMIT 1')
        .get(row.id) as any;
      const report = reportRow ? parseReport(reportRow.report_json) : null;
      const count = db
        .prepare('SELECT COUNT(*) AS n FROM discovery_reports WHERE assessment_id = ?')
        .get(row.id) as { n: number };
      return {
        id: row.id,
        type: row.assessment_type,
        createdAt: row.created_at,
        latestOverall: report?.score.overall ?? 0,
        reportCount: Number(count?.n ?? 0),
      };
    });

    const reportRows = db
      .prepare(
        `SELECT r.assessment_id, r.version, r.report_json, r.generated_at
           FROM discovery_reports r
           JOIN discovery_assessments a ON a.id = r.assessment_id
          WHERE a.organization_id = ? AND a.status != 'deleted'
          ORDER BY r.generated_at DESC LIMIT 12`
      )
      .all(organizationId) as any[];

    const trend = reportRows
      .map((row) => {
        const report = parseReport(row.report_json);
        return report
          ? {
              assessmentId: row.assessment_id as string,
              version: Number(row.version),
              generatedAt: row.generated_at as string,
              overall: report.score.overall,
            }
          : null;
      })
      .filter((value): value is DiscoveryInsights['trend'][number] => value !== null)
      .reverse();

    const objectiveRows = db
      .prepare('SELECT status, progress, baseline_value, deadline FROM discovery_objectives WHERE organization_id = ?')
      .all(organizationId) as any[];
    const today = new Date().toISOString().slice(0, 10);

    return {
      assessments,
      trend,
      objectives: {
        total: objectiveRows.length,
        active: objectiveRows.filter((row) => row.status === 'active').length,
        achieved: objectiveRows.filter((row) => row.status === 'achieved').length,
        averageProgress: objectiveRows.length
          ? Math.round(objectiveRows.reduce((sum, row) => sum + Number(row.progress ?? 0), 0) / objectiveRows.length)
          : 0,
        withBaseline: objectiveRows.filter((row) => Boolean(row.baseline_value)).length,
        overdue: objectiveRows.filter(
          (row) => row.status === 'active' && row.deadline && String(row.deadline).slice(0, 10) < today
        ).length,
      },
      note: 'Trends are derived only from stored reports and recorded objective readings. Missing data is not estimated.',
    };
  }

  private static assertActiveMember(organizationId: string, userId: string): void {
    const row = getDb()
      .prepare("SELECT 1 AS ok FROM memberships WHERE organization_id = ? AND user_id = ? AND status = 'active'")
      .get(organizationId, userId);
    if (!row) {
      throw new DiscoveryError(400, 'INVALID_OWNER', 'The responsible user must be an active member of this organization.');
    }
  }

  /**
   * Deterministic report plus optional AI narrative. AI never changes scores,
   * evidence or roadmap; it only rewrites prose that the engine already produced.
   */
  private static async generateWithOptionalAi(
    input: {
      type: 'idea' | 'business';
      version: number;
      answers: unknown;
      goals: string[];
      customGoal: string;
      horizon: string;
    },
    scope: DiscoveryScope,
    context: { governance: GovernanceBlock; sourceUsage: SourceUsage }
  ): Promise<{ report: DiscoveryReport; provider: string; model: string | null; aiUsed: boolean }> {
    const deterministic = buildDeterministicReport({
      ...input,
      provider: { name: 'deterministic-engine', model: null, aiUsed: false },
      governance: context.governance,
      sourceUsage: context.sourceUsage,
    });

    const allowAi =
      config.DISCOVERY_AI_ENABLED &&
      (scope.userId ? true : config.DISCOVERY_ANON_AI) &&
      inFlightGenerations < config.DISCOVERY_MAX_CONCURRENT;

    if (!allowAi) {
      return { report: deterministic, provider: 'deterministic-engine', model: null, aiUsed: false };
    }

    inFlightGenerations += 1;
    try {
      const outcome = await enrichReportNarrative(deterministic, {
        allowAi: true,
        correlationId: scope.correlationId,
      });
      if (!outcome.applied) {
        return { report: deterministic, provider: 'deterministic-engine', model: null, aiUsed: false };
      }
      return {
        report: {
          ...outcome.report,
          provider: { name: outcome.provider, model: outcome.model, aiUsed: true },
        },
        provider: outcome.provider,
        model: outcome.model,
        aiUsed: true,
      };
    } finally {
      inFlightGenerations -= 1;
    }
  }
}

/** Test-only: reset the per-process AI concurrency counter. */
export function resetDiscoveryConcurrency(): void {
  inFlightGenerations = 0;
}
