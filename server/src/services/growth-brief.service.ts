import crypto from 'node:crypto';
import { getDb } from '../db/connection.js';
import { CanonicalContextService } from '../engine/canonical-context.service.js';
import { evidenceLedgerService } from '../engine/evidence-ledger.service.js';
import { opportunityService } from './opportunity.service.js';
import { learningLoopService } from '../intelligence/learning-loop.service.js';
import { QueueService } from './queue.service.js';

export const BRIEF_PROMPT_VERSION = 'brief-v1';
/** A 'generating' brief younger than this is replayed instead of duplicated. */
const GENERATING_REUSE_MINUTES = 15;

export interface BriefMarketOpportunity {
  title: string;
  rationale: string;
  evidenceIds: string[];
  confidence: number;
}

export interface BriefExperiment {
  title: string;
  rationale: string;
}

export interface BriefSuggestedCampaign {
  title: string;
  rationale: string;
  /** Always draft-only: creation happens through the approval pipeline. */
  statusNote: string;
}

export interface BriefMeasuredOutcome {
  summary: string;
  status: 'achieved' | 'not_achieved';
}

export interface GrowthBriefSections {
  business: string;
  positioning: string;
  audience: string;
  marketOpportunities: BriefMarketOpportunity[];
  competitorNotes: string;
  experiments: BriefExperiment[];
  suggestedCampaigns: BriefSuggestedCampaign[];
  /** Graded campaign outcomes (association only, never causal claims). */
  measuredOutcomes: BriefMeasuredOutcome[];
  nextAction: string;
}

export interface GrowthBriefView {
  id: string;
  organization_id: string;
  version: number;
  status: 'generating' | 'ready' | 'failed' | 'superseded';
  context_version: number | null;
  evidence_ids: string[];
  sections: GrowthBriefSections | Record<string, never>;
  assumptions: string[];
  unknowns: string[];
  validation: { checked: number; staleExcluded: string[]; missingExcluded: string[] } | null;
  prompt_version: string;
  content_fingerprint: string | null;
  generation_reason: string | null;
  supersedes_id: string | null;
  stale: boolean;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface BriefBuilderInput {
  businessName: string;
  industry: string;
  businessModel: string;
  facts: Array<{ statement: string; evidenceClass?: string; provenance?: string }>;
  conflicts: Array<{ note: string }>;
  unresolvedQuestions: string[];
  opportunities: Array<{
    id?: string;
    title?: string;
    description?: string;
    rationale?: string;
    confidence?: number;
    evidenceRefIds?: string[];
  }>;
  measuredOutcomes: Array<{ summary: string; status: 'achieved' | 'not_achieved' }>;
  connectedPlatforms: Array<{ connectorId?: string; status?: string }>;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function asRecord(row: any): GrowthBriefView {
  const safe = <T>(raw: string | null, fallback: T): T => {
    try {
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    organization_id: row.organization_id,
    version: row.version,
    status: row.status,
    context_version: row.context_version,
    evidence_ids: safe<string[]>(row.evidence_ids_json, []),
    sections: safe<GrowthBriefSections | Record<string, never>>(row.sections_json, {}),
    assumptions: safe<string[]>(row.assumptions_json, []),
    unknowns: safe<string[]>(row.unknowns_json, []),
    validation: safe<GrowthBriefView['validation']>(row.validation_json, null),
    prompt_version: row.prompt_version,
    content_fingerprint: row.content_fingerprint,
    generation_reason: row.generation_reason,
    supersedes_id: row.supersedes_id,
    stale: false,
    error: row.error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Deterministic Brief assembly — no AI provider, no invented numbers.
 * Everything rendered comes from the inputs; everything missing becomes an
 * unknown or an assumption, never a fabricated metric.
 */
export function buildBriefSections(input: BriefBuilderInput): {
  sections: GrowthBriefSections;
  assumptions: string[];
  unknowns: string[];
  evidenceIds: string[];
} {
  const unknowns: string[] = [];
  const assumptions: string[] = [];
  const evidenceIds: string[] = [];
  for (const o of input.opportunities) {
    for (const id of o.evidenceRefIds ?? []) {
      if (id && !evidenceIds.includes(id)) evidenceIds.push(id);
    }
  }

  const factLines = input.facts.slice(0, 8).map((f) => f.statement);
  const business =
    factLines.length > 0
      ? `${input.businessName} (${input.industry}, ${input.businessModel}). Verified context: ${factLines.join(' ')}`
      : `${input.businessName} (${input.industry}, ${input.businessModel}). No verified business facts are recorded yet — the Brief below is intentionally limited to what Brandzy can defend.`;

  const positioning =
    factLines.length > 0
      ? `Positioning is described only from owner-provided and measured facts (${factLines.length} on record). No market position is claimed beyond them.`
      : 'Positioning is unknown: no verified facts describe the offer, differentiation, or price position yet.';
  if (factLines.length === 0) unknowns.push('Business positioning: no verified facts recorded.');

  const audience =
    input.facts.length > 0
      ? `Audience is described from ${input.facts.length} recorded fact(s). Segments beyond the recorded facts are hypotheses, not findings.`
      : 'Target audience is unknown: no customer or segment facts are recorded yet.';
  if (input.facts.length === 0) unknowns.push('Target audience: no customer or segment facts recorded.');

  const marketOpportunities: BriefMarketOpportunity[] = input.opportunities.slice(0, 6).map((o) => ({
    title: o.title ?? 'Untitled opportunity',
    rationale: o.description ?? o.rationale ?? 'Recorded by opportunity intelligence.',
    evidenceIds: (o.evidenceRefIds ?? []).filter(Boolean),
    confidence: typeof o.confidence === 'number' ? o.confidence : 0.5,
  }));
  if (marketOpportunities.length === 0) {
    unknowns.push('Market opportunities: opportunity intelligence has recorded none for this business yet.');
  }

  const connected = input.connectedPlatforms.filter((p) => p.status === 'connected');
  const competitorNotes =
    connected.length > 0
      ? `Competitor intelligence is not yet derived for this business. ${connected.length} platform connection(s) exist; a research run can ground competitor notes in cited sources. No competitors are named here because none are verified.`
      : 'Competitor intelligence is unavailable: no verified competitor data and no connected platform data exist. Brandzy names no competitors rather than inventing them.';
  unknowns.push('Competitors: none verified. A cited research run is required before any competitor appears here.');

  for (const c of input.conflicts.slice(0, 5)) {
    unknowns.push(`Conflicting records need owner review: ${c.note}`);
  }
  for (const q of input.unresolvedQuestions.slice(0, 5)) {
    unknowns.push(q);
  }

  const experiments: BriefExperiment[] = marketOpportunities.slice(0, 3).map((o) => ({
    title: `Test: ${o.title}`,
    rationale: `Smallest falsifiable check of "${o.title}" before any spend. Kill on a negative read; scale only on a measured one.`,
  }));

  const suggestedCampaigns: BriefSuggestedCampaign[] = marketOpportunities.slice(0, 3).map((o) => ({
    title: o.title,
    rationale: o.rationale,
    statusNote: 'Draft only — creating it enters owner review; nothing schedules or publishes without approval.',
  }));

  const measuredOutcomes: BriefMeasuredOutcome[] = input.measuredOutcomes.slice(0, 5).map((o) => ({
    summary: o.summary,
    status: o.status,
  }));
  if (measuredOutcomes.length === 0) {
    unknowns.push('Measured outcomes: no campaign outcome has been graded yet, so past performance cannot inform this Brief.');
  }

  const nextAction =
    marketOpportunities.length > 0
      ? `Review "${marketOpportunities[0].title}" and create a draft campaign from it. Drafts never publish without your approval.`
      : measuredOutcomes.length > 0
        ? 'No open opportunity right now — the measured outcomes below are the evidence base for the next experiment.'
        : 'Describe the business in one sentence (Business Brain or profile) so the next Brief has verified facts to work from.';

  if (input.facts.length > 0 && input.facts.length < 3) {
    assumptions.push('Context is thin (fewer than 3 verified facts): conclusions carry low confidence until more is verified.');
  }

  return {
    sections: {
      business,
      positioning,
      audience,
      marketOpportunities,
      competitorNotes,
      experiments,
      suggestedCampaigns,
      measuredOutcomes,
      nextAction,
    },
    assumptions,
    unknowns,
    evidenceIds,
  };
}

function currentContextVersion(organizationId: string): number | null {
  try {
    const db = getDb();
    const row = db
      .prepare(`SELECT MAX(version) AS v FROM canonical_business_contexts WHERE organization_id = ?`)
      .get(organizationId) as { v: number | null } | undefined;
    return typeof row?.v === 'number' ? row.v : null;
  } catch {
    return null;
  }
}

const contextService = new CanonicalContextService();

export const growthBriefService = {
  /** Latest brief (any status) with a computed staleness flag. */
  getLatest(organizationId: string): GrowthBriefView | null {
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM growth_briefs WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;
    if (!row) return null;
    const view = asRecord(row);
    const current = currentContextVersion(organizationId);
    view.stale =
      view.status === 'ready' &&
      view.context_version !== null &&
      current !== null &&
      current !== view.context_version;
    return view;
  },

  getById(organizationId: string, id: string): GrowthBriefView | null {
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM growth_briefs WHERE organization_id = ? AND id = ?`)
      .get(organizationId, id) as any;
    if (!row) return null;
    const view = asRecord(row);
    const current = currentContextVersion(organizationId);
    view.stale =
      view.status === 'ready' &&
      view.context_version !== null &&
      current !== null &&
      current !== view.context_version;
    return view;
  },

  listVersions(organizationId: string): Array<{
    id: string;
    version: number;
    status: GrowthBriefView['status'];
    generation_reason: string | null;
    created_at: string;
  }> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, version, status, generation_reason, created_at FROM growth_briefs WHERE organization_id = ? ORDER BY version DESC LIMIT 20`
      )
      .all(organizationId) as any[];
    return rows.map((r) => ({
      id: r.id,
      version: r.version,
      status: r.status,
      generation_reason: r.generation_reason,
      created_at: r.created_at,
    }));
  },

  /**
   * Request a Brief. Idempotent: a fresh 'generating' row or a matching
   * clientKey replays instead of duplicating work. Inserts the row and
   * enqueues the worker; generation itself is asynchronous.
   */
  requestBrief(
    organizationId: string,
    userId: string,
    opts?: { reason?: string; clientKey?: string }
  ): { brief: GrowthBriefView; duplicate: boolean } {
    const db = getDb();
    const reason = (opts?.reason ?? 'manual').slice(0, 120);
    const clientKey = opts?.clientKey?.slice(0, 120) ?? null;

    if (clientKey) {
      const existing = db
        .prepare(`SELECT * FROM growth_briefs WHERE organization_id = ? AND client_key = ? ORDER BY version DESC LIMIT 1`)
        .get(organizationId, clientKey) as any;
      if (existing) return { brief: asRecord(existing), duplicate: true };
    }

    const recent = db
      .prepare(
        `SELECT * FROM growth_briefs WHERE organization_id = ? AND status = 'generating' AND created_at > datetime('now', ?) ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId, `-${GENERATING_REUSE_MINUTES} minutes`) as any;
    if (recent) return { brief: asRecord(recent), duplicate: true };

    const maxRow = db
      .prepare(`SELECT MAX(version) AS v FROM growth_briefs WHERE organization_id = ?`)
      .get(organizationId) as { v: number | null } | undefined;
    const version = (maxRow?.v ?? 0) + 1;
    const id = crypto.randomUUID();

    const previous = db
      .prepare(`SELECT id FROM growth_briefs WHERE organization_id = ? AND status = 'ready' ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as { id: string } | undefined;

    db.prepare(
      `INSERT INTO growth_briefs (id, organization_id, version, status, generation_reason, client_key, supersedes_id, created_by)
       VALUES (?, ?, ?, 'generating', ?, ?, ?, ?)`
    ).run(id, organizationId, version, reason, clientKey, previous?.id ?? null, userId);

    // Supersede the previous ready Brief only once the new one is ready
    // (done in runGeneration): history stays readable while generating.
    const jobId = QueueService.enqueue(organizationId, 'growth_brief', { briefId: id }, { maxAttempts: 3 });
    db.prepare(`UPDATE growth_briefs SET job_id = ?, updated_at = datetime('now') WHERE id = ?`).run(jobId, id);

    const row = db.prepare(`SELECT * FROM growth_briefs WHERE id = ?`).get(id) as any;
    return { brief: asRecord(row), duplicate: false };
  },

  /**
   * Worker entry point: assemble the Brief deterministically, validate
   * evidence refs, persist, and supersede the previous ready version.
   * Never throws past the row update: failures are recorded on the row.
   */
  async runGeneration(briefId: string): Promise<Record<string, unknown>> {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM growth_briefs WHERE id = ?`).get(briefId) as any;
    if (!row) return { status: 'missing_brief' };
    if (row.status !== 'generating') return { status: 'already_resolved', briefStatus: row.status };
    const organizationId = row.organization_id as string;

    try {
      const context = contextService.getContext(organizationId);
      let opportunities: BriefBuilderInput['opportunities'] = [];
      try {
        const listed = opportunityService.listOpportunities(organizationId) as any[];
        opportunities = (Array.isArray(listed) ? listed : []).map((o) => ({
          id: o.id,
          title: o.title ?? o.name,
          description: o.description ?? o.rationale,
          rationale: o.rationale ?? o.description,
          confidence: typeof o.confidence === 'number' ? o.confidence : undefined,
          evidenceRefIds: Array.isArray(o.evidenceRefIds) ? o.evidenceRefIds : [],
        }));
      } catch {
        opportunities = [];
      }

      let measured: Array<{ summary: string; status: 'achieved' | 'not_achieved' }> = [];
      try {
        measured = learningLoopService.measuredOutcomes(organizationId, 5).map((o) => ({
          summary: o.summary,
          status: o.status as 'achieved' | 'not_achieved',
        }));
      } catch {
        measured = [];
      }

      const built = buildBriefSections({
        businessName: (context as any).businessName ?? 'This business',
        industry: (context as any).industry ?? 'Commerce',
        businessModel: (context as any).businessModel ?? 'ecommerce',
        facts: (((context as any).facts ?? []) as any[]).map((f) => ({
          statement: String(f.statement ?? ''),
          evidenceClass: f.evidenceClass,
          provenance: f.provenance,
        })),
        conflicts: (((context as any).activeConflicts ?? []) as any[]).map((c) => ({          note: String(c.note ?? c.statement ?? 'conflicting records'),
          })),
        unresolvedQuestions: ((context as any).unresolvedQuestions ?? []) as string[],
        opportunities,
        measuredOutcomes: measured,
        connectedPlatforms: (((context as any).connectedPlatforms ?? []) as any[]).map((p) => ({
          connectorId: p.connectorId,
          status: p.status,
        })),
      });

      // Evidence validation: stale/missing cited ids are excluded and
      // recorded, never silently kept.
      let staleExcluded: string[] = [];
      let missingExcluded: string[] = [];
      try {
        const check = evidenceLedgerService.validateEvidenceRefs(organizationId, built.evidenceIds);
        staleExcluded = check.staleIds ?? [];
        missingExcluded = check.missingIds ?? [];
      } catch {
        staleExcluded = [];
        missingExcluded = [];
      }
      const excluded = new Set([...staleExcluded, ...missingExcluded]);
      const keptEvidence = built.evidenceIds.filter((id) => !excluded.has(id));
      const sections: GrowthBriefSections = {
        ...built.sections,
        marketOpportunities: built.sections.marketOpportunities.map((o) => ({
          ...o,
          evidenceIds: o.evidenceIds.filter((id) => !excluded.has(id)),
        })),
      };

      const fingerprint = sha256(JSON.stringify(sections));
      const contextVersion =
        typeof (context as any).version === 'number' ? (context as any).version : currentContextVersion(organizationId);

      db.prepare(
        `UPDATE growth_briefs
         SET status = 'ready', context_version = ?, sections_json = ?, assumptions_json = ?,
             unknowns_json = ?, evidence_ids_json = ?,
             validation_json = ?, content_fingerprint = ?, error = NULL,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        contextVersion,
        JSON.stringify(sections),
        JSON.stringify(built.assumptions),
        JSON.stringify(built.unknowns),
        JSON.stringify(keptEvidence),
        JSON.stringify({ checked: built.evidenceIds.length, staleExcluded, missingExcluded }),
        fingerprint,
        briefId
      );

      if (row.supersedes_id) {
        db.prepare(`UPDATE growth_briefs SET status = 'superseded', updated_at = datetime('now') WHERE id = ?`).run(
          row.supersedes_id
        );
      }
      return { status: 'ready', briefId, version: row.version, evidenceChecked: built.evidenceIds.length };
    } catch (err: any) {
      db.prepare(`UPDATE growth_briefs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?`).run(
        String(err?.message ?? 'Brief generation failed').slice(0, 500),
        briefId
      );
      throw err;
    }
  },
};
