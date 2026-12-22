import crypto from 'crypto';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { AuditService } from './audit.service.js';
import { AppError } from '../middleware/errorHandler.js';
import type { MarketingStrategy, StrategyStatus } from '../types/index.js';

const StructuredStrategySchema = z.object({
  title: z.string(),
  objectives: z.array(z.string()).min(1),
  target_audiences: z.array(z.string()).min(1),
  messaging_pillars: z.array(z.string()).min(1),
  channel_recommendations: z.array(
    z.object({
      channel: z.string(),
      rationale: z.string(),
      cadence: z.string(),
    })
  ).min(1),
  content_themes: z.array(z.string()).min(1),
  proposed_cadence: z.string(),
  success_metrics: z.array(
    z.object({
      metric: z.string(),
      target: z.string(),
    })
  ).min(1),
  assumptions: z.array(z.string()).default([]),
  rationale: z.string(),
});

export class StrategyService {
  public static async generateStrategy(
    organizationId: string,
    userId: string,
    customInstructions?: string
  ): Promise<MarketingStrategy> {
    const db = getDb();
    const context = AIOrchestratorService.assembleBusinessContext(organizationId);

    const currentProfile = db
      .prepare('SELECT version FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1')
      .get(organizationId) as any;

    const profileVersion = currentProfile?.version || 1;

    // Get current strategy version
    const lastStrategy = db
      .prepare('SELECT version FROM marketing_strategies WHERE organization_id = ? ORDER BY version DESC LIMIT 1')
      .get(organizationId) as any;

    const newVersion = (lastStrategy?.version || 0) + 1;
    const strategyId = crypto.randomUUID();

    const prompt = `
Generate a comprehensive, evidence-grounded marketing strategy for this business.

Business Profile:
${context.profileContext}

Confirmed Facts:
${context.confirmedFacts.join('\n') || 'None recorded yet'}

Working Assumptions:
${context.assumptions.join('\n') || 'None recorded yet'}

Key Products:
${context.topProducts.join('\n') || 'No products in catalogue'}

Custom Merchant Directives:
${customInstructions || 'Focus on sustainable customer acquisition and ROI.'}

Strict Rules:
- Return ONLY structured output matching the schema.
- Ground messaging and themes in the confirmed facts and product catalog.
- Do NOT fabricate customer research or past performance evidence.
`;

    const structured = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'generateStructured',
      promptChars: prompt.length,
      runWith: (adapter) => adapter.generateStructured(prompt, StructuredStrategySchema),
    });

    db.prepare(
      `INSERT INTO marketing_strategies 
       (id, organization_id, version, title, status, profile_version, objectives_json, target_audiences_json, messaging_pillars_json, channel_recommendations_json, content_themes_json, proposed_cadence, success_metrics_json, assumptions_json, rationale, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      strategyId,
      organizationId,
      newVersion,
      structured.title,
      profileVersion,
      JSON.stringify(structured.objectives),
      JSON.stringify(structured.target_audiences),
      JSON.stringify(structured.messaging_pillars),
      JSON.stringify(structured.channel_recommendations),
      JSON.stringify(structured.content_themes),
      structured.proposed_cadence,
      JSON.stringify(structured.success_metrics),
      JSON.stringify(structured.assumptions),
      structured.rationale,
      userId
    );

    AuditService.log({
      organizationId,
      userId,
      action: 'STRATEGY_GENERATED',
      entityType: 'marketing_strategy',
      entityId: strategyId,
      details: { version: newVersion, title: structured.title },
    });

    return this.getStrategy(organizationId, strategyId);
  }

  public static listStrategies(organizationId: string): MarketingStrategy[] {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, organization_id, version, title, status, profile_version, objectives_json, target_audiences_json, messaging_pillars_json, channel_recommendations_json, content_themes_json, proposed_cadence, success_metrics_json, assumptions_json, rationale, created_by, created_at, updated_at
         FROM marketing_strategies
         WHERE organization_id = ?
         ORDER BY version DESC`
      )
      .all(organizationId) as any[];

    return rows.map((row) => ({
      id: row.id,
      organization_id: row.organization_id,
      version: row.version,
      title: row.title,
      status: row.status as StrategyStatus,
      profile_version: row.profile_version,
      objectives: JSON.parse(row.objectives_json || '[]'),
      target_audiences: JSON.parse(row.target_audiences_json || '[]'),
      messaging_pillars: JSON.parse(row.messaging_pillars_json || '[]'),
      channel_recommendations: JSON.parse(row.channel_recommendations_json || '[]'),
      content_themes: JSON.parse(row.content_themes_json || '[]'),
      proposed_cadence: row.proposed_cadence,
      success_metrics: JSON.parse(row.success_metrics_json || '[]'),
      assumptions: JSON.parse(row.assumptions_json || '[]'),
      rationale: row.rationale,
      created_by: row.created_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  public static getStrategy(organizationId: string, strategyId: string): MarketingStrategy {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, organization_id, version, title, status, profile_version, objectives_json, target_audiences_json, messaging_pillars_json, channel_recommendations_json, content_themes_json, proposed_cadence, success_metrics_json, assumptions_json, rationale, created_by, created_at, updated_at
         FROM marketing_strategies
         WHERE organization_id = ? AND id = ?`
      )
      .get(organizationId, strategyId) as any;

    if (!row) {
      throw new AppError(404, 'STRATEGY_NOT_FOUND', `Strategy with id '${strategyId}' not found`);
    }

    return {
      id: row.id,
      organization_id: row.organization_id,
      version: row.version,
      title: row.title,
      status: row.status as StrategyStatus,
      profile_version: row.profile_version,
      objectives: JSON.parse(row.objectives_json || '[]'),
      target_audiences: JSON.parse(row.target_audiences_json || '[]'),
      messaging_pillars: JSON.parse(row.messaging_pillars_json || '[]'),
      channel_recommendations: JSON.parse(row.channel_recommendations_json || '[]'),
      content_themes: JSON.parse(row.content_themes_json || '[]'),
      proposed_cadence: row.proposed_cadence,
      success_metrics: JSON.parse(row.success_metrics_json || '[]'),
      assumptions: JSON.parse(row.assumptions_json || '[]'),
      rationale: row.rationale,
      created_by: row.created_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  public static updateStrategyStatus(organizationId: string, userId: string, strategyId: string, status: StrategyStatus): MarketingStrategy {
    const db = getDb();
    this.getStrategy(organizationId, strategyId);

    db.prepare(
      `UPDATE marketing_strategies
       SET status = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(status, organizationId, strategyId);

    AuditService.log({
      organizationId,
      userId,
      action: 'STRATEGY_STATUS_UPDATED',
      entityType: 'marketing_strategy',
      entityId: strategyId,
      details: { newStatus: status },
    });

    return this.getStrategy(organizationId, strategyId);
  }
}
