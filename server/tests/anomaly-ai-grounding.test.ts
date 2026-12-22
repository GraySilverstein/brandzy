import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import {
  businessAnomalyService,
  formatAnomalyBaselineSection,
  type ActiveAnomaly,
} from '../src/services/business-anomaly.service.js';
import { geminiIntelligenceService } from '../src/intelligence/gemini-intelligence.service.js';

/**
 * Stage 5.1 — grounded AI anomaly explanation.
 *
 * The deterministic scanner stays the authority: tests prove (1) the exact
 * prompt baseline text carries real anomaly ids/figures and invents nothing,
 * and (2) a real analyze() run fetches the scanner's findings into
 * `anomaliesUsed` before any provider is touched. The suite forces
 * AI_PROVIDER=mock and restores it afterwards, so no live network call can
 * occur; the mock adapter cannot satisfy the analysis schema, which is
 * precisely why the wiring assertion reads `anomaliesUsed` (present on every
 * outcome) rather than provider output.
 */

function anomalyFixture(overrides: Partial<ActiveAnomaly> = {}): ActiveAnomaly {
  return {
    id: `opp_${crypto.randomUUID()}`,
    category: 'margin_defense',
    title: 'Price increased 25.0% on \"Spike Serum\"',
    description: 'Deterministic ledger finding.',
    priorityScore: 12.4,
    confidence: 1.0,
    urgency: 1.5,
    observations: ['product_price_history row pph_1: 900 → 1200 INR (increased 33.3%)'],
    entities: [{ type: 'product', name: 'Spike Serum' }],
    updatedAt: '2026-11-10 07:02:20',
    ...overrides,
  };
}

describe('anomaly baseline prompt section (pure formatter)', () => {
  it('renders anomaly ids, titles, and evidence observations verbatim', () => {
    const a = anomalyFixture();
    const b = anomalyFixture({
      category: 'inventory_visibility',
      title: 'Best seller out of stock: \"Hot Cream\" (6 units in 30d)',
      observations: ['6 units sold across 2 sampled order(s) (co_1, co_2) in the last 30 days'],
    });
    const section = formatAnomalyBaselineSection([a, b]);
    expect(section).toContain('DETERMINISTIC ANOMALIES');
    expect(section).toContain(a.id);
    expect(section).toContain(b.id);
    expect(section).toContain('Price increased 25.0%');
    expect(section).toContain('co_1');
    // Nothing beyond the supplied rows: no invented figures leak in.
    expect(section).not.toContain('9999');
  });

  it('states plainly when no anomalies were detected', () => {
    const section = formatAnomalyBaselineSection([]);
    expect(section).toContain('DETERMINISTIC ANOMALIES');
    expect(section).toContain('None detected');
    expect(section).toContain('Do not invent');
  });
});

describe('analyze() injects the scanner baseline before any provider call', () => {
  let orgId: string;
  let anomalyId: string;
  const originalProvider = config.AI_PROVIDER;

  beforeAll(() => {
    setupTestEnvironment();
    (config as any).AI_PROVIDER = 'mock';

    const db = getDatabase();
    orgId = `org_${crypto.randomUUID()}`;
    db.prepare('INSERT INTO organizations (id, name, slug) VALUES (?, ?, ?)').run(orgId, 'Grounding Co', `slug-${orgId.slice(0, 8)}`);

    // One fresh evidence observation so analyze() proceeds past the
    // insufficient-context guard to the provider stage.
    db.prepare(
      `INSERT INTO evidence_records (id, organization_id, entity_type, entity_id, source, observation_text, reliability)
       VALUES (?, ?, 'product', 'prd_ev', 'shopify_sync', 'Catalogue synced with 1 product.', 'high')`
    ).run(`ev_${crypto.randomUUID()}`, orgId);

    // Real deterministic finding via the real scanner (not hand-inserted).
    const pid = `prd_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, availability_status, external_provider, external_id, inventory_quantity, created_at)
       VALUES (?, ?, 'Spike Serum', 'spike-serum', 1500, 'INR', 'in_stock', 'shopify', 'spk9', 10, datetime('now', '-70 days'))`
    ).run(pid, orgId);
    db.prepare(
      `INSERT INTO product_price_history (id, organization_id, product_id, price_old, price_new, currency, change_type, source, recorded_at)
       VALUES (?, ?, ?, 1200, 1500, 'INR', 'change', 'shopify_sync', datetime('now'))`
    ).run(`pph_${crypto.randomUUID()}`, orgId, pid);
    const scan = businessAnomalyService.scanOrganization(orgId);
    expect(scan.rules.price_change.flagged).toBe(1);
    anomalyId = scan.opportunityIds[0];
  });

  afterAll(() => {
    (config as any).AI_PROVIDER = originalProvider;
    cleanupTestDatabase();
  });

  it('attaches the scanner finding to anomaliesUsed with its evidence', async () => {
    const context = {
      version: 1,
      businessName: 'Grounding Co',
      industry: 'Skincare',
      businessModel: 'DTC',
      operatingRegion: 'IN',
      currency: 'INR',
      maturityStage: 'growth',
      revenueObjectives: ['Grow revenue'],
      operatingConstraints: [],
      sources: [],
      metrics: [],
      productsSummary: [],
      facts: [{ category: 'identity', statement: 'Grounding Co sells skincare.', factType: 'confirmed_fact', confidence: 1.0 }],
      audienceSegments: [],
      marketingSummary: null,
      dataCompleteness: null,
      activeConflicts: [],
    };
    const memory = { verifiedFacts: [], preferences: [], observations: [], hypotheses: [] };

    const analysis = await geminiIntelligenceService.analyze({
      organizationId: orgId,
      context: context as any,
      memory: memory as any,
    });

    // The mock adapter cannot satisfy the analysis schema, so the run ends
    // in provider_error deterministically — the assertion that matters is
    // that the baseline was fetched and attached regardless of outcome.
    expect(analysis.status).toBe('provider_error');
    expect(analysis.draft).toBeNull();
    expect(analysis.evidenceUsed).toHaveLength(1);
    expect(analysis.anomaliesUsed!.length).toBeGreaterThanOrEqual(1);
    const priceAnomaly = analysis.anomaliesUsed!.find((a) => a.id === anomalyId);
    expect(priceAnomaly).toBeTruthy();
    expect(priceAnomaly!.title).toContain('Spike Serum');
    expect(analysis.promptChars).toBeGreaterThan(0);
  });
});
