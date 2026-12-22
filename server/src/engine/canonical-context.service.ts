import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { connectorService } from '../connectors/connector.service.js';
import { listConnectorDefinitions } from '../connectors/registry.js';
import type {
  CanonicalBusinessContext,
  BusinessFactEntry,
  FactType,
  OperatingRegion,
  CurrencyCode,
  BusinessMaturity,
  UserContextCorrection,
  SourceSnapshot,
  ContextMetric,
  DataCompleteness,
} from './types.js';

export class CanonicalContextService {
  /**
   * Retrieves the latest canonical business context for a tenant.
   * If a canonical snapshot exists, returns it; otherwise synthesizes and persists version 1
   * from existing business_profiles, business_facts, and products tables.
   */
  public getContext(organizationId: string): CanonicalBusinessContext {
    const db = getDatabase();

    const snapshot = db
      .prepare(
        `SELECT * FROM canonical_business_contexts
         WHERE organization_id = ?
         ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId) as any;

    if (snapshot) {
      const facts = this.getFacts(organizationId, snapshot.version);
      const products = this.getProductsSummary(organizationId);
      const userCorrections = this.getUserCorrections(organizationId);
      const connectedPlatforms = this.getConnectedPlatforms(organizationId);
      const audienceSegments = this.getAudienceSegments(organizationId);
      const marketingSummary = this.getMarketingSummary(organizationId);

      return this.decorate({
        organizationId,
        version: snapshot.version,
        businessName: snapshot.business_name || this.getBusinessName(organizationId),
        industry: snapshot.industry || 'Commerce',
        businessModel: snapshot.business_model || 'ecommerce',
        operatingRegion: (snapshot.operating_region as OperatingRegion) || 'IN',
        currency: (snapshot.currency as CurrencyCode) || 'INR',
        taxContext: JSON.parse(snapshot.tax_context_json || '{"gstRegistered":true,"taxRate":0.18}'),
        maturityStage: (snapshot.maturity_stage as BusinessMaturity) || 'growth',
        operatingConstraints: JSON.parse(
          snapshot.operating_constraints_json ||
            '{"weeklyTimeHours":10,"staffCount":2,"maxMonthlyAdBudget":50000,"minimumTargetGrossMargin":0.6}'
        ),
        revenueObjectives: JSON.parse(
          snapshot.revenue_objective_json || '{"targetGrowthPct":25,"focusMarginPct":40}'
        ),
        enabledCapabilities: JSON.parse(
          snapshot.enabled_capabilities_json || '["marketing_strategy","creative_synthesis","catalog_sync"]'
        ),
        facts,
        activeConflicts: JSON.parse(snapshot.active_conflicts_json || '[]'),
        unresolvedQuestions: JSON.parse(snapshot.unresolved_questions_json || '[]'),
        productsSummary: products,
        connectedPlatforms,
        audienceSegments,
        marketingSummary,
        userCorrections,
        createdAt: snapshot.created_at,
      });
    }

    // Synthesize from existing profile & facts if snapshot doesn't exist yet
    return this.initializeContextSnapshot(organizationId);
  }

  private getBusinessName(organizationId: string): string {
    const db = getDatabase();
    const org = db.prepare(`SELECT name FROM organizations WHERE id = ?`).get(organizationId) as any;
    if (org?.name) return org.name;
    const profile = db
      .prepare(`SELECT business_name FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;
    return profile?.business_name || 'Brandzy Partner Brand';
  }

  /**
   * Initializes or versions a snapshot from the legacy profile and product tables.
   */
  public initializeContextSnapshot(
    organizationId: string,
    overrides?: Partial<CanonicalBusinessContext>
  ): CanonicalBusinessContext {
    const db = getDatabase();
    const id = `ctx_${crypto.randomUUID()}`;

    // Read existing profile if available
    const profile = db
      .prepare(`SELECT * FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;

    const existingContext = db
      .prepare(`SELECT version FROM canonical_business_contexts WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;

    const newVersion = (existingContext?.version || profile?.version || 0) + 1;
    const businessName = overrides?.businessName || profile?.business_name || this.getBusinessName(organizationId);
    // A missing industry is recorded as unspecified. The previous default
    // ('Specialty Coffee & Retail') presented an invented industry as if the
    // merchant had declared it, and every downstream strategy inherited it.
    const industry = overrides?.industry || profile?.industry || 'Unspecified';
    const businessModel = overrides?.businessModel || 'ecommerce';
    const operatingRegion: OperatingRegion = overrides?.operatingRegion || 'IN';
    const currency: CurrencyCode = overrides?.currency || (operatingRegion === 'IN' ? 'INR' : 'USD');

    const taxContext = overrides?.taxContext || {
      gstRegistered: true,
      taxRate: 0.18,
      notes: 'Standard GST on commercial goods',
    };

    const operatingConstraints = overrides?.operatingConstraints || {
      weeklyTimeHours: 12,
      staffCount: 3,
      maxMonthlyAdBudget: 60000,
      minimumTargetGrossMargin: 0.65,
    };

    const revenueObjectives = overrides?.revenueObjectives || {
      targetGrowthPct: 30,
      focusMarginPct: 45,
    };

    const enabledCapabilities = overrides?.enabledCapabilities || [
      'marketing_strategy',
      'creative_synthesis',
      'catalog_sync',
      'inventory_governance',
      'pricing_intelligence',
    ];

    const activeConflicts = overrides?.activeConflicts || [];
    const unresolvedQuestions = overrides?.unresolvedQuestions || [];

    db.prepare(
      `INSERT INTO canonical_business_contexts (
        id, organization_id, version, operating_region, currency, tax_context_json,
        business_model, industry, maturity_stage, operating_constraints_json,
        revenue_objective_json, enabled_capabilities_json, active_conflicts_json,
        unresolved_questions_json, provenance_summary_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      organizationId,
      newVersion,
      operatingRegion,
      currency,
      JSON.stringify(taxContext),
      businessModel,
      industry,
      overrides?.maturityStage || 'growth',
      JSON.stringify(operatingConstraints),
      JSON.stringify(revenueObjectives),
      JSON.stringify(enabledCapabilities),
      JSON.stringify(activeConflicts),
      JSON.stringify(unresolvedQuestions),
      JSON.stringify({ initializedAt: new Date().toISOString(), source: 'canonical_engine' })
    );

    const facts = this.getFacts(organizationId, newVersion);
    const products = this.getProductsSummary(organizationId);
    const userCorrections = this.getUserCorrections(organizationId);
    const connectedPlatforms = this.getConnectedPlatforms(organizationId);
    const audienceSegments = this.getAudienceSegments(organizationId);
    const marketingSummary = this.getMarketingSummary(organizationId);

    return this.decorate({
      organizationId,
      version: newVersion,
      businessName,
      industry,
      businessModel,
      operatingRegion,
      currency,
      taxContext,
      maturityStage: overrides?.maturityStage || 'growth',
      operatingConstraints,
      revenueObjectives,
      enabledCapabilities,
      facts,
      activeConflicts,
      unresolvedQuestions,
      productsSummary: products,
      connectedPlatforms,
      audienceSegments,
      marketingSummary,
      userCorrections,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Register a new fact with explicit provenance metadata
   */
  public registerFact(
    organizationId: string,
    fact: {
      category: BusinessFactEntry['category'];
      statement: string;
      factType: FactType;
      source: string;
      confidence?: number;
      evidenceRefId?: string;
    }
  ): BusinessFactEntry {
    const db = getDatabase();
    const id = `fct_${crypto.randomUUID()}`;
    const confidence = fact.confidence ?? 1.0;
    const now = new Date().toISOString();

    const currentContext = this.getContext(organizationId);

    // Save into business_facts (with compatibility to 001 schema)
    // Find or create profile_id
    const profile = db
      .prepare(`SELECT id FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;

    let profileId = profile?.id;
    if (!profileId) {
      profileId = `prf_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO business_profiles (id, organization_id, version, business_name, updated_by)
         VALUES (?, ?, 1, ?, 'system')`
      ).run(profileId, organizationId, currentContext.businessName);
    }

    // Map factType to legacy enum if needed
    const legacyFactType = fact.factType === 'working_assumption' ? 'working_assumption' : 'confirmed_fact';
    const legacyCategory = [
      'identity',
      'product',
      'audience',
      'positioning',
      'competitor',
      'channel',
      'constraint',
    ].includes(fact.category)
      ? fact.category
      : 'constraint';

    const legacySource = [
      'onboarding',
      'text_chat',
      'voice_transcription',
      'csv_import',
      'shopify_sync',
    ].includes(fact.source)
      ? fact.source
      : 'onboarding';

    db.prepare(
      `INSERT INTO business_facts (
        id, organization_id, profile_id, category, statement, fact_type, source, confidence, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(id, organizationId, profileId, legacyCategory, fact.statement, legacyFactType, legacySource, confidence);

    // Check for conflict with existing statements
    this.detectAndRecordConflicts(organizationId, fact.statement);

    return {
      id,
      category: fact.category,
      statement: fact.statement,
      factType: fact.factType,
      source: fact.source,
      confidence,
      observedAt: now,
      contextVersion: currentContext.version,
      evidenceRefId: fact.evidenceRefId,
    };
  }

  /**
   * Detect contradictory facts and record them without silently picking an answer
   */
  private detectAndRecordConflicts(organizationId: string, newStatement: string) {
    const db = getDatabase();
    const facts = db
      .prepare(`SELECT statement FROM business_facts WHERE organization_id = ? AND is_active = 1`)
      .all(organizationId) as Array<{ statement: string }>;

    // Heuristic contradiction check
    const lowerNew = newStatement.toLowerCase();
    for (const f of facts) {
      const lowerExisting = f.statement.toLowerCase();
      const isDirectContradiction =
        (lowerNew.includes('no discount') && lowerExisting.includes('discount allowed')) ||
        (lowerNew.includes('dtc only') && lowerExisting.includes('wholesale only')) ||
        (lowerNew.includes('budget: 0') && lowerExisting.includes('budget: 50000'));

      if (isDirectContradiction) {
        const context = db
          .prepare(
            `SELECT id, active_conflicts_json FROM canonical_business_contexts
             WHERE organization_id = ? ORDER BY version DESC LIMIT 1`
          )
          .get(organizationId) as any;

        if (context) {
          const conflicts = JSON.parse(context.active_conflicts_json || '[]');
          conflicts.push({
            conflictId: `cfl_${crypto.randomUUID()}`,
            factA: f.statement,
            factB: newStatement,
            reason: 'Direct contradictory business rules detected across sources.',
            resolutionStatus: 'unresolved',
          });

          db.prepare(
            `UPDATE canonical_business_contexts SET active_conflicts_json = ? WHERE id = ?`
          ).run(JSON.stringify(conflicts), context.id);
        }
      }
    }
  }

  private getFacts(organizationId: string, version: number): BusinessFactEntry[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT id, category, statement, fact_type, source, confidence, created_at
         FROM business_facts
         WHERE organization_id = ? AND is_active = 1
         ORDER BY confidence DESC, created_at DESC`
      )
      .all(organizationId) as any[];

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      statement: r.statement,
      factType: r.fact_type,
      source: r.source,
      confidence: r.confidence,
      observedAt: r.created_at,
      contextVersion: version,
    }));
  }

  private getProductsSummary(organizationId: string) {
    const db = getDatabase();
    // products_all unions Shopify/manual catalogue rows with synced
    // WooCommerce catalogue rows, so connected store data reaches the same
    // reasoning layer regardless of provider.
    const rows = db
      .prepare(
        `SELECT id, title, price, currency, inventory_quantity, availability_status, external_id, metadata_json
         FROM products_all
         WHERE organization_id = ?
         ORDER BY inventory_quantity DESC LIMIT 20`
      )
      .all(organizationId) as any[];

    const performance = this.getProductPerformance(organizationId);

    return rows.map((r) => {
      const perf =
        performance.get(String(r.external_id || r.id)) ||
        performance.get(`woocommerce:${String(r.external_id || r.id)}`);
      const metadata = safeJson(r.metadata_json);
      const unitCost = Number(metadata?.unitCost ?? metadata?.cost ?? NaN);
      const hasCost = Number.isFinite(unitCost) && unitCost > 0 && Number(r.price) > 0;

      return {
        id: r.id,
        title: r.title,
        price: r.price,
        currency: r.currency,
        inventory: r.inventory_quantity,
        status: r.availability_status,
        // Margin is only reported when the merchant actually supplied a unit
        // cost. It is never inferred from price, category or industry averages.
        ...(hasCost
          ? {
              marginPct: Number((((Number(r.price) - unitCost) / Number(r.price)) * 100).toFixed(1)),
            }
          : {}),
        ...(perf ? { unitsSold: perf.units, revenue: Number(perf.revenue.toFixed(2)) } : {}),
        performanceSource: perf
          ? 'commerce_orders_all.line_items (ingested order webhooks and store syncs)'
          : 'No ingested order line item references this product.',
      };
    });
  }

  /**
   * Product-level sales counted from ingested order line items.
   * Returns an empty map when no orders exist, so callers cannot mistake a
   * missing order history for zero sales.
   */
  private getProductPerformance(organizationId: string): Map<string, { units: number; revenue: number }> {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT line_items_json FROM commerce_orders_all
         WHERE organization_id = ? AND cancelled_at IS NULL
         ORDER BY received_at DESC LIMIT 500`
      )
      .all(organizationId) as Array<{ line_items_json: string }>;

    const result = new Map<string, { units: number; revenue: number }>();
    for (const row of rows) {
      const items = safeJson(row.line_items_json);
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const key = item?.productExternalId ? String(item.productExternalId) : null;
        if (!key) continue;
        const units = Number(item?.quantity ?? 0);
        const revenue = Number(item?.price ?? 0) * units;
        if (!Number.isFinite(units) || units <= 0) continue;
        const current = result.get(key) || { units: 0, revenue: 0 };
        current.units += units;
        current.revenue += Number.isFinite(revenue) ? revenue : 0;
        result.set(key, current);
      }
    }
    return result;
  }

  /**
   * User Corrections Management (Layer 2)
   */
  public recordUserCorrection(input: {
    organizationId: string;
    factId?: string;
    priorStatement: string;
    correctedStatement: string;
    userId: string;
    rationale?: string;
  }): UserContextCorrection {
    const db = getDatabase();
    const id = `cor_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    try {
      db.prepare(`
        INSERT INTO user_context_corrections (
          id, organization_id, fact_id, prior_statement, corrected_statement, user_id, rationale, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        input.organizationId,
        input.factId || null,
        input.priorStatement,
        input.correctedStatement,
        input.userId,
        input.rationale || null,
        now
      );
    } catch {
      // Table will exist once migration runs
    }

    if (input.factId) {
      db.prepare(`
        UPDATE business_facts
        SET statement = ?, fact_type = 'confirmed_fact', source = 'user_correction', confidence = 1.0
        WHERE id = ? AND organization_id = ?
      `).run(input.correctedStatement, input.factId, input.organizationId);
    } else {
      this.registerFact(input.organizationId, {
        category: 'constraint',
        statement: input.correctedStatement,
        factType: 'confirmed_fact',
        source: 'user_correction',
        confidence: 1.0,
      });
    }

    // Bump context snapshot version
    this.initializeContextSnapshot(input.organizationId);

    return {
      id,
      organizationId: input.organizationId,
      factId: input.factId,
      priorStatement: input.priorStatement,
      correctedStatement: input.correctedStatement,
      userId: input.userId,
      rationale: input.rationale,
      createdAt: now,
    };
  }

  private getUserCorrections(organizationId: string): UserContextCorrection[] {
    const db = getDatabase();
    try {
      const rows = db.prepare(`
        SELECT id, organization_id, fact_id, prior_statement, corrected_statement, user_id, rationale, created_at
        FROM user_context_corrections
        WHERE organization_id = ?
        ORDER BY created_at DESC LIMIT 20
      `).all(organizationId) as any[];

      return rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        factId: r.fact_id,
        priorStatement: r.prior_statement,
        correctedStatement: r.corrected_statement,
        userId: r.user_id,
        rationale: r.rationale,
        createdAt: r.created_at,
      }));
    } catch {
      return [];
    }
  }

  private getConnectedPlatforms(organizationId: string): Array<{
    platform: string;
    identifier: string;
    status: 'connected' | 'unconnected' | 'error';
    metadata?: Record<string, any>;
  }> {
    const db = getDatabase();
    const platforms: Array<{
      platform: string;
      identifier: string;
      status: 'connected' | 'unconnected' | 'error';
      metadata?: Record<string, any>;
    }> = [];

    // Connector accounts are the primary source of truth for every source.
    try {
      const rows = db
        .prepare(
          `SELECT connector_id, category, external_account_id, display_name, status, last_sync_at
           FROM connector_accounts
           WHERE organization_id = ? AND status <> 'disconnected'
           ORDER BY connector_id`
        )
        .all(organizationId) as any[];

      for (const row of rows) {
        platforms.push({
          platform: row.connector_id,
          identifier: row.display_name || row.external_account_id,
          status: row.status === 'connected' ? 'connected' : row.status === 'error' ? 'error' : 'unconnected',
          metadata: {
            category: row.category,
            externalAccountId: row.external_account_id,
            lastSyncAt: row.last_sync_at || null,
          },
        });
      }
    } catch {
      // Connector tables are additive; a pre-migration database still works.
    }

    // Legacy Shopify integration rows remain authoritative when no connector
    // account has been created (e.g. connected before this release).
    if (!platforms.some((p) => p.platform === 'shopify')) {
      try {
        const store = db
          .prepare(`SELECT shop_domain, is_active FROM shopify_stores WHERE organization_id = ? LIMIT 1`)
          .get(organizationId) as any;
        platforms.push({
          platform: 'shopify',
          identifier: store?.shop_domain || 'Not connected',
          status: store?.is_active ? 'connected' : 'unconnected',
          metadata: { category: 'commerce' },
        });
      } catch {
        platforms.push({ platform: 'shopify', identifier: 'Not connected', status: 'unconnected' });
      }
    }

    // Social accounts stored by the older integration path.
    try {
      const socials = db
        .prepare(
          `SELECT provider, account_name, status FROM social_accounts
           WHERE organization_id = ? AND status = 'connected'`
        )
        .all(organizationId) as any[];
      for (const social of socials) {
        if (platforms.some((p) => p.platform === social.provider)) continue;
        platforms.push({
          platform: social.provider,
          identifier: social.account_name,
          status: 'connected',
          metadata: { category: 'social' },
        });
      }
    } catch {
      // Optional legacy table.
    }

    return platforms;
  }

  /**
   * Source snapshots for the unified context. Readiness comes from the
   * connector registry, connection state from stored accounts, and freshness
   * from the metrics actually ingested.
   */
  public getSources(organizationId: string): SourceSnapshot[] {
    const definitions = listConnectorDefinitions();
    const summary = new Map(connectorService.getSourceSummary(organizationId).map((s) => [s.connectorId, s]));
    const now = Date.now();

    return definitions.map((definition) => {
      const stored = summary.get(definition.id);
      const lastSyncAt = stored?.lastSyncAt;
      const freshnessHours = lastSyncAt
        ? Math.max(0, Math.round((now - Date.parse(lastSyncAt.includes('T') ? lastSyncAt : `${lastSyncAt.replace(' ', 'T')}Z`)) / 3600000))
        : undefined;

      let status: SourceSnapshot['status'];
      let note: string | undefined;

      if (definition.readiness === 'requires_app_review') {
        status = 'unavailable';
        note = 'Provider application approval pending; no data can be read.';
      } else if (definition.readiness === 'requires_credentials') {
        status = stored?.status === 'connected' ? 'connected' : 'requires_credentials';
        note = stored?.status === 'connected' ? undefined : 'Operator credentials are required.';
      } else if (!stored) {
        status = 'not_connected';
        note = definition.id === 'manual_context' || definition.id === 'csv_import'
          ? 'Available without a provider credential; no data imported yet.'
          : 'Not connected.';
      } else {
        status = stored.status === 'connected' ? 'connected' : 'error';
      }

      const metricsAvailable = Number(stored?.metrics ?? 0);
      return {
        connectorId: definition.id,
        category: definition.category,
        status,
        lastSyncAt: lastSyncAt || undefined,
        freshnessHours: Number.isFinite(freshnessHours as number) ? freshnessHours : undefined,
        metricsAvailable,
        permissions: definition.requiredScopes,
        completeness: metricsAvailable > 0 ? 'complete' : status === 'connected' ? 'partial' : 'missing',
        note,
      };
    });
  }

  /** Bounded, measured metric sample from every source. */
  public getMetrics(organizationId: string, limit = 60): ContextMetric[] {
    const db = getDatabase();
    const metrics: ContextMetric[] = [];

    try {
      const rows = db
        .prepare(
          `SELECT connector_id AS source, metric, value, unit, window_start, window_end,
                  source_reliability, entity_type, observed_at
           FROM metric_observations
           WHERE organization_id = ?
           ORDER BY observed_at DESC, window_end DESC LIMIT ?`
        )
        .all(organizationId, limit) as any[];
      for (const row of rows) {
        metrics.push({
          source: row.source,
          metric: row.metric,
          value: Number(row.value),
          unit: row.unit,
          windowStart: row.window_start,
          windowEnd: row.window_end,
          reliability: row.source_reliability || 'high',
          entityType: row.entity_type,
        });
      }
    } catch {
      // Metric store is additive.
    }

    const legacy = db
      .prepare(
        `SELECT source, metric_name AS metric, value, unit, time_window_start, time_window_end, retrieved_at
         FROM analytics_observations
         WHERE organization_id = ?
         ORDER BY retrieved_at DESC LIMIT ?`
      )
      .all(organizationId, limit) as any[];
    for (const row of legacy) {
      metrics.push({
        source: row.source,
        metric: row.metric,
        value: Number(row.value),
        unit: row.unit,
        windowStart: row.time_window_start,
        windowEnd: row.time_window_end,
        reliability: 'high',
      });
    }

    return metrics;
  }

  /**
   * Completeness is a count of required signals that are actually present, not
   * a confidence score. The statement is shown to merchants verbatim.
   */
  private getDataCompleteness(
    context: CanonicalBusinessContext,
    sources: SourceSnapshot[],
    metrics: ContextMetric[]
  ): DataCompleteness {
    const db = getDatabase();
    const orgId = context.organizationId;

    const productCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM products_all WHERE organization_id = ?`).get(orgId) as any)?.cnt ?? 0
    );
    const orderCount = Number(
      (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM commerce_orders_all WHERE organization_id = ? AND cancelled_at IS NULL`)
          .get(orgId) as any
      )?.cnt ?? 0
    );
    const campaignCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM campaigns WHERE organization_id = ?`).get(orgId) as any)?.cnt ?? 0
    );

    const checks: Array<{ signal: string; present: boolean }> = [
      { signal: 'business_identity', present: Boolean(context.businessName && context.industry !== 'Unspecified') },
      { signal: 'brand_positioning', present: context.facts.some((f) => f.category === 'positioning') },
      { signal: 'catalogue', present: productCount > 0 },
      { signal: 'order_history', present: orderCount > 0 },
      { signal: 'campaign_history', present: campaignCount > 0 },
      { signal: 'performance_metrics', present: metrics.length > 0 },
    ];

    const observed = checks.filter((c) => c.present).map((c) => c.signal);
    const missing = checks.filter((c) => !c.present).map((c) => c.signal);
    const connectedSources = sources.filter((s) => s.status === 'connected').map((s) => s.connectorId);

    return {
      requiredSignals: checks.map((c) => c.signal),
      observedSignals: observed,
      missingSignals: missing,
      score: Number((observed.length / checks.length).toFixed(2)),
      statement:
        missing.length === 0
          ? `All ${checks.length} required business signals are present from ${connectedSources.length} connected source(s).`
          : `${observed.length} of ${checks.length} required signals are present. Missing: ${missing.join(', ')}.${
              connectedSources.length ? ` Connected sources: ${connectedSources.join(', ')}.` : ' No sources are connected.'
            }`,
    };
  }

  /**
   * Fields that are present in the context only as defaults. Downstream
   * reasoning must not treat these as merchant-declared facts.
   */
  private getAssumedDefaults(context: CanonicalBusinessContext): string[] {
    const defaults: string[] = [];
    if (!context.industry || context.industry === 'Unspecified') defaults.push('industry');
    if (!context.taxContext?.notes) defaults.push('tax_context_notes');
    if (!context.audienceSegments || context.audienceSegments.length === 0) defaults.push('audience_segments');
    if (!context.revenueObjectives || context.revenueObjectives.targetGrowthPct === 30) {
      defaults.push('revenue_objectives (engine default until the merchant sets a target)');
    }
    return defaults;
  }

  /** Adds source, metric and completeness layers to a context snapshot. */
  private decorate(context: CanonicalBusinessContext): CanonicalBusinessContext {
    const sources = this.getSources(context.organizationId);
    const metrics = this.getMetrics(context.organizationId);
    return {
      ...context,
      sources,
      metrics,
      dataCompleteness: this.getDataCompleteness(context, sources, metrics),
      assumedDefaults: this.getAssumedDefaults(context),
    };
  }

  /**
   * Audience segments counted from ingested orders.
   *
   * Previously this returned two invented cohorts with fixed sizes (340 and
   * 512) regardless of the merchant. Those numbers were indistinguishable from
   * measured data once rendered. Segments are now counted, carry the derivation
   * they came from, and are omitted entirely when there is no order history.
   */
  private getAudienceSegments(organizationId: string): Array<{
    segmentId: string;
    name: string;
    criteria: string;
    sizeEstimate?: number;
    derivedFrom?: string;
    measured?: boolean;
  }> {
    const db = getDatabase();

    const orderCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM commerce_orders_all WHERE organization_id = ? AND cancelled_at IS NULL`)
      .get(organizationId) as { cnt: number } | undefined;
    if (Number(orderCount?.cnt ?? 0) === 0) return [];

    const repeat = db
      .prepare(
        `SELECT COUNT(*) AS buyers FROM (
           SELECT customer_ref FROM commerce_orders_all
           WHERE organization_id = ? AND cancelled_at IS NULL
             AND customer_ref IS NOT NULL AND customer_ref <> ''
             AND received_at >= datetime('now', '-90 days')
           GROUP BY customer_ref HAVING COUNT(*) >= 2
         )`
      )
      .get(organizationId) as { buyers: number } | undefined;

    const lapsed = db
      .prepare(
        `SELECT COUNT(*) AS buyers FROM (
           SELECT customer_ref, COUNT(*) AS orders, MAX(received_at) AS last_order
           FROM commerce_orders_all
           WHERE organization_id = ? AND cancelled_at IS NULL
             AND customer_ref IS NOT NULL AND customer_ref <> ''
           GROUP BY customer_ref HAVING COUNT(*) = 1
         )
         WHERE last_order BETWEEN datetime('now', '-90 days') AND datetime('now', '-40 days')`
      )
      .get(organizationId) as { buyers: number } | undefined;

    const segments: Array<{
      segmentId: string;
      name: string;
      criteria: string;
      sizeEstimate: number;
      derivedFrom: string;
      measured: boolean;
    }> = [];

    if (Number(repeat?.buyers ?? 0) > 0) {
      segments.push({
        segmentId: 'seg_repeat_buyers',
        name: 'Repeat buyers (90 days)',
        criteria: 'Pseudonymous customer references with 2 or more non-cancelled orders in the last 90 days',
        sizeEstimate: Number(repeat?.buyers ?? 0),
        derivedFrom: 'commerce_orders_all (counted)',
        measured: true,
      });
    }

    if (Number(lapsed?.buyers ?? 0) > 0) {
      segments.push({
        segmentId: 'seg_lapsed_single_purchase',
        name: 'Lapsed single-purchase buyers',
        criteria: 'Customers with exactly one order, last placed 40-90 days ago',
        sizeEstimate: Number(lapsed?.buyers ?? 0),
        derivedFrom: 'commerce_orders_all (counted)',
        measured: true,
      });
    }

    return segments;
  }

  /**
   * Marketing summary derived from real rows only.
   *
   * Previously this queried a non-existent `campaigns.status` column inside a
   * try/catch (so the count was always silently 0), and returned a hardcoded
   * channel list and a hardcoded monthly spend of 12500. Those constants were
   * indistinguishable from measured facts downstream. Unknown values are now
   * reported as absent rather than invented.
   */
  private getMarketingSummary(organizationId: string): {
    activeCampaignsCount: number;
    primaryChannels: string[];
    monthlySpendToDate: number;
    /** False when no campaign data exists, so callers do not treat zeros as measured. */
    hasCampaignData: boolean;
  } {
    const db = getDatabase();

    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM campaigns
         WHERE organization_id = ? AND lifecycle_status IN ('approved', 'scheduled', 'publishing', 'published')`
      )
      .get(organizationId) as {cnt: number} | undefined;

    const channels = db
      .prepare(
        `SELECT target_channels_json FROM campaigns WHERE organization_id = ? ORDER BY created_at DESC LIMIT 20`
      )
      .all(organizationId) as Array<{target_channels_json: string}>;

    const channelSet = new Set<string>();
    for (const c of channels) {
      try {
        const parsed = JSON.parse(c.target_channels_json || '[]');
        if (Array.isArray(parsed)) {
          for (const ch of parsed) {
            if (typeof ch === 'string') channelSet.add(ch);
          }
        }
      } catch {
        // Malformed channel JSON is ignored rather than replaced with a default.
      }
    }

    return {
      activeCampaignsCount: Number(row?.cnt ?? 0),
      primaryChannels: Array.from(channelSet),
      // Spend is only knowable from recorded analytics observations.
      monthlySpendToDate: this.getMonthlySpendFromObservations(organizationId),
      hasCampaignData: channels.length > 0,
    };
  }

  /** Sums observed spend for the current month; 0 when nothing was observed. */
  private getMonthlySpendFromObservations(organizationId: string): number {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(value), 0) AS total FROM analytics_observations
         WHERE organization_id = ? AND metric_name = 'spend'
           AND time_window_start >= date('now', 'start of month')`
      )
      .get(organizationId) as {total: number} | undefined;

    // Connector-ingested ad spend lands in the normalized metric store.
    let connectorSpend = 0;
    try {
      const connectorRow = db
        .prepare(
          `SELECT COALESCE(SUM(value), 0) AS total FROM metric_observations
           WHERE organization_id = ? AND metric = 'spend'
             AND window_start >= date('now', 'start of month')`
        )
        .get(organizationId) as { total: number } | undefined;
      connectorSpend = Number(connectorRow?.total ?? 0);
    } catch {
      // Metric store is additive; ignore on pre-migration databases.
    }

    return Number(row?.total ?? 0) + connectorSpend;
  }

  /**
   * Detects if an external analysis is running on stale context
   */
  public isContextStale(organizationId: string, observedVersion: number): boolean {
    const latest = this.getContext(organizationId);
    return observedVersion < latest.version;
  }
}

/** JSON parsing that returns null instead of throwing on malformed data. */
function safeJson(value: string | null | undefined): any {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export const canonicalContextService = new CanonicalContextService();
