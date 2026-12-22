import { getDatabase } from '../db/connection.js';
import { DiscoveryService } from '../discovery/assessment.service.js';
import type { DiscoveryObjective, DiscoveryReport } from '../discovery/types.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import type { CanonicalBusinessContext } from '../engine/types.js';
import { regulatoryLibraryService } from '../governance/regulatory-library.service.js';
import { entitlementForOrganization } from '../services/regional-entitlements.service.js';
import { getLanguagePreferences } from './languages.js';
import type {
  BrainConflict,
  BrainContext,
  BrainFact,
  BrainObjectiveSummary,
  EvidenceClass,
} from './types.js';

/**
 * Business Brain context assembly.
 *
 * This is deliberately a *reader*. It composes services Brandzy already has —
 * canonical business context, Business Discovery reports, the objective ledger,
 * the regulatory library and the entitlement book — into one evidence-classified
 * view. It does not create a second store of business truth, and it never fills a
 * gap with a plausible-looking default: an unknown stays `unknown`.
 */

function pushFact(facts: BrainFact[], fact: BrainFact): void {
  if (!fact.value || fact.value.trim().length === 0) return;
  facts.push(fact);
}

/**
 * Canonical facts carry a numeric confidence and a source string. Those two are
 * the only signals available, so classification is conservative: anything the
 * model produced stays a hypothesis even when it is stated confidently.
 */
function factEvidenceClass(fact: { source?: string; confidence?: number }): EvidenceClass {
  const source = (fact.source ?? '').toLowerCase();
  if (source.includes('regulatory') || source.includes('verified_source')) return 'verified_external';
  if (source.includes('shopify') || source.includes('connector') || source.includes('integration')) {
    return 'connected_data';
  }
  if (source.includes('ai') || source.includes('model') || source.includes('inference')) return 'ai_hypothesis';
  return 'business_provided';
}

function loadCanonical(organizationId: string): CanonicalBusinessContext | null {
  // The canonical context engine is the existing shared business record. A
  // brand-new organization has no snapshot yet; that is an unknown, not an error.
  try {
    return canonicalContextService.getContext(organizationId);
  } catch {
    return null;
  }
}

function latestReportFor(organizationId: string) {
  try {
    const list = DiscoveryService.list(organizationId, 1);
    return list[0] ?? null;
  } catch {
    return null;
  }
}

function objectiveSummaries(organizationId: string): BrainObjectiveSummary[] {
  let objectives: DiscoveryObjective[] = [];
  try {
    objectives = DiscoveryService.objectives(organizationId);
  } catch {
    return [];
  }
  const now = Date.now();
  return objectives.map((o) => {
    let lastReading: BrainObjectiveSummary['lastReading'] = null;
    try {
      const latest = DiscoveryService.objectiveProgress(organizationId, o.id)[0];
      if (latest) {
        lastReading = { progress: latest.progress, value: latest.value, recordedAt: latest.recordedAt };
      }
    } catch {
      lastReading = null;
    }
    const deadlineMs = o.deadline ? Date.parse(o.deadline) : NaN;
    return {
      id: o.id,
      title: o.title,
      status: o.status,
      progress: o.progress,
      baselineValue: o.baselineValue,
      targetValue: o.targetValue,
      unit: o.unit,
      deadline: o.deadline,
      metric: o.metric,
      pillars: o.pillars,
      overdue: Number.isFinite(deadlineMs) && deadlineMs < now && o.status === 'active',
      lastReading,
    };
  });
}

interface GovernanceSummary {
  verifiedSources: number;
  totalSources: number;
  checks: Array<{
    title: string;
    status: string;
    obligationClass: string;
    citationCount: number;
    applicability: string;
    note: string | null;
  }>;
  citations: Array<{
    checkTitle: string;
    sourceId: string;
    title: string;
    sectionRef: string;
    obligationClass: string;
    excerpt: string | null;
  }>;
  legalObligations: number;
  platformPolicies: number;
  note: string;
}

/**
 * Governance evidence for the Brain. The Brain may *read* citations that a
 * report already resolved through the regulatory library; it cannot resolve,
 * verify or infer one. An absent citation therefore stays absent.
 */
function governanceSummary(organizationId: string, report: DiscoveryReport | null): GovernanceSummary {
  let sources: Array<{ verificationStatus: string }> = [];
  try {
    sources = regulatoryLibraryService.listSources() as Array<{ verificationStatus: string }>;
  } catch {
    sources = [];
  }
  const verified = sources.filter((s) => s.verificationStatus === 'verified');
  const block = report?.governance;

  const checks: GovernanceSummary['checks'] = (block?.checks ?? []).map((check) => {
    const first = check.citations[0];
    return {
      title: check.title,
      status: check.status,
      obligationClass: first?.obligationClass ?? 'undetermined',
      citationCount: check.citations.length,
      applicability: check.applicability,
      note: check.note ?? null,
    };
  });

  const citations: GovernanceSummary['citations'] = [];
  for (const check of block?.checks ?? []) {
    for (const citation of check.citations) {
      citations.push({
        checkTitle: check.title,
        sourceId: citation.sourceId ?? citation.sourceTitle,
        title: citation.sourceTitle,
        sectionRef: citation.sectionRef,
        obligationClass: citation.obligationClass,
        excerpt: citation.excerpt ?? null,
      });
    }
  }

  const legalObligations = citations.filter((c) => c.obligationClass === 'legal_obligation').length;
  const platformPolicies = citations.filter((c) => c.obligationClass === 'platform_policy').length;

  let note: string;
  if (verified.length === 0) {
    note =
      'No regulatory source is verified in this deployment, so Brandzy has no authoritative legal evidence to cite. Nothing here is a compliance finding.';
  } else if (!block) {
    note = `The regulatory library holds ${verified.length} verified source${verified.length === 1 ? '' : 's'}, but no completed assessment has resolved citations for this workspace yet.`;
  } else {
    note =
      citations.length > 0
        ? `Citations come only from the ${verified.length} verified source${verified.length === 1 ? '' : 's'} in the regulatory library. Legal obligations and Brandzy platform policies are labelled separately.`
        : `The latest report resolved no citation from the ${verified.length} verified source${verified.length === 1 ? '' : 's'}. A missing citation means the evidence is unavailable — it is never a statement that the business complies or does not comply.`;
  }

  return {
    verifiedSources: verified.length,
    totalSources: sources.length,
    checks,
    citations: citations.slice(0, 20),
    legalObligations,
    platformPolicies,
    note,
  };
}

interface StoredFactRow {
  domain: string;
  fact_key: string;
  value: string;
  evidence_class: EvidenceClass;
  provenance: string | null;
  confidence: BrainFact['confidence'];
}

/** Identity fields resolved once, from whichever source the owner actually stated. */
const IDENTITY_KEYS = new Set(['business_name', 'industry', 'business_model', 'stage', 'region', 'operating_region']);

/**
 * Human names for the canonical context's signal keys. The engine has its own
 * vocabulary; an owner reading a window does not, so the Brain never prints a
 * column name at them.
 */
const SIGNAL_LABELS: Record<string, string> = {
  business_identity: 'business identity (name and sector)',
  brand_positioning: 'brand positioning',
  catalogue: 'products or services',
  order_history: 'order history',
  campaign_history: 'campaign history',
  performance_metrics: 'performance metrics',
  canonical_business_context: 'a confirmed business profile',
  assessment: 'a completed assessment',
};

const DEFAULT_LABELS: Record<string, string> = {
  industry: 'sector',
  tax_context_notes: 'tax context',
  audience_segments: 'customer segments',
  revenue_objectives: 'revenue target',
};

/** Turn an internal signal or default key into the phrase an owner would use. */
function humanKey(key: string): string {
  const cleaned = key.replace(/\s*\(.*$/, '').trim();
  return SIGNAL_LABELS[cleaned] ?? DEFAULT_LABELS[cleaned] ?? cleaned.replace(/_/g, ' ');
}

/** "a, b and c" — never a trailing comma before "and". */
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

interface DeclaredInput {
  industry?: string;
  model?: string;
  stage?: string;
  location?: string;
  products?: string;
  customers?: string;
  challenges?: string;
  marketingChannels?: string[];
}

/**
 * The owner's own answers to the most recent completed assessment. Read instead
 * of re-asked: an answer already given is not a question Brandzy may ask again.
 */
function declaredInput(organizationId: string): DeclaredInput | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT input_json FROM discovery_assessments
       WHERE organization_id = ? AND status = 'complete'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(organizationId) as { input_json: string } | undefined;
  if (!row?.input_json) return null;
  try {
    // input_json stores the submission envelope: { answers, goals, customGoal, horizon }.
    const envelope = JSON.parse(row.input_json) as Record<string, unknown>;
    const parsed =
      envelope && typeof envelope.answers === 'object' && envelope.answers !== null
        ? (envelope.answers as Record<string, unknown>)
        : envelope;
    const text = (key: string): string | undefined => {
      const value = parsed[key];
      return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
    };
    const channels = Array.isArray(parsed.marketingChannels)
      ? (parsed.marketingChannels as unknown[]).filter((c): c is string => typeof c === 'string')
      : undefined;
    return {
      industry: text('industry'),
      model: text('model'),
      stage: text('stage'),
      location: text('location'),
      products: text('products') ?? text('idea'),
      customers: text('customers'),
      challenges: text('challenges') ?? text('problem'),
      marketingChannels: channels,
    };
  } catch {
    return null;
  }
}

/** Industry the owner declared in a business profile, if any. */
function declaredProfileIndustry(organizationId: string): string | null {
  const db = getDatabase();
  try {
    const row = db
      .prepare(
        `SELECT industry FROM business_profiles
         WHERE organization_id = ? ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId) as { industry: string | null } | undefined;
    const industry = row?.industry?.trim();
    if (!industry || industry === 'Unspecified') return null;
    return industry;
  } catch {
    return null;
  }
}

export function assembleBrainContext(organizationId: string, userId: string): BrainContext {
  const db = getDatabase();
  const org = db.prepare('SELECT id, name FROM organizations WHERE id = ?').get(organizationId) as
    | { id: string; name: string }
    | undefined;

  const canonical = loadCanonical(organizationId);
  const latest = latestReportFor(organizationId);
  const report = latest?.latestReport ?? null;
  const objectives = objectiveSummaries(organizationId);

  let trend: BrainContext['assessments']['trend'] = [];
  let assessmentCount = 0;
  try {
    const insights = DiscoveryService.insights(organizationId);
    trend = insights.trend.slice(-6).map((t) => ({
      assessmentId: t.assessmentId,
      version: t.version,
      overall: t.overall,
      generatedAt: t.generatedAt,
    }));
    assessmentCount = insights.assessments.length;
  } catch {
    trend = [];
    assessmentCount = latest ? 1 : 0;
  }

  const facts: BrainFact[] = [];
  const conflicts: BrainConflict[] = [];
  const unknowns: string[] = [];

  // Brain-native facts: owner statements, corrections and model hypotheses that
  // were written through the Brain. Superseded rows are excluded entirely.
  const stored = db
    .prepare(
      `SELECT domain, fact_key, value, evidence_class, provenance, confidence
       FROM brain_facts WHERE organization_id = ? AND superseded_by IS NULL
       ORDER BY created_at DESC LIMIT 200`
    )
    .all(organizationId) as unknown as StoredFactRow[];
  const brainFact = (key: string): StoredFactRow | null => stored.find((r) => r.fact_key === key) ?? null;

  // What the owner typed into a Business Discovery form. These are answers the
  // owner already gave, so the Brain must never ask for them again.
  const declared = declaredInput(organizationId);
  const profileIndustry = declaredProfileIndustry(organizationId);

  const identity: Array<{
    key: string;
    label: string;
    value: string | null;
    provenance: string;
  }> = [
    {
      key: 'business_name',
      label: 'Business name',
      value: org?.name ?? canonical?.businessName ?? null,
      provenance: 'Organization record',
    },
    {
      key: 'industry',
      label: 'Industry',
      value: brainFact('industry')?.value ?? declared?.industry ?? profileIndustry,
      provenance: brainFact('industry')
        ? (brainFact('industry')!.provenance ?? 'Business Brain')
        : declared?.industry
          ? 'Business Discovery — your answers'
          : 'Business profile',
    },
    {
      key: 'business_model',
      label: 'Business model',
      value: brainFact('business_model')?.value ?? declared?.model ?? null,
      provenance: brainFact('business_model')
        ? (brainFact('business_model')!.provenance ?? 'Business Brain')
        : 'Business Discovery — your answers',
    },
    {
      key: 'stage',
      label: 'Stage',
      value: brainFact('stage')?.value ?? declared?.stage ?? null,
      provenance: brainFact('stage')
        ? (brainFact('stage')!.provenance ?? 'Business Brain')
        : 'Business Discovery — your answers',
    },
    {
      key: 'region',
      label: 'Operating region',
      value: brainFact('operating_region')?.value ?? declared?.location ?? null,
      provenance: brainFact('operating_region')
        ? (brainFact('operating_region')!.provenance ?? 'Business Brain')
        : 'Business Discovery — your answers',
    },
  ];

  // The canonical snapshot fills identity fields with engine defaults ('IN',
  // 'ecommerce', 'growth') for a brand-new tenant. Those are assumptions, and an
  // assumption is never promoted to a stated fact here: the field stays unknown
  // until the owner actually declares it.
  for (const item of identity) {
    pushFact(facts, {
      key: item.key,
      label: item.label,
      value: item.value ?? '',
      evidenceClass: 'business_provided',
      provenance: item.provenance,
      confidence: 'stated',
    });
  }

  for (const [key, value] of [
    ['products_services', declared?.products],
    ['customer_segments', declared?.customers],
    ['primary_challenge', declared?.challenges],
    ['marketing_channels', (declared?.marketingChannels ?? []).join(', ')],
  ] as Array<[string, string | undefined]>) {
    if (!value || value.trim().length === 0) continue;
    if (brainFact(key)) continue;
    pushFact(facts, {
      key: `fact:${key}`,
      label: key.replace(/_/g, ' '),
      value,
      evidenceClass: 'business_provided',
      provenance: 'Business Discovery — your answers',
      confidence: 'stated',
    });
  }

  for (const fact of canonical?.facts ?? []) {
    pushFact(facts, {
      key: `fact:${fact.category}`,
      label: fact.category.charAt(0).toUpperCase() + fact.category.slice(1),
      value: fact.statement,
      evidenceClass: factEvidenceClass(fact),
      provenance: fact.source,
      confidence: fact.confidence >= 0.8 ? 'measured' : 'stated',
    });
  }

  // Measured metrics. These are the only legitimate numeric baselines the Brain
  // will quote without the owner supplying a number.
  for (const metric of canonical?.metrics ?? []) {
    if (!Number.isFinite(metric.value)) continue;
    pushFact(facts, {
      key: `metric:${metric.metric}`,
      label: metric.metric.replace(/_/g, ' '),
      value: metric.unit ? `${metric.value} ${metric.unit}` : String(metric.value),
      evidenceClass: 'connected_data',
      provenance: metric.source,
      confidence: 'measured',
    });
  }

  for (const platform of canonical?.connectedPlatforms ?? []) {
    if (platform.status !== 'connected') continue;
    pushFact(facts, {
      key: `connected:${platform.platform}`,
      label: `${platform.platform} connection`,
      value: 'authorized and connected',
      evidenceClass: 'connected_data',
      provenance: platform.identifier,
      confidence: 'measured',
    });
  }

  for (const row of stored) {
    if (IDENTITY_KEYS.has(row.fact_key)) continue; // already resolved above
    pushFact(facts, {
      key: `brain:${row.fact_key}`,
      label: row.fact_key.replace(/_/g, ' '),
      value: row.value,
      evidenceClass: row.evidence_class,
      provenance: row.provenance ?? 'Business Brain',
      confidence: row.confidence,
    });
  }

  // Conflicts: one fact key carried by more than one distinct statement. Both
  // records survive; the Brain asks rather than choosing.
  const byKey = new Map<string, BrainFact[]>();
  for (const fact of facts) {
    const bucket = byKey.get(fact.key) ?? [];
    bucket.push(fact);
    byKey.set(fact.key, bucket);
  }
  for (const [key, bucket] of byKey) {
    // Only Brain-recorded facts can disagree with each other: a correction
    // supersedes an earlier statement of the same authority, so two live rows
    // under one key means two different sources are saying different things.
    if (!key.startsWith('brain:')) continue;
    const distinct = new Map<string, BrainFact>();
    for (const f of bucket) distinct.set(`${f.evidenceClass}::${f.value}`, f);
    if (distinct.size > 1) {
      conflicts.push({
        key,
        statements: Array.from(distinct.values())
          .slice(0, 4)
          .map((f) => ({ value: f.value, evidenceClass: f.evidenceClass, provenance: f.provenance })),
        note: 'Brandzy keeps every record rather than silently choosing a preferred value. Confirm which is current.',
      });
    }
  }
  for (const conflict of canonical?.activeConflicts ?? []) {
    conflicts.push({
      key: 'canonical',
      statements: [
        { value: conflict.factA, evidenceClass: 'business_provided', provenance: 'Canonical business context' },
        { value: conflict.factB, evidenceClass: 'connected_data', provenance: 'Canonical business context' },
      ],
      note: conflict.reason,
    });
  }

  // Unknowns: unresolved questions, defaults in use, and the report's own list.
  for (const q of canonical?.unresolvedQuestions ?? []) unknowns.push(q.question);
  // A default is not a fact and is never described as one. Defaults are listed
  // in a single sentence beside the missing signals, so the window reads as one
  // statement about what is unknown rather than a repeated disclaimer.
  const assumedDefaults = (canonical?.assumedDefaults ?? []).map(humanKey);
  if (assumedDefaults.length > 0) {
    unknowns.push(`Brandzy is using unconfirmed defaults for ${joinList(assumedDefaults)}.`);
  }
  for (const unknown of report?.unknowns ?? []) unknowns.push(unknown);
  // Missing signals are stated once, in `completeness.statement`. Repeating each
  // one here would make the window say the same thing twice in different words.
  if (!report) unknowns.push('No Business Discovery assessment has been completed for this workspace yet.');
  if (!canonical) unknowns.push('No canonical business context has been established for this workspace yet.');
  for (const item of identity) {
    if (item.key === 'business_name') continue;
    if (!item.value) unknowns.push(`${item.label} has not been stated.`);
  }

  const capabilities = entitlementForOrganization(organizationId);
  const languages = getLanguagePreferences(userId);

  const completeness = canonical?.dataCompleteness
    ? {
        score: Math.max(0, Math.min(100, Math.round(canonical.dataCompleteness.score))),
        // Composed here rather than copied from the engine: the engine statement
        // names its own signal keys, which is not language for an owner.
        statement: (() => {
          const total = canonical.dataCompleteness.requiredSignals?.length ?? 6;
          const present = canonical.dataCompleteness.observedSignals?.length ?? 0;
          const missing = canonical.dataCompleteness.missingSignals;
          if (missing.length === 0) {
            return `Brandzy holds all ${total} core business signals for this workspace.`;
          }
          return `${present} of ${total} core business signals are recorded. Still missing: ${missing
            .map(humanKey)
            .join(', ')}.`;
        })(),
        missing: canonical.dataCompleteness.missingSignals.slice(0, 12),
      }
    : {
        score: report ? 40 : 0,
        statement: report
          ? 'Brandzy has an assessment report but no canonical business context yet, so several dimensions remain unknown.'
          : 'Brandzy has no business context yet. Describe your business to begin.',
        missing: ['canonical_business_context', ...(report ? [] : ['assessment'])],
      };

  const resolved = (key: string): string | null => identity.find((i) => i.key === key)?.value ?? null;
  const region = resolved('region');
  // Currency is only meaningful once a region is known; before that Brandzy shows
  // no currency at all rather than assuming rupees or dollars.
  const currency = region ? canonical?.currency ?? null : null;

  return {
    organizationId,
    businessName: resolved('business_name') ?? 'This business',
    industry: resolved('industry'),
    businessModel: resolved('business_model'),
    stage: resolved('stage'),
    region,
    currency,
    facts,
    conflicts: conflicts.slice(0, 8),
    unknowns: Array.from(new Set(unknowns)).slice(0, 14),
    completeness,
    assessments: {
      total: assessmentCount,
      latest:
        latest && report
          ? {
              id: latest.id,
              type: latest.type,
              overall: report.score.overall,
              band: report.score.band,
              generatedAt: report.generatedAt,
              version: report.version,
            }
          : null,
      trend,
    },
    objectives: {
      total: objectives.length,
      active: objectives.filter((o) => o.status === 'active').length,
      achieved: objectives.filter((o) => o.status === 'achieved').length,
      averageProgress: objectives.length
        ? Math.round(objectives.reduce((sum, o) => sum + o.progress, 0) / objectives.length)
        : 0,
      withBaseline: objectives.filter((o) => Boolean(o.baselineValue)).length,
      overdue: objectives.filter((o) => o.overdue).length,
      items: objectives.slice(0, 12),
    },
    governance: governanceSummary(organizationId, report),
    capabilities: capabilities ? Object.keys(capabilities.entitlements).slice(0, 24) : [],
    languages: {
      languages: languages.languages,
      conversationLanguage: languages.conversationLanguage,
      voiceLanguage: languages.voiceLanguage,
      reportLanguage: languages.reportLanguage,
      mixedLanguageInput: languages.mixedLanguageInput,
    },
    assembledAt: new Date().toISOString(),
  };
}

/** Fact keys the Brain already has a live answer for. */
export function knownFactKeys(organizationId: string): Set<string> {
  const db = getDatabase();
  const rows = db
    .prepare(`SELECT fact_key FROM brain_facts WHERE organization_id = ? AND superseded_by IS NULL`)
    .all(organizationId) as Array<{ fact_key: string }>;
  return new Set(rows.map((r) => r.fact_key));
}

export function recentBrainTurns(
  organizationId: string,
  limit = 6
): Array<{ intent: string; question: string; answer: string; nextQuestion: string | null; language: string; createdAt: string }> {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT intent, question, answer, next_question, language, created_at
       FROM brain_turns WHERE organization_id = ? ORDER BY created_at DESC LIMIT ?`
    )
    .all(organizationId, limit) as any[];
  return rows.map((r) => ({
    intent: String(r.intent),
    question: String(r.question),
    answer: String(r.answer),
    nextQuestion: r.next_question ?? null,
    language: String(r.language ?? 'en'),
    createdAt: String(r.created_at),
  }));
}
