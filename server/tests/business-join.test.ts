import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDb } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { businessJoinService } from '../src/engine/business-join.service.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';
import crypto from 'node:crypto';

/**
 * Cross-functional business understanding (Phases 3-4, 8).
 *
 * The join reads the three canonical record systems plus the unified order
 * mirror. Relationships are stored keys, never inferred links; anything
 * missing is an explicit unknown. Campaign planning reads the same canonical
 * tables plus merchant-declared voice preferences from persistent memory.
 */
describe('Cross-functional join and shared marketing context', () => {
  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    setupTestEnvironment();
  });

  beforeEach(() => {
    const db = getDb();
    for (const t of [
      'merchant_memory_events', 'merchant_memory', 'analytics_observations', 'campaigns',
      'products', 'commerce_orders', 'provider_orders', 'business_facts', 'business_profiles',
      'integrations', 'memberships', 'organizations', 'users',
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

  function product(orgId: string): string {
    const id = `prd_${crypto.randomUUID()}`;
    getDb().prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, orgId, 'Ceramic Serum', `handle-${id.slice(0, 8)}`, 1200, 'INR', 40, 'in_stock');
    return id;
  }

  it('aggregates store orders with AOV and pseudonymous repeat rate, excluding cancelled rows', () => {
    const { orgId } = org('Orderful Store');
    const db = getDb();
    const rows = [
      // customer c1: two fulfilled orders -> repeat customer
      ['o1', 1200, 'cust_aaa', null],
      ['o2', 800, 'cust_aaa', null],
      // customer c2: one order
      ['o3', 1500, 'cust_bbb', null],
      // cancelled: excluded from every figure
      ['o4', 9999, 'cust_ccc', '2026-01-01'],
    ] as const;
    for (const [ext, total, cust, cancelled] of rows) {
      db.prepare(
        `INSERT INTO commerce_orders (id, organization_id, provider, external_id, currency, total_price, customer_ref, cancelled_at)
         VALUES (?, ?, 'shopify', ?, 'INR', ?, ?, ?)`
      ).run(`co_${ext}`, orgId, ext, total, cust, cancelled);
    }
    const join = businessJoinService.join(orgId);
    expect(join.orders).not.toBeNull();
    expect(join.orders!.count).toBe(3);
    expect(join.orders!.revenue).toBe(3500);
    expect(join.orders!.currency).toBe('INR');
    expect(join.orders!.averageOrderValue).toBeCloseTo(1166.67, 2);
    expect(join.orders!.distinctCustomers).toBe(2);
    expect(join.orders!.repeatCustomers).toBe(1);
    expect(join.orders!.repeatCustomerRate).toBeCloseTo(0.5, 4);
    expect(join.hasData).toBe(true);
  });

  it('reports unknown instead of zero when no order rows exist', () => {
    const { orgId } = org('Orderless Store');
    const join = businessJoinService.join(orgId);
    // Null orders = "no measured orders", never a zero-filled revenue figure.
    expect(join.orders).toBeNull();
    // `unknowns` is reserved for sources that could not be read; a readable
    // but empty order mirror is a data gap, not a read failure.
    expect(join.unknowns).toEqual([]);
    expect(join.hasData).toBe(false);
  });

  it('connects campaigns to products and flags spend without conversions', () => {
    const { orgId, userId } = org('Linked Store');
    const db = getDb();
    const pid = product(orgId);
    const cid = `cmp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO campaigns (id, organization_id, name, objective, target_audience, product_ids_json, lifecycle_status, start_date, end_date, created_by)
       VALUES (?, ?, 'Diwali Push', 'acquire', 'prospects', ?, 'published', '2026-10-01', '2026-11-01', ?)`
    ).run(cid, orgId, JSON.stringify([pid]), userId);
    db.prepare(
      `INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end, campaign_id)
       VALUES (?, ?, 'facebook', 'spend', 5000, 'INR', '2026-10-01', '2026-10-31', ?)`
    ).run(`ao_${crypto.randomUUID()}`, orgId, cid);
    const join = businessJoinService.join(orgId);
    expect(join.spendWithoutConversions.map((c) => c.id)).toContain(cid);
    expect(join.unadvertisedInStock.map((p) => p.id)).not.toContain(pid);
  });

  it('isolates the join per tenant', () => {
    const a = org('Tenant A Join');
    const b = org('Tenant B Join');
    const db = getDb();
    db.prepare(
      `INSERT INTO commerce_orders (id, organization_id, provider, external_id, currency, total_price, customer_ref)
       VALUES (?, ?, 'shopify', 'ext-a', 'INR', 1000, 'cust_a')`
    ).run(`co_${crypto.randomUUID()}`, a.orgId);
    const joinB = businessJoinService.join(b.orgId);
    expect(joinB.orders).toBeNull();
    expect(joinB.hasData).toBe(false);
  });

  it('prefers the merchant-declared voice over the profile default in campaign briefs', async () => {
    const { orgId, userId } = org('Voice Brand');
    const { campaignPlanningService } = await import('../src/services/campaign-planning.service.js');
    merchantMemoryService.remember({
      organizationId: orgId, kind: 'merchant_preference', key: 'brand_voice',
      statement: 'Calm, honest and precise; never hype discounts.', source: 'merchant_input',
    });
    const result = campaignPlanningService.planFromText(orgId, userId, {
      text: 'Plan a Diwali Instagram campaign for our serum',
      clientRequestId: `voice-${Date.now()}`,
    });
    expect(result.status).toBe('draft_created');
    if (result.status === 'draft_created') {
      const brief = JSON.stringify(result.plan);
      expect(brief).toContain('merchant-declared brand voice');
      expect(brief).toContain('Calm, honest and precise');
    }
  });

  it('falls back to the profile voice when no preference is declared', async () => {
    const { orgId, userId } = org('Profile Voice Brand');
    getDb().prepare(
      `INSERT INTO business_profiles (id, organization_id, business_name, brand_voice, version, updated_by) VALUES (?, ?, ?, ?, 1, ?)`
    ).run(`bp_${crypto.randomUUID()}`, orgId, 'Profile Voice Brand', 'Warm and festive, always celebratory.', userId);
    const { campaignPlanningService } = await import('../src/services/campaign-planning.service.js');
    const result = campaignPlanningService.planFromText(orgId, userId, {
      text: 'Plan a Diwali Instagram campaign for our serum',
      clientRequestId: `profile-voice-${Date.now()}`,
    });
    expect(result.status).toBe('draft_created');
    if (result.status === 'draft_created') {
      expect(JSON.stringify(result.plan)).toContain('Warm and festive');
    }
  });
});
