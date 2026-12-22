import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { aiOrchestratorService } from './ai-orchestrator.service.js';
import { auditService } from './audit.service.js';

export type CampaignLifecycleStatus =
  | 'draft'
  | 'review'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'rejected'
  | 'cancelled'
  | 'failed';

const ALLOWED_TRANSITIONS: Record<CampaignLifecycleStatus, CampaignLifecycleStatus[]> = {
  draft: ['review', 'cancelled'],
  review: ['approved', 'rejected', 'draft', 'cancelled'],
  approved: ['scheduled', 'review', 'draft', 'cancelled'],
  scheduled: ['publishing', 'approved', 'cancelled'],
  publishing: ['published', 'failed'],
  published: [],
  rejected: ['draft', 'review', 'cancelled'],
  cancelled: ['draft'],
  failed: ['review', 'scheduled', 'draft', 'cancelled'],
};

export interface CreateCampaignDTO {
  strategyId?: string;
  name: string;
  objective: string;
  targetAudience: string;
  targetChannels: string[];
  productIds: string[];
  budgetAllocated: number;
  currency: string;
  startDate: string;
  endDate: string;
  /** Phase 5 lineage: where this draft came from (informational only). */
  sourceRecommendationId?: string;
  sourceOpportunityId?: string;
  briefVersion?: number;
}

export class CampaignService {
  /**
   * Create a new campaign in draft status
   */
  async createCampaign(
    organizationId: string,
    userId: string,
    dto: CreateCampaignDTO,
    correlationId?: string
  ) {
    const db = getDatabase();
    const id = `cmp_${crypto.randomUUID()}`;

    const stmt = db.prepare(`
      INSERT INTO campaigns (
        id, organization_id, strategy_id, name, objective,
        target_audience, target_channels_json, product_ids_json,
        budget_allocated, currency, start_date, end_date,
        lifecycle_status, created_by,
        source_recommendation_id, source_opportunity_id, brief_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      organizationId,
      dto.strategyId || null,
      dto.name,
      dto.objective,
      dto.targetAudience,
      JSON.stringify(dto.targetChannels),
      JSON.stringify(dto.productIds),
      dto.budgetAllocated,
      dto.currency || 'USD',
      dto.startDate,
      dto.endDate,
      userId,
      dto.sourceRecommendationId || null,
      dto.sourceOpportunityId || null,
      typeof dto.briefVersion === 'number' ? dto.briefVersion : null
    );

    auditService.log({
      organizationId,
      userId,
      action: 'campaign.created',
      entityType: 'campaign',
      entityId: id,
      correlationId,
      details: { name: dto.name, objective: dto.objective },
    });

    return this.getCampaignById(organizationId, id);
  }

  /**
   * List campaigns for tenant
   */
  async listCampaigns(organizationId: string, status?: CampaignLifecycleStatus) {
    const db = getDatabase();
    let query = `
      SELECT c.*, u.full_name as created_by_name
      FROM campaigns c
      JOIN users u ON c.created_by = u.id
      WHERE c.organization_id = ?
    `;
    const params: (string | number)[] = [organizationId];

    if (status) {
      query += ` AND c.lifecycle_status = ?`;
      params.push(status);
    }

    query += ` ORDER BY c.created_at DESC`;

    const rows = db.prepare(query).all(...params) as any[];
    return rows.map(this.formatCampaignRow);
  }

  /**
   * Get campaign by ID with tenant isolation
   */
  async getCampaignById(organizationId: string, campaignId: string) {
    const db = getDatabase();
    const row = db.prepare(`
      SELECT c.*, u.full_name as created_by_name
      FROM campaigns c
      JOIN users u ON c.created_by = u.id
      WHERE c.organization_id = ? AND c.id = ?
    `).get(organizationId, campaignId) as any;

    if (!row) {
      return null;
    }

    const campaign = this.formatCampaignRow(row);
    const assets = await this.listAssetsForCampaign(organizationId, campaignId);
    return { ...campaign, assets };
  }

  /**
   * Execute valid lifecycle state transition
   */
  async transitionCampaignStatus(
    organizationId: string,
    campaignId: string,
    userId: string,
    targetStatus: CampaignLifecycleStatus,
    reason?: string,
    correlationId?: string
  ) {
    const campaign = await this.getCampaignById(organizationId, campaignId);
    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const currentStatus = campaign.lifecycleStatus as CampaignLifecycleStatus;
    const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];

    if (!allowed.includes(targetStatus)) {
      throw new Error(
        `Invalid status transition: Cannot transition from '${currentStatus}' to '${targetStatus}'. Allowed: ${allowed.join(', ') || 'none'}`
      );
    }

    if (targetStatus === 'rejected' && !reason) {
      throw new Error('A rejection reason is required when transitioning to rejected');
    }

    const db = getDatabase();

    // Approval binds to the current plan version for versioned (NL/strategy)
    // drafts; scheduling requires the binding to still be current.
    const latestVersion = db
      .prepare(`SELECT MAX(version) AS v FROM campaign_plan_versions WHERE campaign_id = ?`)
      .get(campaignId) as { v: number | null };
    const planVersionCount = Number(latestVersion?.v || 0);

    if (targetStatus === 'approved' && planVersionCount > 0) {
      db.prepare(
        `UPDATE campaigns SET approved_plan_version = ? WHERE organization_id = ? AND id = ?`
      ).run(planVersionCount, organizationId, campaignId);
    }

    if (targetStatus === 'scheduled' && planVersionCount > 0) {
      const bound = db
        .prepare(`SELECT approved_plan_version FROM campaigns WHERE organization_id = ? AND id = ?`)
        .get(organizationId, campaignId) as { approved_plan_version: number | null };
      if (bound?.approved_plan_version !== planVersionCount) {
        throw new Error(
          'Campaign was revised after approval (plan v' +
            planVersionCount +
            ' vs approved v' +
            (bound?.approved_plan_version ?? 'none') +
            '). Re-approve the current plan before scheduling.'
        );
      }
    }

    db.prepare(`
      UPDATE campaigns
      SET lifecycle_status = ?, rejection_reason = ?, updated_at = datetime('now')
      WHERE organization_id = ? AND id = ?
    `).run(targetStatus, reason || null, organizationId, campaignId);

    auditService.log({
      organizationId,
      userId,
      action: 'campaign.transitioned',
      entityType: 'campaign',
      entityId: campaignId,
      correlationId,
      details: { fromStatus: currentStatus, toStatus: targetStatus, reason },
    });

    return this.getCampaignById(organizationId, campaignId);
  }

  /**
   * Stage 6 governance gateway: explicit, human-only approval actions.
   * Each delegates to transitionCampaignStatus, so all machine rules
   * (allowed transitions, rejection-reason requirement, plan-version
   * binding) and the append-only audit write apply. The AI can never call
   * these: every route requires an authenticated owner/admin session.
   */
  async requestApproval(
    organizationId: string,
    campaignId: string,
    userId: string,
    correlationId?: string
  ) {
    return this.transitionCampaignStatus(organizationId, campaignId, userId, 'review', undefined, correlationId);
  }

  async approveAction(organizationId: string, campaignId: string, userId: string, correlationId?: string) {
    const campaign = await this.getCampaignById(organizationId, campaignId);
    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }
    if (campaign.lifecycleStatus !== 'review') {
      throw new Error(
        `Only a campaign in 'review' can be approved; '${campaign.lifecycleStatus}' must be submitted for review first.`
      );
    }
    return this.transitionCampaignStatus(organizationId, campaignId, userId, 'approved', undefined, correlationId);
  }

  async rejectAction(
    organizationId: string,
    campaignId: string,
    userId: string,
    reason: string,
    correlationId?: string
  ) {
    return this.transitionCampaignStatus(organizationId, campaignId, userId, 'rejected', reason, correlationId);
  }

  /**
   * Scoped edit of a campaign. Draft/review/rejected: any member.
   * Approved: owner/admin only, and the edit invalidates the approval
   * (status returns to draft, approval binding cleared). Scheduled and
   * later: immutable.
   */
  async updateCampaign(
    organizationId: string,
    campaignId: string,
    userId: string,
    role: string,
    patch: {
      name?: string;
      objective?: string;
      targetAudience?: string;
      targetChannels?: string[];
      productIds?: string[];
      budgetAllocated?: number;
      currency?: string;
      startDate?: string;
      endDate?: string;
    },
    correlationId?: string
  ) {
    const db = getDatabase();
    const campaign = db
      .prepare(`SELECT * FROM campaigns WHERE organization_id = ? AND id = ?`)
      .get(organizationId, campaignId) as any;
    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const status = campaign.lifecycle_status as CampaignLifecycleStatus;
    if (['scheduled', 'publishing', 'published', 'cancelled', 'failed'].includes(status)) {
      throw new Error(`Campaign in '${status}' status can no longer be edited. Duplicate it instead.`);
    }
    const wasApproved = status === 'approved';
    if (wasApproved && role !== 'owner' && role !== 'admin') {
      throw new Error(`Role '${role}' is not authorized to edit an approved campaign. Required: owner, admin.`);
    }

    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const fields: Array<[string, unknown]> = [
      ['name', patch.name],
      ['objective', patch.objective],
      ['target_audience', patch.targetAudience],
      ['target_channels_json', patch.targetChannels ? JSON.stringify(patch.targetChannels) : undefined],
      ['product_ids_json', patch.productIds ? JSON.stringify(patch.productIds) : undefined],
      ['budget_allocated', patch.budgetAllocated],
      ['currency', patch.currency],
      ['start_date', patch.startDate],
      ['end_date', patch.endDate],
    ];
    for (const [col, value] of fields) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        params.push(value as string | number);
      }
    }
    if (sets.length === 0) {
      throw new Error('No editable fields were provided.');
    }
    sets.push(`last_material_change_at = datetime('now')`);
    if (wasApproved) {
      sets.push(`lifecycle_status = 'draft'`, `approved_plan_version = NULL`);
    }
    sets.push(`updated_at = datetime('now')`);

    db.prepare(`UPDATE campaigns SET ${sets.join(', ')} WHERE organization_id = ? AND id = ?`).run(...params, organizationId, campaignId);

    auditService.log({
      organizationId,
      userId,
      action: wasApproved ? 'campaign.approval_invalidated_by_edit' : 'campaign.edited',
      entityType: 'campaign',
      entityId: campaignId,
      correlationId,
      details: { wasApproved, editedFields: fields.filter(([, v]) => v !== undefined).map(([k]) => k) },
    });

    return this.getCampaignById(organizationId, campaignId);
  }

  /**
   * Generate creative assets for a campaign using AI orchestrator
   */
  async generateCreativeAsset(
    organizationId: string,
    campaignId: string,
    userId: string,
    assetType: 'caption' | 'ad_copy' | 'email_copy' | 'graphic_prompt' | 'story_concept',
    channel: 'instagram' | 'facebook' | 'email' | 'general',
    promptOrContext?: string,
    correlationId?: string
  ) {
    const campaign = await this.getCampaignById(organizationId, campaignId);
    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    // Generate grounded copy from orchestrator
    const result = await aiOrchestratorService.generateCreativeCopy(organizationId, {
      campaignName: campaign.name,
      channel,
      assetType,
      targetAudience: campaign.targetAudience,
      customContext: promptOrContext,
    });

    const db = getDatabase();
    const assetId = `ast_${crypto.randomUUID()}`;
    const versionId = `asv_${crypto.randomUUID()}`;

    // Insert asset & version 1 in a single transaction
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO creative_assets (
          id, organization_id, campaign_id, asset_type, channel,
          title, current_version, is_approved
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 0)
      `).run(
        assetId,
        organizationId,
        campaignId,
        assetType,
        channel,
        `${campaign.name} - ${channel} ${assetType}`
      );

      db.prepare(`
        INSERT INTO creative_asset_versions (
          id, asset_id, version, content, metadata_json, created_by
        ) VALUES (?, ?, 1, ?, ?, ?)
      `).run(
        versionId,
        assetId,
        result.primaryCopy,
        JSON.stringify({
          headline: result.headline,
          callToAction: result.callToAction,
          hashtags: result.hashtags,
          modelUsed: result.modelUsed,
        }),
        userId
      );
    });

    tx();

    auditService.log({
      organizationId,
      userId,
      action: 'asset.generated',
      entityType: 'creative_asset',
      entityId: assetId,
      correlationId,
      details: { campaignId, assetType, channel, version: 1 },
    });

    return this.getAssetById(organizationId, assetId);
  }

  /**
   * Update an existing creative asset's content (creates a new version).
   * CRITICAL RULE: If the asset was previously approved, editing it MUST invalidate approval!
   * Approval must reference the exact asset version that was reviewed.
   */
  async updateAssetContent(
    organizationId: string,
    assetId: string,
    userId: string,
    newContent: string,
    metadata?: Record<string, any>,
    storageUrl?: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const existing = db.prepare(`
      SELECT * FROM creative_assets WHERE organization_id = ? AND id = ?
    `).get(organizationId, assetId) as any;

    if (!existing) {
      throw new Error(`Creative asset ${assetId} not found`);
    }

    const nextVersion = existing.current_version + 1;
    const versionId = `asv_${crypto.randomUUID()}`;
    const wasApproved = existing.is_approved === 1;

    const tx = db.transaction(() => {
      // 1. Insert new version
      db.prepare(`
        INSERT INTO creative_asset_versions (
          id, asset_id, version, content, metadata_json, storage_url, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        versionId,
        assetId,
        nextVersion,
        newContent,
        JSON.stringify(metadata || {}),
        storageUrl || null,
        userId
      );

      // 2. Update asset current_version, and if it was approved, reset approval!
      db.prepare(`
        UPDATE creative_assets
        SET current_version = ?,
            is_approved = 0,
            approved_version = NULL,
            approved_by = NULL,
            approved_at = NULL,
            updated_at = datetime('now')
        WHERE organization_id = ? AND id = ?
      `).run(nextVersion, organizationId, assetId);
    });

    tx();

    auditService.log({
      organizationId,
      userId,
      action: wasApproved ? 'asset.edited_approval_invalidated' : 'asset.version_created',
      entityType: 'creative_asset',
      entityId: assetId,
      correlationId,
      details: {
        newVersion: nextVersion,
        previousVersion: existing.current_version,
        invalidatedPreviousApproval: wasApproved,
      },
    });

    return this.getAssetById(organizationId, assetId);
  }

  /**
   * Approve an asset for scheduling and publishing.
   * Explicitly binds approval to the exact current version.
   */
  async approveAsset(
    organizationId: string,
    assetId: string,
    userId: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const existing = db.prepare(`
      SELECT * FROM creative_assets WHERE organization_id = ? AND id = ?
    `).get(organizationId, assetId) as any;

    if (!existing) {
      throw new Error(`Creative asset ${assetId} not found`);
    }

    const currentVersion = existing.current_version;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE creative_assets
      SET is_approved = 1,
          approved_version = ?,
          approved_by = ?,
          approved_at = ?,
          updated_at = datetime('now')
      WHERE organization_id = ? AND id = ?
    `).run(currentVersion, userId, now, organizationId, assetId);

    auditService.log({
      organizationId,
      userId,
      action: 'asset.approved',
      entityType: 'creative_asset',
      entityId: assetId,
      correlationId,
      details: { approvedVersion: currentVersion },
    });

    return this.getAssetById(organizationId, assetId);
  }

  /**
   * Get single asset with all version history
   */
  async getAssetById(organizationId: string, assetId: string) {
    const db = getDatabase();
    const asset = db.prepare(`
      SELECT ca.*, u.full_name as approved_by_name
      FROM creative_assets ca
      LEFT JOIN users u ON ca.approved_by = u.id
      WHERE ca.organization_id = ? AND ca.id = ?
    `).get(organizationId, assetId) as any;

    if (!asset) return null;

    const versions = db.prepare(`
      SELECT cav.*, u.full_name as author_name
      FROM creative_asset_versions cav
      JOIN users u ON cav.created_by = u.id
      WHERE cav.asset_id = ?
      ORDER BY cav.version DESC
    `).all(assetId) as any[];

    return {
      id: asset.id,
      organizationId: asset.organization_id,
      campaignId: asset.campaign_id,
      assetType: asset.asset_type,
      channel: asset.channel,
      title: asset.title,
      currentVersion: asset.current_version,
      isApproved: asset.is_approved === 1,
      approvedVersion: asset.approved_version,
      approvedBy: asset.approved_by,
      approvedByName: asset.approved_by_name,
      approvedAt: asset.approved_at,
      createdAt: asset.created_at,
      updatedAt: asset.updated_at,
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        content: v.content,
        metadata: JSON.parse(v.metadata_json || '{}'),
        storageUrl: v.storage_url,
        createdBy: v.created_by,
        authorName: v.author_name,
        createdAt: v.created_at,
      })),
      currentContent: versions.find((v) => v.version === asset.current_version)?.content || '',
    };
  }

  /**
   * List assets for campaign
   */
  async listAssetsForCampaign(organizationId: string, campaignId: string) {
    const db = getDatabase();
    const rows = db.prepare(`
      SELECT id FROM creative_assets
      WHERE organization_id = ? AND campaign_id = ?
      ORDER BY created_at ASC
    `).all(organizationId, campaignId) as { id: string }[];

    const assets = await Promise.all(
      rows.map((r) => this.getAssetById(organizationId, r.id))
    );
    return assets.filter(Boolean);
  }

  private formatCampaignRow(row: any) {
    return {
      id: row.id,
      organizationId: row.organization_id,
      strategyId: row.strategy_id,
      name: row.name,
      objective: row.objective,
      targetAudience: row.target_audience,
      targetChannels: JSON.parse(row.target_channels_json || '[]'),
      productIds: JSON.parse(row.product_ids_json || '[]'),
      budgetAllocated: row.budget_allocated,
      currency: row.currency,
      startDate: row.start_date,
      endDate: row.end_date,
      lifecycleStatus: row.lifecycle_status,
      rejectionReason: row.rejection_reason,
      sourceRecommendationId: row.source_recommendation_id ?? null,
      sourceOpportunityId: row.source_opportunity_id ?? null,
      briefVersion: row.brief_version ?? null,
      createdBy: row.created_by,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export const campaignService = new CampaignService();
