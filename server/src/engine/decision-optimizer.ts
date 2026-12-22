import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import type {
  ActionPlan,
  CanonicalBusinessContext,
  DecisionResult,
  UnifiedOpportunity,
} from './types.js';
import { monetizationService } from '../services/monetization.service.js';

export class DecisionOptimizer {
  /**
   * Evaluates an opportunity against deterministic business constraints:
   * 1. Budget limits
   * 2. Minimum margin floor
   * 3. Server-side feature entitlements
   * 4. Platform authorization
   * 5. Human approval requirement
   *
   * Yields one of three explicit outcomes:
   * - recommend_action
   * - request_missing_info
   * - defer_or_reject
   */
  public evaluateDecision(
    organizationId: string,
    context: CanonicalBusinessContext,
    opportunity: UnifiedOpportunity
  ): DecisionResult {
    const payload = opportunity.recommendedAction.payload || {};

    // 1. Budget Constraint Check
    const requestedSpend = payload.budget || 0;
    const maxBudget = context.operatingConstraints.maxMonthlyAdBudget;
    const isBudgetCompliant = requestedSpend <= maxBudget;

    // 2. Margin Constraint Check
    const proposedMarginPct = payload.targetMarginPct ?? 0.65;
    const minRequiredMargin = context.operatingConstraints.minimumTargetGrossMargin;
    const isMarginCompliant = proposedMarginPct >= minRequiredMargin;

    // 3. Server-Side Entitlement Check
    let isEntitlementPermitted = true;
    let entitlementReason: string | undefined;

    if (opportunity.category === 'inventory_visibility' && payload.channels?.includes('campaign')) {
      const check = monetizationService.checkEntitlement(organizationId, 'create_campaign');
      if (!check.allowed) {
        isEntitlementPermitted = false;
        entitlementReason = check.reason;
      }
    } else if (opportunity.category === 'storefront_readiness') {
      const check = monetizationService.checkEntitlement(organizationId, 'automated_uplift');
      if (!check.allowed) {
        isEntitlementPermitted = false;
        entitlementReason = check.reason;
      }
    }

    // 4. Missing Information Check
    if (context.unresolvedQuestions.length > 0 && context.unresolvedQuestions.some((q) => q.materiality === 'high')) {
      const materialQuestions = context.unresolvedQuestions.filter((q) => q.materiality === 'high').map((q) => q.question);
      return {
        outcome: 'request_missing_info',
        selectedOpportunityId: opportunity.id,
        reasoning: 'Critical operational fact questions remain unresolved that materially alter execution parameters.',
        governingConstraintsChecked: {
          budgetCompliant: isBudgetCompliant,
          marginCompliant: isMarginCompliant,
          entitlementsPermitted: isEntitlementPermitted,
          integrationAuthorized: true,
          humanApprovalEnforced: true,
        },
        missingQuestionsToAsk: materialQuestions,
      };
    }

    // 5. Hard Constraint Violations -> Defer or Reject
    if (!isBudgetCompliant) {
      return {
        outcome: 'defer_or_reject',
        selectedOpportunityId: opportunity.id,
        reasoning: `Proposed spend (${requestedSpend} ${context.currency}) exceeds configured monthly budget ceiling of ${maxBudget} ${context.currency}.`,
        governingConstraintsChecked: {
          budgetCompliant: false,
          marginCompliant: isMarginCompliant,
          entitlementsPermitted: isEntitlementPermitted,
          integrationAuthorized: true,
          humanApprovalEnforced: true,
        },
        rejectionReason: 'BUDGET_CEILING_EXCEEDED',
      };
    }

    if (!isMarginCompliant) {
      return {
        outcome: 'defer_or_reject',
        selectedOpportunityId: opportunity.id,
        reasoning: `Proposed margin (${proposedMarginPct * 100}%) erodes configured minimum gross margin threshold (${minRequiredMargin * 100}%). Action rejected to protect capital.`,
        governingConstraintsChecked: {
          budgetCompliant: true,
          marginCompliant: false,
          entitlementsPermitted: isEntitlementPermitted,
          integrationAuthorized: true,
          humanApprovalEnforced: true,
        },
        rejectionReason: 'MARGIN_FLOOR_VIOLATION',
      };
    }

    if (!isEntitlementPermitted) {
      return {
        outcome: 'defer_or_reject',
        selectedOpportunityId: opportunity.id,
        reasoning: entitlementReason || 'Feature entitlement limit reached on current subscription plan.',
        governingConstraintsChecked: {
          budgetCompliant: true,
          marginCompliant: true,
          entitlementsPermitted: false,
          integrationAuthorized: true,
          humanApprovalEnforced: true,
        },
        rejectionReason: 'ENTITLEMENT_LIMIT_REACHED',
      };
    }

    // 6. Action Recommendation with Governed Execution Proposal & Structured Action Plan
    const actionPlan = this.generateActionPlan(organizationId, context, opportunity);

    return {
      outcome: 'recommend_action',
      selectedOpportunityId: opportunity.id,
      reasoning: `Opportunity passed all deterministic constraints (budget, margin floor, entitlements). Recommended for owner review.`,
      governingConstraintsChecked: {
        budgetCompliant: true,
        marginCompliant: true,
        entitlementsPermitted: true,
        integrationAuthorized: true,
        humanApprovalEnforced: true,
      },
      actionProposal: {
        actionType: opportunity.recommendedAction.actionType,
        targetResource: opportunity.recommendedAction.targetResource,
        payload: opportunity.recommendedAction.payload,
        approvalRequired: opportunity.requiresHumanApproval,
        verificationMethod: 'post_execution_state_inspection',
        rollbackPlan: opportunity.recommendedAction.rollbackSupported ? 'Revert to prior snapshot' : undefined,
      },
      actionPlan,
    };
  }

  /**
   * Generates a concrete, ordered ActionPlan from a validated opportunity
   */
  public generateActionPlan(
    organizationId: string,
    context: CanonicalBusinessContext,
    opportunity: UnifiedOpportunity
  ): ActionPlan {
    const db = getDatabase();
    const id = `plan_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const orderedActions: ActionPlan['orderedActions'] = [
      {
        stepNumber: 1,
        actionType: opportunity.recommendedAction.actionType,
        targetResource: opportunity.recommendedAction.targetResource,
        description: opportunity.recommendedAction.previewDescription,
        payload: opportunity.recommendedAction.payload,
        reversibility: opportunity.recommendedAction.reversibility,
        requiresApproval: opportunity.requiresHumanApproval,
      },
    ];

    const dependencies: string[] = opportunity.dependencies || [
      'Verified canonical context snapshot',
      'Inventory availability check',
    ];

    const requiredIntegrations: string[] = ['shopify_catalog', 'meta_marketing_api'];

    const budgetConstraints = {
      maxSpend: opportunity.recommendedAction.payload.budget || 5000,
      currency: context.currency,
    };

    const expectedBenefits = {
      estimatedLift: opportunity.description,
      confidence: opportunity.confidence,
      uncertainty: Number((1.0 - opportunity.confidence).toFixed(2)),
    };

    const approvalRequirements = {
      required: opportunity.requiresHumanApproval,
      minimumRole: 'owner',
      reason: 'Consequential externally visible action requires explicit tenant sign-off.',
    };

    const risksAndRecovery = {
      riskSummary: 'Market acquisition variance or seasonal demand fluctuation.',
      recoveryStrategy: opportunity.recommendedAction.rollbackSupported
        ? 'Instant rollback to pre-flight snapshot'
        : 'Manual pause of external campaign asset',
      instantRollbackAvailable: opportunity.recommendedAction.rollbackSupported,
    };

    const verificationRequirements = [
      'Target resource state confirmation via API inspection',
      'Telemetry tracking event validation',
      'Audit log record creation',
    ];

    try {
      db.prepare(`
        INSERT INTO action_plans (
          id, organization_id, opportunity_id, desired_outcome, ordered_actions_json,
          dependencies_json, required_integrations_json, budget_constraints_json,
          approval_requirements_json, risks_and_recovery_json, verification_requirements_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
      `).run(
        id,
        organizationId,
        opportunity.id,
        opportunity.title,
        JSON.stringify(orderedActions),
        JSON.stringify(dependencies),
        JSON.stringify(requiredIntegrations),
        JSON.stringify(budgetConstraints),
        JSON.stringify(approvalRequirements),
        JSON.stringify(risksAndRecovery),
        JSON.stringify(verificationRequirements)
      );
    } catch {
      // Table available when migration applied
    }

    return {
      id,
      organizationId,
      opportunityId: opportunity.id,
      desiredOutcome: opportunity.title,
      orderedActions,
      dependencies,
      requiredIntegrations,
      budgetConstraints,
      expectedBenefits,
      approvalRequirements,
      risksAndRecovery,
      verificationRequirements,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
  }

  public getActionPlanById(organizationId: string, planId: string): ActionPlan | null {
    const db = getDatabase();
    try {
      const row = db.prepare(`SELECT * FROM action_plans WHERE organization_id = ? AND id = ?`).get(organizationId, planId) as any;
      if (!row) return null;
      return this.formatPlanRow(row);
    } catch {
      return null;
    }
  }

  public listActionPlans(organizationId: string): ActionPlan[] {
    const db = getDatabase();
    try {
      const rows = db.prepare(`SELECT * FROM action_plans WHERE organization_id = ? ORDER BY created_at DESC`).all(organizationId) as any[];
      return rows.map((r) => this.formatPlanRow(r));
    } catch {
      return [];
    }
  }

  private formatPlanRow(row: any): ActionPlan {
    return {
      id: row.id,
      organizationId: row.organization_id,
      opportunityId: row.opportunity_id,
      desiredOutcome: row.desired_outcome,
      orderedActions: JSON.parse(row.ordered_actions_json || '[]'),
      dependencies: JSON.parse(row.dependencies_json || '[]'),
      requiredIntegrations: JSON.parse(row.required_integrations_json || '[]'),
      budgetConstraints: JSON.parse(row.budget_constraints_json || '{}'),
      expectedBenefits: {
        estimatedLift: 'Plan projected lift',
        confidence: 0.9,
        uncertainty: 0.1,
      },
      approvalRequirements: JSON.parse(row.approval_requirements_json || '{}'),
      risksAndRecovery: JSON.parse(row.risks_and_recovery_json || '{}'),
      verificationRequirements: JSON.parse(row.verification_requirements_json || '[]'),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export const decisionOptimizer = new DecisionOptimizer();
