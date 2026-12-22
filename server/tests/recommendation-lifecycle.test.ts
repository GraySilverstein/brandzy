import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDb } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { recommendationService } from '../src/intelligence/recommendation.service.js';
import { learningLoopService } from '../src/intelligence/learning-loop.service.js';
import type { IntelligenceAnalysis } from '../src/intelligence/gemini-intelligence.service.js';
import crypto from 'node:crypto';

/**
 * Recommendation lifecycle (Phase 7): a recommendation is a proposal until a
 * merchant decides, an execution link, and a measured outcome — never an
 * authorization by itself. Covers proposed -> deferred/approved -> converted
 * (in progress) -> completed -> outcome measured, plus every guard that keeps
 * an evidence-free or foreign recommendation from executing.
 */
describe('Recommendation lifecycle: propose to measured outcome', () => {
  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    setupTestEnvironment();
  });

  beforeEach(() => {
    const db = getDb();
    for (const t of [
      'recommendation_outcomes', 'intelligence_recommendations', 'campaigns',
      'memberships', 'organizations', 'users',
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

  function analysis(): IntelligenceAnalysis {
    return {
      status: 'ok',
      provider: 'deterministic',
      model: 'test-model',
      mock: true,
      promptChars: 100,
      generatedAt: new Date().toISOString(),
      contextVersion: 1,
      evidenceUsed: [],
      draft: null,
      validation: {
        status: 'valid',
        findings: [],
        validatedDraft: {
          businessUnderstanding: 'A ghee store with verified repeat demand.',
          opportunities: [{ title: 'Repeat purchase sequence', evidenceRefIds: [] }],
          strategies: [
            {
              title: 'Day 42 replenishment email',
              objective: 'Recover lapsed buyers of the 1-litre ghee tin',
              rationale: 'Repeat buyers lapse around day 45 in measured orders.',
              targetSegment: 'One-time buyers from 60+ days ago',
              channels: ['email'],
              campaignConcept: { concept: 'Replenishment reminder', keyMessage: 'Running low?', format: 'email' },
              evidenceRefIds: [],
              assumptions: ['Email list is engaged'],
              risks: ['List fatigue'],
              measurement: { primaryMetric: 'repeat_orders', successCriteria: 'at least 40 repeat orders', windowDays: 30 },
            },
          ],
          missingInformation: [],
        },
        evidenceQuality: {
          grade: 'moderate', score: 0.62,
          methodology: { description: 'test', weights: {}, penaltyApplied: null, thresholds: { weak: '', moderate: '', strong: '', insufficient: '' } as any },
          inputs: { validEvidenceRefs: 0, distinctSources: [], freshestObservationAgeHours: null, dataCompletenessScore: 0.5, unresolvedConflicts: 0 },
          statement: 'test',
        },
        rejectedStrategyCount: 0,
        removedChannels: [],
      },
      explanation: '',
      missingInformation: [],
      availableChannels: ['email'],
      unavailableChannels: [],
    };
  }

  function propose(orgId: string, userId: string) {
    return recommendationService.record({
      organizationId: orgId, analysis: analysis(), objective: 'Recover lapsed buyers', actorUserId: userId,
    })!;
  }

  function campaign(orgId: string, userId: string): string {
    const id = `cmp_${crypto.randomUUID()}`;
    getDb().prepare(
      `INSERT INTO campaigns (id, organization_id, name, objective, target_audience, lifecycle_status, start_date, end_date, created_by)
       VALUES (?, ?, 'Replenishment', 'retain', 'lapsed', 'scheduled', '2026-10-01', '2026-11-30', ?)`
    ).run(id, orgId, userId);
    return id;
  }

  it('runs the full lifecycle: draft -> deferred -> approved -> converted -> completed -> outcome measured', () => {
    const { orgId, userId } = org('Lifecycle Store');
    const reco = propose(orgId, userId);
    expect(reco.status).toBe('draft');

    // Deferred first: the draft stays a draft, the deferral is on the record.
    recommendationService.defer({
      organizationId: orgId, id: reco.id, actorUserId: userId,
      reason: 'Waiting on the festive calendar.', revisitAt: '2026-10-01',
    });
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('deferred');

    // Approved later: deferral does not block approval.
    recommendationService.decide({ organizationId: orgId, id: reco.id, decision: 'approved', actorUserId: userId });
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('approved');

    // Converted to a campaign: outcome tracking opens as pending.
    const cid = campaign(orgId, userId);
    const { outcomeId } = recommendationService.linkCampaign({ organizationId: orgId, id: reco.id, campaignId: cid, actorUserId: userId });
    expect(outcomeId).toMatch(/^recoout_/);
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('in_progress');

    // Campaign completes: derived state follows the linked campaign.
    getDb().prepare(`UPDATE campaigns SET lifecycle_status = 'published' WHERE id = ?`).run(cid);
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('completed');

    // Measured outcome closes the loop.
    learningLoopService.recordOutcome({
      organizationId: orgId, recommendationId: reco.id, campaignId: cid, actorUserId: userId,
      measurement: { metric: 'repeat_orders', value: 52, unit: 'orders', target: 40, direction: 'increase', windowDays: 30 },
    });
    const closed = recommendationService.lifecycle(orgId, reco.id);
    expect(closed.derivedState).toBe('outcome_measured');
    expect(closed.outcome!.status).toBe('achieved');
  });

  it('refuses approval for evidence-rejected recommendations', () => {
    const { orgId, userId } = org('Guarded Store');
    const bad = analysis();
    bad.validation!.status = 'rejected';
    const reco = recommendationService.record({
      organizationId: orgId, analysis: bad, objective: 'Unsupported push', actorUserId: userId,
    })!;
    expect(() => recommendationService.decide({ organizationId: orgId, id: reco.id, decision: 'approved', actorUserId: userId }))
      .toThrow(/rejected by evidence validation/i);
    expect(() => recommendationService.linkCampaign({ organizationId: orgId, id: reco.id, campaignId: 'cmp_x', actorUserId: userId }))
      .toThrow(/approved/i);
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('draft');
  });

  it('rejects execution of foreign or missing recommendations (tenant boundary)', () => {
    const a = org('Tenant A Reco');
    const b = org('Tenant B Reco');
    const reco = propose(a.orgId, a.userId);
    expect(() => recommendationService.decide({ organizationId: b.orgId, id: reco.id, decision: 'approved', actorUserId: b.userId }))
      .toThrow(/not found/i);
    expect(() => recommendationService.lifecycle(b.orgId, reco.id)).toThrow(/not found/i);
    expect(recommendationService.list(b.orgId)).toHaveLength(0);
  });

  it('records inconclusive outcomes without grading when no measurement exists', () => {
    const { orgId, userId } = org('Ungraded Store');
    const reco = propose(orgId, userId);
    recommendationService.decide({ organizationId: orgId, id: reco.id, decision: 'approved', actorUserId: userId });
    const cid = campaign(orgId, userId);
    recommendationService.linkCampaign({ organizationId: orgId, id: reco.id, campaignId: cid, actorUserId: userId });
    const outcome = learningLoopService.recordOutcome({ organizationId: orgId, recommendationId: reco.id, actorUserId: userId });
    expect(outcome.status).toBe('inconclusive');
    // Pending-only outcomes do not flip the lifecycle to measured.
    expect(recommendationService.lifecycle(orgId, reco.id).derivedState).toBe('in_progress');
  });

  it('exposes only graded outcomes to the Brief: pending and inconclusive are never learnings', () => {
    const { orgId, userId } = org('Learning Store');
    const graded = propose(orgId, userId);
    const ungraded = propose(orgId, userId);
    learningLoopService.recordOutcome({
      organizationId: orgId, recommendationId: graded.id, actorUserId: userId,
      measurement: { metric: 'repeat_orders', value: 52, unit: 'orders', target: 40, direction: 'increase', windowDays: 30 },
    });
    learningLoopService.recordOutcome({ organizationId: orgId, recommendationId: ungraded.id, actorUserId: userId });
    const measured = learningLoopService.measuredOutcomes(orgId, 5);
    expect(measured).toHaveLength(1);
    expect(measured[0].recommendationId).toBe(graded.id);
    expect(measured[0].status).toBe('achieved');
    expect(measured[0].correlationNote).toMatch(/association/i);
  });

  it('stores nothing when the provider fails: no analysis, no recommendation', () => {
    const { orgId, userId } = org('Provider Outage Store');
    const failed = analysis();
    failed.status = 'provider_error';
    failed.validation = null;
    expect(recommendationService.record({
      organizationId: orgId, analysis: failed, objective: 'x', actorUserId: userId,
    })).toBeNull();
    expect(recommendationService.list(orgId)).toHaveLength(0);
  });
});
