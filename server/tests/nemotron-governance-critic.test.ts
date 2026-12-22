import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { OpenAICompatibleAIAdapter, AIProviderError } from '../src/adapters/ai/openai-compatible.adapter.js';
import { assertFetchableOfficialUrl, DocumentFetchError } from '../src/governance/documents.service.js';
import { CriticToolGateway } from '../src/governance/critic/tool-gateway.js';
import { parseCriticResponse } from '../src/governance/critic/contract.js';
import { reconcile, type ReconciliationItem } from '../src/governance/critic/reconciliation.js';
import {
  TOOL_NAMES,
  TOOL_PERMISSIONS,
  type CriticToolContext,
  type CriticToolState,
} from '../src/governance/critic/tools.js';
import { criticModelId, criticMaxToolIterations, nemotronConfigWarnings } from '../src/governance/critic/nemotron.js';
import { governanceAssessmentService } from '../src/governance/assessment.service.js';
import { governanceCriticService } from '../src/governance/critic/critic.service.js';
import { CreditService } from '../src/services/credit.service.js';
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { PlatformMfaService } from '../src/platform/mfa.service.js';

function testSessionId(userId: string): string | null {
  try {
    const row = (getDatabase().prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId) as any);
    return row?.id ?? null;
  } catch { return null; }
}
import type { AssessmentFinding } from '../src/governance/types.js';

/**
 * Governance critic (Nemotron via OpenRouter).
 *
 * What these tests hold: the tool surface cannot do more than the permission
 * matrix allows, references are validated rather than trusted, tenants cannot
 * reach each other, the provider contract is enforced, and the reconciliation
 * table in the specification holds row by row — including that a deterministic
 * failure can never become a pass and an unsupported claim can never lower one.
 */

let app: any;

function auth(token: string, organizationId: string) {
  return { Authorization: `Bearer ${token}`, 'X-Organization-Id': organizationId };
}

async function registerOrganization(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Goods`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

interface MockedProvider {
  calls: any[];
  restore: () => void;
}

/** Replace global fetch with a scripted OpenRouter endpoint. */
function mockProvider(handler: (body: any, callIndex: number) => any): MockedProvider {
  const original = globalThis.fetch;
  const calls: any[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ url: String(url), body, headers: init?.headers });
    const payload = handler(body, calls.length - 1);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as any;
  return { calls, restore: () => (globalThis.fetch = original) };
}

function chatCompletion(message: Record<string, unknown>) {
  return {
    id: 'cmpl-test',
    model: config.NEMOTRON_MODEL,
    choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
  };
}

function toolCall(name: string, args: Record<string, unknown>, id = `call_${name}`) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

describe('Governance critic — provider integration', () => {
  it('declares tool schemas to OpenRouter and feeds results back to the model', async () => {
    const provider = mockProvider((_body, index) =>
      index === 0
        ? chatCompletion({
            content: null,
            tool_calls: [toolCall('inspect_rule_assessment', { assessment_id: 'gas_1' })],
          })
        : chatCompletion({ content: '{"done":true}' })
    );
    try {
      const adapter = new OpenAICompatibleAIAdapter(
        'test-key',
        'https://openrouter.ai/api/v1',
        config.NEMOTRON_MODEL,
        5000,
        0,
        { 'X-Title': 'Brandzy Governance Critic' }
      );
      const executed: any[] = [];
      const result = await adapter.generateWithTools(
        'review this',
        [{ name: 'inspect_rule_assessment', description: 'read', parameters: { type: 'object' } }],
        {
          systemPrompt: 'system',
          maxRounds: 3,
          execute: async (call) => {
            executed.push(call);
            return { ok: true };
          },
        }
      );

      expect(executed).toEqual([{ name: 'inspect_rule_assessment', args: { assessment_id: 'gas_1' } }]);
      expect(result.text).toBe('{"done":true}');
      expect(provider.calls).toHaveLength(2);

      const first = provider.calls[0];
      expect(first.url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(first.headers.Authorization).toBe('Bearer test-key');
      expect(first.headers['X-Title']).toBe('Brandzy Governance Critic');
      expect(first.body.model).toBe(config.NEMOTRON_MODEL);
      expect(first.body.tools[0].function.name).toBe('inspect_rule_assessment');
      expect(first.body.tool_choice).toBe('auto');

      // The second round carries the assistant tool_calls and the tool result.
      const second = provider.calls[1].body.messages;
      expect(second.some((m: any) => m.role === 'tool' && m.content.includes('"ok":true'))).toBe(true);
    } finally {
      provider.restore();
    }
  });

  it('never repairs unparseable tool arguments into something plausible', async () => {
    const provider = mockProvider(() =>
      chatCompletion({
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'submit_criticism', arguments: '{not json' } }],
      })
    );
    try {
      const adapter = new OpenAICompatibleAIAdapter('k', 'https://openrouter.ai/api/v1', 'm', 5000, 0);
      const seen: any[] = [];
      await adapter.generateWithTools('x', [{ name: 'submit_criticism', description: 'd', parameters: {} }], {
        maxRounds: 1,
        execute: async (call) => {
          seen.push(call);
          return { rejected: true };
        },
      });
      expect(seen[0]).toEqual({ name: 'submit_criticism', args: {} });
    } finally {
      provider.restore();
    }
  });

  it('normalises provider failures instead of degrading to mock output', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'bad key' }), { status: 401 })) as any;
    try {
      const adapter = new OpenAICompatibleAIAdapter('k', 'https://openrouter.ai/api/v1', 'm', 5000, 2);
      await expect(adapter.generateText('hello')).rejects.toBeInstanceOf(AIProviderError);
      await expect(adapter.generateText('hello')).rejects.toThrow(/authentication failed/i);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('Governance critic — response contract', () => {
  const valid = {
    assessment_id: 'gas_1',
    critic_status: 'completed',
    overall_recommendation: 'review_recommended',
    critic_findings: [],
    review_summary: 'Reviewed.',
    limitations: [],
    tool_execution_summary: { tools_called: ['inspect_rule_assessment'], iterations_used: 1, failed_tool_calls: 0 },
  };

  it('accepts a valid contract, with or without a code fence', () => {
    expect(parseCriticResponse(JSON.stringify(valid), 'gas_1').ok).toBe(true);
    expect(parseCriticResponse('```json\n' + JSON.stringify(valid) + '\n```', 'gas_1').ok).toBe(true);
  });

  it('rejects a mismatched assessment id, bad enums, bad confidence and malformed json', () => {
    expect(parseCriticResponse(JSON.stringify(valid), 'gas_other')).toEqual({ ok: false, reason: 'assessment_mismatch' });
    expect(
      parseCriticResponse(JSON.stringify({ ...valid, overall_recommendation: 'compliant' }), 'gas_1')
    ).toMatchObject({ ok: false, reason: 'contract_violation' });
    expect(
      parseCriticResponse(
        JSON.stringify({
          ...valid,
          critic_findings: [
            {
              category: 'other',
              severity: 'low',
              explanation: 'x',
              confidence: 4,
              recommended_action: 'y',
            },
          ],
        }),
        'gas_1'
      )
    ).toMatchObject({ ok: false, reason: 'contract_violation' });
    expect(parseCriticResponse('not json at all', 'gas_1')).toMatchObject({ ok: false, reason: 'no_json_object' });
    expect(parseCriticResponse('', 'gas_1')).toMatchObject({ ok: false, reason: 'empty_response' });
  });
});

describe('Governance critic — reconciliation table', () => {
  const item = (overrides: Partial<ReconciliationItem> = {}): ReconciliationItem => ({
    id: `gci_${Math.random().toString(36).slice(2, 8)}`,
    category: 'missed_provision',
    severity: 'medium',
    referenceValid: true,
    validProvisionIds: ['gpr_real'],
    validEvidenceIds: [],
    requiresHumanReview: false,
    ...overrides,
  });

  it('preserves a deterministic failure and escalates substantive disagreement', () => {
    const agreed = reconcile({
      originalStatus: 'high_risk',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'other', severity: 'low' })],
    });
    expect(agreed.reconciledStatus).toBe('high_risk');
    expect(agreed.decision).toBe('corroborated');

    const escalated = reconcile({
      originalStatus: 'high_risk',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'missed_provision', severity: 'high' })],
    });
    expect(escalated.reconciledStatus).toBe('high_risk');
    expect(escalated.decision).toBe('escalated');
    expect(escalated.humanReviewRequired).toBe(true);
  });

  it('cannot turn a failure into a pass even when the critic advises no concern', () => {
    const result = reconcile({
      originalStatus: 'high_risk',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [],
    });
    expect(result.reconciledStatus).toBe('high_risk');
    expect(result.decision).toBe('no_valid_criticism');
  });

  it('downgrades a pass only on referenced criticism', () => {
    const downgraded = reconcile({
      originalStatus: 'compliant',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'evidence_gap', severity: 'medium' })],
    });
    expect(downgraded.reconciledStatus).toBe('needs_review');
    expect(downgraded.decision).toBe('downgraded_to_needs_review');

    const unsupported = reconcile({
      originalStatus: 'compliant',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'missed_provision', validProvisionIds: [], referenceValid: false })],
    });
    expect(unsupported.reconciledStatus).toBe('compliant');
    expect(unsupported.decision).toBe('no_valid_criticism');
    expect(unsupported.rejectedItemIds).toHaveLength(1);
  });

  it('keeps an unverified provision from supporting any change', () => {
    const result = reconcile({
      originalStatus: 'compliant',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'missed_provision', referenceValid: false, validProvisionIds: [] })],
    });
    expect(result.reconciledStatus).toBe('compliant');
  });

  it('never lets AI decide applicability or assess an unassessed check', () => {
    expect(
      reconcile({
        originalStatus: 'not_applicable',
        evidenceQuality: 'declared',
        applicability: 'does_not_apply',
        items: [item({ category: 'applicability', severity: 'high' })],
      })
    ).toMatchObject({ reconciledStatus: 'not_applicable', decision: 'preserved_authority_boundary' });

    expect(
      reconcile({
        originalStatus: 'not_assessed',
        evidenceQuality: 'insufficient',
        applicability: 'unknown',
        items: [item({ category: 'other', severity: 'low' })],
      })
    ).toMatchObject({ reconciledStatus: 'not_assessed', decision: 'preserved_authority_boundary' });
  });

  it('keeps Needs Review open and adds detail rather than closing it', () => {
    const result = reconcile({
      originalStatus: 'needs_review',
      evidenceQuality: 'insufficient',
      applicability: 'applies',
      items: [item({ category: 'evidence_gap', severity: 'low' })],
    });
    expect(result.reconciledStatus).toBe('needs_review');
    expect(result.decision).toBe('needs_review_detail_added');
  });

  it('escalates contradictory evidence and critical severity to a human', () => {
    const contradiction = reconcile({
      originalStatus: 'compliant',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ category: 'contradictory_evidence', severity: 'medium', validProvisionIds: [] })],
    });
    expect(contradiction.humanReviewRequired).toBe(true);
    expect(contradiction.escalationReasons).toContain('contradictory_evidence_reported_by_critic');

    const critical = reconcile({
      originalStatus: 'high_risk',
      evidenceQuality: 'declared',
      applicability: 'applies',
      items: [item({ severity: 'critical' })],
    });
    expect(critical.humanReviewRequired).toBe(true);
  });
});

describe('Governance critic — documents and SSRF guard', () => {
  it('refuses non-https, private and non-official URLs', () => {
    for (const url of [
      'http://indiacode.nic.in/x',
      'https://127.0.0.1/x',
      'https://localhost/x',
      'https://169.254.169.254/latest/meta-data',
      'https://evil.example.com/act',
      'not a url',
    ]) {
      expect(() => assertFetchableOfficialUrl(url), url).toThrow(DocumentFetchError);
    }
    expect(assertFetchableOfficialUrl('https://www.indiacode.nic.in/handle/1234').hostname).toBe(
      'www.indiacode.nic.in'
    );
  });
});

describe('Governance critic — tools, gateway and workflow', () => {
  let orgA: { token: string; organizationId: string; userId: string };
  let orgB: { token: string; organizationId: string; userId: string };
  let provisionId: string;
  let compliantAssessment: AssessmentFinding;

  const state = (): CriticToolState => ({
    iterations: 0,
    itemsSubmitted: 0,
    truncated: false,
    limitations: [],
    rejectedToolCalls: 0,
  });

  function makeCtx(assessment: AssessmentFinding, runId = 'gcr_tooling', org = orgA.organizationId): CriticToolContext {
    return {
      organizationId: org,
      userId: orgA.userId,
      runId,
      assessment,
      state: state(),
      now: () => Date.now(),
    };
  }

  function insertRun(assessmentId: string, orgId: string, status = 'completed'): string {
    const id = `gcr_${Math.random().toString(36).slice(2, 10)}`;
    getDatabase()
      .prepare(
        `INSERT INTO governance_critic_runs (id, organization_id, assessment_id, status, provider, model, started_at)
         VALUES (?, ?, ?, ?, 'test', 'test-model', ?)`
      )
      .run(id, orgId, assessmentId, status, new Date().toISOString());
    return id;
  }

  // The dedicated Nemotron section is opt-in: the workflow tests establish
  // their own preconditions (flag on, hermetic key) instead of inheriting
  // ambient shell credentials, and restore both afterwards.
  let previousFlag: unknown;
  let previousTestKey: unknown;

  beforeAll(async () => {
    previousFlag = config.NEMOTRON_ENABLED;
    previousTestKey = config.OPENROUTER_API_KEY;
    (config as any).NEMOTRON_ENABLED = true;
    (config as any).OPENROUTER_API_KEY = 'test-openrouter-key';
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await registerOrganization('Critic Alpha');
    orgB = await registerOrganization('Critic Beta');
    // A real critic run spends one ai_call credit, exactly like any metered
    // provider call. Grant a balance so the workflow is exercised end to end.
    CreditService.grant(orgA.organizationId, 'ai_call', 50, 'test-critic-grant');
    // Evidence verification is a platform operation; the tenant owner is an
    // operator only because an explicit grant says so, never because of the
    // tenant role they happen to hold.
    PlatformAdminService.grant({
      userId: orgA.userId,
      permissions: ['governance.sources.read', 'governance.sources.manage', 'governance.sources.verify'],
      grantedBy: 'cli',
      reason: 'critic test fixture',
    });
    PlatformMfaService.enroll(orgA.userId);
    PlatformMfaService.recordChallenge(orgA.userId, 'critic_test_setup', testSessionId(orgA.userId));

    // A verified source is required before any provision can exist. The
    // fixture uses a dedicated test source — never a seed catalogue entry —
    // because sources and provisions are global: verifying a seed source here
    // would leak into other test files sharing this database.
    getDatabase()
      .prepare(
        `INSERT OR IGNORE INTO governance_sources
           (id, jurisdiction, title, issuing_authority, kind, verification_status, notes)
         VALUES
           ('in-test-critic-cpa', 'IN', 'Consumer Protection Act, 2019 (critic test fixture)',
            'Parliament of India', 'legislation', 'pending_retrieval',
            'Test fixture owned by the Nemotron critic suite. Not legislation.')`
      )
      .run();
    const verified = await request(app)
      .post('/api/platform/governance/sources/in-test-critic-cpa/verify')
      .set(auth(orgA.token, orgA.organizationId))
      .send({
        officialSourceUrl: 'https://www.indiacode.nic.in/handle/123456789/2019',
        versionLabel: '2019',
        effectiveDate: '2020-07-20',
        retrievalDate: '2026-10-30T00:00:00.000Z',
        verificationRationale:
          'Operator reviewed the Act page on India Code and confirmed the retrieved section text.',
      });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);

    const provision = await request(app)
      .post('/api/platform/governance/sources/in-test-critic-cpa/provisions')
      .set(auth(orgA.token, orgA.organizationId))
      .send({
        sectionRef: 'Section 2(28)',
        excerpt: 'misleading advertisement includes falsely describing a product or service',
        isDirectQuotation: true,
        pageRef: 'p. 5',
      });
    expect(provision.status, JSON.stringify(provision.body)).toBe(201);
    provisionId = provision.body.provision.id;

    const provisionVerified = await request(app)
      .post(`/api/platform/governance/provisions/${provisionId}/verify`)
      .set(auth(orgA.token, orgA.organizationId))
      .send({
        verificationRationale:
          'Operator matched the verbatim excerpt and page reference to the retrieved document.',
      });
    expect(provisionVerified.status, JSON.stringify(provisionVerified.body)).toBe(200);
    // Link the fixture source to the check being assessed so the suite
    // exercises the covered path (the seed link table is left untouched).
    getDatabase()
      .prepare(
        'INSERT OR IGNORE INTO governance_check_sources (check_key, source_id) VALUES (?, ?)'
      )
      .run('advertising-claims', 'in-test-critic-cpa');

    const assessment = await request(app)
      .post('/api/governance/assessments')
      .set(auth(orgA.token, orgA.organizationId))
      .send({
        checkKey: 'advertising-claims',
        examinedText: 'Our soap is gentle and suitable for daily use.',
        declaration: { operatesInIndia: true, channels: ['campaign'] },
      });
    expect(assessment.status, JSON.stringify(assessment.body)).toBe(201);
    expect(assessment.body.status).toBe('compliant');
    compliantAssessment = assessment.body;
  });

  afterAll(() => {
    (config as any).NEMOTRON_ENABLED = previousFlag;
    (config as any).OPENROUTER_API_KEY = previousTestKey;
    // Remove the global fixture rows this suite added so later suites see a
    // pristine seed catalogue. Tenant-scoped rows (assessments, documents,
    // critic runs) belong to throwaway orgs and cannot leak across tenants.
    try {
      getDatabase()
        .prepare('DELETE FROM governance_check_sources WHERE check_key = ? AND source_id = ?')
        .run('advertising-claims', 'in-test-critic-cpa');
      getDatabase().prepare('DELETE FROM governance_provisions WHERE source_id = ?').run('in-test-critic-cpa');
      getDatabase().prepare('DELETE FROM governance_sources WHERE id = ?').run('in-test-critic-cpa');
    } finally {
      cleanupTestDatabase();
    }
  });

  afterEach(() => {
    governanceCriticService.resetDailyRuns();
  });

  it('exposes exactly eight tools and no tool that can modify a verdict', () => {
    expect(TOOL_NAMES).toHaveLength(8);
    for (const name of TOOL_NAMES) {
      const permission = TOOL_PERMISSIONS[name];
      expect(permission.modifiesAuthoritativeAssessment).toBe(false);
      expect(permission.readsData).toBe(true);
    }
    const writers = TOOL_NAMES.filter((name) => TOOL_PERMISSIONS[name].creates === 'criticism_record');
    expect(writers).toEqual(['submit_criticism']);
  });

  it('rejects unknown tools, bad arguments and repeated identical calls', async () => {
    const gateway = new CriticToolGateway(makeCtx(compliantAssessment));

    await expect(gateway.execute('approve_assessment', { assessment_id: compliantAssessment.id })).resolves.toMatchObject({
      error: { code: 'unknown_tool' },
    });
    await expect(gateway.execute('inspect_rule_assessment', {})).resolves.toMatchObject({
      error: { code: 'invalid_arguments' },
    });

    const first = await gateway.execute('inspect_rule_assessment', { assessment_id: compliantAssessment.id });
    expect((first as any).deterministic_result_locked).toBe(true);
    const second = await gateway.execute('inspect_rule_assessment', { assessment_id: compliantAssessment.id });
    expect(second).toEqual(first);

    const stats = gateway.getStats();
    expect(stats.deduplicatedToolCalls).toBe(1);
    expect(stats.perToolCounts.inspect_rule_assessment).toBe(1);
    // Rejected calls do not consume iterations; the deduplicated call does.
    expect(stats.iterationsUsed).toBe(2);
  });

  it('stops executing once the iteration limit is reached', async () => {
    // The dedicated variable is canonical; the legacy one is only a fallback.
    const previousLegacy = config.CRITIC_MAX_TOOL_ITERATIONS;
    const previousDedicated = config.NEMOTRON_MAX_TOOL_ITERATIONS;
    (config as any).CRITIC_MAX_TOOL_ITERATIONS = 1;
    (config as any).NEMOTRON_MAX_TOOL_ITERATIONS = 1;
    try {
      const gateway = new CriticToolGateway(makeCtx(compliantAssessment));
      await gateway.execute('inspect_rule_assessment', { assessment_id: compliantAssessment.id });
      await expect(gateway.execute('check_source_status', { source_id: 'in-test-critic-cpa' })).resolves.toMatchObject({
        error: { code: 'iteration_limit' },
      });
    } finally {
      (config as any).CRITIC_MAX_TOOL_ITERATIONS = previousLegacy;
      (config as any).NEMOTRON_MAX_TOOL_ITERATIONS = previousDedicated;
    }
    // Fallback: with the dedicated variable unset, the legacy cap applies.
    (config as any).NEMOTRON_MAX_TOOL_ITERATIONS = undefined;
    (config as any).CRITIC_MAX_TOOL_ITERATIONS = 3;
    try {
      expect(criticMaxToolIterations()).toBe(3);
    } finally {
      (config as any).CRITIC_MAX_TOOL_ITERATIONS = previousLegacy;
      (config as any).NEMOTRON_MAX_TOOL_ITERATIONS = previousDedicated;
    }
  });

  it('refuses another tenant’s assessment identifiers', async () => {
    const foreign = await request(app)
      .post('/api/governance/assessments')
      .set(auth(orgB.token, orgB.organizationId))
      .send({ checkKey: 'advertising-claims', examinedText: 'plain text', declaration: { operatesInIndia: true } });

    const gateway = new CriticToolGateway(makeCtx(compliantAssessment));
    await expect(
      gateway.execute('inspect_rule_assessment', { assessment_id: foreign.body.id })
    ).resolves.toMatchObject({ error: { code: 'unknown_assessment' } });
    await expect(
      gateway.execute('retrieve_business_evidence', { assessment_id: foreign.body.id })
    ).resolves.toMatchObject({ error: { code: 'unknown_assessment' } });
    await expect(
      gateway.execute('submit_criticism', {
        assessment_id: foreign.body.id,
        criticism: [],
        overall_review_recommendation: 'no_additional_concern',
      })
    ).resolves.toMatchObject({ error: { code: 'unknown_assessment' } });

    // And Org B cannot create a run against Org A's assessment over HTTP.
    const denied = await request(app)
      .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
      .set(auth(orgB.token, orgB.organizationId))
      .send({});
    expect(denied.status).toBe(404);
  });

  it('stores criticism append-only and rejects fabricated references', async () => {
    const runId = insertRun(compliantAssessment.id, orgA.organizationId);
    const ctx = makeCtx(compliantAssessment, runId);
    const gateway = new CriticToolGateway(ctx);

    const result: any = await gateway.execute('submit_criticism', {
      assessment_id: compliantAssessment.id,
      overall_review_recommendation: 'review_recommended',
      criticism: [
        {
          finding_id: compliantAssessment.id,
          category: 'missed_provision',
          severity: 'medium',
          explanation: 'A provision may have been overlooked.',
          provision_ids: [provisionId],
          evidence_ids: [`assessment_input:${compliantAssessment.id}`],
          confidence: 0.6,
          recommended_action: 'Check the provision against the copy.',
          requires_human_review: false,
        },
        {
          finding_id: compliantAssessment.id,
          category: 'missed_provision',
          severity: 'high',
          explanation: 'Invented citation.',
          provision_ids: ['gpr_fabricated'],
          evidence_ids: ['evidence:does_not_exist'],
          confidence: 0.9,
          recommended_action: 'None.',
          requires_human_review: true,
        },
      ],
    });

    expect(result.stored).toBe(true);
    expect(result.items_accepted).toBe(2);
    expect(result.items_rejected).toBe(1);
    expect(result.reference_validation.invalid_provisions).toEqual(['gpr_fabricated']);
    expect(result.reference_validation.valid_provisions).toEqual([provisionId]);

    const rows = getDatabase()
      .prepare('SELECT * FROM governance_critic_items WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as any[];
    expect(rows).toHaveLength(2);
    expect(rows[0].reference_valid).toBe(1);
    expect(rows[1].reference_valid).toBe(0);
    expect(rows[1].rejected_reason).toBe('invalid_citation');

    // Append-only: a recorded criticism cannot be rewritten.
    expect(() =>
      getDatabase().prepare('UPDATE governance_critic_items SET severity = ? WHERE id = ?').run('low', rows[0].id)
    ).toThrow(/append-only/);
  });

  it('keeps extracted legal text pending and never reconstructs a missing section', async () => {
    const html = `<html><body>
      <h1>Consumer Protection Act</h1>
      <p>Section 2(28) — "misleading advertisement" includes falsely describing a product.</p>
      <p>Section 21 — The Authority may inquire into unfair trade practices.</p>
      <p>Section 89 — Repeal and savings.</p>
    </body></html>`;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })) as any;
    try {
      const ctx = makeCtx(compliantAssessment);
      const gateway = new CriticToolGateway(ctx);
      const fetched: any = await gateway.execute('fetch_legal_document', {
        official_url: 'https://www.indiacode.nic.in/handle/123456789/2019',
        source_id: 'in-test-critic-cpa',
      });
      expect(fetched.retrieval_status).toBe('success');
      expect(fetched.verification_status).toBe('pending');
      expect(fetched.content_hash).toMatch(/^[a-f0-9]{64}$/);

      const extracted: any = await gateway.execute('extract_legal_sections', {
        document_id: fetched.document_id,
        section_identifiers: ['Section 2(28)', 'Section 999'],
      });
      expect(extracted.extraction_status).toBe('partial');
      expect(extracted.provisions).toHaveLength(1);
      expect(extracted.provisions[0].verification_status).toBe('pending_verification');
      expect(extracted.provisions[0].original_text).toContain('misleading advertisement');
      expect(extracted.limitations.join(' ')).toContain('Section 999');

      // Nothing was promoted into the assessment library.
      const library = getDatabase()
        .prepare("SELECT COUNT(*) AS n FROM governance_provisions WHERE excerpt LIKE '%The Authority may inquire%'")
        .get() as any;
      expect(library.n).toBe(0);

      const status: any = await gateway.execute('check_source_status', { document_id: fetched.document_id });
      expect(status.verification_status).toBe('pending');
      expect(status.supersession_status).toBe('current');

      const missing: any = await gateway.execute('check_source_status', { source_id: 'in-dpdp-act-2023' });
      expect(missing.verification_status).toBe('pending');
      expect(missing.current_version).toBeNull();
      expect(missing.source_notes.length).toBeGreaterThan(0);

      // A second stored version can be compared, and the comparison never
      // asserts legal effect. The amended version is stored the same way the
      // retrieval path stores text — extracted, not raw markup — so section
      // headings are comparable.
      const storedVersion = getDatabase()
        .prepare(
          "SELECT version_label, content_text FROM governance_document_versions WHERE document_id = ? AND version_label <> 'amended'"
        )
        .get(fetched.document_id) as any;
      getDatabase()
        .prepare(
          `INSERT INTO governance_document_versions
             (id, document_id, organization_id, version_label, content_hash, content_text, bytes, retrieved_at)
           VALUES (?, ?, ?, 'amended', 'hash', ?, 10, ?)`
        )
        .run(
          'gdv_test_amended',
          fetched.document_id,
          orgA.organizationId,
          String(storedVersion.content_text).replace(
            'falsely describing a product.',
            'falsely describing a product or service.'
          ),
          new Date().toISOString()
        );
      const compared: any = await gateway.execute('compare_amendments', {
        document_id: fetched.document_id,
        version_a: storedVersion.version_label,
        version_b: 'amended',
      });
      expect(compared.comparison_status).toBe('complete');
      expect(compared.legal_effect_verified).toBe(false);
      const section = compared.comparison.find((entry: any) => entry.section_identifier.includes('2(28)'));
      expect(section.change_type).toBe('modified');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('reports a retrieved PDF honestly instead of inventing its text', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(Buffer.from('%PDF-1.4 fake bytes'), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      })) as any;
    try {
      const gateway = new CriticToolGateway(makeCtx(compliantAssessment));
      const fetched: any = await gateway.execute('fetch_legal_document', {
        official_url: 'https://www.indiacode.nic.in/handle/pdfdoc',
      });
      expect(fetched.retrieval_status).toBe('success');
      expect(fetched.content_reference).toBeNull();
      expect(fetched.notes.join(' ')).toMatch(/PDF/i);

      const extracted: any = await gateway.execute('extract_legal_sections', {
        document_id: fetched.document_id,
        extract_all: true,
      });
      expect(extracted.extraction_status).toBe('failed');
      expect(extracted.provisions).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('runs the full critic workflow and reconciles without touching the assessment', async () => {
    const provider = mockProvider((body, index) => {
      if (index === 0) {
        return chatCompletion({
          content: '',
          tool_calls: [
            toolCall('inspect_rule_assessment', { assessment_id: compliantAssessment.id }, 'c1'),
            toolCall('retrieve_business_evidence', { assessment_id: compliantAssessment.id, limit: 5 }, 'c2'),
            toolCall(
              'submit_criticism',
              {
                assessment_id: compliantAssessment.id,
                overall_review_recommendation: 'review_recommended',
                criticism: [
                  {
                    finding_id: compliantAssessment.id,
                    category: 'missed_provision',
                    severity: 'medium',
                    explanation: 'The screened copy may trigger a provision the engine did not cite.',
                    provision_ids: [provisionId],
                    evidence_ids: [`assessment_input:${compliantAssessment.id}`],
                    confidence: 0.62,
                    recommended_action: 'Have a reviewer read Section 2(28) against the copy.',
                    requires_human_review: false,
                  },
                ],
              },
              'c3'
            ),
          ],
        });
      }
      return chatCompletion({
        content: JSON.stringify({
          assessment_id: compliantAssessment.id,
          critic_status: 'completed',
          overall_recommendation: 'review_recommended',
          critic_findings: [
            {
              finding_id: compliantAssessment.id,
              category: 'missed_provision',
              severity: 'medium',
              explanation: 'The screened copy may trigger a provision the engine did not cite.',
              provision_ids: [provisionId],
              evidence_ids: [`assessment_input:${compliantAssessment.id}`],
              confidence: 0.62,
              recommended_action: 'Have a reviewer read Section 2(28) against the copy.',
              requires_human_review: false,
            },
          ],
          review_summary: 'One provision worth a human read.',
          limitations: ['Only supplied copy was examined.'],
          tool_execution_summary: { tools_called: ['inspect_rule_assessment'], iterations_used: 1, failed_tool_calls: 0 },
        }),
      });
    });

    try {
      const creditsBefore = CreditService.balance(orgA.organizationId, 'ai_call');
      const res = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.status).toBe('completed');
      // Metering and credits stay on the shared orchestrator path: one run,
      // one ai_call — not one per tool call.
      expect(CreditService.balance(orgA.organizationId, 'ai_call')).toBe(creditsBefore - 1);
      expect(res.body.model).toBe(config.NEMOTRON_MODEL);
      expect(res.body.criticism).toHaveLength(1);
      expect(res.body.criticism[0].referenceValid).toBe(true);
      expect(res.body.reconciliation).toMatchObject({
        originalStatus: 'compliant',
        reconciledStatus: 'needs_review',
        decision: 'downgraded_to_needs_review',
      });
      expect(res.body.toolExecution.toolsCalled).toEqual([
        'inspect_rule_assessment',
        'retrieve_business_evidence',
        'submit_criticism',
      ]);
      expect(res.body.claimed.recommendation).toBe('review_recommended');

      // The deterministic assessment is untouched…
      const stored = await request(app)
        .get(`/api/governance/assessments/${compliantAssessment.id}`)
        .set(auth(orgA.token, orgA.organizationId));
      expect(stored.body.status).toBe('compliant');

      // …and the run is readable by the tenant that owns it, and nobody else.
      const history = await request(app)
        .get(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId));
      expect(history.status).toBe(200);
      expect(history.body.runs[0].id).toBe(res.body.id);
      expect(history.body.deterministicStatus).toBe('compliant');

      const foreign = await request(app)
        .get(`/api/governance/critic-runs/${res.body.id}`)
        .set(auth(orgB.token, orgB.organizationId));
      expect(foreign.status).toBe(404);
    } finally {
      provider.restore();
    }
  });

  it('records an incomplete run honestly when the model never submits criticism', async () => {
    const provider = mockProvider(() => chatCompletion({ content: 'I think it is probably fine.' }));
    try {
      const res = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('incomplete');
      expect(res.body.criticism).toEqual([]);
      expect(res.body.reconciliation.humanReviewRequired).toBe(true);
      expect(res.body.reconciliation.escalationReasons).toContain('critic_run_incomplete');
      expect(res.body.limitations.join(' ')).toMatch(/response contract|nothing to reconcile/i);
    } finally {
      provider.restore();
    }
  });

  it('refuses a second concurrent run and reports an unconfigured critic clearly', async () => {
    const runningId = insertRun(compliantAssessment.id, orgA.organizationId, 'running');
    try {
      const conflicting = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(conflicting.status).toBe(409);
      expect(conflicting.body.code).toBe('critic_already_running');
    } finally {
      getDatabase().prepare('DELETE FROM governance_critic_runs WHERE id = ?').run(runningId);
    }

    const previousKey = config.OPENROUTER_API_KEY;
    (config as any).OPENROUTER_API_KEY = undefined;
    try {
      const status = await request(app)
        .get('/api/governance/critic/status')
        .set(auth(orgA.token, orgA.organizationId));
      expect(status.body.configured).toBe(false);

      const res = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('critic_unavailable');
      expect(JSON.stringify(res.body)).not.toContain('test-openrouter-key');
    } finally {
      (config as any).OPENROUTER_API_KEY = previousKey;
    }
  });

  it('refuses to run when the dedicated section is explicitly disabled', async () => {
    const previousFlag = config.NEMOTRON_ENABLED;
    (config as any).NEMOTRON_ENABLED = false;
    try {
      const res = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('critic_disabled');
      expect(JSON.stringify(res.body)).not.toContain('test-openrouter-key');
    } finally {
      (config as any).NEMOTRON_ENABLED = previousFlag;
    }
  });

  it('refuses to run without tool calling and prefers the dedicated model id', async () => {
    const previousTools = config.NEMOTRON_TOOL_CALLING_ENABLED;
    const previousOverride = config.OPENROUTER_NEMOTRON_MODEL;
    (config as any).NEMOTRON_TOOL_CALLING_ENABLED = false;
    try {
      const res = await request(app)
        .post(`/api/governance/assessments/${compliantAssessment.id}/critic`)
        .set(auth(orgA.token, orgA.organizationId))
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('critic_tool_calling_disabled');
    } finally {
      (config as any).NEMOTRON_TOOL_CALLING_ENABLED = previousTools;
    }
    // The dedicated model id wins when set; the legacy id is the fallback.
    expect(criticModelId()).toBe(config.NEMOTRON_MODEL);
    (config as any).OPENROUTER_NEMOTRON_MODEL = 'nvidia/test-override';
    try {
      expect(criticModelId()).toBe('nvidia/test-override');
    } finally {
      (config as any).OPENROUTER_NEMOTRON_MODEL = previousOverride;
    }
  });

  it('warns at boot when enabled without credentials, without leaking secrets', () => {
    const previousFlag = config.NEMOTRON_ENABLED;
    const previousKey = config.OPENROUTER_API_KEY;
    const previousTools = config.NEMOTRON_TOOL_CALLING_ENABLED;
    try {
      (config as any).NEMOTRON_ENABLED = true;
      (config as any).OPENROUTER_API_KEY = undefined;
      (config as any).NEMOTRON_TOOL_CALLING_ENABLED = true;
      const warnings = nemotronConfigWarnings();
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings.join('\n')).toContain('NEMOTRON_ENABLED=true');
      expect(warnings.join('\n')).toContain('OPENROUTER_API_KEY');
      expect(warnings.join('\n')).not.toContain('test-openrouter-key');

      (config as any).OPENROUTER_API_KEY = 'test-openrouter-key';
      expect(nemotronConfigWarnings()).toEqual([]);

      (config as any).NEMOTRON_ENABLED = false;
      (config as any).OPENROUTER_API_KEY = undefined;
      expect(nemotronConfigWarnings()).toEqual([]);
    } finally {
      (config as any).NEMOTRON_ENABLED = previousFlag;
      (config as any).OPENROUTER_API_KEY = previousKey;
      (config as any).NEMOTRON_TOOL_CALLING_ENABLED = previousTools;
    }
  });

  it('validates every tool output shape it hands back to the model', async () => {
    const gateway = new CriticToolGateway(makeCtx(compliantAssessment));
    const search: any = await gateway.execute('search_official_law', { query: 'consumer protection', limit: 5 });
    expect(['success', 'partial', 'unavailable']).toContain(search.search_status);
    for (const result of search.results) {
      expect(typeof result.official_url).toBe('string');
      expect(typeof result.verification_status).toBe('string');
    }

    const evidence: any = await gateway.execute('retrieve_business_evidence', {
      assessment_id: compliantAssessment.id,
      evidence_categories: ['uploaded_document', 'product'],
    });
    expect(evidence.retrieval_status).toBe('partial'); // no products exist yet
    expect(evidence.missing_evidence).toContain('product');
    expect(evidence.evidence[0].evidence_id).toBe(`assessment_input:${compliantAssessment.id}`);
    expect(evidence.evidence[0].content_excerpt).toContain('gentle');
  });

  it('keeps the deterministic service as the only writer of a finding', () => {
    const assessment = governanceAssessmentService.getAssessment(orgA.organizationId, compliantAssessment.id);
    expect(assessment?.status).toBe('compliant');
    expect(assessment?.reviews).toEqual([]);
  });
});
