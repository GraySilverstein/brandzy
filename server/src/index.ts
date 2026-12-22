import { createApp } from './app.js';
import { config } from './config.js';
import { initLangfuseTracing, flushLangfuseTracing, shutdownLangfuseTracing } from './observability/langfuse.js';
import { runMigrations } from './db/migrations.js';
import { nemotronConfigWarnings } from './governance/critic/nemotron.js';
import { QueueService } from './services/queue.service.js';
import { scheduleService } from './services/schedule.service.js';
import { shopifyService } from './services/shopify.service.js';
import { shopifyWebhookService } from './services/shopify-webhook.service.js';
import { razorpayWebhookService } from './services/razorpay-webhook.service.js';
import { paddleWebhookService } from './services/paddle-webhook.service.js';
import { seedRegionalPriceBooks } from './pricing/regional-pricebook.service.js';
import { startBackupScheduler, type BackupSchedulerHandle } from './services/backup.service.js';

async function bootstrap() {
  // Fail-fast configuration validation: Firebase partial credentials or a
  // project skew must never boot silently in production. Native sessions
  // remain the primary auth path; Firebase is additive where configured.
  const { firebaseProductionProblems } = await import('./lib/firebase-admin.js');
  const firebaseProblems = firebaseProductionProblems();
  if (firebaseProblems.length > 0) {
    throw new Error(`[BRANDZY_CONFIG] Refusing to start in production:\n- ${firebaseProblems.join('\n- ')}`);
  }
  // Start tracing before any request or background job runs so no span is
  // dropped. No keys means this is a no-op.
  initLangfuseTracing();

  // Dedicated Nemotron/OpenRouter posture. Warnings only: a misconfigured
  // critic disables itself (503 with guidance) and never blocks startup or
  // affects the Gemini path. No credentials are ever logged.
  for (const warning of nemotronConfigWarnings()) {
    console.warn(warning);
  }

  console.log('[BRANDZY_BOOT] Initializing database migrations...');
  runMigrations();
  console.log('[BRANDZY_BOOT] Migrations applied successfully.');
  try {
    const seeded = seedRegionalPriceBooks();
    if (seeded.plans > 0 || seeded.budgets > 0) console.log(`[BRANDZY_BOOT] Seeded regional price books: ${seeded.plans} plans, ${seeded.budgets} budgets.`);
  } catch (err: any) {
    console.warn('[BRANDZY_BOOT] Regional price book seed skipped:', err?.message);
  }

  // Register background job handlers
  QueueService.registerHandler('scheduled_publication', async (job) => {
    const payload = job.payload as { publishingJobId: string };
    console.log(`[QUEUE_JOB] Executing scheduled_publication for job ${payload.publishingJobId}`);
    return await scheduleService.executePublishingJob(job.organization_id, payload.publishingJobId);
  });

  QueueService.registerHandler('reasoning_scheduled_scan', async (job) => {
    const { runScheduledScan } = await import('./intelligence/reasoning/scan-scheduler.service.js');
    console.log(`[QUEUE_JOB] Executing reasoning_scheduled_scan for org ${job.organization_id}`);
    return await runScheduledScan(job);
  });

  QueueService.registerHandler('shopify_sync', async (job) => {
    const payload = job.payload as {storeDomain: string; userId?: string; correlationId?: string};
    console.log(`[QUEUE_JOB] Executing shopify_sync for ${payload.storeDomain}`);
    return await shopifyService.syncCatalogue(job.organization_id, payload.storeDomain, {
      userId: payload.userId,
      correlationId: payload.correlationId,
    });
  });

  // Verified Shopify webhook deliveries. Receipt is persisted synchronously by
  // the HTTP handler; only downstream application happens here, so a crash
  // cannot lose an acknowledged delivery.
  QueueService.registerHandler('shopify_webhook', async (job) => {
    const payload = job.payload as {webhookEventId: string};
    const result = shopifyWebhookService.processEvent(payload.webhookEventId);
    console.log(
      `[QUEUE_JOB] shopify_webhook ${payload.webhookEventId} -> ${result.status}`
    );
    return { status: result.status, detail: result.detail };
  });

  // Bounded repair of Shopify webhook subscriptions that Shopify rejected or
  // a merchant removed. The health service caps total attempts per topic, so a
  // permanently unsupported topic is reported rather than retried forever.
  QueueService.registerHandler('shopify_webhook_health', async (job) => {
    const payload = job.payload as { storeDomain: string; reason?: string };
    const result = await shopifyService.retryWebhookSubscriptions(
      job.organization_id,
      payload.storeDomain,
      undefined,
      job.id
    );
    console.log(
      `[QUEUE_JOB] shopify_webhook_health ${payload.storeDomain} (${payload.reason || 'manual'}) -> ${result.summary.healthy ? 'healthy' : 'still_missing'}`
    );
    return {
      attempted: result.attempted,
      registered: result.registered,
      failed: result.failed.map((f) => f.topic),
      healthy: result.summary.healthy,
    };
  });

  // Transactional email. The queue row is only created when the provider is
  // configured; delivery failures are retryable (5xx/429/timeout) and stay
  // inspectable via GET /api/jobs.
  QueueService.registerHandler('email_send', async (job) => {
    const payload = job.payload as { to: string; template: any; vars: Record<string, string>; tags?: string[] };
    const { emailService } = await import('./services/email.service.js');
    const result = await emailService.sendQueued({
      to: payload.to,
      template: payload.template,
      vars: payload.vars || {},
      tags: payload.tags,
    });
    console.log(`[QUEUE_JOB] email_send to queued template ${payload.template} -> ${result.messageId}`);
    return { messageId: result.messageId };
  });

  // Verified Razorpay gateway deliveries. Same guarantee as Shopify: the
  // receipt is persisted synchronously by the HTTP handler, so only money
  // application happens here and a crash cannot lose an acknowledged event.
  QueueService.registerHandler('razorpay_webhook', async (job) => {
    const payload = job.payload as {webhookEventId: string};
    const result = razorpayWebhookService.processEvent(payload.webhookEventId);
    console.log(
      `[QUEUE_JOB] razorpay_webhook ${payload.webhookEventId} -> ${result.status}`
    );
    return { status: result.status, detail: result.detail };
  });

  QueueService.registerHandler('paddle_webhook' as any, async (job) => {
    const payload = job.payload as {webhookEventId: string};
    const result = paddleWebhookService.processEvent(payload.webhookEventId);
    console.log(`[QUEUE_JOB] paddle_webhook ${payload.webhookEventId} -> ${result.status}`);
    return { status: result.status, detail: result.detail };
  });

  // Growth Brief generation (deterministic, org-scoped). The worker owns the
  // 'generating' row; failures are recorded on the row, never thrown past
  // the queue, so a bad Brief cannot poison the worker loop.
  QueueService.registerHandler('growth_brief' as any, async (job) => {
    const payload = job.payload as { briefId: string };
    const { growthBriefService } = await import('./services/growth-brief.service.js');
    const result = await growthBriefService.runGeneration(payload.briefId);
    console.log(`[QUEUE_JOB] growth_brief ${payload.briefId} -> ${(result as any).status}`);
    return result;
  });

  QueueService.registerHandler('governance_freshness' as any, async (job) => {
    const { runFreshnessCheck } = await import('./governance/freshness.service.js');
    const payload = job.payload as { maxSources?: number };
    const result = await runFreshnessCheck({ maxSources: payload.maxSources ?? 25 });
    console.log(`[QUEUE_JOB] governance_freshness ${result.runId} -> ${result.stats.sourcesChecked} sources`);
    return { runId: result.runId, ...result.stats };
  });

  // Start background queue worker
  QueueService.startWorker(`worker-${process.pid}`, 3000);
  console.log('[BRANDZY_BOOT] Background job worker started.');

  // Disaster recovery: WAL-safe dumps on a periodic timer. Opt-in via
  // ENABLE_AUTO_BACKUP so no environment starts writing dumps by surprise.
  let backupScheduler: BackupSchedulerHandle | null = null;
  if (config.ENABLE_AUTO_BACKUP) {
    backupScheduler = startBackupScheduler();
    console.log(
      `[BRANDZY_BOOT] Automatic backups enabled every ${config.BACKUP_INTERVAL_HOURS}h → ${config.BACKUP_DIRECTORY}`
    );
  } else {
    console.log('[BRANDZY_BOOT] Automatic backups disabled (set ENABLE_AUTO_BACKUP=true to enable).');
  }

  const app = createApp();
  const server = app.listen(config.PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 Brandzy AI Marketing Operator Backend running on port ${config.PORT}`);
    console.log(`   Health: http://localhost:${config.PORT}/api/health`);
    console.log(`   Environment: ${config.NODE_ENV}`);
    console.log(`=======================================================`);
  });

  const shutdown = async () => {
    console.log('\n[BRANDZY_SHUTDOWN] Stopping services gracefully...');
    backupScheduler?.stop();
    QueueService.stopWorker();
    // Flush queued Langfuse spans before the process exits.
    await flushLangfuseTracing();
    await shutdownLangfuseTracing();
    server.close(() => {
      console.log('[BRANDZY_SHUTDOWN] HTTP server closed.');
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[BRANDZY_FATAL] Failed to start server:', err);
  process.exit(1);
});
