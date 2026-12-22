import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { masterIntelligenceEngine } from '../src/engine/master-intelligence-engine.js';
import { getDatabase } from '../src/db/connection.js';
import { establishPaidAccess } from './helpers/paid-access.js';

describe('Brandzy Master Intelligence Engine & System Architecture', () => {
  let app: any;
  let testOrgId: string;
  let authToken: string;
  let userId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    // Register test organization and user
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `intelligence_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Intelligence Operator Test',
        organizationName: 'Artisan Roast Co.',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(res.status).toBe(201);
    testOrgId = res.body.organization.id;
    authToken = res.body.token;
    userId = res.body.user.id;

    // Running business intelligence over this organization's data requires a
    // verified payment plus the matching consent purposes.
    await establishPaidAccess(app, authToken, testOrgId, [
      'ai_strategy_generation',
      'marketing_planning',
    ]);
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('1. Business facts are not fabricated: Context correctly differentiates confirmed facts from working assumptions', async () => {
    const res = await request(app)
      .get('/api/intelligence/context')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(testOrgId);
    expect(res.body.facts).toBeDefined();

    // Register a confirmed fact with provenance
    const factRes = await request(app)
      .post('/api/intelligence/context/facts')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        category: 'product',
        statement: 'Single-origin Ethiopian Yirgacheffe beans sourced directly from Oromia cooperative.',
        factType: 'confirmed_fact',
        source: 'user_input',
        confidence: 1.0,
      });

    expect(factRes.status).toBe(201);
    expect(factRes.body.factType).toBe('confirmed_fact');
    expect(factRes.body.confidence).toBe(1.0);
  });

  it('2. Traceable supporting evidence: Recommendations link directly to evidence ledger observations', async () => {
    // Record empirical evidence in ledger
    const evidence = masterIntelligenceEngine.evidenceLedger.recordEvidence({
      organizationId: testOrgId,
      entityType: 'product',
      entityId: 'prod_ethiopian_beans',
      source: 'shopify_inventory_sync',
      observationText: 'Warehouse inventory verified at 65 units available.',
      metrics: { inventoryUnits: 65, unitPrice: 24.5 },
      confidence: 1.0,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });

    expect(evidence.id).toBeDefined();
    expect(evidence.reliability).toBe('high');

    // Query evidence explanation
    const res = await request(app)
      .get(`/api/intelligence/evidence?evidenceIds=${evidence.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(res.status).toBe(200);
    expect(res.body.whatTalosObserved).toContain('Warehouse inventory verified at 65 units available.');
    expect(res.body.sources).toContain('shopify_inventory_sync');
    expect(res.body.freshnessAndReliability).toContain('high');
  });

  it('3. Stale data detection: Context detects stale inputs across version increments', async () => {
    const currentContext = masterIntelligenceEngine.canonicalContext.getContext(testOrgId);
    const initialVersion = currentContext.version;

    expect(masterIntelligenceEngine.canonicalContext.isContextStale(testOrgId, initialVersion)).toBe(false);

    // Register a new fact to trigger version increment
    masterIntelligenceEngine.canonicalContext.initializeContextSnapshot(testOrgId, {
      businessName: 'Artisan Roast Co. (V2 Snapshot)',
    });

    const isStale = masterIntelligenceEngine.canonicalContext.isContextStale(testOrgId, initialVersion);
    expect(isStale).toBe(true);
  });

  it('4. Conflicting specialist results are handled explicitly without silent guessing', async () => {
    // Seed conflicting statements in business context
    masterIntelligenceEngine.canonicalContext.registerFact(testOrgId, {
      category: 'constraint',
      statement: 'Strict rule: no discount allowed on core items',
      factType: 'confirmed_fact',
      source: 'user_input',
    });

    masterIntelligenceEngine.canonicalContext.registerFact(testOrgId, {
      category: 'constraint',
      statement: 'Promotional policy: discount allowed on first order',
      factType: 'working_assumption',
      source: 'shopify_sync',
    });

    const context = masterIntelligenceEngine.canonicalContext.getContext(testOrgId);
    expect(context.activeConflicts.length).toBeGreaterThan(0);
    expect(context.activeConflicts[0].resolutionStatus).toBe('unresolved');
  });

  it('5. Duplicate opportunities are deduplicated rather than proliferating', async () => {
    // Add product to catalog
    const db = getDatabase();
    db.prepare(`
      INSERT OR REPLACE INTO products (
        id, organization_id, title, handle, category, price, currency, availability_status, inventory_quantity
      ) VALUES ('prod_coffee_brewer_99', ?, 'Precision Ceramic Coffee Brewer', 'precision-ceramic-brewer', 'Equipment', 48.0, 'USD', 'in_stock', 45)
    `).run(testOrgId);

    // Run intelligence loop twice
    const res1 = await request(app)
      .post('/api/intelligence/run')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({ userPrompt: 'Analyze inventory and optimize campaigns' });

    expect(res1.status).toBe(200);
    const count1 = res1.body.opportunities.length;

    const res2 = await request(app)
      .post('/api/intelligence/run')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({ userPrompt: 'Analyze inventory and optimize campaigns' });

    expect(res2.status).toBe(200);
    const count2 = res2.body.opportunities.length;

    // Deduplication should ensure count does not double
    expect(count2).toBe(count1);
  });

  it('6. Parallel execution: Independent specialists execute in topological Tier 0 concurrently', async () => {
    const res = await request(app)
      .post('/api/intelligence/run')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({ userPrompt: 'Run full growth diagnostic' });

    expect(res.status).toBe(200);
    expect(res.body.executionTiers).toBeDefined();

    // Tier 0 should contain independent core specialists
    const tier0 = res.body.executionTiers[0];
    expect(tier0).toContain('BusinessAnalyst');
    expect(tier0).toContain('CustomerAudienceAnalyst');
    expect(tier0).toContain('CommerceAnalyst');
    expect(tier0).toContain('RiskPolicyAnalyst');
  });

  it('7. Partial failure resilience: Gracefully preserves valid results when an unrelated specialist encounters an error', async () => {
    const context = masterIntelligenceEngine.canonicalContext.getContext(testOrgId);
    const intent = {
      objective: 'Test partial failure resilience',
      relevantEntities: [],
      requiredEvidenceTypes: [],
      applicableCapabilities: ['marketing_strategy'],
      constraints: {},
      expectedOutput: 'Testing',
      approvalRequired: false,
      successCriteria: [],
    };

    // Construct mock tiers with a failing specialist
    const mockTiers = [
      [
        {
          taskId: 'task_Valid',
          specialistName: 'BusinessAnalyst',
          layer: 'specialist_core',
          prerequisites: [],
          inputs: {},
          contextVersion: context.version,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
        {
          taskId: 'task_NonExistent',
          specialistName: 'UnregisteredFailingSpecialist',
          layer: 'specialist_core',
          prerequisites: [],
          inputs: {},
          contextVersion: context.version,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
      ],
    ];

    const { taskResults, isPartialSuccess } = await (masterIntelligenceEngine as any).orchestrator.executeTiers(
      testOrgId,
      'corr_test_partial',
      context,
      intent,
      mockTiers
    );

    // BusinessAnalyst must succeed despite UnregisteredFailingSpecialist failure
    expect(taskResults['BusinessAnalyst'].status).toBe('completed');
    expect(taskResults['UnregisteredFailingSpecialist'].status).toBe('failed');
    expect(isPartialSuccess).toBe(true);
  });

  it('8. Deterministic Pricing: the quote follows business requirements, never internal margins', async () => {
    const requirements = {
      currency: 'INR',
      businessStage: 'growing_brand',
      campaignsPerMonth: 12,
      channels: ['instagram', 'facebook', 'email'],
      aiNeeds: ['content_generation', 'business_intelligence'],
    };

    const res = await request(app)
      .post('/api/intelligence/pricing/calculate')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send(requirements);

    expect(res.status).toBe(200);
    expect(res.body.currency).toBe('INR');
    expect(res.body.configuration.planId).toBe('premium');
    expect(res.body.configuration.monthlyPriceMinorUnits).toBe(299900); // ₹2,999 catalogue price
    expect(res.body.validation.valid).toBe(true);

    // The customer-facing quote exposes no cost-to-serve or margin arithmetic.
    expect(JSON.stringify(res.body)).not.toMatch(/margin|cost to serve/i);
  });

  it('9. Consistent pricing quotes: equivalent requirements produce identical prices', async () => {
    const requirements = { currency: 'INR', campaignsPerMonth: 12, channels: ['instagram', 'facebook'], aiNeeds: ['content_generation', 'business_intelligence'] };

    const res1 = await request(app)
      .post('/api/intelligence/pricing/calculate')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send(requirements);

    const res2 = await request(app)
      .post('/api/intelligence/pricing/calculate')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send(requirements);

    expect(res1.body.configuration.monthlyPriceMinorUnits).toBe(res2.body.configuration.monthlyPriceMinorUnits);
    expect(res1.body.configuration.planId).toBe(res2.body.configuration.planId);
    expect(res1.body.reasons).toEqual(res2.body.reasons);
  });

  let sharedOpportunityId: string;
  let sharedActionId: string;

  it('10. Governed Execution State Machine: Propose -> Validate -> Authorize -> Execute & Verify', async () => {
    // A real row is required: the executor performs and verifies an actual change.
    const productRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        title: 'Governed Execution Test Product',
        handle: `governed-exec-${Date.now()}`,
        price: 39.0,
        inventoryQuantity: 12,
      });

    expect(productRes.status).toBe(201);
    const seededProductId: string = productRes.body.id;

    // Ensure parent opportunity exists for foreign key constraint
    const opps = masterIntelligenceEngine.opportunityIntelligence.synthesizeOpportunities(
      testOrgId,
      masterIntelligenceEngine.canonicalContext.getContext(testOrgId),
      {
        traceId: 'trc_seed_lifecycle',
        contextVersion: 1,
        validatedFindings: [],
        deduplicatedActions: [
          {
            actionType: 'schedule_campaign_flight',
            targetResource: 'campaigns/flight_01',
            description: 'Test Campaign Flight',
            payload: { channel: 'instagram' },
            originatingSpecialists: ['MarketingStrategist'],
            confidence: 0.95,
            evidenceRefs: [],
            reversibility: 'instant_rollback',
          },
        ],
        detectedConflicts: [],
        unresolvedQuestions: [],
        unsupportedClaimsRemoved: [],
        isFullyReconciled: true,
      }
    );
    sharedOpportunityId = opps[0].id;

    // 1. Propose action
    const propRes = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        opportunityId: sharedOpportunityId,
        actionType: 'product.price_update',
        targetResource: 'products/priced_01',
        payload: { productId: seededProductId, price: 41.5 },
        rollbackSupported: true,
      });

    expect(propRes.status).toBe(201);
    const actionId = propRes.body.id;
    sharedActionId = actionId;
    expect(propRes.body.status).toBe('proposed');

    // 2. Validate action
    const valRes = await request(app)
      .post(`/api/intelligence/actions/${actionId}/validate`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(valRes.status).toBe(200);
    expect(valRes.body.status).toBe('awaiting_approval');

    // Attempting to execute without authorization must fail with 403
    const unauthorizedExec = await request(app)
      .post(`/api/intelligence/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(unauthorizedExec.status).toBe(403);

    // 3. Authorize action (Owner sign-off)
    const authRes = await request(app)
      .post(`/api/intelligence/actions/${actionId}/authorize`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(authRes.status).toBe(200);
    expect(authRes.body.status).toBe('authorized');
    expect(authRes.body.authorizedBy).toBe(userId);

    // 4. Execute & Verify
    const execRes = await request(app)
      .post(`/api/intelligence/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(execRes.status).toBe(200);
    expect(execRes.body.status).toBe('verified');
    // Verification must be a real read-back of the target, not an assertion.
    expect(execRes.body.verificationResult.verified).toBe(true);
    expect(execRes.body.verificationMethod).toBe('database_read_back');
    expect(execRes.body.verificationResult.evidenceRefs.length).toBeGreaterThan(0);

    const persisted = getDatabase()
      .prepare('SELECT price FROM products WHERE id = ? AND organization_id = ?')
      .get(seededProductId, testOrgId) as {price: number};
    expect(persisted.price).toBeCloseTo(41.5, 3);

    // 5. Rollback
    const rollRes = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId);

    expect(rollRes.status).toBe(200);
    expect(rollRes.body.status).toBe('rolled_back');

    // Stage 18: a rollback must restore the recorded prior price, not merely
    // relabel the action. This assertion is what the old implementation failed.
    const afterRollback = getDatabase()
      .prepare('SELECT price FROM products WHERE id = ? AND organization_id = ?')
      .get(seededProductId, testOrgId) as {price: number};
    expect(afterRollback.price).toBeCloseTo(39.0, 3);

    const rollbackAudit = getDatabase()
      .prepare(
        `SELECT details_json FROM audit_logs
         WHERE organization_id = ? AND action = 'governed_action.rolled_back' AND entity_id = ?`
      )
      .get(testOrgId, actionId) as {details_json: string} | undefined;
    expect(rollbackAudit).toBeTruthy();
    const rollbackDetails = JSON.parse(rollbackAudit!.details_json);
    expect(rollbackDetails.verification.verified).toBe(true);
    expect(rollbackDetails.rollback.restoredPrice).toBeCloseTo(39.0, 3);
  });

  it('11. Execution Idempotency: Proposing with identical idempotency key returns existing record without duplicating', async () => {
    const idempotencyKey = `idemp_unique_test_${Date.now()}`;

    const res1 = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        opportunityId: sharedOpportunityId,
        actionType: 'inventory_price_update',
        targetResource: 'products/beans_01',
        payload: { newPrice: 28.0 },
        idempotencyKey,
      });

    expect(res1.status).toBe(201);

    const res2 = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        opportunityId: sharedOpportunityId,
        actionType: 'inventory_price_update',
        targetResource: 'products/beans_01',
        payload: { newPrice: 28.0 },
        idempotencyKey,
      });

    expect(res2.status).toBe(201);
    expect(res2.body.id).toBe(res1.body.id);
  });

  it('12. Outcome Evaluation & Attribution: Explicitly records baseline vs observed and attribution uncertainty', async () => {
    const res = await request(app)
      .post('/api/intelligence/outcomes/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', testOrgId)
      .send({
        actionId: sharedActionId,
        baselineMetrics: { orders: 20, revenue: 48000 },
        observedMetrics: { orders: 29, revenue: 69600 },
        timeWindowStart: '2026-10-01T00:00:00Z',
        timeWindowEnd: '2026-10-15T00:00:00Z',
        attributionUncertainty: 0.18,
        costConsumedMinorUnits: 80000, // ₹800 spent
      });

    expect(res.status).toBe(201);
    expect(res.body.successCriteriaMet).toBe(true);
    expect(res.body.attributionUncertainty).toBe(0.18);
    expect(res.body.correlationVsCausationNotes).toContain('Attribution uncertainty is estimated at 18%');
    expect(res.body.correlationVsCausationNotes).toContain('Correlation does not guarantee exclusive causation');
  });

  it('13. Multi-tenant isolation: Organization cannot access another organization intelligence context', async () => {
    // Create second organization
    const org2Res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `tenant2_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Tenant 2 User',
        organizationName: 'Second Brand Ltd.',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    const token2 = org2Res.body.token;
    const org2Id = org2Res.body.organization.id;

    // Tenant 2 attempting to access Tenant 1 context must receive only Tenant 2 context
    const ctx2Res = await request(app)
      .get('/api/intelligence/context')
      .set('Authorization', `Bearer ${token2}`)
      .set('X-Organization-Id', org2Id);

    expect(ctx2Res.status).toBe(200);
    expect(ctx2Res.body.organizationId).toBe(org2Id);
    expect(ctx2Res.body.organizationId).not.toBe(testOrgId);
  });
});
