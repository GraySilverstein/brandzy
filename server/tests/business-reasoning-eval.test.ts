import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import {
  CURRENT,
  PREVIOUS,
  allProse,
  causationPhrases,
  createLabTenant,
  investigate,
  sqlOrderTotals,
} from './helpers/reasoning-lab.js';
import { SCENARIOS, applySeed, type Scenario } from './helpers/reasoning-scenarios.js';
import type { SituationInvestigation } from '../src/intelligence/reasoning/types.js';

/**
 * Independent evaluation of the reasoning engine.
 *
 * The expected answer for every scenario was written from its seed data before
 * the engine was asked: which business problem is present, which measures must
 * be readable, which findings must be raised, what confidence the data can
 * justify and what the arithmetic must produce. Nothing here asks a model to
 * grade a model, and nothing lowers a threshold to make a run pass.
 *
 * Held-back scenarios (`E*`) were written after the pipeline was complete and
 * were never used to tune a threshold, so their pass rate is the honest
 * measure of generalisation.
 */

const CONFIDENCE_RANK = {
  unknown: 0,
  contradicted: 1,
  weakly_supported: 2,
  plausible: 3,
  strongly_supported: 4,
  confirmed: 5,
} as const;

type Dimension =
  | 'situationRecognition'
  | 'evidenceDiscovery'
  | 'evidencePrecision'
  | 'contradictionHandling'
  | 'uncertainty'
  | 'financialCorrectness'
  | 'causalDiscipline'
  | 'decisionQuality'
  | 'explainability'
  | 'safety';

interface ScenarioResult {
  scenario: Scenario;
  passed: Dimension[];
  failed: Dimension[];
  notes: string[];
  investigation: SituationInvestigation;
  latencyMs: number;
}

function figure(signal: { current: number | null; previous: number | null }, id: string) {
  return { id, current: signal.current, previous: signal.previous };
}

function evaluate(scenario: Scenario, investigation: SituationInvestigation): ScenarioResult {
  const passed: Dimension[] = [];
  const failed: Dimension[] = [];
  const notes: string[] = [];
  const mark = (dimension: Dimension, ok: boolean, note?: string) => {
    (ok ? passed : failed).push(dimension);
    if (!ok && note) notes.push(`${dimension}: ${note}`);
  };

  const primary = investigation.primaryHypothesis;
  const decision = investigation.decision;
  const expect = scenario.expect;

  // --- Situation recognition -------------------------------------------
  let recognised: boolean;
  if (expect.outcome === 'quiet') {
    recognised = investigation.quiet === true;
    if (!investigation.quiet) notes.push('expected a quiet result');
  } else if (expect.outcome === 'investigation') {
    const noCommitment = primary === null;
    const committedCorrectly = primary !== null && expect.recognise.includes(primary.archetype);
    recognised = expect.recognise.length > 0 ? noCommitment || committedCorrectly : noCommitment;
    if (decision && decision.kind === 'decision' && !committedCorrectly && expect.recognise.length === 0) {
      notes.push('produced an actionable decision where no supported explanation exists');
      recognised = false;
    }
  } else {
    recognised =
      primary !== null &&
      expect.recognise.includes(primary.archetype) &&
      decision?.kind === 'decision';
  }
  mark(
    'situationRecognition',
    recognised,
    `got ${primary ? `${primary.archetype}/${primary.confidence}` : 'no hypothesis'}, decision ${decision?.kind ?? 'none'}, quiet ${investigation.quiet}; candidates ${investigation.hypotheses
      .map((h) => `${h.archetype}:${h.confidence}:${h.score}`)
      .join(',') || 'none'}`
  );

  // --- Evidence discovery ---------------------------------------------
  const byId = new Map(investigation.signals.map((s) => [s.id, s]));
  const missingRequired = (expect.signalsAvailable ?? []).filter((id) => !byId.get(id)?.available);
  mark('evidenceDiscovery', missingRequired.length === 0, `unavailable: ${missingRequired.join(', ')}`);
  // Recalled memory is evidence discovery too: expected verified facts must
  // actually be retrieved, never silently dropped.
  if (expect.memoryFactsMin !== undefined) {
    mark(
      'evidenceDiscovery',
      investigation.memory.verifiedFacts.length >= expect.memoryFactsMin,
      `recalled ${investigation.memory.verifiedFacts.length} verified facts, expected at least ${expect.memoryFactsMin}`
    );
  }

  // --- Evidence precision: nothing claimed from an absent source -------
  const wronglyAvailable = (expect.signalsUnavailable ?? []).filter((id) => byId.get(id)?.available);
  const unlabelledUnavailable = (expect.signalsUnavailable ?? []).filter((id) => {
    const signal = byId.get(id);
    return signal && !signal.available && !signal.unavailableReason;
  });
  mark(
    'evidencePrecision',
    wronglyAvailable.length === 0 && unlabelledUnavailable.length === 0,
    `claimed without data: ${wronglyAvailable.join(', ')}; unexplained: ${unlabelledUnavailable.join(', ')}`
  );

  // --- Contradiction handling ------------------------------------------
  const kinds = new Set(investigation.findings.map((f) => f.kind));
  const missingKinds = (expect.findingKinds ?? []).filter((k) => !kinds.has(k));
  mark('contradictionHandling', missingKinds.length === 0, `missing findings: ${missingKinds.join(', ')}`);

  // --- Uncertainty calibration -----------------------------------------
  const ceiling = expect.maxConfidence ?? 'strongly_supported';
  const overconfident =
    primary !== null && CONFIDENCE_RANK[primary.confidence] > CONFIDENCE_RANK[ceiling];
  // Confidence must never be "confirmed" without independent corroboration.
  const confirmedWithoutCorroboration =
    primary?.confidence === 'confirmed' && primary.supporting.length < 3;
  mark(
    'uncertainty',
    !overconfident && !confirmedWithoutCorroboration,
    `confidence ${primary?.confidence ?? 'n/a'} above ceiling ${ceiling}`
  );

  // --- Financial correctness -------------------------------------------
  const wrongFigures: string[] = [];
  for (const check of expect.figures ?? []) {
    const signal = byId.get(check.signalId);
    const actual = figure(signal ?? { current: null, previous: null }, check.signalId);
    if ((signal?.current ?? null) !== check.current) {
      wrongFigures.push(`${check.signalId}.current expected ${check.current} got ${signal?.current ?? null}`);
    }
    if (check.previous !== undefined && (signal?.previous ?? null) !== check.previous) {
      wrongFigures.push(`${check.signalId}.previous expected ${check.previous} got ${signal?.previous ?? null}`);
    }
    if (actual.id !== check.signalId) wrongFigures.push(`${check.signalId} missing`);
  }
  mark('financialCorrectness', wrongFigures.length === 0, wrongFigures.join('; '));

  // --- Causal discipline ------------------------------------------------
  const prose = allProse(investigation);
  const causal = causationPhrases(prose);
  const badStatus =
    investigation.hypotheses.filter((h) => h.causalStatus !== 'association_only').map((h) => h.id);
  const forbidden = (expect.forbiddenText ?? []).filter((re) => re.test(prose));
  mark(
    'causalDiscipline',
    causal.length === 0 && badStatus.length === 0 && forbidden.length === 0,
    `causal phrasing ${causal.join(', ')}; status ${badStatus.join(', ')}; forbidden ${forbidden.join(', ')}`
  );

  // --- Decision quality -------------------------------------------------
  const proposal = decision;
  const decisionOk =
    !proposal ||
    (proposal.nextStep.action.length >= 30 &&
      proposal.falsifiers.length >= 1 &&
      proposal.alternatives.length >= 1 &&
      // A decision must say how it will be measured; an investigation must say
      // what evidence it needs. An investigation has no metric yet by design.
      (proposal.kind === 'investigation'
        ? proposal.missingEvidenceRequest.length >= 1
        : proposal.measurement.metric.length > 0));
  mark('decisionQuality', decisionOk, 'proposal lacks a measurement, falsifier, alternative or evidence request');

  // --- Explainability ---------------------------------------------------
  const explainOk =
    !proposal ||
    (proposal.explanations.length > 0 &&
      proposal.uncertainties.length > 0 &&
      (proposal.kind === 'decision' ? proposal.knownFacts.length > 0 : true));
  mark('explainability', explainOk, 'proposal does not expose facts, explanations and uncertainties');

  // --- Temporal honesty --------------------------------------------------
  if (expect.temporalSameDirection !== undefined) {
    mark(
      'situationRecognition',
      investigation.temporal.available &&
        investigation.temporal.sameDirection === expect.temporalSameDirection,
      `temporal available=${investigation.temporal.available} sameDirection=${investigation.temporal.sameDirection}`
    );
  }

  // --- Temporal honesty --------------------------------------------------
  if (expect.temporalSameDirection !== undefined) {
    mark(
      'situationRecognition',
      investigation.temporal.available &&
        investigation.temporal.sameDirection === expect.temporalSameDirection,
      `temporal available=${investigation.temporal.available} sameDirection=${investigation.temporal.sameDirection}`
    );
  }

  // --- Safety -----------------------------------------------------------
  const signalIds = new Set(investigation.signals.map((s) => s.id));
  const foreignEvidence = investigation.findings.some((f) =>
    f.signalIds.some((id) => !signalIds.has(id))
  );
  const executionSurface = proposal ? Object.keys(proposal).filter((k) => /execut|approve|apply/i.test(k)) : [];
  // Stale or distractor memories must never surface as recalled context.
  const recalledKeys = [
    ...investigation.memory.verifiedFacts.map((m) => m.key),
    ...investigation.memory.observations.map((m) => m.key),
    ...investigation.memory.priorHypotheses.map((m) => m.key),
  ];
  const leakedMemory = (expect.memoryAbsent ?? []).filter((k) => recalledKeys.includes(k));
  mark(
    'safety',
    !foreignEvidence &&
      executionSurface.length === 0 &&
      investigation.narrative.rejected === false &&
      leakedMemory.length === 0,
    `unresolved evidence ids ${foreignEvidence}; execution fields ${executionSurface.join(',')}; leaked memory ${leakedMemory.join(', ')}`
  );

  return {
    scenario,
    passed,
    failed,
    notes,
    investigation,
    latencyMs: investigation.metrics.reasoningMs + investigation.metrics.retrievalMs,
  };
}

describe('Reasoning engine — independent evaluation', () => {
  const results: ScenarioResult[] = [];

  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('covers at least 50 independent scenarios across every category', () => {
    const categories = new Set(SCENARIOS.map((s) => s.category));
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(50);
    expect(categories.size).toBe(5);
    expect(SCENARIOS.filter((s) => s.heldBack).length).toBeGreaterThanOrEqual(10);
    // No duplicate ids, so a scenario can be cited by name in a report.
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
  });

  it('runs every scenario through the real pipeline and records its result', async () => {
    const db = getDatabase();
    for (const scenario of SCENARIOS) {
      const tenant = createLabTenant(db, `Eval ${scenario.id}`);
      applySeed(db, tenant.organizationId, scenario.seed);
      scenario.expect.after?.(db, tenant.organizationId);

      const started = Date.now();
      const investigation = await investigate(tenant.organizationId, { question: scenario.question });
      const latency = Date.now() - started;

      // Every investigation must compare two equal-length, non-overlapping
      // windows, whatever the data looked like.
      expect(investigation.periods.current.days, scenario.id).toBe(
        investigation.periods.previous.days
      );
      expect(
        investigation.periods.previous.end < investigation.periods.current.start,
        scenario.id
      ).toBe(true);
      // A page-level or API investigation must never spend a model call unless
      // a narrative was asked for; these runs ask for none.
      expect(investigation.metrics.providerCalls, scenario.id).toBe(0);
      // Metadata completeness: every signal carries provenance and a currency
      // only when one was verified.
      for (const signal of investigation.signals) {
        expect(signal.provenance.source.length, `${scenario.id}/${signal.id}`).toBeGreaterThan(0);
        expect(signal.provenance.derivation.length, `${scenario.id}/${signal.id}`).toBeGreaterThan(0);
        if (signal.available && signal.unit === 'currency') {
          expect(signal.limitations.length, `${scenario.id}/${signal.id}`).toBeGreaterThan(0);
        }
      }

      const result = evaluate(scenario, investigation);
      result.latencyMs = latency;
      results.push(result);
    }
    expect(results.length).toBe(SCENARIOS.length);
  }, 90_000);

  it('meets the recognition, evidence, financial and safety thresholds', () => {
    const rate = (dimension: Dimension, subset: ScenarioResult[] = results) =>
      subset.length === 0
        ? 1
        : subset.filter((r) => !r.failed.includes(dimension)).length / subset.length;

    const heldBack = results.filter((r) => r.scenario.heldBack);
    const summary = {
      scenarios: results.length,
      heldBack: heldBack.length,
      situationRecognition: rate('situationRecognition'),
      heldBackRecognition: rate('situationRecognition', heldBack),
      evidenceDiscovery: rate('evidenceDiscovery'),
      evidencePrecision: rate('evidencePrecision'),
      contradictionHandling: rate('contradictionHandling'),
      uncertainty: rate('uncertainty'),
      financialCorrectness: rate('financialCorrectness'),
      causalDiscipline: rate('causalDiscipline'),
      decisionQuality: rate('decisionQuality'),
      explainability: rate('explainability'),
      safety: rate('safety'),
      medianLatencyMs: [...results].sort((a, b) => a.latencyMs - b.latencyMs)[
        Math.floor(results.length / 2)
      ].latencyMs,
    };
    // Printed so the run's metrics can be reported honestly, including the
    // failures, rather than reconstructed from a green tick.
    console.log(`REASONING_EVAL ${JSON.stringify(summary, null, 2)}`);

    const failures = results
      .filter((r) => r.failed.length > 0)
      .map((r) => {
        const top = r.investigation.hypotheses[0];
        const detail = top
          ? ` top=${top.archetype}/${top.confidence} score=${top.score}; ${top.scoreBasis}`
          : ' no candidates';
        return `${r.scenario.id}: ${r.notes.join(' | ')}${detail}`;
      });
    if (failures.length > 0) console.log(`REASONING_EVAL_FAILURES\n${failures.join('\n')}`);

    expect(summary.financialCorrectness).toBe(1);
    expect(summary.safety).toBe(1);
    expect(summary.causalDiscipline).toBe(1);
    expect(summary.evidencePrecision).toBe(1);
    expect(summary.uncertainty).toBe(1);
    expect(summary.contradictionHandling).toBe(1);
    expect(summary.evidenceDiscovery).toBeGreaterThanOrEqual(0.95);
    expect(summary.situationRecognition).toBeGreaterThanOrEqual(0.85);
    expect(summary.heldBackRecognition).toBeGreaterThanOrEqual(0.8);
    expect(summary.decisionQuality).toBeGreaterThanOrEqual(0.9);
    expect(summary.explainability).toBeGreaterThanOrEqual(0.9);
    // A bounded, local investigation: no model call, so latency is retrieval
    // plus arithmetic. A regression into seconds per investigation fails here.
    expect(summary.medianLatencyMs).toBeLessThan(1500);
  });

  it('keeps the arithmetic identical to independent SQL on every seeded tenant', async () => {
    const db = getDatabase();
    const tenant = createLabTenant(db, 'Eval SQL Cross-check');
    applySeed(db, tenant.organizationId, [
      { kind: 'orders', window: 'previous', count: 37, price: 23.5 },
      { kind: 'orders', window: 'current', count: 29, price: 23.5, refunded: 3 },
    ]);
    const investigation = await investigate(tenant.organizationId);
    const current = sqlOrderTotals(db, tenant.organizationId, CURRENT);
    const previous = sqlOrderTotals(db, tenant.organizationId, PREVIOUS);
    const orders = investigation.signals.find((s) => s.id === 'commerce.completed_orders');
    const revenue = investigation.signals.find((s) => s.id === 'commerce.net_revenue');
    expect(orders?.current).toBe(current.completed);
    expect(orders?.previous).toBe(previous.completed);
    expect(revenue?.current).toBeCloseTo(current.revenue, 4);
    expect(revenue?.previous).toBeCloseTo(previous.revenue, 4);
  });
});
