import crypto from 'node:crypto';
import { config } from '../../config.js';
import { getDatabase } from '../../db/connection.js';
import { auditService } from '../../services/audit.service.js';
import { AIOrchestratorService } from '../../services/ai-orchestrator.service.js';
import { redactForTelemetry } from '../../services/error-reporter.service.js';
import { governanceAssessmentService } from '../assessment.service.js';
import type { AssessmentFinding, FindingStatus } from '../types.js';
import {
  DETERMINISTIC_ENGINE_VERSION,
  TOOL_DECLARATIONS,
  type CriticToolContext,
  type CriticToolState,
} from './tools.js';
import { CriticToolGateway } from './tool-gateway.js';
import { parseCriticResponse, type CriticResponse } from './contract.js';
import { reconcile, type CriticCategory, type CriticSeverity } from './reconciliation.js';
import {
  buildNemotronAdapter,
  criticStatus,
  criticDisabledReason,
  criticMaxToolIterations,
  criticModelId,
  CRITIC_PROVIDER_NAME,
} from './nemotron.js';

/**
 * The Governance critic workflow.
 *
 *   deterministic assessment (already stored)
 *     → constrained context
 *     → Nemotron review through the eight-tool gateway
 *     → criticism stored append-only
 *     → Brandzy reconciliation (pure, reproducible)
 *
 * The original assessment row is never updated here. The critic's opinion lives
 * beside it so a human can compare the two, and the reconciled status is
 * calculated by Brandzy, never copied from the model's recommendation.
 */

const SYSTEM_PROMPT = `You are Nemotron, the independent critic inside Brandzy Governance & Compliance, a platform for Indian businesses.

You are NOT the decision-maker. Brandzy's deterministic engine owns the verdict and a human reviewer owns any override. Your job is to find potential problems in that verdict.

Hard rules:
1. Never state that a business is compliant, and never state that an obligation does not apply. You may only raise concerns, gaps and questions.
2. Only cite provision_ids and evidence_ids that a tool returned to you in this session. Never invent identifiers, section numbers, titles or legal text. An unverified provision cannot support a violation.
3. Read the assessment and the evidence with inspect_rule_assessment and retrieve_business_evidence before criticising. If evidence is missing, report the gap — do not assume the content.
4. If a document cannot be retrieved or a section cannot be found, say so in limitations. Never reconstruct legal text from memory.
5. You have exactly one write tool: submit_criticism. Call it once with your structured criticism. You cannot change the assessment, verify a source, publish a provision or approve a review.
6. Then reply with a single JSON object and nothing else.`;

const CONTRACT_TEMPLATE = `{
  "assessment_id": "<the id you were given>",
  "critic_status": "completed" | "incomplete" | "unavailable",
  "overall_recommendation": "no_additional_concern" | "review_recommended" | "urgent_review",
  "critic_findings": [
    {
      "finding_id": "<id or null>",
      "category": "missed_provision|applicability|evidence_gap|contradictory_evidence|outdated_source|unsupported_conclusion|citation_issue|other",
      "severity": "informational|low|medium|high|critical",
      "explanation": "<what is wrong and why>",
      "provision_ids": ["<ids returned by a tool>"],
      "evidence_ids": ["<ids returned by a tool>"],
      "confidence": 0.0,
      "recommended_action": "<what a reviewer should check>",
      "requires_human_review": false
    }
  ],
  "review_summary": "<2-4 sentences>",
  "limitations": ["<what you could not verify>"],
  "tool_execution_summary": { "tools_called": ["..."], "iterations_used": 0, "failed_tool_calls": 0 }
}`;

export interface CriticCriticismView {
  id: string;
  findingId: string | null;
  category: CriticCategory;
  severity: CriticSeverity;
  explanation: string;
  provisionIds: string[];
  evidenceIds: string[];
  confidence: number | null;
  recommendedAction: string;
  requiresHumanReview: boolean;
  referenceValid: boolean;
  validProvisionIds: string[];
  invalidProvisionIds: string[];
  validEvidenceIds: string[];
  invalidEvidenceIds: string[];
  rejectedReason: string | null;
  createdAt: string;
}

export interface CriticReconciliationView {
  originalStatus: FindingStatus;
  originalEvidenceQuality: string;
  reconciledStatus: FindingStatus;
  decision: string;
  humanReviewRequired: boolean;
  escalationReasons: string[];
  appliedRules: string[];
  acceptedItemIds: string[];
  rejectedItemIds: string[];
  createdAt: string;
}

export interface CriticRunView {
  id: string;
  assessmentId: string;
  organizationId: string;
  status: 'running' | 'completed' | 'incomplete' | 'unavailable' | 'failed';
  provider: string;
  model: string;
  claimed: { criticStatus: string | null; recommendation: string | null };
  reviewSummary: string | null;
  limitations: string[];
  toolExecution: Record<string, unknown>;
  iterationsUsed: number;
  failedToolCalls: number;
  deduplicatedToolCalls: number;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  criticism: CriticCriticismView[];
  reconciliation: CriticReconciliationView | null;
  disclaimer: string;
}

const DISCLAIMER =
  'An AI critic reviewed Brandzy\'s deterministic assessment. Its criticism is advisory: the deterministic result and any human decision remain authoritative, and nothing here is legal advice.';

function mapRun(row: any, criticism: CriticCriticismView[], reconciliation: CriticReconciliationView | null): CriticRunView {
  return {
    id: row.id,
    assessmentId: row.assessment_id,
    organizationId: row.organization_id,
    status: row.status,
    provider: row.provider ?? CRITIC_PROVIDER_NAME,
    model: row.model ?? criticModelId(),
    claimed: {
      criticStatus: row.claimed_critic_status ?? null,
      recommendation: row.claimed_recommendation ?? null,
    },
    reviewSummary: row.review_summary ?? null,
    limitations: JSON.parse(row.limitations_json || '[]'),
    toolExecution: JSON.parse(row.tool_execution_json || '{}'),
    iterationsUsed: row.iterations_used ?? 0,
    failedToolCalls: row.failed_tool_calls ?? 0,
    deduplicatedToolCalls: row.deduplicated_tool_calls ?? 0,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    durationMs: row.duration_ms ?? null,
    errorCode: row.error_code ?? null,
    errorMessage: row.error_message ?? null,
    criticism,
    reconciliation,
    disclaimer: DISCLAIMER,
  };
}

function mapItem(row: any): CriticCriticismView {
  return {
    id: row.id,
    findingId: row.finding_id ?? null,
    category: row.category,
    severity: row.severity,
    explanation: row.explanation,
    provisionIds: JSON.parse(row.provision_ids_json || '[]'),
    evidenceIds: JSON.parse(row.evidence_ids_json || '[]'),
    confidence: row.confidence ?? null,
    recommendedAction: row.recommended_action,
    requiresHumanReview: Boolean(row.requires_human_review),
    referenceValid: Boolean(row.reference_valid),
    validProvisionIds: JSON.parse(row.valid_provision_ids_json || '[]'),
    invalidProvisionIds: JSON.parse(row.invalid_provision_ids_json || '[]'),
    validEvidenceIds: JSON.parse(row.valid_evidence_ids_json || '[]'),
    invalidEvidenceIds: JSON.parse(row.invalid_evidence_ids_json || '[]'),
    rejectedReason: row.rejected_reason ?? null,
    createdAt: row.created_at,
  };
}

class GovernanceCriticService {
  /** Per-org daily run counters (UTC). Per-process; see config note. */
  private readonly dailyRuns = new Map<string, { date: string; count: number }>();

  /** Test-only: clear the in-memory run counters. */
  public resetDailyRuns(): void {
    this.dailyRuns.clear();
  }

  public status() {
    return criticStatus();
  }

  private consumeDailyQuota(organizationId: string): { allowed: boolean; limit: number; used: number } {
    const limit = config.CRITIC_DAILY_RUN_LIMIT;
    const today = new Date().toISOString().slice(0, 10);
    const entry = this.dailyRuns.get(organizationId);
    const used = entry && entry.date === today ? entry.count : 0;
    if (limit > 0 && used >= limit) return { allowed: false, limit, used };
    this.dailyRuns.set(organizationId, { date: today, count: used + 1 });
    return { allowed: true, limit, used: used + 1 };
  }

  /**
   * Build the constrained context. Only the assessment, its verified
   * provisions and references are included — never the tenant's database.
   */
  private buildContext(assessment: AssessmentFinding): string {
    const provisions = assessment.regulatoryEvidence.slice(0, 8).map((citation) => ({
      provision_id: citation.provisionId,
      source_id: citation.sourceId,
      source_title: citation.sourceTitle,
      authority: citation.issuingAuthority,
      kind: citation.kind,
      section_ref: citation.sectionRef,
      clause_ref: citation.clauseRef,
      extract: redactForTelemetry(citation.excerpt ?? citation.interpretation ?? '', 400) || null,
      is_direct_quotation: citation.isDirectQuotation,
      version_label: citation.versionLabel,
      effective_date: citation.effectiveDate,
      last_verified_at: citation.lastVerifiedAt,
    }));

    const context = {
      assessment_id: assessment.id,
      deterministic_status: assessment.status,
      assessment_version: DETERMINISTIC_ENGINE_VERSION,
      check: {
        key: assessment.checkKey,
        title: assessment.checkTitle,
      },
      applicable_rules: [
        {
          rule_id: assessment.checkKey,
          rule_version: DETERMINISTIC_ENGINE_VERSION,
          applicability: assessment.applicability,
          result: assessment.status,
        },
      ],
      finding_ids: [assessment.id],
      verified_provisions: provisions,
      evidence_references: assessment.businessEvidence.examinedText
        ? [`assessment_input:${assessment.id}`]
        : [],
      evidence_quality: assessment.evidenceQuality,
      known_limitations: [
        assessment.limitations,
        ...assessment.businessEvidence.missingInformation.map((item) => `Missing information: ${item}`),
      ].filter((entry) => Boolean(entry && entry.trim())),
      assessment_explanation: redactForTelemetry(assessment.explanation, 1500),
      recommended_action: redactForTelemetry(assessment.recommendedAction, 800),
      task:
        'Review this deterministic assessment. Investigate: overlooked provisions, provisions applied outside their scope, ' +
        'applicability decided on insufficient evidence, citations that are not current or verified, cited text that does not ' +
        'support the finding, missing or contradictory evidence, and overconfidence. Then call submit_criticism once and return ' +
        'the JSON object described in your instructions.',
      output_contract: CONTRACT_TEMPLATE,
    };
    return JSON.stringify(context, null, 2);
  }

  private itemsForRun(runId: string): any[] {
    const db = getDatabase();
    return db.prepare('SELECT * FROM governance_critic_items WHERE run_id = ? ORDER BY created_at ASC, rowid ASC').all(runId) as any[];
  }

  private reconciliationForRun(runId: string): CriticReconciliationView | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM governance_critic_reconciliations WHERE run_id = ?').get(runId) as any;
    if (!row) return null;
    return {
      originalStatus: row.original_status,
      originalEvidenceQuality: row.original_evidence_quality,
      reconciledStatus: row.reconciled_status,
      decision: row.decision,
      humanReviewRequired: Boolean(row.human_review_required),
      escalationReasons: JSON.parse(row.escalation_reasons_json || '[]'),
      appliedRules: JSON.parse(row.applied_rules_json || '[]'),
      acceptedItemIds: JSON.parse(row.accepted_item_ids_json || '[]'),
      rejectedItemIds: JSON.parse(row.rejected_item_ids_json || '[]'),
      createdAt: row.created_at,
    };
  }

  private view(runId: string): CriticRunView {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM governance_critic_runs WHERE id = ?').get(runId) as any;
    if (!row) throw Object.assign(new Error('Critic run not found'), { statusCode: 404 });
    return mapRun(row, this.itemsForRun(runId).map(mapItem), this.reconciliationForRun(runId));
  }

  public listRuns(organizationId: string, assessmentId: string, limit = 20): CriticRunView[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT * FROM governance_critic_runs
          WHERE organization_id = ? AND assessment_id = ?
          ORDER BY started_at DESC LIMIT ?`
      )
      .all(organizationId, assessmentId, Math.min(Math.max(limit, 1), 100)) as any[];
    return rows.map((row) => mapRun(row, this.itemsForRun(row.id).map(mapItem), this.reconciliationForRun(row.id)));
  }

  public getRun(organizationId: string, runId: string): CriticRunView | null {
    const db = getDatabase();
    const row = db.prepare('SELECT id FROM governance_critic_runs WHERE id = ? AND organization_id = ?').get(runId, organizationId) as any;
    return row ? this.view(row.id) : null;
  }

  /** Run the critic once for a stored assessment. */
  public async run(input: {
    organizationId: string;
    userId: string;
    assessmentId: string;
    correlationId?: string | null;
  }): Promise<CriticRunView> {
    const assessment = governanceAssessmentService.getAssessment(input.organizationId, input.assessmentId);
    if (!assessment) {
      throw Object.assign(new Error('Assessment not found'), { statusCode: 404 });
    }

    const disabled = criticDisabledReason();
    if (disabled) {
      throw Object.assign(new Error(disabled.message), { statusCode: 503, code: disabled.code });
    }

    const quota = this.consumeDailyQuota(input.organizationId);
    if (!quota.allowed) {
      throw Object.assign(
        new Error(`Daily critic limit reached for this organization (${quota.limit} runs). Quota resets at midnight UTC.`),
        { statusCode: 429, code: 'critic_quota_exceeded' }
      );
    }

    const db = getDatabase();
    const runId = `gcr_${crypto.randomUUID()}`;
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    try {
      db.prepare(
        `INSERT INTO governance_critic_runs
           (id, organization_id, assessment_id, status, provider, model, started_at, created_by)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?)`
      ).run(runId, input.organizationId, assessment.id, CRITIC_PROVIDER_NAME, criticModelId(), startedAt, input.userId);
    } catch (err: any) {
      if (/UNIQUE constraint failed/i.test(String(err?.message || ''))) {
        throw Object.assign(
          new Error('A critic review is already running for this assessment. Wait for it to finish.'),
          { statusCode: 409, code: 'critic_already_running' }
        );
      }
      throw err;
    }

    const state: CriticToolState = {
      iterations: 0,
      itemsSubmitted: 0,
      truncated: false,
      limitations: [],
      rejectedToolCalls: 0,
    };
    const ctx: CriticToolContext = {
      organizationId: input.organizationId,
      userId: input.userId,
      runId,
      assessment,
      state,
      now: () => Date.now(),
    };
    const gateway = new CriticToolGateway(ctx);
    const prompt = this.buildContext(assessment);

    let contract: CriticResponse | null = null;
    let contractIssue: string | null = null;
    let timedOut = false;
    let failure: any = null;

    try {
      const adapter = buildNemotronAdapter();
      if (typeof adapter.generateWithTools !== 'function') {
        throw Object.assign(new Error('The configured critic provider does not support tool calling.'), { statusCode: 502 });
      }

      const outcome = await this.withDeadline(config.CRITIC_TOTAL_TIMEOUT_MS, () =>
        AIOrchestratorService.meteredCall({
          organizationId: input.organizationId,
          kind: 'generateWithTools',
          promptChars: prompt.length,
          correlationId: input.correlationId ?? undefined,
          adapter,
          modelLabel: criticModelId(),
          runWith: (active) =>
            active.generateWithTools!(
              prompt,
              TOOL_DECLARATIONS.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters as Record<string, unknown>,
              })),
              {
                systemPrompt: SYSTEM_PROMPT,
                maxTokens: config.NEMOTRON_MAX_OUTPUT_TOKENS,
                maxRounds: Math.max(1, Math.min(12, criticMaxToolIterations())),
                execute: (call) => gateway.execute(call.name, call.args),
              }
            ),
        })
      );

      if (outcome.timedOut) {
        timedOut = true;
      } else {
        const parsed = parseCriticResponse(outcome.value.text, assessment.id);
        if (parsed.ok) contract = parsed.value;
        else contractIssue = parsed.detail ? `${parsed.reason}: ${parsed.detail}` : parsed.reason;
      }
    } catch (err: any) {
      failure = err;
    }

    const stats = gateway.getStats();
    const stored = this.itemsForRun(runId).map(mapItem);
    const limitations = new Set<string>(gateway.getLimitations());

    if (timedOut) {
      limitations.add(
        `The critic workflow exceeded its ${config.CRITIC_TOTAL_TIMEOUT_MS}ms limit and was recorded as incomplete; anything it had submitted was kept.`
      );
    }
    if (contractIssue) {
      limitations.add(`The critic's final answer did not satisfy the response contract (${contractIssue}).`);
    }
    if (contract) {
      for (const entry of contract.limitations) limitations.add(redactForTelemetry(entry, 400));
      const submittedCount = stored.length;
      if (contract.critic_findings.length > submittedCount) {
        limitations.add(
          `The critic described ${contract.critic_findings.length} concerns but submitted ${submittedCount} through submit_criticism; only submitted criticism is reconciled.`
        );
      }
    }
    if (stored.length === 0 && !failure) {
      limitations.add('No criticism was submitted, so there was nothing to reconcile.');
    }
    if (failure) {
      limitations.add('The critic provider call failed; no review result was produced.');
    }

    const status: CriticRunView['status'] = failure
      ? 'failed'
      : timedOut || contractIssue || stored.length === 0 || contract?.critic_status !== 'completed' || state.truncated
        ? 'incomplete'
        : 'completed';

    // Reconcile what was actually submitted. An incomplete run is always
    // escalated to a human, because a partial review must not silently change
    // how a finding should be read.
    const reconciliationItems = stored.map((item) => ({
      id: item.id,
      category: item.category as CriticCategory,
      severity: item.severity as CriticSeverity,
      referenceValid: item.referenceValid,
      validProvisionIds: item.validProvisionIds,
      validEvidenceIds: item.validEvidenceIds,
      requiresHumanReview: item.requiresHumanReview,
    }));
    const reconciled = reconcile({
      originalStatus: assessment.status,
      evidenceQuality: assessment.evidenceQuality,
      applicability: assessment.applicability,
      items: reconciliationItems,
    });
    const escalationReasons = [...reconciled.escalationReasons];
    const appliedRules = [...reconciled.appliedRules];
    if (status !== 'completed') {
      escalationReasons.push('critic_run_incomplete');
      appliedRules.push('incomplete_critic_run_requires_human_review');
    }
    const humanReviewRequired = reconciled.humanReviewRequired || status !== 'completed';

    db.prepare(
      `INSERT INTO governance_critic_reconciliations
         (id, run_id, organization_id, assessment_id, original_status, original_evidence_quality,
          reconciled_status, decision, human_review_required, escalation_reasons_json,
          applied_rules_json, accepted_item_ids_json, rejected_item_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `gcn_${crypto.randomUUID()}`,
      runId,
      input.organizationId,
      assessment.id,
      reconciled.originalStatus,
      assessment.evidenceQuality,
      reconciled.reconciledStatus,
      reconciled.decision,
      humanReviewRequired ? 1 : 0,
      JSON.stringify([...new Set(escalationReasons)]),
      JSON.stringify(appliedRules),
      JSON.stringify(reconciled.acceptedItemIds),
      JSON.stringify(reconciled.rejectedItemIds)
    );

    const finishedAt = new Date().toISOString();
    const toolExecution = {
      ...stats,
      calls: gateway.getRecords().slice(0, 40).map((record) => ({
        name: record.name,
        ok: record.ok,
        deduplicated: record.deduplicated,
        durationMs: record.durationMs,
        errorCode: record.errorCode ?? null,
      })),
    };

    db.prepare(
      `UPDATE governance_critic_runs SET
         status = ?, claimed_critic_status = ?, claimed_recommendation = ?,
         review_summary = ?, limitations_json = ?, tool_execution_json = ?,
         iterations_used = ?, failed_tool_calls = ?, deduplicated_tool_calls = ?,
         finished_at = ?, duration_ms = ?, error_code = ?, error_message = ?
       WHERE id = ?`
    ).run(
      status,
      contract?.critic_status ?? null,
      contract?.overall_recommendation ?? null,
      contract?.review_summary ? redactForTelemetry(contract.review_summary, 4000) : null,
      JSON.stringify([...limitations].slice(0, 30)),
      JSON.stringify(toolExecution),
      stats.iterationsUsed,
      stats.failedToolCalls,
      stats.deduplicatedToolCalls,
      finishedAt,
      Date.now() - startedAtMs,
      failure ? 'provider_error' : null,
      failure ? redactForTelemetry(String(failure?.message || failure), 300) : null,
      runId
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'governance.critic_run_recorded',
      entityType: 'governance_critic_run',
      entityId: runId,
      correlationId: input.correlationId ?? undefined,
      details: {
        assessmentId: assessment.id,
        status,
        model: criticModelId(),
        iterations: stats.iterationsUsed,
        criticismItems: stored.length,
        decision: reconciled.decision,
        humanReviewRequired,
      },
    });

    return this.view(runId);
  }

  private async withDeadline<T>(
    ms: number,
    run: () => Promise<T>
  ): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
    let timer: NodeJS.Timeout | null = null;
    try {
      const timeout = new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), Math.max(5000, ms));
      });
      return await Promise.race([run().then((value) => ({ timedOut: false as const, value })), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export const governanceCriticService = new GovernanceCriticService();
