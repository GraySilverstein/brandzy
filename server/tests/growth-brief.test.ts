import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createApp } from '../src/app.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { buildBriefSections, growthBriefService } from '../src/services/growth-brief.service.js';

/**
 * Growth Brief (Phase 3): versioned, evidence-backed, asynchronous.
 *
 * Proves the honest lifecycle on the real production path: empty reads,
 * idempotent requests, deterministic worker generation with no invented
 * competitors or metrics, version immutability with supersede, and strict
 * tenant isolation. Generation is deterministic (no provider), so the
 * worker runs inline here and asserts the same row transitions the
 * background queue performs in production.
 */
describe('Growth Brief lifecycle', () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    setupTestEnvironment();
    app = createApp();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('reads empty before any Brief exists (200, never 404)', async () => {
    const pro = await createTierAccount(app, 'Pro');
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${pro.token}`).set('X-Organization-Id', pro.organizationId);

    const res = await auth(request(app).get('/api/brief'));
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.brief).toBeNull();
    expect(res.body.versions).toEqual([]);
  });

  it('requests, deduplicates, generates, and versions honestly', async () => {
    const pro = await createTierAccount(app, 'Pro');
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${pro.token}`).set('X-Organization-Id', pro.organizationId);

    const first = await auth(
      request(app).post('/api/brief').send({ reason: 'manual', clientKey: 'brief-e2e-1' })
    );
    expect(first.status).toBe(201);
    expect(first.body.success).toBe(true);
    expect(first.body.brief.status).toBe('generating');
    expect(first.body.duplicate).toBe(false);

    // Same clientKey replays instead of duplicating work.
    const replay = await auth(
      request(app).post('/api/brief').send({ reason: 'manual', clientKey: 'brief-e2e-1' })
    );
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.brief.id).toBe(first.body.brief.id);

    // The deterministic worker fills the row (same transition as the queue).
    const result = await growthBriefService.runGeneration(first.body.brief.id);
    expect((result as any).status).toBe('ready');

    const latest = await auth(request(app).get('/api/brief'));
    expect(latest.body.brief.status).toBe('ready');
    expect(latest.body.brief.version).toBe(1);
    expect(typeof latest.body.brief.sections.nextAction).toBe('string');
    expect(latest.body.brief.content_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // Honest unknowns on a fresh org: nothing verified, nothing invented.
    expect(latest.body.brief.unknowns.length).toBeGreaterThan(0);
    expect(latest.body.brief.sections.competitorNotes).not.toMatch(/Nike|Adidas|Zara|H&M/i);
    // Evidence validation ran and recorded its outcome.
    expect(latest.body.brief.validation).toMatchObject({ checked: expect.any(Number) });

    // A regeneration supersedes v1 but leaves its row readable and immutable.
    const second = await auth(
      request(app).post('/api/brief').send({ reason: 'stale_refresh', clientKey: 'brief-e2e-2' })
    );
    expect(second.status).toBe(201);
    await growthBriefService.runGeneration(second.body.brief.id);

    const v1 = await auth(request(app).get(`/api/brief/${first.body.brief.id}`));
    expect(v1.status).toBe(200);
    expect(v1.body.brief.status).toBe('superseded');
    expect(v1.body.brief.sections.nextAction).toBe(latest.body.brief.sections.nextAction);

    const versions = await auth(request(app).get('/api/brief'));
    expect(versions.body.versions).toHaveLength(2);
    expect(versions.body.versions[0].version).toBe(2);
  });

  it('isolates Briefs by tenant and requires auth', async () => {
    const a = await createTierAccount(app, 'Pro');
    const b = await createTierAccount(app, 'Pro');
    const authA = (r: request.Test) =>
      r.set('Authorization', `Bearer ${a.token}`).set('X-Organization-Id', a.organizationId);
    const authB = (r: request.Test) =>
      r.set('Authorization', `Bearer ${b.token}`).set('X-Organization-Id', b.organizationId);

    const created = await authA(request(app).post('/api/brief').send({ clientKey: 'iso-1' }));
    expect(created.status).toBe(201);

    // Foreign id reads as missing, never leaks.
    const foreign = await authB(request(app).get(`/api/brief/${created.body.brief.id}`));
    expect(foreign.status).toBe(404);

    // Each tenant sees only its own history.
    const createdB = await authB(request(app).post('/api/brief').send({ clientKey: 'iso-1' }));
    expect(createdB.status).toBe(201);
    expect(createdB.body.brief.id).not.toBe(created.body.brief.id);
    const listB = await authB(request(app).get('/api/brief'));
    expect(listB.body.brief.id).toBe(createdB.body.brief.id);
    expect(listB.body.versions).toHaveLength(1);

    const anon = await request(app).get('/api/brief');
    expect(anon.status).toBe(401);
  });

  it('builds honest sections from thin input without inventing data', () => {
    const built = buildBriefSections({
      businessName: 'Test Store',
      industry: 'Commerce',
      businessModel: 'ecommerce',
      facts: [],
      conflicts: [],
      unresolvedQuestions: [],
      opportunities: [],
      measuredOutcomes: [],
      connectedPlatforms: [],
    });
    expect(built.unknowns.length).toBeGreaterThan(2);
    expect(built.sections.marketOpportunities).toEqual([]);
    expect(built.sections.suggestedCampaigns).toEqual([]);
    expect(built.sections.measuredOutcomes).toEqual([]);
    expect(built.sections.nextAction).toMatch(/one sentence/i);
    expect(JSON.stringify(built.sections)).not.toMatch(/₹|\$[0-9]|%/);
  });

  it('carries graded outcomes into the Brief as association-only results', () => {
    const built = buildBriefSections({
      businessName: 'Test Store',
      industry: 'Commerce',
      businessModel: 'ecommerce',
      facts: [],
      conflicts: [],
      unresolvedQuestions: [],
      opportunities: [],
      measuredOutcomes: [
        { summary: 'Measured repeat_orders: 52 orders against a stated target of 40 orders.', status: 'achieved' },
      ],
      connectedPlatforms: [],
    });
    expect(built.sections.measuredOutcomes).toHaveLength(1);
    expect(built.sections.measuredOutcomes[0].status).toBe('achieved');
    expect(built.unknowns.join(' ')).not.toMatch(/no campaign outcome has been graded/i);
    expect(JSON.stringify(built.sections)).not.toMatch(/caused|causal/i);
  });
});
