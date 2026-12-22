import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDb } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { crossInsightService } from '../src/intelligence/insight.service.js';
import crypto from 'node:crypto';

/**
 * Evidence-backed cross-functional insights (Phases 4-5, 9).
 *
 * Detectors are deterministic rules over verified records. Identical evidence
 * refreshes in place (deduplication); changed detail supersedes with history
 * (change detection). Missing inputs stay silent; confidence is a documented
 * rule, never a model guess.
 */
describe('Cross-functional insights: detect, dedupe, history', () => {
  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    setupTestEnvironment();
  });

  beforeEach(() => {
    const db = getDb();
    for (const t of [
      'merchant_memory_events', 'merchant_memory', 'analytics_observations', 'campaigns',
      'products', 'commerce_orders', 'provider_orders', 'memberships', 'organizations', 'users',
    ]) {
      try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* ignore ordering */ }
    }
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  function org(name: string): { orgId: string; userId: string } {
    const db = getDb();
    const orgId = `org_${crypto.randomUUID()}`;
    const userId = `usr_${crypto.randomUUID()}`;
    db.prepare('INSERT INTO organizations (id, name, slug) VALUES (?, ?, ?)').run(orgId, name, `slug-${orgId.slice(0, 8)}`);
    db.prepare('INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)').run(userId, `${orgId}@brandzy.ai`, 'hash', 'Tester');
    return { orgId, userId };
  }

  function seedStoreWithSpendAndNoConversions(orgId: string, userId: string): string {
    const db = getDb();
    const pid = `prd_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, 'Ceramic Serum', ?, 1200, 'INR', 40, 'in_stock')`
    ).run(pid, orgId, `h-${pid.slice(0, 8)}`);
    const cid = `cmp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO campaigns (id, organization_id, name, objective, target_audience, product_ids_json, lifecycle_status, start_date, end_date, created_by)
       VALUES (?, ?, 'Diwali Push', 'acquire', 'prospects', ?, 'published', '2026-10-01', '2026-11-01', ?)`
    ).run(cid, orgId, JSON.stringify([pid]), userId);
    db.prepare(
      `INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end, campaign_id)
       VALUES (?, ?, 'facebook', 'spend', 5000, 'INR', '2026-10-01', '2026-10-31', ?)`
    ).run(`ao_${crypto.randomUUID()}`, orgId, cid);
    return cid;
  }

  it('detects spend without conversions and persists it exactly once', () => {
    const { orgId, userId } = org('Insight Store');
    seedStoreWithSpendAndNoConversions(orgId, userId);
    const detected = crossInsightService.detect(orgId);
    expect(detected.map((d) => d.type)).toContain('spend_without_conversions');
    const first = crossInsightService.persist(orgId, detected);
    expect(first.persisted).toBeGreaterThanOrEqual(1);
    // Re-running with unchanged evidence refreshes, never duplicates.
    const second = crossInsightService.persist(orgId, crossInsightService.detect(orgId));
    expect(second.persisted).toBe(0);
    expect(second.refreshed).toBeGreaterThanOrEqual(1);
    expect(crossInsightService.listActive(orgId).length).toBe(first.persisted);
  });

  it('flags advertised-but-unbuyable products and unadvertised stocked products', () => {
    const { orgId, userId } = org('Shelf Store');
    const db = getDb();
    const deadId = `prd_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, 'Sold-out Balm', ?, 900, 'INR', 0, 'out_of_stock')`
    ).run(deadId, orgId, `h-${deadId.slice(0, 8)}`);
    const cid = `cmp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO campaigns (id, organization_id, name, objective, target_audience, product_ids_json, lifecycle_status, start_date, end_date, created_by)
       VALUES (?, ?, 'Balm Blast', 'acquire', 'prospects', ?, 'published', '2026-10-01', '2026-11-01', ?)`
    ).run(cid, orgId, JSON.stringify([deadId]), userId);
    const liveId = `prd_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, 'Quiet Oil', ?, 700, 'INR', 25, 'in_stock')`
    ).run(liveId, orgId, `h-${liveId.slice(0, 8)}`);
    const types = crossInsightService.detect(orgId).map((d) => d.type);
    expect(types).toContain('advertised_out_of_stock');
    expect(types).toContain('unadvertised_in_stock');
  });

  it('reports the margin data gap when revenue is measured but costs are absent', () => {
    const { orgId } = org('Margin Gap Store');
    getDb().prepare(
      `INSERT INTO commerce_orders (id, organization_id, provider, external_id, currency, total_price, customer_ref)
       VALUES (?, ?, 'shopify', 'ext-1', 'INR', 2400, 'cust_x')`
    ).run(`co_${crypto.randomUUID()}`, orgId);
    const detected = crossInsightService.detect(orgId);
    const gap = detected.find((d) => d.type === 'margin_data_gap');
    expect(gap).toBeDefined();
    expect(gap!.confidence).toBeGreaterThan(0);
    expect(gap!.detail).toContain('unavailable rather than estimated');
    // No margin figure is ever invented.
    expect(JSON.stringify(detected)).not.toMatch(/margin (is|of) ₹?\d|percent|\d+%/i);
  });

  it('stays silent on an empty workspace: unknowns, not fabrications', () => {
    const { orgId } = org('Empty Insight Store');
    expect(crossInsightService.detect(orgId)).toEqual([]);
    expect(crossInsightService.persist(orgId, [])).toEqual({ persisted: 0, refreshed: 0 });
    expect(crossInsightService.listActive(orgId)).toEqual([]);
  });

  it('supersedes on changed evidence, preserving history', () => {
    const { orgId, userId } = org('Changing Store');
    const cid = seedStoreWithSpendAndNoConversions(orgId, userId);
    crossInsightService.persist(orgId, crossInsightService.detect(orgId));
    // New spend figure arrives: the insight changes, the old row survives.
    getDb().prepare(
      `INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end, campaign_id)
       VALUES (?, ?, 'facebook', 'spend', 2500, 'INR', '2026-11-01', '2026-11-15', ?)`
    ).run(`ao_${crypto.randomUUID()}`, orgId, cid);
    const changed = crossInsightService.persist(orgId, crossInsightService.detect(orgId));
    expect(changed.persisted).toBeGreaterThanOrEqual(1);
    const rows = getDb().prepare(
      `SELECT memory_key, status FROM merchant_memory WHERE organization_id = ? AND memory_key LIKE 'insight:x:%'`
    ).all(orgId) as Array<{ memory_key: string; status: string }>;
    const statuses = rows.map((r) => r.status).sort();
    expect(statuses).toContain('superseded');
    expect(statuses).toContain('active');
  });

  it('detects stale telemetry without judging performance from it', () => {
    const { orgId, userId } = org('Stale Store');
    const cid = seedStoreWithSpendAndNoConversions(orgId, userId);
    // Age every observation beyond the freshness window.
    getDb().prepare(`UPDATE analytics_observations SET retrieved_at = '2020-01-01 00:00:00' WHERE organization_id = ?`).run(orgId);
    void cid;
    const stale = crossInsightService.detect(orgId).find((d) => d.type === 'stale_telemetry');
    expect(stale).toBeDefined();
    expect(stale!.limitations).toMatch(/may no longer describe/i);
  });

  it('isolates insights per tenant', () => {
    const a = org('Tenant A Insights');
    const b = org('Tenant B Insights');
    seedStoreWithSpendAndNoConversions(a.orgId, a.userId);
    crossInsightService.persist(a.orgId, crossInsightService.detect(a.orgId));
    expect(crossInsightService.listActive(b.orgId)).toEqual([]);
    expect(crossInsightService.detect(b.orgId)).toEqual([]);
  });
});
