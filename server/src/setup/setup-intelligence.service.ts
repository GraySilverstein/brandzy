import { getDatabase } from '../db/connection.js';
import { connectorService } from '../connectors/connector.service.js';
import { entitlementService } from '../services/entitlements.service.js';
import { DiscoveryService } from '../discovery/assessment.service.js';

/**
 * Brandzy Setup Intelligence.
 *
 * A real system, not a widget: it continuously reads what Brandzy actually holds
 * for an organization — the onboarding profile, owner statements, connected
 * provider accounts, ingested products/orders/metrics, assessments and the
 * payment/subscription gate — and derives three things:
 *
 *  1. data readiness per domain (what is available, what is missing),
 *  2. capability readiness (what Brandzy can do right now, and why not),
 *  3. the next smallest step that unlocks the most value.
 *
 * Rules it never breaks:
 *  - It reads existing stores only. No duplicate business profile, no second
 *    memory system, no writes.
 *  - An absent value is reported as absent. Nothing is inferred, estimated or
 *    promoted: a hypothesis is never presented as a verified fact.
 *  - A missing integration never marks an unrelated capability unavailable.
 *  - Task-specific data needs are resolved per question, not from a global
 *    "onboarding completion" percentage. Integration count is not a progress
 *    metric and is never reported as one.
 */

export type DataDomainStatus = 'available' | 'partial' | 'missing';
export type CapabilityStatus = 'ready' | 'limited' | 'needs_info' | 'needs_auth' | 'unavailable';

export interface SetupDataSource {
  domain: 'business_profile' | 'store' | 'advertising' | 'email' | 'telemetry';
  label: string;
  status: DataDomainStatus;
  /** Human-readable sources Brandzy actually read, e.g. "WooCommerce · synced 2026-11-04". */
  sources: string[];
  /** What would fill the gap, in priority order. Never a demand. */
  missing: string[];
  lastSyncAt?: string;
}

export interface SetupCapability {
  id: string;
  label: string;
  status: CapabilityStatus;
  /** Plain-language reason grounded in the state above. No fake readiness. */
  reason: string;
  /** Domains this capability actually depends on. Unrelated gaps never appear. */
  dependsOn: SetupDataSource['domain'][];
}

export interface SetupNextStep {
  id: string;
  label: string;
  detail: string;
  kind: 'answer_question' | 'connect_source' | 'import_csv' | 'run_assessment' | 'complete_checkout' | 'none';
  /** Where the client can perform it: a workspace view, the Brain, or billing. */
  target: 'brain' | 'sources' | 'billing' | 'discovery';
  connectorId?: string;
}

export interface SetupState {
  organizationId: string;
  businessName: string;
  hasProfile: boolean;
  /** No global percentage: progress is per-capability, listed below. */
  statement: string;
  data: SetupDataSource[];
  capabilities: SetupCapability[];
  nextSteps: SetupNextStep[];
  activation: {
    paymentVerified: boolean;
    subscriptionActive: boolean;
    planId: string | null;
    /** Workspace entry is never gated on setup completeness. */
    workspaceReady: true;
  };
  computedAt: string;
}

function tableExists(db: ReturnType<typeof getDatabase>, name: string): boolean {
  try {
    const row = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) as
      | { name: string }
      | undefined;
    return Boolean(row);
  } catch {
    return false;
  }
}

function countWhere(
  db: ReturnType<typeof getDatabase>,
  table: string,
  where: string,
  ...params: Array<string | number>
): number {
  if (!tableExists(db, table)) return 0;
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...params) as {
      n: number;
    };
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

interface ConnectorFacts {
  byId: Map<string, { health: string; accounts: number; lastSyncAt?: string; displayName?: string }>;
}

function readConnectorFacts(organizationId: string): ConnectorFacts {
  const byId = new Map<ConnectorFacts['byId'] extends Map<string, infer V> ? string : never, any>();
  try {
    for (const view of connectorService.list(organizationId)) {
      const connected = view.accounts.filter((a) => a.status === 'connected' || a.status === 'degraded');
      const newest = connected
        .map((a) => a.lastSyncAt)
        .filter((v): v is string => Boolean(v))
        .sort()
        .pop();
      byId.set(view.connectorId, {
        health: view.health,
        accounts: connected.length,
        lastSyncAt: newest,
        displayName: connected[0]?.displayName,
      });
    }
  } catch {
    // A connector read failure leaves the domain "missing", never "available".
  }
  return { byId };
}

function measuredMetricCount(db: ReturnType<typeof getDatabase>, organizationId: string, connectorIds: string[]): number {
  if (!tableExists(db, 'metric_observations') || connectorIds.length === 0) return 0;
  try {
    const placeholders = connectorIds.map(() => '?').join(',');
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM metric_observations WHERE organization_id = ? AND connector_id IN (${placeholders})`
      )
      .get(organizationId, ...connectorIds) as { n: number };
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

export class SetupIntelligenceService {
  public static state(organizationId: string): SetupState {
    const db = getDatabase();

    // --- Business identity: the existing onboarding profile + owner statements.
    const profile = (
      tableExists(db, 'business_profiles')
        ? db
            .prepare(
              `SELECT business_name, industry, raw_context FROM business_profiles
               WHERE organization_id = ? ORDER BY version DESC LIMIT 1`
            )
            .get(organizationId)
        : undefined
    ) as { business_name?: string; industry?: string; raw_context?: string } | undefined;

    const onboardingFacts = countWhere(
      db,
      'business_facts',
      `organization_id = ? AND source = 'onboarding' AND is_active = 1`,
      organizationId
    );
    const ownerStatements = countWhere(
      db,
      'brain_facts',
      `organization_id = ? AND evidence_class = 'business_provided' AND superseded_by IS NULL`,
      organizationId
    );
    // Registration creates a skeletal profile (a name). A name alone is not a
    // business understanding: hasProfile means Brandzy holds at least one real
    // content record — an onboarding fact or an owner statement.
    const hasProfile = onboardingFacts > 0 || ownerStatements > 0;
    const hasSkeletalProfile = Boolean(profile?.business_name);

    // --- Connected providers, through the same views the Sources panel reads.
    const connectors = readConnectorFacts(organizationId);
    const storeIds = ['shopify', 'woocommerce'];
    const adsIds = ['meta_ads', 'google_ads'];
    const emailIds = ['klaviyo'];
    const storeConnected = storeIds.some((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0);
    const storeError = storeIds.some((id) => connectors.byId.get(id)?.health === 'error');
    const adsConnected = adsIds.some((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0);
    const adsError = adsIds.some((id) => connectors.byId.get(id)?.health === 'error');
    const emailConnected = emailIds.some((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0);
    const emailError = emailIds.some((id) => connectors.byId.get(id)?.health === 'error');
    const storeLastSync = storeIds
      .map((id) => connectors.byId.get(id)?.lastSyncAt)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop();

    // --- Ingested business records: orders, products, measured metrics.
    // commerce_orders holds Shopify webhook orders; provider_orders is the
    // provider-neutral mirror. The union view would double-count, so both
    // tables are counted separately.
    const orderCount =
      countWhere(db, 'provider_orders', `organization_id = ? AND cancelled_at IS NULL`, organizationId) +
      countWhere(db, 'commerce_orders', `organization_id = ? AND cancelled_at IS NULL`, organizationId);
    const productCount =
      countWhere(db, 'provider_products', `organization_id = ?`, organizationId) +
      countWhere(db, 'products', `organization_id = ?`, organizationId);
    const adsMetrics = measuredMetricCount(db, organizationId, adsIds);
    const emailMetrics = measuredMetricCount(db, organizationId, emailIds);
    const measuredRevenue = (() => {
      if (!tableExists(db, 'brain_facts')) return false;
      try {
        const row = db
          .prepare(
            `SELECT 1 AS ok FROM brain_facts
             WHERE organization_id = ? AND confidence = 'measured'
               AND (fact_key LIKE '%revenue%' OR fact_key LIKE '%sales%' OR fact_key LIKE '%turnover%' OR fact_key LIKE '%gmv%')
               AND superseded_by IS NULL LIMIT 1`
          )
          .get(organizationId) as { ok: number } | undefined;
        return Boolean(row);
      } catch {
        return false;
      }
    })();

    let hasAssessment = false;
    try {
      hasAssessment = DiscoveryService.list(organizationId, 1).length > 0;
    } catch {
      hasAssessment = false;
    }

    const payment = entitlementService.getPaymentState(organizationId);
    const subscription = entitlementService.getSubscriptionState(organizationId);

    // --- Data readiness per domain. Each domain stands on its own evidence.
    const data: SetupDataSource[] = [
      {
        domain: 'business_profile',
        label: 'Business profile',
        status: onboardingFacts > 0 ? 'available' : hasProfile || hasSkeletalProfile ? 'partial' : 'missing',
        sources: [
          ...(profile?.business_name ? [`Profile: ${profile.business_name}`] : []),
          ...(onboardingFacts > 0 ? [`${onboardingFacts} onboarding record${onboardingFacts === 1 ? '' : 's'}`] : []),
          ...(ownerStatements > 0 ? [`${ownerStatements} owner statement${ownerStatements === 1 ? '' : 's'}`] : []),
        ],
        missing:
          onboardingFacts > 0
            ? []
            : ['Business detail — the onboarding questionnaire, or one sentence in the Brain'],
      },
      {
        domain: 'store',
        label: 'Store data',
        status: orderCount > 0 ? 'available' : productCount > 0 || storeConnected ? 'partial' : 'missing',
        sources: [
          ...(storeConnected
            ? [
                `Connected: ${storeIds
                  .filter((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0)
                  .map((id) => connectors.byId.get(id)?.displayName || id)
                  .join(', ')}`,
              ]
            : []),
          ...(productCount > 0 ? [`${productCount} product record${productCount === 1 ? '' : 's'}`] : []),
          ...(orderCount > 0 ? [`${orderCount} order${orderCount === 1 ? '' : 's'} on record`] : []),
        ],
        missing:
          orderCount > 0
            ? []
            : productCount > 0 || storeConnected
              ? ['Order history — connect the store or sync to fill it in']
              : ['Store connection, a product CSV import, or manual sales figures'],
        ...(storeLastSync ? { lastSyncAt: storeLastSync } : {}),
      },
      {
        domain: 'advertising',
        label: 'Advertising data',
        status: adsMetrics > 0 ? 'available' : adsConnected ? 'partial' : 'missing',
        sources: adsConnected
          ? [
              `Connected: ${adsIds
                .filter((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0)
                .map((id) => connectors.byId.get(id)?.displayName || id)
                .join(', ')}`,
              ...(adsMetrics > 0 ? [`${adsMetrics} measured metric${adsMetrics === 1 ? '' : 's'}`] : ['No campaign metrics ingested yet']),
            ]
          : [],
        missing: adsMetrics > 0 ? [] : ['An authorized ad account, or recorded spend figures'],
      },
      {
        domain: 'email',
        label: 'Email marketing data',
        status: emailMetrics > 0 ? 'available' : emailConnected ? 'partial' : 'missing',
        sources: emailConnected
          ? [
              `Connected: ${emailIds
                .filter((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0)
                .map((id) => connectors.byId.get(id)?.displayName || id)
                .join(', ')}`,
              ...(emailMetrics > 0 ? [`${emailMetrics} measured metric${emailMetrics === 1 ? '' : 's'}`] : ['No campaign metrics ingested yet']),
            ]
          : [],
        missing: emailMetrics > 0 ? [] : ['A Klaviyo private key, or recorded campaign figures'],
      },
      {
        domain: 'telemetry',
        label: 'Reliability telemetry',
        status: 'available',
        sources: ['Internal application telemetry is always recorded'],
        missing: [],
      },
    ];

    const domainStatus = (domain: SetupDataSource['domain']): DataDomainStatus =>
      data.find((d) => d.domain === domain)?.status ?? 'missing';

    // --- Capability readiness. A missing integration only gates the capability
    // that genuinely reads from it — never anything else.
    const capabilities: SetupCapability[] = [
      {
        id: 'first_briefing',
        label: 'First business briefing',
        status: hasProfile ? 'ready' : 'needs_info',
        reason: hasProfile
          ? 'Brandzy holds a business profile and can brief from it.'
          : 'Brandzy has no business description yet — one sentence in the Brain is enough to start.',
        dependsOn: ['business_profile'],
      },
      {
        id: 'revenue_insight',
        label: 'Revenue and growth analysis',
        status:
          orderCount > 0 || measuredRevenue
            ? 'ready'
            : productCount > 0 || storeConnected || ownerStatements > 0
              ? 'limited'
              : 'needs_info',
        reason:
          orderCount > 0 || measuredRevenue
            ? 'Measured sales records exist, so growth is computed from them.'
            : productCount > 0 || storeConnected
              ? 'Catalogue or store connection exists but no order history yet — revenue stays unknown, not estimated.'
              : 'No sales records of any kind yet. Brandzy will not invent a revenue figure.',
        dependsOn: ['store', 'business_profile'],
      },
      {
        id: 'campaign_insight',
        label: 'Advertising performance',
        status: adsMetrics > 0 ? 'ready' : adsError ? 'needs_auth' : adsConnected ? 'limited' : 'needs_info',
        reason: adsMetrics > 0
          ? 'Measured campaign metrics exist.'
          : adsError
            ? 'The ad account connection failed its last check — reconnect it before trusting its numbers.'
            : adsConnected
              ? 'The ad account is connected but no campaign metrics have been ingested yet.'
              : 'No ad account is connected and no spend figures are on record.',
        dependsOn: ['advertising'],
      },
      {
        id: 'email_insight',
        label: 'Email marketing performance',
        status: emailMetrics > 0 ? 'ready' : emailError ? 'needs_auth' : emailConnected ? 'limited' : 'needs_info',
        reason: emailMetrics > 0
          ? 'Measured email campaign metrics exist.'
          : emailError
            ? 'The email connection failed its last check — reconnect it before trusting its numbers.'
            : emailConnected
              ? 'The email source is connected but no campaign metrics have been ingested yet.'
              : 'No email source is connected and no campaign figures are on record.',
        dependsOn: ['email'],
      },
      {
        id: 'catalog_insight',
        label: 'Catalogue and product insight',
        status: productCount > 0 ? 'ready' : storeConnected ? 'limited' : 'needs_info',
        reason:
          productCount > 0
            ? 'Product records exist.'
            : storeConnected
              ? 'A store is connected but its catalogue has not been synced yet.'
              : 'No product records yet — connect a store, import the product CSV, or describe the catalogue.',
        dependsOn: ['store'],
      },
      {
        id: 'governance_review',
        label: 'Governance and compliance review',
        status: hasAssessment ? 'ready' : 'limited',
        reason: hasAssessment
          ? 'A scored assessment exists to ground the review.'
          : 'The regulatory library is available; a Business Discovery assessment would ground the review in this business.',
        dependsOn: ['business_profile'],
      },
      {
        id: 'operational_sync',
        label: 'Data sync and imports',
        status: storeError || adsError || emailError ? 'needs_auth' : payment.verified && subscription.active ? 'ready' : 'unavailable',
        reason:
          storeError || adsError || emailError
            ? 'At least one connection failed its last check — reconnect it before the next sync.'
            : payment.verified && subscription.active
              ? 'Checkout is verified, so syncs and imports may run.'
              : 'Syncs and imports process operational data, which requires a verified checkout first.',
        dependsOn: ['store', 'advertising', 'email'],
      },
    ];

    // --- Next steps: the smallest unlocks first, at most three. Never a wall.
    const nextSteps: SetupNextStep[] = [];
    if (!hasProfile) {
      nextSteps.push({
        id: 'describe_business',
        label: 'Tell Brandzy what your business does',
        detail: 'One sentence in the Business Brain — what you sell and who buys it.',
        kind: 'answer_question',
        target: 'brain',
      });
    }
    if (domainStatus('store') === 'missing') {
      nextSteps.push({
        id: 'connect_store',
        label: 'Connect your store — or import the product CSV',
        detail: 'Shopify and WooCommerce verify before anything is stored; the CSV import works without any account.',
        kind: 'connect_source',
        target: 'sources',
        connectorId: 'shopify',
      });
    } else if (orderCount === 0 && (storeConnected || productCount > 0)) {
      nextSteps.push({
        id: 'sync_store',
        label: 'Run a store sync',
        detail: 'The connection exists but no order history has been ingested yet.',
        kind: 'connect_source',
        target: 'sources',
        connectorId: storeConnected ? storeIds.find((id) => (connectors.byId.get(id)?.accounts ?? 0) > 0) : 'shopify',
      });
    }
    if (domainStatus('store') !== 'missing' && !measuredRevenue && ownerStatements === 0) {
      nextSteps.push({
        id: 'state_revenue',
        label: 'State last month’s revenue, roughly',
        detail: 'A stated figure is labelled as yours — Brandzy never upgrades it to a measured fact.',
        kind: 'answer_question',
        target: 'brain',
      });
    }
    if (!payment.verified || !subscription.active) {
      nextSteps.push({
        id: 'complete_checkout',
        label: 'Complete checkout to unlock syncs and imports',
        detail: 'Browsing, the Brain and discovery stay available; only operational data processing waits on payment.',
        kind: 'complete_checkout',
        target: 'billing',
      });
    } else if (!hasAssessment) {
      nextSteps.push({
        id: 'run_assessment',
        label: 'Run a Business Discovery assessment',
        detail: 'A scored, evidence-labelled baseline in about ten minutes.',
        kind: 'run_assessment',
        target: 'discovery',
      });
    }
    const trimmed = nextSteps.slice(0, 3);

    const readyCount = capabilities.filter((c) => c.status === 'ready').length;
    const statement = hasProfile
      ? `Brandzy holds ${onboardingFacts} onboarding record${onboardingFacts === 1 ? '' : 's'} and ${ownerStatements} owner statement${ownerStatements === 1 ? '' : 's'}; ${readyCount} of ${capabilities.length} capabilities are ready, and nothing is blocked on setup completeness.`
      : hasSkeletalProfile
        ? 'Brandzy holds only your workspace name so far — describe the business in one sentence and the first briefing follows.'
        : 'Brandzy has no business information for this workspace yet — describe it in one sentence and the first briefing follows.';

    return {
      organizationId,
      businessName: profile?.business_name || 'Your business',
      hasProfile,
      statement,
      data,
      capabilities,
      nextSteps: trimmed,
      activation: {
        paymentVerified: payment.verified,
        subscriptionActive: subscription.active,
        planId: subscription.planId,
        workspaceReady: true,
      },
      computedAt: new Date().toISOString(),
    };
  }

  /**
   * Task-specific data dependencies: which evidence a question genuinely needs
   * and the honest ways to supply it. Used by the Brain when it must decline
   * to answer for lack of data. Never a global completion percentage.
   */
  public static dataNeed(
    organizationId: string,
    kind: 'revenue' | 'orders' | 'campaigns' | 'email' | 'products'
  ): { has: boolean; options: Array<{ kind: SetupNextStep['kind']; label: string; target: SetupNextStep['target']; connectorId?: string }> } {
    const state = SetupIntelligenceService.state(organizationId);
    const domainFor: Record<typeof kind, SetupDataSource['domain']> = {
      revenue: 'store',
      orders: 'store',
      campaigns: 'advertising',
      email: 'email',
      products: 'store',
    };
    const domain = state.data.find((d) => d.domain === domainFor[kind]);
    const has = domain?.status === 'available';
    const options: Array<{ kind: SetupNextStep['kind']; label: string; target: SetupNextStep['target']; connectorId?: string }> = [];
    if (kind === 'revenue' || kind === 'orders') {
      options.push(
        { kind: 'connect_source', label: 'Connect Shopify or WooCommerce', target: 'sources', connectorId: 'shopify' },
        { kind: 'import_csv', label: 'Import the product/order CSV', target: 'sources' },
        { kind: 'answer_question', label: 'State the figure — Brandzy labels it as yours', target: 'brain' }
      );
    } else if (kind === 'campaigns') {
      options.push(
        { kind: 'connect_source', label: 'Connect Meta Ads or Google Ads', target: 'sources', connectorId: 'meta_ads' },
        { kind: 'answer_question', label: 'State spend and results — Brandzy labels them as yours', target: 'brain' }
      );
    } else if (kind === 'email') {
      options.push(
        { kind: 'connect_source', label: 'Connect Klaviyo', target: 'sources', connectorId: 'klaviyo' },
        { kind: 'answer_question', label: 'State campaign figures — Brandzy labels them as yours', target: 'brain' }
      );
    } else {
      options.push(
        { kind: 'connect_source', label: 'Connect Shopify or WooCommerce', target: 'sources', connectorId: 'shopify' },
        { kind: 'import_csv', label: 'Import the product CSV', target: 'sources' },
        { kind: 'answer_question', label: 'Describe the catalogue in the Brain', target: 'brain' }
      );
    }
    return { has, options: has ? [] : options };
  }
}
