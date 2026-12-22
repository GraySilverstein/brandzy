import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import type {
  CanonicalBusinessContext,
  IntentUnderstanding,
  SpecialistResult,
  TaskDefinition,
} from './types.js';
import type { ISpecialist } from './specialists/specialist.interface.js';

export class ParallelOrchestrator {
  private specialists: Map<string, ISpecialist> = new Map();
  private defaultConcurrencyLimit: number = 5;

  constructor(specialistsList: ISpecialist[], defaultConcurrencyLimit = 5) {
    this.defaultConcurrencyLimit = defaultConcurrencyLimit;
    for (const s of specialistsList) {
      this.specialists.set(s.specialistName, s);
    }
  }

  /**
   * Executes tasks in topological tiers.
   * Tasks within the same tier run concurrently with bounded concurrency.
   * Graceful partial failure: A failed task does not abort sibling or unrelated tasks.
   * Supports timeouts, retries with backoff, and cancellation.
   */
  public async executeTiers(
    organizationId: string,
    correlationId: string,
    context: CanonicalBusinessContext,
    intent: IntentUnderstanding,
    executionTiers: TaskDefinition[][],
    options?: {
      concurrencyLimit?: number;
      signal?: AbortSignal;
    }
  ): Promise<{
    traceId: string;
    taskResults: Record<string, SpecialistResult>;
    totalExecutionTimeMs: number;
    failedTasks: string[];
    isPartialSuccess: boolean;
  }> {
    const db = getDatabase();
    const traceId = `trc_${crypto.randomUUID()}`;
    const overallStartTime = Date.now();
    const concurrencyLimit = options?.concurrencyLimit || this.defaultConcurrencyLimit;

    const results: Record<string, SpecialistResult> = {};
    const failedTasks: string[] = [];

    // Record trace initiation
    const allTaskNames = executionTiers.flat().map((t) => t.specialistName);
    db.prepare(
      `INSERT INTO intelligence_traces (
        id, organization_id, correlation_id, user_request, intent_objective,
        selected_specialists_json, dependency_graph_json, status, context_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in_progress', ?)`
    ).run(
      traceId,
      organizationId,
      correlationId,
      intent.objective,
      intent.objective,
      JSON.stringify(allTaskNames),
      JSON.stringify(executionTiers.map((tier) => tier.map((t) => t.specialistName))),
      context.version
    );

    // Execute tier by tier
    for (let tierIdx = 0; tierIdx < executionTiers.length; tierIdx++) {
      if (options?.signal?.aborted) {
        break;
      }

      const currentTier = executionTiers[tierIdx];

      // Execute tasks in current tier with bounded concurrency
      const tierOutputs = await this.runWithConcurrencyLimit(
        currentTier,
        concurrencyLimit,
        async (task) => {
          if (options?.signal?.aborted) {
            return {
              specialistName: task.specialistName,
              result: {
                specialistName: task.specialistName,
                status: 'skipped' as const,
                findings: [],
                evidenceRefs: [],
                assumptions: [],
                unresolvedQuestions: [],
                proposedActions: [],
                executionTimeMs: 0,
                error: 'Execution cancelled by signal',
              },
            };
          }

          const specialist = this.specialists.get(task.specialistName);
          if (!specialist) {
            return {
              specialistName: task.specialistName,
              result: {
                specialistName: task.specialistName,
                status: 'failed' as const,
                findings: [],
                evidenceRefs: [],
                assumptions: [],
                unresolvedQuestions: [],
                proposedActions: [],
                executionTimeMs: 0,
                error: `Specialist '${task.specialistName}' not registered`,
              },
            };
          }

          // Check if required prerequisites completed successfully
          const missingOrFailedPrereq = task.prerequisites.find((p) => {
            const prereqSpecialist = p.replace('task_', '');
            return !results[prereqSpecialist] || results[prereqSpecialist].status !== 'completed';
          });

          if (missingOrFailedPrereq) {
            return {
              specialistName: task.specialistName,
              result: {
                specialistName: task.specialistName,
                status: 'skipped' as const,
                findings: [],
                evidenceRefs: [],
                assumptions: [],
                unresolvedQuestions: [],
                proposedActions: [],
                executionTimeMs: 0,
                error: `Prerequisite '${missingOrFailedPrereq}' did not complete successfully`,
              },
            };
          }

          // Execute specialist with timeout and retry policy
          const maxAttempts = Math.max(1, task.retryPolicy?.maxAttempts || 1);
          const backoffMs = task.retryPolicy?.backoffMs || 100;
          let attempt = 0;
          let lastError: any = null;

          while (attempt < maxAttempts) {
            attempt++;
            const taskStartTime = Date.now();
            let timerHandle: any = null;

            try {
              const timeoutPromise = new Promise<never>((_, reject) => {
                timerHandle = setTimeout(
                  () => reject(new Error(`Timeout of ${task.timeoutMs}ms exceeded`)),
                  task.timeoutMs
                );
              });

              const execPromise = specialist.analyze(context, intent, results);
              const taskResult = await Promise.race([execPromise, timeoutPromise]);
              clearTimeout(timerHandle);

              return { specialistName: task.specialistName, result: taskResult };
            } catch (err: any) {
              if (timerHandle) clearTimeout(timerHandle);
              lastError = err;
              if (attempt < maxAttempts) {
                await new Promise((r) => setTimeout(r, backoffMs * attempt));
              }
            }
          }

          return {
            specialistName: task.specialistName,
            result: {
              specialistName: task.specialistName,
              status: 'failed' as const,
              findings: [],
              evidenceRefs: [],
              assumptions: [],
              unresolvedQuestions: [],
              proposedActions: [],
              executionTimeMs: 0,
              error: lastError?.message || 'Execution failed',
            },
          };
        }
      );

      for (const out of tierOutputs) {
        results[out.specialistName] = out.result;
        if (out.result.status === 'failed') {
          failedTasks.push(out.specialistName);
        }

        // Persist individual task result
        const taskId = `tres_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO intelligence_task_results (
            id, trace_id, organization_id, specialist_name, layer, status,
            findings_json, evidence_refs_json, assumptions_json, uncertainty_notes,
            proposed_actions_json, execution_time_ms, error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          taskId,
          traceId,
          organizationId,
          out.specialistName,
          'specialist',
          out.result.status,
          JSON.stringify(out.result.findings),
          JSON.stringify(out.result.evidenceRefs),
          JSON.stringify(out.result.assumptions),
          out.result.findings.find((f) => f.uncertaintyNotes)?.uncertaintyNotes || null,
          JSON.stringify(out.result.proposedActions),
          out.result.executionTimeMs,
          out.result.error || null
        );
      }
    }

    const totalDuration = Date.now() - overallStartTime;
    const finalStatus =
      failedTasks.length === 0 ? 'completed' : failedTasks.length < allTaskNames.length ? 'partially_failed' : 'failed';

    db.prepare(
      `UPDATE intelligence_traces
       SET status = ?, execution_time_ms = ?
       WHERE id = ?`
    ).run(finalStatus, totalDuration, traceId);

    return {
      traceId,
      taskResults: results,
      totalExecutionTimeMs: totalDuration,
      failedTasks,
      isPartialSuccess: failedTasks.length > 0 && failedTasks.length < allTaskNames.length,
    };
  }

  /**
   * Executes items with bounded concurrency
   */
  public async runWithConcurrencyLimit<T, R>(
    items: T[],
    limit: number,
    fn: (item: T) => Promise<R>
  ): Promise<R[]> {
    if (items.length === 0) return [];
    const results: R[] = new Array(items.length);
    let nextIdx = 0;

    const worker = async () => {
      while (nextIdx < items.length) {
        const curIdx = nextIdx++;
        results[curIdx] = await fn(items[curIdx]);
      }
    };

    const workerCount = Math.min(items.length, Math.max(1, limit));
    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.all(workers);
    return results;
  }
}
