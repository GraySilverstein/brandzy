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
  seedOrders,
} from './helpers/reasoning-lab.js';

/**
 * Temporal reasoning discipline.
 *
 * The engine may notice that a movement repeats a prior-year window, but one
 * repetition is not a seasonal pattern — so it reports the repetition as a
 * candidate explanation and states plainly when history is insufficient.
 * Scores and commitments never change on temporal grounds.
 */

const PRIOR_CURRENT = { start: '2025-01-01', end: '2025-01-28', days: 28 };
const PRIOR_PREVIOUS = { start: '2024-12-04', end: '2024-12-31', days: 28 };

describe('Temporal context', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('flags a repeated prior-year movement as a candidate, not a conclusion', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'seasonal');
    seedOrders(db, t.organizationId, { window: PREVIOUS, count: 60, price: 40 });
    seedOrders(db, t.organizationId, { window: CURRENT, count: 42, price: 40 });
    seedOrders(db, t.organizationId, { window: PRIOR_PREVIOUS, count: 50, price: 40 });
    seedOrders(db, t.organizationId, { window: PRIOR_CURRENT, count: 35, price: 40 });

    const result = await investigate(t.organizationId, { question: 'Why did orders fall?' });

    expect(result.temporal.available).toBe(true);
    expect(result.temporal.currentDirection).toBe('down');
    expect(result.temporal.priorYearDirection).toBe('down');
    expect(result.temporal.sameDirection).toBe(true);
    expect(result.temporal.note).toMatch(/cannot establish a pattern|proves nothing/);
    expect(result.decision?.uncertainties.some((u) => u.includes('Seasonality'))).toBe(true);
    // Discipline: no causal claim anywhere, and orders-only evidence stays
    // an investigation rather than a committed explanation.
    expect(causationPhrases(allProse(result))).toHaveLength(0);
    expect(result.decision?.kind).toBe('investigation');
  });

  it('weakens a seasonal reading when last year did not repeat the movement', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'unseasonal');
    seedOrders(db, t.organizationId, { window: PREVIOUS, count: 60, price: 40 });
    seedOrders(db, t.organizationId, { window: CURRENT, count: 42, price: 40 });
    seedOrders(db, t.organizationId, { window: PRIOR_PREVIOUS, count: 40, price: 40 });
    seedOrders(db, t.organizationId, { window: PRIOR_CURRENT, count: 55, price: 40 });

    const result = await investigate(t.organizationId, { question: 'Why did orders fall?' });

    expect(result.temporal.available).toBe(true);
    expect(result.temporal.sameDirection).toBe(false);
    expect(result.temporal.note).toMatch(/without ruling seasonality out/);
  });

  it('states insufficiency honestly when no prior-year history exists', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'nohistory');
    seedOrders(db, t.organizationId, { window: PREVIOUS, count: 60, price: 40 });
    seedOrders(db, t.organizationId, { window: CURRENT, count: 42, price: 40 });

    const result = await investigate(t.organizationId, { question: 'Why did orders fall?' });

    expect(result.temporal.available).toBe(false);
    expect(result.temporal.insufficientReason).toMatch(/neither confirmed nor ruled out/);
    expect(result.decision?.uncertainties.some((u) => u.includes('neither confirmed nor ruled out'))).toBe(true);
    // Insufficiency does not suppress the current-window analysis.
    expect(result.signals.find((s) => s.id === 'commerce.completed_orders')?.available).toBe(true);
  });
});
