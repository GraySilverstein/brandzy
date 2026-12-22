import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { campaignService } from './campaign.service.js';
import { entitlementService } from './entitlements.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { MockPublishingAdapter } from '../adapters/publishing/mock-publishing.adapter.js';
import type { PublishingAdapter } from '../adapters/publishing/publishing-adapter.interface.js';
import { auditService } from './audit.service.js';
import { QueueService } from './queue.service.js';
import { config } from '../config.js';

export interface ScheduleEventDTO {
  campaignId: string;
  assetId: string;
  channel: 'instagram' | 'facebook' | 'email' | 'general';
  scheduledTime: string; // ISO 8601
  title?: string;
}

export class ScheduleService {
  /**
   * Publishing kill-switch (F3). Only the mock adapter exists today; when a
   * live adapter is added it must be selected here behind an explicit flag.
   * With simulated publishing disabled, execution fails closed — nothing is
   * sent anywhere and nothing is misrepresented as a real publication.
   */
  private adapterFor(channel: string): PublishingAdapter {
    if (!config.ENABLE_SIMULATED_PUBLISHING) {
      throw new Error(
        'Publishing is disabled: ENABLE_SIMULATED_PUBLISHING is false and no live provider adapter is configured. ' +
        'No content was sent. Enable simulated publishing explicitly for drills, or configure a live adapter.'
      );
    }
    return (
      this.publishingAdapters[channel] || this.publishingAdapters.general
    );
  }

  private publishingAdapters: Record<string, MockPublishingAdapter> = {
    instagram: new MockPublishingAdapter('instagram'),
    facebook: new MockPublishingAdapter('facebook'),
    email: new MockPublishingAdapter('email'),
    general: new MockPublishingAdapter('instagram'),
  };

  /**
   * Schedule an asset for publication.
   * Enforces that the asset must be approved at its current version.
   */
  async scheduleAsset(
    organizationId: string,
    userId: string,
    dto: ScheduleEventDTO,
    correlationId?: string
  ) {
    const campaign = await campaignService.getCampaignById(organizationId, dto.campaignId);
    if (!campaign) {
      throw new Error(`Campaign ${dto.campaignId} not found`);
    }

    const asset = await campaignService.getAssetById(organizationId, dto.assetId);
    if (!asset) {
      throw new Error(`Asset ${dto.assetId} not found`);
    }

    if (asset.campaignId !== dto.campaignId) {
      throw new Error(`Asset ${dto.assetId} does not belong to campaign ${dto.campaignId}`);
    }

    // DPDP marketing consent: scheduling is processing — require active grant.
    // A queued job must never bypass a later withdrawal (rechecked at execution).
    const consent = entitlementService.getConsentState(organizationId, 'marketing_planning');
    if (!consent.granted) {
      auditService.log({
        organizationId,
        userId,
        action: 'schedule.denied_consent',
        entityType: 'publishing_job',
        entityId: dto.campaignId,
        correlationId,
        details: { reason: 'marketing_planning consent not granted', withdrawnAt: consent.withdrawnAt || null },
      });
      throw new AppError(403, 'CONSENT_REQUIRED', 'Active marketing consent is required before scheduling. Grant marketing_planning consent first.');
    }

    // MANDATORY APPROVAL VALIDATION (Section 6 & 7)
    if (!asset.isApproved) {
      throw new Error('Cannot schedule an unapproved asset. Asset must be explicitly approved first.');
    }

    if (asset.approvedVersion !== asset.currentVersion) {
      throw new Error(
        `Asset approval mismatch: Asset was approved at version ${asset.approvedVersion}, but current version is ${asset.currentVersion}. Re-approval required.`
      );
    }

    const db = getDatabase();
    const jobId = `pub_${crypto.randomUUID()}`;
    const eventId = `cal_${crypto.randomUUID()}`;
    const idempotencyKey = `pub_${dto.campaignId}_${dto.assetId}_${dto.scheduledTime}`;

    const title = dto.title || `${campaign.name} - ${dto.channel.toUpperCase()}`;

    const tx = db.transaction(() => {
      // 1. Create publishing job
      db.prepare(`
        INSERT INTO publishing_jobs (
          id, organization_id, campaign_id, asset_id, channel,
          scheduled_time, status, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(
        jobId,
        organizationId,
        dto.campaignId,
        dto.assetId,
        dto.channel,
        dto.scheduledTime,
        idempotencyKey
      );

      // 2. Create calendar event
      db.prepare(`
        INSERT INTO calendar_events (
          id, organization_id, campaign_id, publishing_job_id,
          title, channel, event_time, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled')
      `).run(
        eventId,
        organizationId,
        dto.campaignId,
        jobId,
        title,
        dto.channel,
        dto.scheduledTime
      );

      // 3. If campaign is currently approved, advance lifecycle status to scheduled
      if (campaign.lifecycleStatus === 'approved' || campaign.lifecycleStatus === 'draft') {
        db.prepare(`
          UPDATE campaigns
          SET lifecycle_status = 'scheduled', updated_at = datetime('now')
          WHERE organization_id = ? AND id = ?
        `).run(organizationId, dto.campaignId);
      }
    });

    tx();

    // Register background job to trigger execution
    const scheduledDate = new Date(dto.scheduledTime);
    const now = new Date();
    const delaySeconds = Math.max(0, Math.floor((scheduledDate.getTime() - now.getTime()) / 1000));

    QueueService.enqueue(
      organizationId,
      'scheduled_publication',
      {
        publishingJobId: jobId,
        scheduledTime: dto.scheduledTime,
      },
      { delaySeconds }
    );

    auditService.log({
      organizationId,
      userId,
      action: 'schedule.created',
      entityType: 'publishing_job',
      entityId: jobId,
      correlationId,
      details: {
        campaignId: dto.campaignId,
        assetId: dto.assetId,
        channel: dto.channel,
        scheduledTime: dto.scheduledTime,
      },
    });

    return this.getPublishingJobById(organizationId, jobId);
  }

  /**
   * Pre-execution revalidation (Section 7)
   * Immediately before execution, revalidate approval, exact asset revision,
   * tenant status, and campaign status.
   */
  async revalidateBeforeExecution(
    organizationId: string,
    publishingJobId: string
  ): Promise<{ valid: boolean; reason?: string }> {
    const db = getDatabase();
    const job = db.prepare(`
      SELECT pj.*, c.lifecycle_status as campaign_status
      FROM publishing_jobs pj
      JOIN campaigns c ON pj.campaign_id = c.id
      WHERE pj.organization_id = ? AND pj.id = ?
    `).get(organizationId, publishingJobId) as any;

    if (!job) {
      return { valid: false, reason: 'Publishing job not found' };
    }

    if (job.status !== 'pending' && job.status !== 'executing') {
      return { valid: false, reason: `Job is already in ${job.status} state` };
    }

    if (job.campaign_status === 'cancelled' || job.campaign_status === 'rejected') {
      return { valid: false, reason: `Campaign is in ${job.campaign_status} status` };
    }

    const asset = await campaignService.getAssetById(organizationId, job.asset_id);
    if (!asset) {
      return { valid: false, reason: 'Creative asset no longer exists' };
    }

    if (!asset.isApproved) {
      return { valid: false, reason: 'Asset is not approved' };
    }

    if (asset.approvedVersion !== asset.currentVersion) {
      return {
        valid: false,
        reason: `Asset was modified after approval: approved version was ${asset.approvedVersion}, current version is ${asset.currentVersion}`,
      };
    }

    // Consent withdrawn after scheduling must block execution — a queued job
    // can never bypass withdrawal. Checked here (not only at schedule time).
    const liveConsent = entitlementService.getConsentState(organizationId, 'marketing_planning');
    if (!liveConsent.granted) {
      return { valid: false, reason: 'marketing_planning consent was withdrawn; execution blocked' };
    }

    return { valid: true };
  }

  /**
   * Execute publishing job immediately or from queue worker
   */
  async executePublishingJob(
    organizationId: string,
    publishingJobId: string,
    triggeredByUserId?: string,
    correlationId?: string
  ) {
    const db = getDatabase();
    const job = db.prepare(`
      SELECT * FROM publishing_jobs WHERE organization_id = ? AND id = ?
    `).get(organizationId, publishingJobId) as any;

    if (!job) {
      throw new Error(`Job ${publishingJobId} not found`);
    }

    // Step 1: Pre-execution revalidation
    const validation = await this.revalidateBeforeExecution(organizationId, publishingJobId);
    if (!validation.valid) {
      db.prepare(`
        UPDATE publishing_jobs
        SET status = 'failed', error_details = ?, updated_at = datetime('now')
        WHERE organization_id = ? AND id = ?
      `).run(`Pre-execution revalidation failed: ${validation.reason}`, organizationId, publishingJobId);

      auditService.log({
        organizationId,
        userId: triggeredByUserId || 'system',
        action: 'publishing.revalidation_failed',
        entityType: 'publishing_job',
        entityId: publishingJobId,
        correlationId,
        details: { reason: validation.reason },
      });

      throw new Error(`Pre-execution revalidation failed: ${validation.reason}`);
    }

    // Step 2: Lock job to executing
    db.prepare(`
      UPDATE publishing_jobs
      SET status = 'executing', updated_at = datetime('now')
      WHERE organization_id = ? AND id = ?
    `).run(organizationId, publishingJobId);

    const asset = await campaignService.getAssetById(organizationId, job.asset_id);
    // Kill-switch checked at execution time (not schedule time) so a config
    // change between scheduling and execution cannot silently publish.
    const adapter = this.adapterFor(job.channel);

    try {
      const result = await adapter.publish({
        organizationId,
        campaignId: job.campaign_id,
        assetId: job.asset_id,
        channel: job.channel,
        content: asset?.currentContent || '',
      });

      if (!result.success) {
        throw new Error(result.error || 'Unknown publishing adapter error');
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE publishing_jobs
        SET status = 'published',
            provider_post_id = ?,
            executed_at = ?,
            updated_at = datetime('now')
        WHERE organization_id = ? AND id = ?
      `).run(result.providerPostId || null, now, organizationId, publishingJobId);

      db.prepare(`
        UPDATE calendar_events
        SET status = 'published'
        WHERE publishing_job_id = ?
      `).run(publishingJobId);

      // Check if all jobs in campaign are published
      const remaining = db.prepare(`
        SELECT COUNT(*) as count FROM publishing_jobs
        WHERE campaign_id = ? AND status != 'published'
      `).get(job.campaign_id) as { count: number };

      if (remaining.count === 0) {
        db.prepare(`
          UPDATE campaigns
          SET lifecycle_status = 'published', updated_at = datetime('now')
          WHERE id = ?
        `).run(job.campaign_id);
      }

      auditService.log({
        organizationId,
        userId: triggeredByUserId || 'system',
        action: 'publishing.completed',
        entityType: 'publishing_job',
        entityId: publishingJobId,
        correlationId,
        details: {
          providerPostId: result.providerPostId,
          permalink: result.permalink,
          isSimulated: result.isSimulated,
        },
      });

      return {
        success: true,
        jobId: publishingJobId,
        providerPostId: result.providerPostId,
        permalink: result.permalink,
        isSimulated: result.isSimulated,
        publishedAt: now,
      };
    } catch (err: any) {
      db.prepare(`
        UPDATE publishing_jobs
        SET status = 'failed', error_details = ?, updated_at = datetime('now')
        WHERE organization_id = ? AND id = ?
      `).run(err.message, organizationId, publishingJobId);

      auditService.log({
        organizationId,
        userId: triggeredByUserId || 'system',
        action: 'publishing.failed',
        entityType: 'publishing_job',
        entityId: publishingJobId,
        correlationId,
        details: { error: err.message },
      });

      throw err;
    }
  }

  /**
   * Get single publishing job
   */
  async getPublishingJobById(organizationId: string, jobId: string) {
    const db = getDatabase();
    return db.prepare(`
      SELECT pj.*, c.name as campaign_name, ca.title as asset_title
      FROM publishing_jobs pj
      JOIN campaigns c ON pj.campaign_id = c.id
      JOIN creative_assets ca ON pj.asset_id = ca.id
      WHERE pj.organization_id = ? AND pj.id = ?
    `).get(organizationId, jobId);
  }

  /**
   * Get calendar events for organization within date range
   */
  async getCalendarEvents(organizationId: string, startDate?: string, endDate?: string) {
    const db = getDatabase();
    let query = `
      SELECT ce.*, c.name as campaign_name, pj.provider_post_id
      FROM calendar_events ce
      JOIN campaigns c ON ce.campaign_id = c.id
      LEFT JOIN publishing_jobs pj ON ce.publishing_job_id = pj.id
      WHERE ce.organization_id = ?
    `;
    const params: (string | number)[] = [organizationId];

    if (startDate && endDate) {
      query += ` AND ce.event_time BETWEEN ? AND ?`;
      params.push(startDate, endDate);
    }

    query += ` ORDER BY ce.event_time ASC`;

    return db.prepare(query).all(...params);
  }
}

export const scheduleService = new ScheduleService();
