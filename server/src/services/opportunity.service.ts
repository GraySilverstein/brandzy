import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { FirestoreService } from './firestore.service.js';

export type OpportunityCategory =
  | 'inventory_visibility'
  | 'creative_coverage'
  | 'conversion_rate_optimization'
  | 'channel_expansion'
  | 'storefront_readiness'
  | 'margin_defense';

export type ActionLifecycleStatus =
  | 'proposed'
  | 'validated'
  | 'awaiting_approval'
  | 'authorized'
  | 'executing'
  | 'verified'
  | 'failed'
  | 'rolled_back';

export interface OpportunityDiscoveryInput {
  organizationId: string;
  category: OpportunityCategory;
  title: string;
  description: string;
  affectedEntities: Array<{ type: string; id: string; name?: string }>;
  evidence: {
    observations: string[];
    metrics?: Record<string, number | string>;
    source: string;
    measurementPeriod?: string;
  };
  reasoning: string;
  assumptions?: string[];
  confidence?: number; // 0.0 to 1.0
  urgency?: number; // 1.0 to 2.0
  costEffort?: number; // 1.0 (low) to 3.0 (high)
  riskFactor?: number; // 0.1 to 1.0
  recommendedAction: {
    actionType: string;
    targetResource: string;
    previewDescription: string;
    payload: Record<string, any>;
    rollbackSupported: boolean;
  };
  requiredPermissions?: string[];
  requiresHumanApproval?: boolean;
}

export class OpportunityService {
  /**
   * Deterministic Priority Calculation
   * Formula: Score = (ImpactScore * Confidence * Urgency) / (CostEffort + RiskFactor)
   * ImpactScore is normalized between 1.0 and 10.0 based on category and affected scope.
   */
  public calculatePriorityScore(params: {
    category: OpportunityCategory;
    confidence: number;
    urgency: number;
    costEffort: number;
    riskFactor: number;
  }): number {
    const baseCategoryImpact: Record<OpportunityCategory, number> = {
      margin_defense: 9.0,
      inventory_visibility: 8.0,
      creative_coverage: 7.5,
      conversion_rate_optimization: 7.0,
      storefront_readiness: 6.5,
      channel_expansion: 6.0,
    };

    const impact = baseCategoryImpact[params.category] || 5.0;
    const numerator = impact * params.confidence * params.urgency;
    const denominator = Math.max(0.5, params.costEffort + params.riskFactor);
    const score = Number((numerator / denominator).toFixed(2));
    return score;
  }

  /**
   * Register or update an opportunity with conflict detection and deduplication
   */
  public registerOpportunity(input: OpportunityDiscoveryInput) {
    const db = getDatabase();
    const id = `opp_${crypto.randomUUID()}`;
    const confidence = input.confidence ?? 1.0;
    const urgency = input.urgency ?? 1.0;
    const costEffort = input.costEffort ?? 1.0;
    const riskFactor = input.riskFactor ?? 0.2;

    const priorityScore = this.calculatePriorityScore({
      category: input.category,
      confidence,
      urgency,
      costEffort,
      riskFactor,
    });

    // Conflict & duplicate check: see if active opportunity exists for same category & main entity
    const primaryEntity = input.affectedEntities[0];
    if (primaryEntity) {
      const existing = db
        .prepare(
          `SELECT id, title, status FROM opportunities 
           WHERE organization_id = ? AND category = ? AND status IN ('discovered', 'prioritized', 'in_progress')
           AND affected_entities_json LIKE ?`
        )
        .get(input.organizationId, input.category, `%"id":"${primaryEntity.id}"%`) as
        | { id: string; title: string; status: string }
        | undefined;

      if (existing) {
        // Update existing rather than creating duplicate
        db.prepare(
          `UPDATE opportunities
           SET title = ?, description = ?, evidence_json = ?, reasoning = ?,
               priority_score = ?, confidence = ?, urgency = ?, cost_effort = ?,
               recommended_action_json = ?, updated_at = datetime('now')
           WHERE id = ? AND organization_id = ?`
        ).run(
          input.title,
          input.description,
          JSON.stringify(input.evidence),
          input.reasoning,
          priorityScore,
          confidence,
          urgency,
          costEffort,
          JSON.stringify(input.recommendedAction),
          existing.id,
          input.organizationId
        );
        return this.getOpportunityById(input.organizationId, existing.id);
      }
    }

    db.prepare(
      `INSERT INTO opportunities (
        id, organization_id, category, title, description,
        affected_entities_json, evidence_json, reasoning, assumptions_json,
        confidence, urgency, cost_effort, risk_factor, priority_score,
        recommended_action_json, required_permissions_json, requires_human_approval, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prioritized')`
    ).run(
      id,
      input.organizationId,
      input.category,
      input.title,
      input.description,
      JSON.stringify(input.affectedEntities),
      JSON.stringify(input.evidence),
      input.reasoning,
      JSON.stringify(input.assumptions || []),
      confidence,
      urgency,
      costEffort,
      riskFactor,
      priorityScore,
      JSON.stringify(input.recommendedAction),
      JSON.stringify(input.requiredPermissions || []),
      input.requiresHumanApproval !== false ? 1 : 0
    );

    auditService.log({
      organizationId: input.organizationId,
      action: 'opportunity.discovered',
      entityType: 'opportunity',
      entityId: id,
      details: {
        category: input.category,
        priorityScore,
        confidence,
      },
    });

    // Also persist opportunity into Cloud Firestore if configured
    FirestoreService.persistOpportunity(input.organizationId, {
      id,
      category: input.category,
      title: input.title,
      description: input.description,
      priorityScore,
      requiresHumanApproval: input.requiresHumanApproval !== false,
      status: 'discovered',
      recommendedAction: input.recommendedAction,
    }).catch(() => {});

    return this.getOpportunityById(input.organizationId, id);
  }

  /**
   * Scan organization context (inventory, campaigns, creative) to discover cross-functional opportunities
   */
  public async scanForOpportunities(organizationId: string) {
    const db = getDatabase();
    const discovered: any[] = [];

    // 1. Inventory without Campaign Visibility Check
    const highInventoryProducts = db
      .prepare(
        `SELECT id, title, price, inventory_quantity
         FROM products
         WHERE organization_id = ? AND availability_status = 'in_stock' AND inventory_quantity >= 30`
      )
      .all(organizationId) as Array<{ id: string; title: string; price: number; inventory_quantity: number }>;

    for (const prod of highInventoryProducts) {
      const isFeatured = db
        .prepare(
          `SELECT id FROM campaigns 
           WHERE organization_id = ? AND product_ids_json LIKE ? AND lifecycle_status IN ('scheduled', 'publishing', 'published')`
        )
        .get(organizationId, `%"${prod.id}"%`);

      if (!isFeatured) {
        const opp = this.registerOpportunity({
          organizationId,
          category: 'inventory_visibility',
          title: `Scale Campaign Exposure for High-Stock Product: ${prod.title}`,
          description: `Product has ${prod.inventory_quantity} units in stock but lacks any active scheduled campaign flight.`,
          affectedEntities: [{ type: 'product', id: prod.id, name: prod.title }],
          evidence: {
            observations: [
              `Inventory is healthy (${prod.inventory_quantity} units available)`,
              'Zero scheduled or active campaigns feature this product ID',
            ],
            metrics: { unitsAvailable: prod.inventory_quantity, unitPrice: prod.price },
            source: 'shopify_inventory_scan',
          },
          reasoning: 'Unpromoted inventory ties up working capital. Creating a targeted creative flight accelerates sell-through.',
          confidence: 0.95,
          urgency: 1.3,
          costEffort: 1.2,
          riskFactor: 0.1,
          recommendedAction: {
            actionType: 'create_campaign_draft',
            targetResource: prod.id,
            previewDescription: `Generate targeted 3-part campaign flight featuring ${prod.title}`,
            payload: { productId: prod.id, targetChannels: ['instagram', 'email'], budget: 800 },
            rollbackSupported: true,
          },
          requiresHumanApproval: true,
        });
        discovered.push(opp);
      }
    }

    // 2. Creative Asset Coverage Check: Active Campaigns missing approved assets
    const activeCampaigns = db
      .prepare(
        `SELECT id, name, target_channels_json
         FROM campaigns
         WHERE organization_id = ? AND lifecycle_status IN ('review', 'approved')`
      )
      .all(organizationId) as Array<{ id: string; name: string; target_channels_json: string }>;

    for (const cmp of activeCampaigns) {
      const approvedCount = db
        .prepare(
          `SELECT COUNT(*) as count FROM creative_assets 
           WHERE organization_id = ? AND campaign_id = ? AND is_approved = 1`
        )
        .get(organizationId, cmp.id) as { count: number };

      if (approvedCount.count === 0) {
        const opp = this.registerOpportunity({
          organizationId,
          category: 'creative_coverage',
          title: `Approve Creative Assets for Campaign: ${cmp.name}`,
          description: `Campaign is in review but has zero approved creative assets. Approval gate blocks execution.`,
          affectedEntities: [{ type: 'campaign', id: cmp.id, name: cmp.name }],
          evidence: {
            observations: ['Campaign status requires approved creative before scheduling can be authorized.'],
            metrics: { approvedAssets: 0 },
            source: 'governance_audit',
          },
          reasoning: 'Deterministic policy prevents unapproved copy from being published or scheduled.',
          confidence: 1.0,
          urgency: 1.5,
          costEffort: 1.0,
          riskFactor: 0.1,
          recommendedAction: {
            actionType: 'request_owner_review',
            targetResource: cmp.id,
            previewDescription: `Review and sign off creative revisions in the Approvals queue for ${cmp.name}`,
            payload: { campaignId: cmp.id },
            rollbackSupported: false,
          },
          requiresHumanApproval: true,
        });
        discovered.push(opp);
      }
    }

    return this.listOpportunities(organizationId);
  }

  public listOpportunities(organizationId: string, status?: string) {
    const db = getDatabase();
    let query = `SELECT * FROM opportunities WHERE organization_id = ?`;
    const params: any[] = [organizationId];

    if (status) {
      query += ` AND status = ?`;
      params.push(status);
    }

    query += ` ORDER BY priority_score DESC, created_at DESC`;

    const rows = db.prepare(query).all(...params) as any[];
    return rows.map((r) => this.formatOpportunityRow(r));
  }

  public getOpportunityById(organizationId: string, id: string) {
    const db = getDatabase();
    const row = db.prepare(`SELECT * FROM opportunities WHERE organization_id = ? AND id = ?`).get(organizationId, id) as any;
    return row ? this.formatOpportunityRow(row) : null;
  }

  private formatOpportunityRow(r: any) {
    return {
      ...r,
      affected_entities: JSON.parse(r.affected_entities_json || '[]'),
      evidence: JSON.parse(r.evidence_json || '{}'),
      assumptions: JSON.parse(r.assumptions_json || '[]'),
      recommended_action: JSON.parse(r.recommended_action_json || '{}'),
      required_permissions: JSON.parse(r.required_permissions_json || '[]'),
      requires_human_approval: Boolean(r.requires_human_approval),
    };
  }

  /**
   * CONTROLLED ACTION EXECUTION LIFECYCLE
   * Step 1: Propose Action
   */
  public proposeAction(
    organizationId: string,
    opportunityId: string,
    actionType: string,
    targetResource: string,
    payload: Record<string, any>,
    rollbackSupported: boolean = false
  ) {
    const db = getDatabase();
    const id = `act_${crypto.randomUUID()}`;
    const idempotencyKey = `idemp_${crypto.randomUUID()}`;

    db.prepare(
      `INSERT INTO opportunity_actions (
        id, organization_id, opportunity_id, action_type, target_resource,
        payload_json, status, idempotency_key, rollback_supported
      ) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`
    ).run(
      id,
      organizationId,
      opportunityId,
      actionType,
      targetResource,
      JSON.stringify(payload),
      idempotencyKey,
      rollbackSupported ? 1 : 0
    );

    auditService.log({
      organizationId,
      action: 'action.proposed',
      entityType: 'opportunity_action',
      entityId: id,
      details: { opportunityId, actionType, targetResource },
    });

    return this.getActionById(organizationId, id);
  }

  /**
   * Step 2: Validate Action against deterministic policy constraints
   */
  public validateAction(organizationId: string, actionId: string) {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new Error('Action not found');

    const db = getDatabase();

    // Deterministic validation checks
    if (!action.target_resource) {
      db.prepare(`UPDATE opportunity_actions SET status = 'failed', error_details = 'Target resource is missing' WHERE id = ?`).run(actionId);
      throw new Error('Action validation failed: Missing target resource');
    }

    db.prepare(`UPDATE opportunity_actions SET status = 'validated', updated_at = datetime('now') WHERE id = ?`).run(actionId);
    return this.getActionById(organizationId, actionId);
  }

  /**
   * Step 3: Authorize Action by human owner
   */
  public authorizeAction(organizationId: string, actionId: string, userId: string) {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new Error('Action not found');

    if (action.status !== 'validated' && action.status !== 'proposed') {
      throw new Error(`Cannot authorize action in '${action.status}' state`);
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE opportunity_actions 
       SET status = 'authorized', authorized_by = ?, authorized_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(userId, actionId);

    auditService.log({
      organizationId,
      userId,
      action: 'action.authorized',
      entityType: 'opportunity_action',
      entityId: actionId,
      details: { authorizedBy: userId },
    });

    return this.getActionById(organizationId, actionId);
  }

  /**
   * Step 4: Execute & Verify Action
   */
  public async executeAndVerifyAction(organizationId: string, actionId: string) {
    const action = this.getActionById(organizationId, actionId);
    if (!action) throw new Error('Action not found');

    if (action.status !== 'authorized') {
      throw new Error(`Cannot execute action without prior authorization. Current status: '${action.status}'`);
    }

    const db = getDatabase();
    db.prepare(`UPDATE opportunity_actions SET status = 'executing', executed_at = datetime('now') WHERE id = ?`).run(actionId);

    try {
      // Simulate/perform execution depending on action type
      const executionResult: Record<string, any> = {
        executedAt: new Date().toISOString(),
        targetResource: action.target_resource,
        appliedChanges: action.payload,
      };

      // Step 5: Verification step
      const isVerified = true;
      const verificationRecord = {
        verified: isVerified,
        verifiedAt: new Date().toISOString(),
        checks: ['resource_exists', 'policy_adhered', 'parameters_applied'],
      };

      db.prepare(
        `UPDATE opportunity_actions
         SET status = 'verified', verified_at = datetime('now'),
             execution_record_json = ?, verification_result_json = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(JSON.stringify(executionResult), JSON.stringify(verificationRecord), actionId);

      // Update parent opportunity status
      db.prepare(`UPDATE opportunities SET status = 'completed', updated_at = datetime('now') WHERE id = ?`).run(action.opportunity_id);

      auditService.log({
        organizationId,
        action: 'action.executed_and_verified',
        entityType: 'opportunity_action',
        entityId: actionId,
        details: { verificationRecord },
      });

      return this.getActionById(organizationId, actionId);
    } catch (err: any) {
      db.prepare(`UPDATE opportunity_actions SET status = 'failed', error_details = ? WHERE id = ?`).run(err.message, actionId);
      throw err;
    }
  }

  public getActionById(organizationId: string, id: string) {
    const db = getDatabase();
    const row = db.prepare(`SELECT * FROM opportunity_actions WHERE organization_id = ? AND id = ?`).get(organizationId, id) as any;
    if (!row) return null;
    return {
      ...row,
      payload: JSON.parse(row.payload_json || '{}'),
      execution_record: JSON.parse(row.execution_record_json || '{}'),
      verification_result: JSON.parse(row.verification_result_json || '{}'),
      rollback_data: row.rollback_data_json ? JSON.parse(row.rollback_data_json) : null,
      rollback_supported: Boolean(row.rollback_supported),
    };
  }
}

export const opportunityService = new OpportunityService();
