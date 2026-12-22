import { config } from '../../config.js';
import { criticMaxToolIterations } from './nemotron.js';
import { aiObservabilityService } from '../../services/ai-observability.service.js';
import {
  TOOL_HANDLERS,
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  TOOL_OUTPUT_SCHEMAS,
  TOOL_PERMISSIONS,
  ToolRejection,
  type CriticToolContext,
  type ToolName,
} from './tools.js';

/**
 * The Brandzy tool gateway.
 *
 * The model never executes anything: it proposes a call, this gateway decides
 * whether that call is permitted, validates the arguments, executes the
 * backend handler under a time limit, validates the output shape and counts the
 * iteration. Everything the critic can do passes through here, which is why the
 * permission matrix lives in one place and is checked before a handler exists
 * to be called.
 *
 * Loop safety: unknown tool names, malformed arguments and repeated identical
 * calls are all handled explicitly. A repeated identical call is answered from
 * the first result (deduplicated) rather than re-executed, so the critic cannot
 * burn the iteration budget or the tenant's credits looping.
 */

export interface ToolCallStats {
  toolsCalled: string[];
  iterationsUsed: number;
  failedToolCalls: number;
  deduplicatedToolCalls: number;
  rejectedToolCalls: number;
  perToolCounts: Record<string, number>;
}

export interface GatewayResult {
  stats: ToolCallStats;
  /** Non-fatal limitations discovered while executing tools. */
  limitations: string[];
}

export interface ToolExecutionRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  deduplicated: boolean;
  durationMs: number;
  errorCode?: string;
}

function canonicalKey(name: string, args: Record<string, unknown>): string {
  const sorted = Object.keys(args)
    .sort()
    .map((key) => `${key}=${JSON.stringify((args as any)[key])}`)
    .join('&');
  return `${name}?${sorted}`;
}

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

/** A compact, non-sensitive summary of arguments for tracing. */
function traceArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = { tool: name };
  for (const key of ['assessment_id', 'source_id', 'document_id', 'document_type', 'extract_all', 'limit', 'version_a', 'version_b']) {
    if (key in args) summary[key] = args[key];
  }
  if (Array.isArray((args as any).section_identifiers)) {
    summary.section_identifier_count = (args as any).section_identifiers.length;
  }
  if (Array.isArray((args as any).criticism)) summary.criticism_count = (args as any).criticism.length;
  if (Array.isArray((args as any).evidence_categories)) summary.evidence_categories = (args as any).evidence_categories;
  if (Array.isArray((args as any).evidence_ids)) summary.evidence_id_count = (args as any).evidence_ids.length;
  if (typeof (args as any).query === 'string') summary.query_chars = String((args as any).query).length;
  return summary;
}

export class CriticToolGateway {
  private readonly cache = new Map<string, unknown>();
  private readonly stats: ToolCallStats = {
    toolsCalled: [],
    iterationsUsed: 0,
    failedToolCalls: 0,
    deduplicatedToolCalls: 0,
    rejectedToolCalls: 0,
    perToolCounts: {},
  };
  private readonly limitations: string[] = [];
  private readonly records: ToolExecutionRecord[] = [];

  constructor(private readonly ctx: CriticToolContext) {}

  public getStats(): ToolCallStats {
    return {
      toolsCalled: [...this.stats.toolsCalled],
      iterationsUsed: this.stats.iterationsUsed,
      failedToolCalls: this.stats.failedToolCalls,
      deduplicatedToolCalls: this.stats.deduplicatedToolCalls,
      rejectedToolCalls: this.stats.rejectedToolCalls,
      perToolCounts: { ...this.stats.perToolCounts },
    };
  }

  public getLimitations(): string[] {
    return [...new Set([...this.limitations, ...this.ctx.state.limitations])];
  }

  public getRecords(): ToolExecutionRecord[] {
    return [...this.records];
  }

  public isExhausted(): boolean {
    return this.stats.iterationsUsed >= Math.max(1, criticMaxToolIterations());
  }

  /** Execute one proposed call. Never throws for a model mistake. */
  public async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    const startedAt = Date.now();

    if (this.isExhausted()) {
      this.stats.rejectedToolCalls += 1;
      return this.refuse(name, 'iteration_limit', 'Tool iteration limit reached; no further tool calls are executed.', startedAt);
    }

    if (!isToolName(name)) {
      this.stats.rejectedToolCalls += 1;
      return this.refuse(name, 'unknown_tool', `Tool "${String(name).slice(0, 60)}" is not available.`, startedAt);
    }

    const permission = TOOL_PERMISSIONS[name];
    if (!permission || permission.modifiesAuthoritativeAssessment !== false) {
      this.stats.rejectedToolCalls += 1;
      return this.refuse(name, 'permission_denied', 'This tool may not modify an authoritative assessment.', startedAt);
    }

    const parsed = TOOL_INPUT_SCHEMAS[name].safeParse(args ?? {});
    if (!parsed.success) {
      this.stats.rejectedToolCalls += 1;
      const message = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ');
      return this.refuse(name, 'invalid_arguments', `Arguments failed validation: ${message}`, startedAt);
    }

    const key = canonicalKey(name, parsed.data as Record<string, unknown>);
    if (this.cache.has(key)) {
      this.stats.deduplicatedToolCalls += 1;
      this.stats.iterationsUsed += 1;
      this.records.push({ name, args: parsed.data as Record<string, unknown>, ok: true, deduplicated: true, durationMs: 0 });
      this.limitations.push(`A repeated identical ${name} call was answered from the first result instead of re-running.`);
      return this.cache.get(key);
    }

    this.stats.iterationsUsed += 1;
    this.stats.toolsCalled.push(name);
    this.stats.perToolCounts[name] = (this.stats.perToolCounts[name] ?? 0) + 1;

    try {
      const result = await aiObservabilityService.spanTool(
        name,
        traceArgs(name, parsed.data as Record<string, unknown>),
        () => this.runWithTimeout(name, parsed.data as Record<string, unknown>),
        (value) => ({ tool: name, bytes: JSON.stringify(value ?? null).length })
      );

      // Output contract: a handler that returns the wrong shape is a bug, and
      // the model must be told rather than handed unvalidated data.
      const validated = TOOL_OUTPUT_SCHEMAS[name].safeParse(result);
      if (!validated.success) {
        this.stats.failedToolCalls += 1;
        this.records.push({ name, args: parsed.data as Record<string, unknown>, ok: false, deduplicated: false, durationMs: Date.now() - startedAt, errorCode: 'invalid_output' });
        return {
          error: {
            code: 'invalid_output',
            message: 'The tool produced a result that did not match its declared shape and was withheld.',
          },
        };
      }

      this.cache.set(key, validated.data);
      this.records.push({ name, args: parsed.data as Record<string, unknown>, ok: true, deduplicated: false, durationMs: Date.now() - startedAt });
      return validated.data;
    } catch (err: any) {
      this.stats.failedToolCalls += 1;
      const code = err instanceof ToolRejection ? err.code : 'tool_error';
      this.records.push({ name, args: parsed.data as Record<string, unknown>, ok: false, deduplicated: false, durationMs: Date.now() - startedAt, errorCode: code });
      return {
        error: {
          code,
          message: err instanceof ToolRejection ? err.message : `The tool could not complete: ${String(err?.message || err).slice(0, 200)}`,
        },
      };
    }
  }

  private refuse(name: string, code: string, message: string, startedAt: number): unknown {
    this.records.push({ name: String(name).slice(0, 60), args: {}, ok: false, deduplicated: false, durationMs: Date.now() - startedAt, errorCode: code });
    return { error: { code, message } };
  }

  private async runWithTimeout(name: ToolName, args: Record<string, unknown>): Promise<unknown> {
    const limit = Math.max(1000, config.CRITIC_TOOL_TIMEOUT_MS);
    const handler = TOOL_HANDLERS[name];
    let timer: NodeJS.Timeout | null = null;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new ToolRejection('tool_timeout', `${name} exceeded its ${limit}ms execution limit.`)),
          limit
        );
      });
      return await Promise.race([Promise.resolve(handler(this.ctx, args)), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
