import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { situationReasoningService } from '../src/intelligence/reasoning/situation.service.js';
import { createLabTenant, seedOrders } from './helpers/reasoning-lab.js';

/** Week-over-week and month-over-month comparisons: every supported window
 * length compares two equal-length, non-overlapping periods anchored at the
 * tenant's newest record — never at "today". */
describe('Reasoning comparison windows', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  for (const windowDays of [7, 30]) {
    it(`windowDays ${windowDays}: equal, adjacent, material-aware`, async () => {
      const db = getDatabase();
      const t = createLabTenant(db, `win${windowDays}`);
      const db2 = getDatabase();
      // Seed a decline inside the current 28-day lab frame; the window logic
      // anchors at the newest record regardless of length.
      const { CURRENT, PREVIOUS } = await import('./helpers/reasoning-lab.js');
      seedOrders(db2, t.organizationId, { window: PREVIOUS, count: 60, price: 40 });
      seedOrders(db2, t.organizationId, { window: CURRENT, count: 30, price: 40 });

      const result = await situationReasoningService.investigate({
        organizationId: t.organizationId,
        question: 'Why did orders fall?',
        windowDays,
        narrative: 'off',
        persist: false,
      });
      expect(result.periods.current.days).toBe(windowDays);
      expect(result.periods.previous.days).toBe(windowDays);
      expect(result.periods.previous.end < result.periods.current.start).toBe(true);
      const orders = result.signals.find((s) => s.id === 'commerce.completed_orders');
      expect(orders?.available).toBe(true);
      // The seeded 28-day decline fills a 30-day frame decisively; a 7-day
      // slice of the same seed is only required to be measurable.
      if (windowDays === 30) expect(orders?.material).toBe(true);
    });
  }
});
