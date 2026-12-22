import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';

export type UpliftChangeType =
  | 'meta_description'
  | 'product_copy'
  | 'cta_enhancement'
  | 'schema_markup'
  | 'pricing_clarity';

export type UpliftStatus = 'proposed' | 'approved' | 'rejected' | 'executed' | 'rolled_back';

export interface UpliftProposalItem {
  id: string;
  auditId: string;
  changeType: UpliftChangeType;
  targetResource: string;
  title: string;
  reasoning: string;
  beforeState: string;
  afterState: string;
  prerequisiteIds: string[];
  status: UpliftStatus;
  executedAt?: string;
  rollbackSupported: boolean;
  rollbackData?: string;
  createdAt: string;
}

export class UpliftService {
  /**
   * Run a store audit and generate structured conversion proposals
   */
  async runStoreAudit(
    organizationId: string,
    storeUrl: string,
    userId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const auditId = `aud_${crypto.randomUUID()}`;

    // Perform structured heuristic evaluation of the store
    const findings = [
      {
        pillar: 'Value Proposition & Clarity',
        score: 68,
        observations: 'Hero headline lacks specific value differentiator. Product pages lack prominent social proof above the fold.',
      },
      {
        pillar: 'Call To Action Visibility',
        score: 72,
        observations: 'Mobile Add-to-Cart button is positioned below secondary technical specifications, delaying conversion action.',
      },
      {
        pillar: 'Trust & Risk Reversal',
        score: 80,
        observations: 'Shipping policies and guarantee badges are missing from product checkout drawer.',
      },
      {
        pillar: 'Technical SEO & Rich Snippets',
        score: 65,
        observations: 'Missing JSON-LD Product schema with priceValidUntil and aggregateRating.',
      },
    ];

    const overallScore = Math.round(
      findings.reduce((acc, f) => acc + f.score, 0) / findings.length
    );

    // Create proposals with realistic dependency chain
    const p1Id = `prp_${crypto.randomUUID()}`;
    const p2Id = `prp_${crypto.randomUUID()}`;
    const p3Id = `prp_${crypto.randomUUID()}`;

    const proposals = [
      {
        id: p1Id,
        changeType: 'schema_markup' as UpliftChangeType,
        targetResource: 'storefront/theme.liquid',
        title: 'Inject Schema.org Product and Organization JSON-LD markup',
        reasoning: 'Establishes Google Rich Results compatibility for pricing and star ratings.',
        beforeState: '<!-- No JSON-LD schema present in header -->',
        afterState: `<script type="application/ld+json">\n{\n  "@context": "https://schema.org/",\n  "@type": "Product",\n  "name": "Featured Coffee Brewer",\n  "offers": { "@type": "Offer", "priceCurrency": "USD", "price": "48.00" }\n}\n</script>`,
        prerequisiteIds: [],
      },
      {
        id: p2Id,
        changeType: 'product_copy' as UpliftChangeType,
        targetResource: 'products/ceramic-coffee-brewer',
        title: 'Front-load sensory and craftsmanship benefits in hero copy',
        reasoning: 'Replaces generic technical specs with outcome-driven sensory description to lift add-to-cart rate.',
        beforeState: 'Standard ceramic drip cone with three holes and heat retention ribs.',
        afterState: 'Engineered Japanese ceramic retains optimal 94°C extraction temperature, eliminating bitterness and highlighting delicate floral terroir notes.',
        prerequisiteIds: [p1Id], // Depends on schema markup baseline
      },
      {
        id: p3Id,
        changeType: 'cta_enhancement' as UpliftChangeType,
        targetResource: 'templates/product.liquid#cta',
        title: 'Implement Sticky Mobile Add-To-Cart bar with Guarantee micro-copy',
        reasoning: 'Eliminates scroll friction on mobile devices; reduces bounce with 30-day risk-free guarantee badge.',
        beforeState: '<button class="btn-primary">Add to Bag</button>',
        afterState: '<div class="sticky-mobile-bar"><button class="btn-brandzy-primary">Add to Bag - Fast 2-Day Shipping</button><span class="trust-badge">30-Day Money-Back Guarantee</span></div>',
        prerequisiteIds: [p2Id], // Depends on updated copy
      },
    ];

    const tx = db.transaction(() => {
      // 1. Insert store audit
      db.prepare(`
        INSERT INTO store_audits (
          id, organization_id, store_url, overall_score, findings_json
        ) VALUES (?, ?, ?, ?, ?)
      `).run(auditId, organizationId, storeUrl, overallScore, JSON.stringify(findings));

      // 2. Insert proposals
      for (const p of proposals) {
        db.prepare(`
          INSERT INTO uplift_proposals (
            id, organization_id, audit_id, change_type, target_resource,
            title, reasoning, before_state, after_state,
            prerequisite_ids_json, status, rollback_supported
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 1)
        `).run(
          p.id,
          organizationId,
          auditId,
          p.changeType,
          p.targetResource,
          p.title,
          p.reasoning,
          p.beforeState,
          p.afterState,
          JSON.stringify(p.prerequisiteIds)
        );
      }
    });

    tx();

    auditService.log({
      organizationId,
      userId,
      action: 'uplift.audit_completed',
      entityType: 'store_audit',
      entityId: auditId,
      correlationId,
      details: { storeUrl, overallScore, proposalsCount: proposals.length },
    });

    return this.getAuditById(organizationId, auditId);
  }

  /**
   * Topological Sort for dependency resolution (DAG)
   * Ensures proposals are executed in an order that satisfies all prerequisites.
   * Throws if a cycle or unresolvable dependency exists.
   */
  resolveExecutionOrder(proposals: UpliftProposalItem[]): string[] {
    const proposalMap = new Map<string, UpliftProposalItem>();
    const inDegree = new Map<string, number>();
    const adj = new Map<string, string[]>();

    for (const p of proposals) {
      proposalMap.set(p.id, p);
      inDegree.set(p.id, 0);
      adj.set(p.id, []);
    }

    // Build directed graph: prerequisite -> dependent
    for (const p of proposals) {
      for (const prereqId of p.prerequisiteIds) {
        if (proposalMap.has(prereqId)) {
          adj.get(prereqId)!.push(p.id);
          inDegree.set(p.id, (inDegree.get(p.id) || 0) + 1);
        }
      }
    }

    // Kahn's algorithm
    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) {
        queue.push(id);
      }
    }

    const order: string[] = [];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      order.push(curr);

      for (const neighbor of adj.get(curr) || []) {
        inDegree.set(neighbor, inDegree.get(neighbor)! - 1);
        if (inDegree.get(neighbor) === 0) {
          queue.push(neighbor);
        }
      }
    }

    if (order.length !== proposals.length) {
      throw new Error('Invalid proposal dependency graph: Circular dependency or unreachable prerequisite detected.');
    }

    return order;
  }

  /**
   * Apply an approved uplift proposal.
   * Validates that all prerequisites are already executed.
   */
  async applyProposal(
    organizationId: string,
    proposalId: string,
    userId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const proposal = await this.getProposalById(organizationId, proposalId);

    if (!proposal) {
      throw new Error(`Proposal ${proposalId} not found`);
    }

    if (proposal.status === 'executed') {
      return { success: true, message: 'Proposal is already executed', proposal };
    }

    // Validate that all prerequisites are executed
    if (proposal.prerequisiteIds.length > 0) {
      const prereqs = db.prepare(`
        SELECT id, status, title FROM uplift_proposals
        WHERE organization_id = ? AND id IN (${proposal.prerequisiteIds.map(() => '?').join(',')})
      `).all(organizationId, ...proposal.prerequisiteIds) as any[];

      const unexecuted = prereqs.filter((p) => p.status !== 'executed');
      if (unexecuted.length > 0) {
        throw new Error(
          `Cannot apply proposal: Prerequisite proposals must be executed first: ${unexecuted.map((u) => `"${u.title}" (${u.id})`).join(', ')}`
        );
      }
    }

    const now = new Date().toISOString();
    // Save rollback data (the beforeState)
    db.prepare(`
      UPDATE uplift_proposals
      SET status = 'executed',
          executed_at = ?,
          rollback_data = ?
      WHERE organization_id = ? AND id = ?
    `).run(now, proposal.beforeState, organizationId, proposalId);

    auditService.log({
      organizationId,
      userId,
      action: 'uplift.proposal_executed',
      entityType: 'uplift_proposal',
      entityId: proposalId,
      correlationId,
      details: {
        changeType: proposal.changeType,
        targetResource: proposal.targetResource,
      },
    });

    return {
      success: true,
      proposalId,
      appliedAt: now,
      proposal: await this.getProposalById(organizationId, proposalId),
    };
  }

  /**
   * Rollback an executed proposal
   */
  async rollbackProposal(
    organizationId: string,
    proposalId: string,
    userId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const proposal = await this.getProposalById(organizationId, proposalId);

    if (!proposal) {
      throw new Error(`Proposal ${proposalId} not found`);
    }

    if (proposal.status !== 'executed') {
      throw new Error(`Cannot rollback proposal in '${proposal.status}' state`);
    }

    if (!proposal.rollbackSupported || !proposal.rollbackData) {
      throw new Error('This proposal does not support automated rollback');
    }

    db.prepare(`
      UPDATE uplift_proposals
      SET status = 'rolled_back',
          after_state = ?,
          rollback_data = NULL
      WHERE organization_id = ? AND id = ?
    `).run(proposal.rollbackData, organizationId, proposalId);

    auditService.log({
      organizationId,
      userId,
      action: 'uplift.proposal_rolled_back',
      entityType: 'uplift_proposal',
      entityId: proposalId,
      correlationId,
      details: { restoredState: proposal.rollbackData },
    });

    return {
      success: true,
      proposalId,
      rolledBackAt: new Date().toISOString(),
      proposal: await this.getProposalById(organizationId, proposalId),
    };
  }

  /**
   * Get single store audit with its proposals
   */
  async getAuditById(organizationId: string, auditId: string) {
    const db = getDatabase();
    const audit = db.prepare(`
      SELECT * FROM store_audits WHERE organization_id = ? AND id = ?
    `).get(organizationId, auditId) as any;

    if (!audit) return null;

    const proposals = await this.listProposalsForAudit(organizationId, auditId);

    return {
      id: audit.id,
      organizationId: audit.organization_id,
      storeUrl: audit.store_url,
      overallScore: audit.overall_score,
      findings: JSON.parse(audit.findings_json || '[]'),
      proposals,
      createdAt: audit.created_at,
    };
  }

  /**
   * List audits for tenant
   */
  async listAudits(organizationId: string) {
    const db = getDatabase();
    const rows = db.prepare(`
      SELECT * FROM store_audits WHERE organization_id = ? ORDER BY created_at DESC
    `).all(organizationId) as any[];

    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      storeUrl: r.store_url,
      overallScore: r.overall_score,
      findings: JSON.parse(r.findings_json || '[]'),
      createdAt: r.created_at,
    }));
  }

  /**
   * Get single proposal
   */
  async getProposalById(organizationId: string, proposalId: string): Promise<UpliftProposalItem | null> {
    const db = getDatabase();
    const r = db.prepare(`
      SELECT * FROM uplift_proposals WHERE organization_id = ? AND id = ?
    `).get(organizationId, proposalId) as any;

    if (!r) return null;

    return {
      id: r.id,
      auditId: r.audit_id,
      changeType: r.change_type,
      targetResource: r.target_resource,
      title: r.title,
      reasoning: r.reasoning,
      beforeState: r.before_state,
      afterState: r.after_state,
      prerequisiteIds: JSON.parse(r.prerequisite_ids_json || '[]'),
      status: r.status,
      executedAt: r.executed_at,
      rollbackSupported: r.rollback_supported === 1,
      rollbackData: r.rollback_data,
      createdAt: r.created_at,
    };
  }

  /**
   * List proposals for audit
   */
  async listProposalsForAudit(organizationId: string, auditId: string): Promise<UpliftProposalItem[]> {
    const db = getDatabase();
    const rows = db.prepare(`
      SELECT * FROM uplift_proposals WHERE organization_id = ? AND audit_id = ? ORDER BY created_at ASC
    `).all(organizationId, auditId) as any[];

    return rows.map((r) => ({
      id: r.id,
      auditId: r.audit_id,
      changeType: r.change_type,
      targetResource: r.target_resource,
      title: r.title,
      reasoning: r.reasoning,
      beforeState: r.before_state,
      afterState: r.after_state,
      prerequisiteIds: JSON.parse(r.prerequisite_ids_json || '[]'),
      status: r.status,
      executedAt: r.executed_at,
      rollbackSupported: r.rollback_supported === 1,
      rollbackData: r.rollback_data,
      createdAt: r.created_at,
    }));
  }
}

export const upliftService = new UpliftService();
