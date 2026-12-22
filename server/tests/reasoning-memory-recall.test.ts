import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';
import {
  CURRENT,
  PREVIOUS,
  createLabTenant,
  investigate,
  seedOrders,
  seedTelemetry,
} from './helpers/reasoning-lab.js';

/**
 * Memory retrieval inside investigations.
 *
 * The contract: verified facts are usable context, expired memories are
 * invisible, and a recalled hypothesis is reported as previously-considered
 * but unconfirmed — never as evidence for the current explanation.
 */

function seedDemandBreak(db: any, org: string) {
  seedOrders(db, org, { window: PREVIOUS, count: 100, price: 60 });
  seedOrders(db, org, { window: CURRENT, count: 70, price: 60 });
  seedTelemetry(db, org, {
    window: PREVIOUS,
    spend: 4000,
    impressions: 200000,
    clicks: 8000,
    conversions: 160,
    revenue: 9600,
  });
  seedTelemetry(db, org, {
    window: CURRENT,
    spend: 6000,
    impressions: 260000,
    clicks: 8200,
    conversions: 95,
    revenue: 8000,
  });
}

describe('Reasoning memory recall', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('brings an owner-confirmed fact into the decision as context', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'memfact');
    seedDemandBreak(db, t.organizationId);
    merchantMemoryService.remember({
      organizationId: t.organizationId,
      kind: 'verified_fact',
      key: 'seasonal:diwali-dip',
      statement: 'Owner confirmed: orders dip every Diwali week when the shop stays shut for three days.',
      source: 'owner',
      createdBy: t.userId,
    });

    const result = await investigate(t.organizationId, {
      question: 'Why did orders dip this week while ad clicks stayed steady?',
    });

    expect(result.memory.verifiedFacts.length).toBeGreaterThan(0);
    expect(
      result.decision?.uncertainties.some((u) => u.includes('Owner-confirmed context consulted'))
    ).toBe(true);
    // The statement is cited by key, never asserted as a measured figure.
    expect(result.decision?.knownFacts.some((f) => f.includes('shut for three days'))).toBe(false);
    // A verified fact is context, not a score input: hypotheses still scored.
    expect(result.primaryHypothesis).not.toBeNull();
  });

  it('excludes expired hypotheses and reports the hygiene count', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'memstale');
    seedDemandBreak(db, t.organizationId);
    merchantMemoryService.remember({
      organizationId: t.organizationId,
      kind: 'ai_hypothesis',
      key: 'hypothesis:x:acquisition_to_conversion_break',
      statement: 'Old guess from months ago that acquisition broke conversion.',
      source: 'reasoning_engine',
      expiresInHours: -24,
    });

    const result = await investigate(t.organizationId, {
      question: 'Why did orders fall while acquisition clicks held steady?',
    });

    expect(result.memory.priorHypotheses).toHaveLength(0);
    expect(result.memory.staleExcluded).toBeGreaterThanOrEqual(1);
    // The expired guess must not leak into the proposal as established truth.
    expect(
      (result.decision?.knownFacts ?? []).some((f) => f.includes('Old guess from months ago'))
    ).toBe(false);
  });

  it('labels a live prior hypothesis as unconfirmed, never as evidence', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'memprior');
    seedDemandBreak(db, t.organizationId);
    merchantMemoryService.remember({
      organizationId: t.organizationId,
      kind: 'ai_hypothesis',
      key: 'hypothesis:x:acquisition_to_conversion_break',
      statement: 'Hypothesis (plausible): acquisition still brings people in but fewer complete a purchase.',
      source: 'reasoning_engine',
      evidenceRefIds: ['acquisition.clicks'],
      confidence: 0.5,
      expiresInHours: 24 * 30,
    });

    const result = await investigate(t.organizationId, {
      question: 'Why did orders fall while acquisition clicks held steady?',
    });

    expect(result.memory.priorHypotheses.length).toBeGreaterThan(0);
    expect(result.decision?.uncertainties.some((u) => u.includes('never confirmed'))).toBe(true);
    // It is not counted among known facts.
    expect(
      (result.decision?.knownFacts ?? []).some((f) => f.includes('acquisition still brings people in'))
    ).toBe(false);
  });
});
