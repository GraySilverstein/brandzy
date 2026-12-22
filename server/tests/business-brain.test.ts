import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';
import { getDatabase } from '../src/db/connection.js';
import { DiscoveryService } from '../src/discovery/assessment.service.js';

/**
 * Business Brain.
 *
 * What these tests hold, in one sentence each:
 *
 *  - The Brain answers from stored evidence and says what it does not know.
 *  - No number, percentage or target appears that no evidence supports.
 *  - One question per turn, never a repeat, never an irrelevant one.
 *  - An owner statement is stored as an owner statement and never upgraded.
 *  - A model hypothesis never overwrites an owner statement, and the
 *    disagreement stays visible.
 *  - Corrections supersede history instead of deleting it.
 *  - Tenants cannot see each other's business picture.
 *  - Governance citations are read, never produced, and an absent citation is
 *    never presented as compliance.
 */

let app: any;

interface Tenant {
  token: string;
  organizationId: string;
  userId: string;
}

function auth(t: Tenant) {
  return { Authorization: `Bearer ${t.token}`, 'X-Organization-Id': t.organizationId };
}

async function registerOrganization(label: string): Promise<Tenant> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Works`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token,
    organizationId: res.body.organization.id,
    userId: res.body.user.id,
  };
}

async function chat(t: Tenant, message: string, language?: string) {
  const res = await request(app).post('/api/brain/chat').set(auth(t)).send({ message, language });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

async function context(t: Tenant) {
  const res = await request(app).get('/api/brain/context').set(auth(t));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

describe('Business Brain', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  beforeEach(() => {
    // Conversational turns share the AI work limiter; each test starts from a
    // clean window so the suite exercises behaviour rather than throttling.
    resetRateLimiters();
  });

  describe('authentication and tenant boundary', () => {
    it('refuses every Brain route without a verified session', async () => {
      expect((await request(app).get('/api/brain/context')).status).toBe(401);
      expect((await request(app).post('/api/brain/chat').send({ message: 'hello' })).status).toBe(401);
      expect((await request(app).get('/api/brain/turns')).status).toBe(401);
      expect(
        (await request(app).post('/api/brain/facts').send({})).status
      ).toBe(401);
      expect((await request(app).get('/api/brain/known-facts')).status).toBe(401);
    });

    it('keeps the language catalogue public but preferences private', async () => {
      const catalogue = await request(app).get('/api/brain/languages');
      expect(catalogue.status).toBe(200);
      expect(catalogue.body.languages.some((l: any) => l.code === 'hi')).toBe(true);
      expect((await request(app).get('/api/brain/languages/preferences')).status).toBe(401);
    });

    it('never leaks one tenant business picture into another', async () => {
      const a = await registerOrganization('BrainAlpha');
      const b = await registerOrganization('BrainBeta');

      await chat(a, 'I want to increase revenue by 30%');
      await request(app)
        .post('/api/brain/chat')
        .set(auth(a))
        .send({ message: 'Last month we made 420000 rupees' });

      const ctxB = await context(b);
      expect(ctxB.facts.some((f: any) => f.key.includes('revenue_baseline'))).toBe(false);
      expect(ctxB.businessName).toContain('BrainBeta');

      const turnsB = await request(app).get('/api/brain/turns').set(auth(b));
      expect(turnsB.body.turns).toHaveLength(0);

      const factsA = getDatabase()
        .prepare(`SELECT COUNT(*) AS n FROM brain_facts WHERE organization_id = ?`)
        .get(a.organizationId) as { n: number };
      expect(factsA.n).toBeGreaterThan(0);
    });
  });

  describe('evidence discipline', () => {
    it('reports a new workspace as unknown rather than plausible', async () => {
      const tenant = await registerOrganization('BrainEmpty');
      const ctx = await context(tenant);

      expect(ctx.industry).toBeNull();
      expect(ctx.businessModel).toBeNull();
      expect(ctx.region).toBeNull();
      expect(ctx.assessments.latest).toBeNull();
      expect(ctx.objectives.total).toBe(0);

      // Only what the owner actually gave at signup is a fact.
      expect(ctx.facts.map((f: any) => f.key)).toEqual(['business_name']);

      expect(ctx.unknowns.join(' ')).toMatch(/Industry has not been stated/);
      expect(ctx.unknowns.join(' ')).toMatch(/No Business Discovery assessment/);
      expect(ctx.completeness.score).toBeLessThan(50);
    });

    it('does not invent a revenue baseline or a growth projection', async () => {
      const tenant = await registerOrganization('BrainGrowth');
      const answer = await chat(tenant, 'I want to increase revenue by 30%');

      expect(answer.intent).toBe('growth');
      expect(answer.confidence).toBe('unknown');
      expect(answer.answer).toMatch(/no revenue figure/i);
      // No percentage, currency amount or target may appear that evidence does
      // not support.
      expect(answer.answer).not.toMatch(/\d+(\.\d+)?\s*%/);
      expect(answer.answer).not.toMatch(/[₹$]\s?\d/);
      expect(answer.limitations.join(' ')).toMatch(/No revenue baseline/i);
      expect(answer.nextQuestion.id).toBe('revenue_baseline');
    });

    it('stores an owner statement as business_provided and never as measured', async () => {
      const tenant = await registerOrganization('BrainOwnerStatement');
      await chat(tenant, 'I want to grow revenue');
      await request(app).post('/api/brain/chat').set(auth(tenant)).send({ message: 'about 250000 a month' });

      const ctx = await context(tenant);
      const fact = ctx.facts.find((f: any) => f.key === 'brain:revenue_baseline');
      expect(fact).toBeTruthy();
      expect(fact.evidenceClass).toBe('business_provided');
      expect(fact.confidence).toBe('stated');
      expect(fact.provenance).toMatch(/owner statement/i);

      const second = await chat(tenant, 'what do you know about my revenue?');
      expect(second.answer).toMatch(/not an independently verified figure/i);
      expect(second.confidence).toBe('stated');
    });

    it('refuses to let a hypothesis replace an owner statement', async () => {
      const tenant = await registerOrganization('BrainConflict');
      const record = (evidenceClass: string, value: string) =>
        request(app).post('/api/brain/facts').set(auth(tenant)).send({
          domain: 'financial',
          key: 'revenue_baseline',
          value,
          evidenceClass,
          provenance: evidenceClass === 'ai_hypothesis' ? 'Model estimate' : 'Owner statement',
          confidence: 'stated',
        });

      expect((await record('business_provided', '₹1,80,000 per month')).status).toBe(201);
      expect((await record('ai_hypothesis', '₹2,50,000 per month is achievable')).status).toBe(201);

      const ctx = await context(tenant);
      const live = ctx.facts.filter((f: any) => f.key === 'brain:revenue_baseline');
      expect(live).toHaveLength(2);
      expect(live.map((f: any) => f.evidenceClass).sort()).toEqual(['ai_hypothesis', 'business_provided']);

      expect(ctx.conflicts.length).toBeGreaterThan(0);
      expect(ctx.conflicts[0].statements.map((s: any) => s.evidenceClass)).toContain('ai_hypothesis');
    });

    it('supersedes a corrected answer while preserving the earlier record', async () => {
      const tenant = await registerOrganization('BrainCorrection');
      const record = (value: string) =>
        request(app).post('/api/brain/facts').set(auth(tenant)).send({
          domain: 'financial',
          key: 'revenue_baseline',
          value,
          evidenceClass: 'business_provided',
          provenance: 'Owner statement',
          confidence: 'stated',
        });

      await record('₹1,50,000');
      await record('₹1,75,000');

      const ctx = await context(tenant);
      const live = ctx.facts.filter((f: any) => f.key === 'brain:revenue_baseline');
      expect(live).toHaveLength(1);
      expect(live[0].value).toBe('₹1,75,000');

      const rows = getDatabase()
        .prepare(
          `SELECT value, superseded_by FROM brain_facts
           WHERE organization_id = ? AND fact_key = 'revenue_baseline' ORDER BY created_at ASC`
        )
        .all(tenant.organizationId) as Array<{ value: string; superseded_by: string | null }>;
      expect(rows).toHaveLength(2);
      expect(rows[0].value).toBe('₹1,50,000');
      expect(rows[0].superseded_by).not.toBeNull();
      expect(rows[1].superseded_by).toBeNull();
    });

    it('rejects a fact without a valid evidence class', async () => {
      const tenant = await registerOrganization('BrainBadFact');
      const res = await request(app).post('/api/brain/facts').set(auth(tenant)).send({
        domain: 'financial',
        key: 'revenue_baseline',
        value: '100000',
        evidenceClass: 'certainly_true',
        provenance: 'guess',
      });
      expect(res.status).toBe(400);
    });

    it('retracts a fact by superseding it, not deleting it', async () => {
      const tenant = await registerOrganization('BrainRetract');
      await request(app).post('/api/brain/facts').set(auth(tenant)).send({
        domain: 'strategy',
        key: 'primary_challenge',
        value: 'Demand is seasonal',
        evidenceClass: 'business_provided',
        provenance: 'Owner statement',
      });

      const removed = await request(app)
        .delete('/api/brain/facts/primary_challenge')
        .set(auth(tenant));
      expect(removed.status).toBe(200);
      expect(removed.body.note).toMatch(/superseded, not deleted/i);

      const ctx = await context(tenant);
      expect(ctx.facts.some((f: any) => f.key === 'brain:primary_challenge')).toBe(false);

      const row = getDatabase()
        .prepare(
          `SELECT superseded_by FROM brain_facts
           WHERE organization_id = ? AND fact_key = 'primary_challenge'`
        )
        .get(tenant.organizationId) as { superseded_by: string | null };
      expect(row.superseded_by).toBeTruthy();

      const again = await request(app).delete('/api/brain/facts/primary_challenge').set(auth(tenant));
      expect(again.status).toBe(404);
    });
  });

  describe('conversation policy', () => {
    it('asks exactly one question and never repeats an answered one', async () => {
      const tenant = await registerOrganization('BrainQuestions');

      const first = await chat(tenant, 'I want to grow revenue next quarter');
      expect(first.nextQuestion).toBeTruthy();
      const asked: string[] = [first.nextQuestion.id];

      const second = await chat(tenant, '300000');
      expect(second.nextQuestion).toBeTruthy();
      expect(second.nextQuestion.id).not.toBe(first.nextQuestion.id);
      asked.push(second.nextQuestion.id);

      const third = await chat(tenant, 'INR per month');
      if (third.nextQuestion) {
        expect(asked).not.toContain(third.nextQuestion.id);
      }

      // Every question must say why it is being asked — no idle curiosity.
      for (const answer of [first, second, third]) {
        if (answer.nextQuestion) expect(answer.nextQuestion.why.length).toBeGreaterThan(10);
      }
      // The first question is about the thing the owner actually raised.
      expect(asked[0]).toBe('revenue_baseline');
      expect(asked[1]).toBe('revenue_unit');
    });

    it('does not ask for what a Discovery assessment already answered', async () => {
      const tenant = await registerOrganization('BrainAnswered');

      const created = await request(app)
        .post('/api/discovery/assessments')
        .set(auth(tenant))
        .send({
          type: 'business',
          answers: {
            name: 'BrainAnswered Works',
            industry: 'Specialty food retail',
            location: 'Pune, Maharashtra, India',
            model: 'D2C retail with a single storefront',
            products: 'Single-origin coffee and brewing equipment',
            customers: 'Home brewers aged 25-40 within 5km',
            stage: 'growing',
            marketingChannels: ['instagram'],
            challenges: 'Footfall is seasonal',
            performance: 'Roughly 900 orders a year',
            teamSize: '4',
            horizon: '12 months',
          },
          goals: ['revenue_growth'],
          consent: true,
        });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.assessment.organizationId).toBe(tenant.organizationId);

      const ctx = await context(tenant);
      expect(ctx.industry).toBe('Specialty food retail');
      expect(ctx.region).toContain('Pune');
      expect(ctx.businessModel).toContain('D2C');

      const answer = await chat(tenant, 'I want to increase revenue');
      // Industry, region and model are known, so none of them may be asked again.
      const askedId = answer.nextQuestion?.id ?? null;
      expect(['business_description', 'operating_region']).not.toContain(askedId);
      expect(answer.answer).not.toMatch(/what does your business sell/i);
    });

    it('treats a follow-up question as a new turn, not as an answer', async () => {
      const tenant = await registerOrganization('BrainFollowUp');
      await chat(tenant, 'I want to grow revenue');
      const before = (await context(tenant)).facts.map((f: any) => f.key);

      await chat(tenant, 'why do you need that?');

      const after = (await context(tenant)).facts.map((f: any) => f.key);
      expect(after).toEqual(before);
    });
  });

  describe('objective integration', () => {
    it('reads objectives and their progress without inventing a baseline', async () => {
      const tenant = await registerOrganization('BrainObjectives');

      DiscoveryService.createObjective(tenant.organizationId, tenant.userId, {
        title: 'Reach 200 monthly orders',
        metric: 'monthly_orders',
        baselineValue: '120',
        targetValue: '200',
        unit: 'orders',
        pillars: ['performance_intelligence'],
        deadline: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      });

      const ctx = await context(tenant);
      expect(ctx.objectives.total).toBe(1);
      const item = ctx.objectives.items[0];
      expect(item.baselineValue).toBe('120');
      expect(item.targetValue).toBe('200');
      expect(item.lastReading).toBeNull();

      const answer = await chat(tenant, 'how are my objectives doing?');
      expect(answer.intent).toBe('objectives');
      expect(answer.answer).toMatch(/active objective/i);
      // A baseline exists, so the Brain must not suggest setting one.
      expect(answer.suggestedActions.some((a: any) => a.kind === 'create_objective')).toBe(false);
    });

    it('suggests — but never creates — an objective when the baseline is missing', async () => {
      const tenant = await registerOrganization('BrainNoBaseline');

      const db = getDatabase();
      db.prepare(
        `INSERT INTO discovery_objectives
           (id, organization_id, title, metric, target_value, unit, pillars_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `do_${Date.now()}`,
        tenant.organizationId,
        'Grow repeat customers',
        'repeat_rate',
        '35',
        '%',
        JSON.stringify(['marketing_intelligence'])
      );

      const before = (await context(tenant)).objectives.items.length;
      const answer = await chat(tenant, 'I want more repeat customers');

      const action = answer.suggestedActions.find((a: any) => a.kind === 'create_objective');
      expect(action).toBeTruthy();
      expect(action.requiresConfirmation).toBe(true);
      expect(action.description).toMatch(/no recorded starting value/i);

      // Opening the window changed nothing: no objective was created.
      expect((await context(tenant)).objectives.items.length).toBe(before);
    });
  });

  describe('governance evidence', () => {
    it('reports an absent citation as unavailable, never as compliance', async () => {
      const tenant = await registerOrganization('BrainGovernance');
      const ctx = await context(tenant);

      expect(ctx.governance.citations).toEqual([]);
      expect(ctx.governance.verifiedSources).toBe(0);
      expect(ctx.governance.note).toMatch(/no authoritative legal evidence/i);

      const answer = await chat(tenant, 'Am I GST compliant?');
      expect(answer.intent).toBe('governance');
      expect(answer.answer).toMatch(/will not declare your business compliant/i);
      expect(answer.limitations.join(' ')).toMatch(/not assessed by AI/i);
      expect(answer.suggestedActions.some((a: any) => a.kind === 'view_governance')).toBe(true);

      // No legal obligation may be asserted out of nothing.
      expect(answer.answer).not.toMatch(/you are compliant|you are required by law to/i);
    });
  });

  describe('language preferences', () => {
    it('requires the conversation language to be one of the selected languages', async () => {
      const tenant = await registerOrganization('BrainLanguages');

      const bad = await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'hi'],
        conversationLanguage: 'ta',
        reportLanguage: 'en',
        mixedLanguageInput: true,
      });
      expect(bad.status).toBe(400);

      const unsupported = await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'xx'],
        conversationLanguage: 'en',
        reportLanguage: 'en',
      });
      expect(unsupported.status).toBe(400);

      const ok = await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'hi', 'te'],
        conversationLanguage: 'hi',
        voiceLanguage: 'te',
        reportLanguage: 'en',
        mixedLanguageInput: true,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.languages).toEqual(['en', 'hi', 'te']);
      expect(ok.body.conversationLanguage).toBe('hi');
      expect(ok.body.voiceLanguage).toBe('te');
    });

    it('rejects the server-owned updatedAt a naive client echoes back', async () => {
      // Regression: the language window used to PUT the whole GET payload back,
      // including `updatedAt`. The schema is strict, so every save failed with a
      // 400 the owner could not act on.
      const tenant = await registerOrganization('BrainLanguageEcho');

      const original = await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'hi'],
        conversationLanguage: 'en',
        reportLanguage: 'en',
        mixedLanguageInput: true,
      });
      expect(original.status).toBe(200);

      const fetched = await request(app).get('/api/brain/languages/preferences').set(auth(tenant));
      expect(fetched.status).toBe(200);
      expect(fetched.body.updatedAt).toBeTruthy();

      const echoed = await request(app)
        .put('/api/brain/languages/preferences')
        .set(auth(tenant))
        .send({ ...fetched.body, conversationLanguage: 'hi' });
      expect(echoed.status).toBe(400);
      // Zod reports a strict-object violation without a field path, so the
      // rejected key is named in the issue message instead.
      const described = echoed.body.error.details.map((d: any) => `${d.path} ${d.message}`).join(' ');
      expect(described).toContain('updatedAt');

      // The corrected payload is exactly what the window now sends.
      const corrected = await request(app)
        .put('/api/brain/languages/preferences')
        .set(auth(tenant))
        .send({
          languages: fetched.body.languages,
          conversationLanguage: 'hi',
          voiceLanguage: fetched.body.voiceLanguage,
          reportLanguage: fetched.body.reportLanguage,
          mixedLanguageInput: fetched.body.mixedLanguageInput,
        });
      expect(corrected.status).toBe(200);
      expect(corrected.body.conversationLanguage).toBe('hi');

      // The save survives a reload, which is what the window does on reopen.
      const reloaded = await request(app).get('/api/brain/languages/preferences').set(auth(tenant));
      expect(reloaded.body.languages).toEqual(['en', 'hi']);
      expect(reloaded.body.conversationLanguage).toBe('hi');
    });

    it('does not discard preferences the owner did not change', async () => {
      const tenant = await registerOrganization('BrainLanguagePartial');

      await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'hi', 'te'],
        conversationLanguage: 'en',
        voiceLanguage: 'te',
        reportLanguage: 'hi',
        mixedLanguageInput: true,
      });

      // Only the report language changes; the rest of the record must persist.
      const saved = await request(app).put('/api/brain/languages/preferences').set(auth(tenant)).send({
        languages: ['en', 'hi', 'te'],
        conversationLanguage: 'en',
        voiceLanguage: 'te',
        reportLanguage: 'te',
        mixedLanguageInput: true,
      });
      expect(saved.status).toBe(200);
      expect(saved.body.reportLanguage).toBe('te');
      expect(saved.body.voiceLanguage).toBe('te');
      expect(saved.body.languages).toEqual(['en', 'hi', 'te']);
      expect(saved.body.mixedLanguageInput).toBe(true);
    });

    it('keeps each user\'s language preferences separate', async () => {
      const first = await registerOrganization('BrainLanguageOwnerA');
      const second = await registerOrganization('BrainLanguageOwnerB');

      await request(app).put('/api/brain/languages/preferences').set(auth(first)).send({
        languages: ['en', 'ta'],
        conversationLanguage: 'ta',
        reportLanguage: 'ta',
        mixedLanguageInput: false,
      });

      const other = await request(app).get('/api/brain/languages/preferences').set(auth(second));
      expect(other.status).toBe(200);
      expect(other.body.languages).toEqual(['en']);
      expect(other.body.updatedAt).toBeNull();
    });

    it('keeps business context across a language switch and admits untested translation', async () => {
      const tenant = await registerOrganization('BrainLanguageSwitch');
      await chat(tenant, 'I want to grow revenue');
      await request(app).post('/api/brain/chat').set(auth(tenant)).send({ message: '180000' });

      const before = await context(tenant);
      const revenue = before.facts.find((f: any) => f.key === 'brain:revenue_baseline');
      expect(revenue).toBeTruthy();

      const answer = await chat(tenant, 'What is my revenue picture?', 'hi');
      expect(answer.language).toBe('hi');
      // No verified Hindi output exists in this build, so the answer stays
      // English and says so instead of showing untested machine translation.
      expect(answer.provider.languageMode).toBe('english_with_note');
      expect(answer.limitations.join(' ')).toMatch(/English/i);

      const after = await context(tenant);
      expect(after.facts.find((f: any) => f.key === 'brain:revenue_baseline')).toBeTruthy();
    });
  });

  describe('AI authority', () => {
    it('does not claim AI was used when the provider is deterministic', async () => {
      const tenant = await registerOrganization('BrainProvider');
      const answer = await chat(tenant, 'How is my business doing?');

      // Tests run without provider keys, so the deterministic path is in force.
      expect(answer.provider.aiUsed).toBe(false);
      expect(answer.provider.name).toBe('deterministic');
      expect(answer.answer.length).toBeGreaterThan(40);
    });

    it('returns suggested actions that all require explicit confirmation', async () => {
      const tenant = await registerOrganization('BrainConfirm');
      const answer = await chat(tenant, 'Am I compliant with GST rules?');
      expect(answer.suggestedActions.length).toBeGreaterThan(0);
      for (const action of answer.suggestedActions) {
        expect(action.requiresConfirmation).toBe(true);
        expect(action.evidenceClass).toBeTruthy();
      }
    });

    it('records the turn so the conversation can be resumed', async () => {
      const tenant = await registerOrganization('BrainTurns');
      await chat(tenant, 'I want to improve margins');

      const res = await request(app).get('/api/brain/turns?limit=5').set(auth(tenant));
      expect(res.status).toBe(200);
      expect(res.body.turns.length).toBe(1);
      expect(res.body.turns[0].intent).toBe('profitability');
      expect(res.body.turns[0].question).toBe('I want to improve margins');
    });
  });
});
