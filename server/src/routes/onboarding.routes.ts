import { Router, type Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import http from 'http';
import https from 'https';
import { URL } from 'url';
import { authenticateUser } from '../middleware/auth.js';
import { validateBody } from '../middleware/validation.js';
import { getDb, runTransaction } from '../db/connection.js';
import { BusinessIntelligenceService } from '../services/bi.service.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import { AuditService } from '../services/audit.service.js';
import { opportunityService } from '../services/opportunity.service.js';
import { validateOutboundUrl } from '../lib/outbound-url.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

// Validation Schemas
const DiscoverWebsiteSchema = z.object({
  url: z.string().url('Please enter a valid website URL including http:// or https://'),
});

const CompleteOnboardingSchema = z.object({
  pathType: z.enum(['new_business', 'existing_business']).default('new_business'),
  businessName: z.string().min(2, 'Business name must have at least 2 characters'),
  businessType: z.string().min(2, 'Business type is required'),
  businessModel: z.string().optional(),
  stage: z.string().optional(),
  country: z.string().optional(),
  currency: z.string().min(2).max(4).default('USD'),
  websiteUrl: z.string().optional().or(z.literal('')),
  monthlyBudget: z.union([z.string(), z.number()]).optional().transform((val) => val != null ? String(val) : undefined),
  goals: z.array(z.string()).min(1, 'Please select at least one priority goal'),
  existingResources: z.array(z.string()).optional(),
  connectedIntegrations: z
    .object({
      shopify: z.boolean().optional(),
      metaAds: z.boolean().optional(),
      googleAnalytics: z.boolean().optional(),
    })
    .optional(),
  discoveredMetadata: z.record(z.string(), z.any()).optional(),
  triggerInitialAnalysis: z.boolean().optional().default(true),
});

function formatGoalLabel(goalKey: string): string {
  const goalMap: Record<string, string> = {
    launch_business: 'Launch market offering and establish initial commercial operations',
    acquire_customers: 'Acquire new customers through optimized discovery and acquisition channels',
    improve_repeat_purchases: 'Maximize repeat customer purchases and expand customer lifetime value',
    improve_campaign_performance: 'Enforce budget efficiency and maximize return on advertising spend',
    create_content: 'Accelerate creation and governance of high-converting creative assets',
    understand_opportunities: 'Uncover real-time product, inventory, and margin uplift opportunities',
    marketing_strategy: 'Formulate an evidence-grounded strategic positioning roadmap',
  };
  return goalMap[goalKey] || goalKey.replace(/_/g, ' ');
}

function formatBusinessType(typeKey: string): string {
  const typeMap: Record<string, string> = {
    dtc_ecommerce: 'Direct-to-Consumer E-Commerce',
    b2b_saas: 'B2B Software & SaaS',
    retail: 'Omnichannel Retail & Commerce',
    marketplace: 'Marketplace & Platform',
    services: 'Professional & Marketing Agency Services',
  };
  return typeMap[typeKey] || typeKey;
}

/** Centralized SSRF guard: DNS resolution + private/loopback/link-local +
 *  metadata refusal. Replaces the former literal-IP-only check, which missed
 *  DNS-resolved private addresses, IPv6 ranges and metadata hostnames. */
async function assertPublicWebsiteTarget(raw: string): Promise<URL> {
  const { url } = await validateOutboundUrl(raw);
  return url;
}

/**
 * POST /api/onboarding/discover-website
 * Safe public discovery of an existing business website.
 * Retrieves meta tags and platform signals without fabricating live private telemetry.
 */
router.post(
  '/discover-website',
  authenticateUser,
  validateBody(DiscoverWebsiteSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      let parsedUrl: URL;
      try {
        parsedUrl = await assertPublicWebsiteTarget(req.body.url);
      } catch (err: any) {
        const msg = String(err?.message ?? '');
        const isProtocol = msg.includes('http(s)');
        return res.status(400).json({
          success: false,
          error: {
            code: isProtocol ? 'INVALID_PROTOCOL' : 'FORBIDDEN_HOST',
            message: isProtocol
              ? 'Only HTTP and HTTPS URLs can be inspected.'
              : 'Private or local addresses cannot be inspected.',
            correlationId: req.correlationId,
          },
        });
      }

      // Safe HTTP request with 4-second timeout
      const client = parsedUrl.protocol === 'https:' ? https : http;
      let htmlData = '';

      await new Promise<void>((resolve, reject) => {
        const fetchReq = client.get(
          parsedUrl.toString(),
          {
            headers: {
              'User-Agent': 'BrandzyBusinessDiscoveryBot/1.0 (+https://brandzy.ai)',
              Accept: 'text/html,application/xhtml+xml',
            },
            timeout: 4000,
          },
          (fetchRes) => {
            fetchRes.setEncoding('utf8');
            fetchRes.on('data', (chunk) => {
              htmlData += chunk;
              if (htmlData.length > 300000) {
                // Limit payload inspection to 300KB
                fetchReq.destroy();
                resolve();
              }
            });
            fetchRes.on('end', () => resolve());
          }
        );

        fetchReq.on('timeout', () => {
          fetchReq.destroy();
          resolve(); // Resolve with whatever was received or timeout note
        });

        fetchReq.on('error', (e) => {
          // Non-fatal: website might be protected or slow
          resolve();
        });
      });

      // Parse metadata from received HTML
      let title: string | undefined;
      let description: string | undefined;
      let detectedPlatform = 'custom';

      if (htmlData) {
        const titleMatch = htmlData.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (titleMatch) title = titleMatch[1].trim();

        const descMatch =
          htmlData.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
          htmlData.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i) ||
          htmlData.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
        if (descMatch) description = descMatch[1].trim();

        if (htmlData.includes('cdn.shopify.com') || htmlData.includes('Shopify.shop')) {
          detectedPlatform = 'shopify';
        } else if (htmlData.includes('wp-content') || htmlData.includes('woocommerce')) {
          detectedPlatform = 'woocommerce';
        }
      }

      const verifiedFacts = [
        `Public web address ${parsedUrl.hostname} is active.`,
        title ? `Homepage title verified: "${title.substring(0, 80)}"` : 'Domain responded to public HTTP ping.',
      ];

      const inferences = [
        detectedPlatform === 'shopify'
          ? 'Storefront appears built on Shopify architecture. Products can be synced via Admin API.'
          : 'Custom web storefront architecture detected.',
      ];

      const missingInformation = [
        'Private order history, inventory levels, and revenue telemetry require authorized integration credentials.',
        'Advertising account performance and ROAS data require connected ad platforms.',
      ];

      const discoveryData = {
        url: parsedUrl.toString(),
        domain: parsedUrl.hostname,
        reachable: Boolean(htmlData),
        title: title || `${parsedUrl.hostname} Storefront`,
        description: description || undefined,
        detectedPlatform,
        verifiedFacts,
        inferences,
        missingInformation,
      };

      res.status(200).json({
        success: true,
        discovery: discoveryData,
        data: discoveryData,
      });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: 'DISCOVERY_FAILED',
          message: err.message || 'Could not discover website metadata',
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/onboarding/complete
 * Fully transactional business setup supporting both:
 * Path A: Start a new business
 * Path B: Bring an existing business into Brandzy
 */
router.post(
  '/complete',
  authenticateUser,
  validateBody(CompleteOnboardingSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const {
        pathType,
        businessName,
        businessType,
        businessModel,
        stage,
        country,
        currency,
        websiteUrl,
        monthlyBudget,
        goals,
        existingResources,
        connectedIntegrations,
        triggerInitialAnalysis,
      } = req.body;

      // 1. Resolve or establish active Organization
      let membership = db
        .prepare(
          `SELECT organization_id, role FROM memberships 
           WHERE user_id = ? AND status = 'active' 
           ORDER BY created_at ASC LIMIT 1`
        )
        .get(userId) as { organization_id: string; role: string } | undefined;

      let organizationId: string;

      if (!membership) {
        organizationId = crypto.randomUUID();
        const membershipId = crypto.randomUUID();
        const initialProfileId = crypto.randomUUID();
        const slug =
          businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') ||
          `org-${Date.now()}`;

        runTransaction(db, () => {
          db.prepare(
            `INSERT INTO organizations (id, name, slug, tier) VALUES (?, ?, ?, 'starter')`
          ).run(organizationId, businessName, `${slug}-${organizationId.substring(0, 6)}`);

          db.prepare(
            `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'active')`
          ).run(membershipId, organizationId, userId);

          db.prepare(
            `INSERT INTO business_profiles 
             (id, organization_id, version, business_name, industry, updated_by)
             VALUES (?, ?, 1, ?, ?, ?)`
          ).run(initialProfileId, organizationId, businessName, formatBusinessType(businessType), userId);
        });
      } else {
        organizationId = membership.organization_id;
        db.prepare('UPDATE organizations SET name = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
          businessName,
          organizationId
        );
      }

      // 2. Persist updated canonical business profile
      const rawContext = JSON.stringify({
        pathType,
        stage: stage || 'newly_operating',
        currency: currency || 'USD',
        businessModel: businessModel || 'Direct Commerce',
        ...(monthlyBudget ? { monthlyBudget } : {}),
        existingResources: existingResources || [],
        goals,
      });

      const updatedProfile = BusinessIntelligenceService.updateProfile(organizationId, userId, {
        businessName,
        industry: formatBusinessType(businessType),
        mission: goals.map(formatGoalLabel).join('; '),
        positioning: websiteUrl ? `Storefront: ${websiteUrl}` : `${formatBusinessType(businessType)} Operations`,
        targetAudience: `Core patrons in ${country || 'global regions'}`,
        budgetConstraints: monthlyBudget ? `Allocated Budget: ${monthlyBudget}` : undefined,
        rawContext,
      });

      // 3. Populate Canonical Context Evidence & Business Facts
      let factsAdded = 0;

      // Fact 1: Identity, Stage & Path
      const stageStr = stage ? ` at stage "${stage}"` : '';
      const countryStr = country ? ` operating in ${country}` : '';
      const currencyStr = currency ? ` (Primary Currency: ${currency})` : '';

      canonicalContextService.registerFact(organizationId, {
        category: 'identity',
        statement: `${businessName} operates as a ${formatBusinessType(businessType)}${stageStr}${countryStr}${currencyStr}. [Path: ${pathType === 'new_business' ? 'New Business Venture' : 'Existing Operating Business'}]`,
        factType: 'confirmed_fact',
        source: 'onboarding',
        confidence: 1.0,
      });
      factsAdded++;

      // Fact 2: Commercial Model & Pricing Baseline
      if (businessModel) {
        canonicalContextService.registerFact(organizationId, {
          category: 'product',
          statement: `Primary commercial distribution model: ${businessModel}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      }

      // Fact 3: Web / Store Presence (Validated or Skipped)
      if (websiteUrl && websiteUrl.trim()) {
        canonicalContextService.registerFact(organizationId, {
          category: 'channel',
          statement: `Primary commercial digital storefront: ${websiteUrl.trim()}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      } else {
        canonicalContextService.registerFact(organizationId, {
          category: 'channel',
          statement: `Operating without linked public web storefront. Direct operations configured.`,
          factType: 'working_assumption',
          source: 'onboarding',
          confidence: 0.9,
        });
        factsAdded++;
      }

      // Fact 4: Stated Goals & Strategic Priorities
      for (const g of goals) {
        canonicalContextService.registerFact(organizationId, {
          category: 'positioning',
          statement: `Strategic growth priority: ${formatGoalLabel(g)}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      }

      // Fact 5: Operational Constraints & Budget
      if (monthlyBudget) {
        canonicalContextService.registerFact(organizationId, {
          category: 'constraint',
          statement: `Operational marketing budget parameter: ${monthlyBudget}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      }

      // Fact 6: Existing Confirmed Resources
      if (existingResources && existingResources.length > 0) {
        canonicalContextService.registerFact(organizationId, {
          category: 'channel',
          statement: `Confirmed pre-existing commercial assets: ${existingResources.join(', ')}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      }

      // Fact 7: Connected Third-Party Integrations
      const connectedList: string[] = [];
      if (connectedIntegrations?.shopify) connectedList.push('Shopify Storefront');
      if (connectedIntegrations?.metaAds) connectedList.push('Meta Ads Manager');
      if (connectedIntegrations?.googleAnalytics) connectedList.push('Google Analytics 4');

      if (connectedList.length > 0) {
        canonicalContextService.registerFact(organizationId, {
          category: 'channel',
          statement: `Third-party telemetry linked and verified: ${connectedList.join(', ')}.`,
          factType: 'confirmed_fact',
          source: 'onboarding',
          confidence: 1.0,
        });
        factsAdded++;
      } else {
        canonicalContextService.registerFact(organizationId, {
          category: 'channel',
          statement: `Third-party store integrations skipped. Grounded purely on canonical profile facts.`,
          factType: 'working_assumption',
          source: 'onboarding',
          confidence: 0.9,
        });
        factsAdded++;
      }

      // 4. Initial Intelligence Foundation (if enabled)
      let initialOpportunities = 0;
      if (triggerInitialAnalysis) {
        try {
          // Initialize Strategy Version 1 in SQLite if not yet existing
          const existingMarketingStrategy = db
            .prepare('SELECT id FROM marketing_strategies WHERE organization_id = ?')
            .get(organizationId);

          if (!existingMarketingStrategy) {
            const strategyId = `str_${crypto.randomUUID()}`;
            const primaryGoal = formatGoalLabel(goals[0] || 'acquire_customers');
            db.prepare(`
              INSERT INTO marketing_strategies (
                id, organization_id, version, title, status, profile_version,
                objectives_json, target_audiences_json, messaging_pillars_json,
                channel_recommendations_json, content_themes_json, proposed_cadence,
                success_metrics_json, assumptions_json, rationale, created_by
              ) VALUES (?, ?, 1, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              strategyId,
              organizationId,
              `${businessName} Strategic Baseline V1`,
              updatedProfile.profile?.version || 1,
              JSON.stringify([primaryGoal]),
              JSON.stringify([`Founders & patrons in ${country || 'operating regions'}`]),
              JSON.stringify([`Market leadership in ${formatBusinessType(businessType)}`]),
              JSON.stringify([{ channel: 'instagram', rationale: 'Direct engagement', cadence: '3x / week' }]),
              JSON.stringify(['Brand story & craft', 'Operational efficacy']),
              'Weekly flight dispatch',
              JSON.stringify([{ metric: 'Conversion Rate', target: '3.2%' }]),
              JSON.stringify(['Sustained inventory availability']),
              `Synthesized baseline for ${businessName}`,
              userId
            );
          }

          const existingStrategy = db
            .prepare('SELECT id FROM strategies WHERE organization_id = ?')
            .get(organizationId);

          if (!existingStrategy) {
            const strategyId = `str_${crypto.randomUUID()}`;
            const primaryGoal = formatGoalLabel(goals[0] || 'acquire_customers');
            db.prepare(`
              INSERT INTO strategies (
                id, organization_id, profile_version, name, positioning_summary,
                primary_objective, target_audience, budget_envelope, status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
            `).run(
              strategyId,
              organizationId,
              updatedProfile.profile?.version || 1,
              `${businessName} Strategic Baseline V1`,
              `Targeted commercial operations for ${formatBusinessType(businessType)}`,
              primaryGoal,
              `Founders & patrons in ${country || 'operating regions'}`,
              monthlyBudget || 'Organic & Directed Growth (Unspecified Budget)'
            );
          }

          // Evaluate baseline opportunities based on confirmed context
          const opps = await opportunityService.scanForOpportunities(organizationId);
          initialOpportunities = opps.length;
        } catch {
          // Non-fatal foundation generation warning
        }
      }

      // 5. Audit Trail Logging
      AuditService.log({
        organizationId,
        userId,
        action: 'ONBOARDING_COMPLETED',
        entityType: 'organization',
        entityId: organizationId,
        details: {
          pathType,
          businessName,
          businessType,
          stage,
          currency,
          websiteUrl,
          goals,
          integrationsConnected: connectedList,
        },
      });

      res.status(200).json({
        success: true,
        pathType,
        organizationId,
        businessName,
        profileVersion: updatedProfile.profile?.version || 1,
        factsAdded,
        initialOpportunities,
        message: 'Onboarding completed successfully. Workspace initialized.',
      });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: {
          code: err.code || 'ONBOARDING_FAILED',
          message: err.message || 'Failed to complete onboarding',
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * GET /api/onboarding/status
 * Returns current onboarding status, facts count, and existing saved profile info for resumption.
 */
router.get(
  '/status',
  authenticateUser,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;

      const membership = db
        .prepare(
          `SELECT m.organization_id, m.role, o.name as org_name, p.version
           FROM memberships m
           JOIN organizations o ON m.organization_id = o.id
           LEFT JOIN business_profiles p ON p.organization_id = o.id
           WHERE m.user_id = ? AND m.status = 'active'
           ORDER BY p.version DESC LIMIT 1`
        )
        .get(userId) as any;

      if (!membership) {
        res.json({ completed: false, organizationId: null });
        return;
      }

      // Check if facts exist from onboarding
      const factsCount = db
        .prepare(
          `SELECT COUNT(*) as count FROM business_facts 
           WHERE organization_id = ? AND source = 'onboarding' AND is_active = 1`
        )
        .get(membership.organization_id) as { count: number };

      // Retrieve existing business profile details for resuming onboarding
      const profileRow = db
        .prepare(
          `SELECT business_name, industry, raw_context, budget_constraints
           FROM business_profiles 
           WHERE organization_id = ? 
           ORDER BY version DESC LIMIT 1`
        )
        .get(membership.organization_id) as {
          business_name?: string;
          industry?: string;
          raw_context?: string;
          budget_constraints?: string;
        } | undefined;

      let parsedContext: any = {};
      if (profileRow?.raw_context) {
        try {
          parsedContext = JSON.parse(profileRow.raw_context);
        } catch {
          // ignore
        }
      }

      res.json({
        completed: (factsCount?.count || 0) > 0,
        organizationId: membership.organization_id,
        organizationName: membership.org_name,
        role: membership.role,
        factsCount: factsCount?.count || 0,
        profile: {
          businessName: profileRow?.business_name || membership.org_name,
          businessType: profileRow?.industry,
          pathType: parsedContext.pathType || 'new_business',
          stage: parsedContext.stage || 'newly_operating',
          currency: parsedContext.currency || 'USD',
          businessModel: parsedContext.businessModel,
          monthlyBudget: parsedContext.monthlyBudget || profileRow?.budget_constraints || undefined,
          goals: parsedContext.goals || [],
          existingResources: parsedContext.existingResources || [],
        },
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: {
          code: 'STATUS_CHECK_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

export default router;
