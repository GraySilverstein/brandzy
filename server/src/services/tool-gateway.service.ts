import { z } from 'zod';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { BusinessIntelligenceService } from './bi.service.js';
import { ProductService } from './product.service.js';
import { ShopifyService } from './shopify.service.js';
import { ShopifyWebhookService } from './shopify-webhook.service.js';
import { AnalyticsService } from './analytics.service.js';
import { OpportunityService } from './opportunity.service.js';
import { CampaignService } from './campaign.service.js';
import { ScheduleService } from './schedule.service.js';
import { MotionService } from './motion.service.js';
import { StrategyService } from './strategy.service.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { commandIntentService } from './command-intent.service.js';
import type { ToolCallRequest, ToolDeclaration } from '../adapters/ai/ai-provider.interface.js';

/**
 * Central Brandzy Tool Gateway (Gemini function-calling backend).
 *
 * Principle: Gemini reasons and proposes; Brandzy executes. The model NEVER
 * receives tenant IDs, user IDs, or permissions — identity comes exclusively
 * from the authenticated server-side session passed in `ctx`. Unknown tools
 * are rejected, arguments are Zod-validated, every execution is audit-logged,
 * and external actions (publish/spend/billing) are NOT registered here:
 * publication flows through the approval-bound schedule pipeline only.
 */
export type ToolRisk = 'read' | 'prepare' | 'external';

export interface GatewayContext {
  organizationId: string;
  userId: string;
  correlationId?: string;
}

interface GatewayTool extends ToolDeclaration {
  risk: ToolRisk;
  requiredRole: Array<'owner' | 'admin' | 'marketer' | 'viewer'>;
  argSchema: z.ZodType<any>;
  run: (ctx: GatewayContext, args: any) => Promise<unknown>;
}

const shopifyService = new ShopifyService();
const shopifyWebhookService = new ShopifyWebhookService();
const analyticsService = new AnalyticsService();
const opportunityService = new OpportunityService();
const campaignService = new CampaignService();
const scheduleService = new ScheduleService();

function redact<T>(value: T): T {
  // Shallow secret scrub for tool results crossing into model context.
  if (Array.isArray(value)) return value.map(redact) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|secret|password|credential|api[_-]?key/i.test(k)) out[k] = '[redacted]';
      else out[k] = redact(v);
    }
    return out as T;
  }
  return value;
}

const TOOLS: GatewayTool[] = [
  {
    name: 'get_business_profile',
    description: 'Read the canonical business profile: identity, brand voice, audiences, goals, constraints.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: (ctx) => Promise.resolve(redact(BusinessIntelligenceService.getCanonicalProfile(ctx.organizationId))),
  },
  {
    name: 'get_business_goals',
    description: 'Read current marketing strategies and their objectives; states explicitly when none exist.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: async (ctx) => {
      const strategies = StrategyService.listStrategies(ctx.organizationId);
      return { count: strategies.length, strategies: redact(strategies.slice(0, 3)) };
    },
  },
  {
    name: 'get_store_overview',
    description: 'Shopify connection state, catalogue size, and sync status. Never invents store metrics.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: async (ctx) => {
      const connection = shopifyService.getConnectionState(ctx.organizationId);
      const products = ProductService.listProducts(ctx.organizationId, { limit: 1 });
      const sync = shopifyWebhookService.getSyncStatus(ctx.organizationId);
      return redact({ connection, productCount: (products as any)?.total ?? (products as any[])?.length ?? 0, sync });
    },
  },
  {
    name: 'get_product_details',
    description: 'Verified catalogue record for one product (price, currency, inventory, category).',
    parameters: { type: 'object', properties: { productId: { type: 'string' } }, required: ['productId'] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ productId: z.string().min(1) }),
    run: (ctx, args) => Promise.resolve(redact(ProductService.getProduct(ctx.organizationId, args.productId))),
  },
  {
    name: 'get_inventory_levels',
    description: 'Inventory quantities across the verified catalogue (paginated).',
    parameters: { type: 'object', properties: { limit: { type: 'number' }, offset: { type: 'number' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ limit: z.number().int().min(1).max(100).default(20), offset: z.number().int().min(0).default(0) }),
    run: (ctx, args) => Promise.resolve(redact(ProductService.listProducts(ctx.organizationId, args))),
  },
  {
    name: 'get_orders_summary',
    description: 'Aggregated sales telemetry from ingested observations, with explicit source currency. States when data is sparse.',
    parameters: { type: 'object', properties: { startDate: { type: 'string' }, endDate: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ startDate: z.string().optional(), endDate: z.string().optional() }),
    run: (ctx, args) => analyticsService.getPerformanceSummary(ctx.organizationId, args),
  },
  {
    name: 'get_sales_summary',
    description: 'Alias of order telemetry for revenue-focused questions.',
    parameters: { type: 'object', properties: { startDate: { type: 'string' }, endDate: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ startDate: z.string().optional(), endDate: z.string().optional() }),
    run: (ctx, args) => analyticsService.getPerformanceSummary(ctx.organizationId, args),
  },
  {
    name: 'get_conversion_metrics',
    description: 'Calculated KPIs (CTR, CPC, CPA, ROAS) derived only from ingested observations.',
    parameters: { type: 'object', properties: { campaignId: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ campaignId: z.string().optional() }),
    run: (ctx, args) => analyticsService.getPerformanceSummary(ctx.organizationId, args),
  },
  {
    name: 'compare_periods',
    description: 'Compare two time windows of ingested telemetry.',
    parameters: {
      type: 'object',
      properties: {
        periodAStart: { type: 'string' }, periodAEnd: { type: 'string' },
        periodBStart: { type: 'string' }, periodBEnd: { type: 'string' },
      },
      required: ['periodAStart', 'periodAEnd', 'periodBStart', 'periodBEnd'],
    },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({
      periodAStart: z.string().min(4), periodAEnd: z.string().min(4),
      periodBStart: z.string().min(4), periodBEnd: z.string().min(4),
    }),
    run: async (ctx, args) => {
      const [a, b] = await Promise.all([
        analyticsService.getPerformanceSummary(ctx.organizationId, { startDate: args.periodAStart, endDate: args.periodAEnd }),
        analyticsService.getPerformanceSummary(ctx.organizationId, { startDate: args.periodBStart, endDate: args.periodBEnd }),
      ]);
      return { periodA: a, periodB: b };
    },
  },
  {
    name: 'get_customer_segments',
    description: 'Opportunity-ranked customer/audience signals from the intelligence engine.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: (ctx) => Promise.resolve(redact(opportunityService.listOpportunities(ctx.organizationId))),
  },
  {
    name: 'analyse_buying_patterns',
    description: 'Evidence-backed buying-pattern notes from scanned opportunities.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: async (ctx) => {
      const opps = opportunityService.listOpportunities(ctx.organizationId) as any[];
      return {
        sampleSize: opps.length,
        patterns: opps.slice(0, 10).map((o) => ({ id: o.id, title: o.title, score: o.priorityScore ?? o.score ?? null })),
        speculative: opps.length === 0,
      };
    },
  },
  {
    name: 'get_campaign_history',
    description: 'Campaign lifecycle records for this organization.',
    parameters: { type: 'object', properties: { status: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ status: z.string().optional() }),
    run: (ctx, args) => campaignService.listCampaigns(ctx.organizationId, args.status as any),
  },
  {
    name: 'get_campaign_performance',
    description: 'Telemetry-derived performance for one campaign. Honest about sparse data.',
    parameters: { type: 'object', properties: { campaignId: { type: 'string' } }, required: ['campaignId'] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ campaignId: z.string().min(1) }),
    run: (ctx, args) => analyticsService.getPerformanceSummary(ctx.organizationId, { campaignId: args.campaignId }),
  },
  {
    name: 'create_campaign_draft',
    description: 'Create a DRAFT campaign (never scheduled, never published). Owner approval still required later.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' }, objective: { type: 'string' }, targetAudience: { type: 'string' },
        targetChannels: { type: 'array', items: { type: 'string' } }, productIds: { type: 'array', items: { type: 'string' } },
        budgetAllocated: { type: 'number' }, currency: { type: 'string' }, startDate: { type: 'string' }, endDate: { type: 'string' },
      },
      required: ['name', 'objective'],
    },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({
      name: z.string().min(3).max(140),
      objective: z.string().min(10).max(2000),
      targetAudience: z.string().max(500).default('Unconfirmed — define before approval'),
      targetChannels: z.array(z.string()).max(6).default([]),
      productIds: z.array(z.string()).max(50).default([]),
      budgetAllocated: z.number().nonnegative().default(0),
      currency: z.string().length(3).default('INR'),
      startDate: z.string().min(4).default('unconfirmed'),
      endDate: z.string().min(4).default('unconfirmed'),
    }),
    run: (ctx, args) => campaignService.createCampaign(ctx.organizationId, ctx.userId, args, ctx.correlationId),
  },
  {
    name: 'propose_price_change',
    description:
      'Queue a governed Shopify price change for ONE product in the synced catalogue. It is only PROPOSED: the owner must approve it in the app before anything is sent to Shopify. Never claim the price was changed.',
    parameters: {
      type: 'object',
      properties: {
        productTitle: { type: 'string', description: 'Exact catalogue product title.' },
        newPrice: { type: 'number', description: 'Target price as a number in the store currency.' },
      },
      required: ['productTitle', 'newPrice'],
    },
    risk: 'prepare',
    requiredRole: ['owner', 'admin'],
    argSchema: z.object({
      productTitle: z.string().min(2).max(200),
      newPrice: z.number().nonnegative().max(1_000_000),
    }),
    run: (ctx, args) => {
      const queued = commandIntentService.proposePriceChange({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        productQuery: args.productTitle,
        newPrice: args.newPrice,
        command: `Set ${args.productTitle} price to ${args.newPrice}`,
        correlationId: ctx.correlationId,
      });
      return Promise.resolve({
        queuedForApproval: true,
        actionId: queued.action.id,
        status: queued.action.status,
        product: queued.product.title,
        currentPrice: queued.product.price,
        requestedPrice: args.newPrice,
        note: 'Proposed only. Nothing has been sent to Shopify; the owner must approve this action.',
      });
    },
  },
  {
    name: 'generate_creative_brief',
    description: 'AI-drafted creative brief grounded in business context (1 AI call, metered). Draft only.',
    parameters: { type: 'object', properties: { campaignName: { type: 'string' }, channel: { type: 'string' } }, required: ['campaignName'] },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({ campaignName: z.string().min(3).max(140), channel: z.string().max(40).default('general') }),
    run: (ctx, args) =>
      AIOrchestratorService.meteredCall({
        organizationId: ctx.organizationId,
        kind: 'generateText',
        promptChars: args.campaignName.length,
        correlationId: ctx.correlationId,
        runWith: () => AIOrchestratorService.generateCreativeCopy(ctx.organizationId, {
          campaignName: args.campaignName, channel: args.channel,
          assetType: 'brief', targetAudience: 'primary segment',
        }),
      }),
  },
  {
    name: 'generate_campaign_copy',
    description: 'AI-drafted campaign copy for a channel (1 AI call, metered). Draft only, never published.',
    parameters: { type: 'object', properties: { campaignName: { type: 'string' }, channel: { type: 'string' } }, required: ['campaignName', 'channel'] },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({ campaignName: z.string().min(3).max(140), channel: z.string().max(40) }),
    run: (ctx, args) =>
      AIOrchestratorService.meteredCall({
        organizationId: ctx.organizationId,
        kind: 'generateText',
        promptChars: args.campaignName.length,
        correlationId: ctx.correlationId,
        runWith: () => AIOrchestratorService.generateCreativeCopy(ctx.organizationId, {
          campaignName: args.campaignName, channel: args.channel,
          assetType: 'post', targetAudience: 'primary segment',
        }),
      }),
  },
  {
    name: 'get_social_accounts',
    description: 'Connected social/commerce integrations (provider, status). Credentials are never exposed.',
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({}),
    run: (ctx) => Promise.resolve(redact(getDatabase()
      .prepare(`SELECT provider, status, store_domain, last_sync_at FROM integrations WHERE organization_id = ?`)
      .all(ctx.organizationId))),
  },
  {
    name: 'get_content_calendar',
    description: 'Scheduled publishing calendar entries.',
    parameters: { type: 'object', properties: { startDate: { type: 'string' }, endDate: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ startDate: z.string().optional(), endDate: z.string().optional() }),
    run: (ctx, args) => scheduleService.getCalendarEvents(ctx.organizationId, args.startDate, args.endDate),
  },
  {
    name: 'create_video_storyboard',
    description: 'Product-grounded Motion Studio storyboard (AI call, metered; video credits untouched).',
    parameters: { type: 'object', properties: { productId: { type: 'string' } }, required: ['productId'] },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({ productId: z.string().min(1) }),
    run: (ctx, args) => MotionService.planStoryboard(ctx.organizationId, ctx.userId, args.productId, ctx.correlationId),
  },
  {
    name: 'request_video_generation',
    description: 'Request final video rendering. FAILS CLOSED until a render provider is configured; never consumes credits when unavailable.',
    parameters: { type: 'object', properties: { storyboardRef: { type: 'string' } }, required: [] },
    risk: 'external',
    requiredRole: ['owner', 'admin'],
    argSchema: z.object({ storyboardRef: z.string().optional() }),
    run: () => MotionService.requestVideo(),
  },
  {
    name: 'generate_business_report',
    description: 'Narrative business report from profile, telemetry, and opportunities (AI call, metered).',
    parameters: { type: 'object', properties: { focus: { type: 'string' } }, required: [] },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({ focus: z.string().max(300).default('overall performance') }),
    run: (ctx, args) =>
      AIOrchestratorService.meteredCall({
        organizationId: ctx.organizationId,
        kind: 'generateText',
        promptChars: args.focus.length,
        correlationId: ctx.correlationId,
        runWith: (adapter) =>
          adapter.generateText(
            `Write a concise business performance report (focus: ${args.focus}). Ground every claim in the provided context; mark unknowns as unknown.\n${JSON.stringify(redact(BusinessIntelligenceService.getCanonicalProfile(ctx.organizationId))).slice(0, 4000)}`,
            { maxTokens: 1500 }
          ),
      }),
  },
  {
    name: 'create_performance_summary',
    description: 'Deterministic telemetry summary (no AI call, no hallucination risk).',
    parameters: { type: 'object', properties: { campaignId: { type: 'string' } }, required: [] },
    risk: 'read',
    requiredRole: ['owner', 'admin', 'marketer', 'viewer'],
    argSchema: z.object({ campaignId: z.string().optional() }),
    run: (ctx, args) => analyticsService.getPerformanceSummary(ctx.organizationId, args),
  },
  {
    name: 'create_approval_request',
    description: 'Move a draft campaign to review (requests owner approval). Approval itself stays human.',
    parameters: { type: 'object', properties: { campaignId: { type: 'string' } }, required: ['campaignId'] },
    risk: 'prepare',
    requiredRole: ['owner', 'admin', 'marketer'],
    argSchema: z.object({ campaignId: z.string().min(1) }),
    run: (ctx, args) => campaignService.transitionCampaignStatus(ctx.organizationId, args.campaignId, ctx.userId, 'review', undefined, ctx.correlationId),
  },
  {
    name: 'schedule_approved_campaign',
    description: 'Schedule an already-APPROVED campaign asset. The schedule service revalidates approval at execution; unapproved work is refused.',
    parameters: {
      type: 'object',
      properties: {
        campaignId: { type: 'string' }, assetId: { type: 'string' },
        channel: { type: 'string' }, scheduledTime: { type: 'string' }, title: { type: 'string' },
      },
      required: ['campaignId', 'assetId', 'channel', 'scheduledTime'],
    },
    risk: 'external',
    requiredRole: ['owner', 'admin'],
    argSchema: z.object({
      campaignId: z.string().min(1), assetId: z.string().min(1),
      channel: z.enum(['instagram', 'facebook', 'email', 'general']),
      scheduledTime: z.string().min(4), title: z.string().max(200).optional(),
    }),
    run: (ctx, args) => scheduleService.scheduleAsset(ctx.organizationId, ctx.userId, args, ctx.correlationId),
  },
];

export function listToolDeclarations(): ToolDeclaration[] {
  return TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export function getToolRisk(name: string): ToolRisk | null {
  return TOOLS.find((t) => t.name === name)?.risk ?? null;
}

export class ToolGatewayService {
  /**
   * Execute one model-proposed call. Identity and tenant come from `ctx`
   * (the authenticated session) — never from model output. Unknown tools,
   * invalid arguments, and role violations throw; tool-level failures are
   * returned as { ok: false } payloads so the model can recover honestly.
   */
  public static async execute(ctx: GatewayContext, call: ToolCallRequest, callerRole: string): Promise<unknown> {
    const tool = TOOLS.find((t) => t.name === call.name);
    if (!tool) {
      auditService.log({
        organizationId: ctx.organizationId, userId: ctx.userId, action: 'tool.rejected_unknown',
        entityType: 'tool', entityId: String(call.name), correlationId: ctx.correlationId,
        details: { proposedArgs: Object.keys(call.args || {}) },
      });
      throw new Error(`Unknown tool '${call.name}' rejected. The model may only use registered Brandzy tools.`);
    }
    if (!tool.requiredRole.includes(callerRole as any)) {
      throw new Error(`Role '${callerRole}' may not invoke '${call.name}'. Required: ${tool.requiredRole.join(', ')}.`);
    }
    const parsed = tool.argSchema.safeParse(call.args ?? {});
    if (!parsed.success) {
      throw new Error(`Invalid arguments for '${call.name}': ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
    const started = Date.now();
    try {
      const result = await tool.run(ctx, parsed.data);
      auditService.log({
        organizationId: ctx.organizationId, userId: ctx.userId, action: 'tool.executed',
        entityType: 'tool', entityId: call.name, correlationId: ctx.correlationId,
        details: { risk: tool.risk, durationMs: Date.now() - started },
      });
      return { ok: true, result: redact(result) };
    } catch (err: any) {
      auditService.log({
        organizationId: ctx.organizationId, userId: ctx.userId, action: 'tool.failed',
        entityType: 'tool', entityId: call.name, correlationId: ctx.correlationId,
        details: { risk: tool.risk, error: String(err?.message || err).slice(0, 300) },
      });
      // Tool-level failure is data for the model, not a crash.
      return { ok: false, error: String(err?.message || err).slice(0, 500) };
    }
  }
}

export const toolGatewayService = ToolGatewayService;
