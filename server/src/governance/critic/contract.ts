import { z } from 'zod';
import { CRITIC_CATEGORIES, CRITIC_RECOMMENDATIONS, CRITIC_SEVERITIES } from './tools.js';

/**
 * The critic's final response contract.
 *
 * This describes what the model is asked to return — it is NOT a source of
 * authority. Brandzy validates it with Zod, and the fields that matter for the
 * decision (`critic_status`, `overall_recommendation`) are recorded as *claims*
 * and then checked against what actually happened during execution. A model
 * cannot make a source verified, or an assessment compliant, by saying so.
 */

const MAX_RESPONSE_CHARS = 200_000;

export const criticFindingSchema = z.object({
  finding_id: z.string().max(120).nullable().default(null),
  category: z.enum(CRITIC_CATEGORIES),
  severity: z.enum(CRITIC_SEVERITIES),
  explanation: z.string().min(1).max(2000),
  provision_ids: z.array(z.string().max(120)).max(20).default([]),
  evidence_ids: z.array(z.string().max(160)).max(20).default([]),
  confidence: z.number().min(0).max(1),
  recommended_action: z.string().min(1).max(1000),
  requires_human_review: z.boolean().default(false),
});

export const criticResponseSchema = z.object({
  assessment_id: z.string().min(1).max(120),
  critic_status: z.enum(['completed', 'incomplete', 'unavailable']),
  overall_recommendation: z.enum(CRITIC_RECOMMENDATIONS),
  critic_findings: z.array(criticFindingSchema).max(60),
  review_summary: z.string().max(4000),
  limitations: z.array(z.string().max(600)).max(30),
  tool_execution_summary: z.object({
    tools_called: z.array(z.string().max(80)).max(40),
    iterations_used: z.number().int().min(0).max(200),
    failed_tool_calls: z.number().int().min(0).max(200),
  }),
});

export type CriticResponse = z.infer<typeof criticResponseSchema>;

/**
 * Pull the JSON object out of a model reply and validate it.
 *
 * Models wrap JSON in prose or fences; the extraction is deliberately narrow
 * (first `{` … last `}`) and everything else is rejected rather than repaired.
 * Returns a discriminated result so the caller can record a precise limitation.
 */
export function parseCriticResponse(
  raw: string,
  expectedAssessmentId: string
): { ok: true; value: CriticResponse } | { ok: false; reason: string; detail?: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { ok: false, reason: 'empty_response' };
  if (text.length > MAX_RESPONSE_CHARS) return { ok: false, reason: 'response_too_large' };

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return { ok: false, reason: 'no_json_object' };

  const candidate = text.slice(start, end + 1).replace(/^```json\s*/i, '').replace(/```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (err: any) {
    // Distinguish "truncated" from "malformed": a long body with no closing
    // brace is a cut-off completion, and saying so is more useful than "invalid".
    const truncated = text.length > 2000 && !text.trimEnd().endsWith('}');
    return { ok: false, reason: truncated ? 'truncated_response' : 'malformed_json', detail: String(err?.message || '').slice(0, 160) };
  }

  const validated = criticResponseSchema.safeParse(parsed);
  if (!validated.success) {
    return {
      ok: false,
      reason: 'contract_violation',
      detail: validated.error.issues
        .slice(0, 6)
        .map((issue) => `${issue.path.join('.') || 'response'}: ${issue.message}`)
        .join('; '),
    };
  }
  if (validated.data.assessment_id !== expectedAssessmentId) {
    return { ok: false, reason: 'assessment_mismatch' };
  }
  return { ok: true, value: validated.data };
}
