import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { requirePlatformPermission, type PlatformAdminRequest } from '../middleware/platform-admin.js';
import { platformLimiter } from '../middleware/limits.js';
import { computeCoverage } from '../governance/coverage.service.js';
import { listAlerts, acknowledgeAlert, resolveAlert, refreshGovernanceAlerts } from '../governance/alerts.service.js';
import { runFreshnessCheck, listReviewTasks, resolveReviewTask } from '../governance/freshness.service.js';
import { PlatformMfaService } from '../platform/mfa.service.js';
import { PlatformAdminService } from '../platform/platform-admin.service.js';
import { listRegionalPlans, recommendRegionalPlan, seedRegionalPriceBooks } from '../pricing/regional-pricebook.service.js';
import { summarizeCosts } from '../economics/cost-telemetry.service.js';
import { getDatabase } from '../db/connection.js';

const router = Router();
router.use(authenticateUser, platformLimiter);

const MfaCodeSchema = z.object({ code: z.string().trim().min(6).max(8) }).strict();

// --- Governance coverage & alerts (read) ---

router.get('/governance/coverage', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const coverage = computeCoverage();
  PlatformAdminService.recordAccess({
    actorUserId: (req as PlatformAdminRequest).platformAdmin?.userId ?? null,
    actorPermission: 'governance.sources.read',
    action: 'governance.coverage.read',
    outcome: 'allowed',
    correlationId: req.correlationId ?? null,
  });
  res.json({ success: true, coverage });
});

router.get('/governance/alerts', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'open';
  res.json({ success: true, alerts: listAlerts(status, 100) });
});

router.post('/governance/alerts/refresh', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const alerts = refreshGovernanceAlerts();
  res.json({ success: true, count: alerts.length, alerts: alerts.slice(0, 100) });
});

router.post('/governance/alerts/:id/acknowledge', requirePlatformPermission('governance.sources.manage'), (req: Request, res: Response) => {
  const ok = acknowledgeAlert(req.params.id as string);
  if (!ok) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Alert not found or already handled.' } });
  res.json({ success: true });
});

router.post('/governance/alerts/:id/resolve', requirePlatformPermission('governance.sources.manage'), (req: Request, res: Response) => {
  const ok = resolveAlert(req.params.id as string);
  if (!ok) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Alert not found.' } });
  res.json({ success: true });
});

router.get('/governance/review-tasks', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'open';
  res.json({ success: true, tasks: listReviewTasks(status, 100) });
});

router.post('/governance/review-tasks/:id/resolve', requirePlatformPermission('governance.sources.manage'), (req: Request, res: Response) => {
  const schema = z.object({ status: z.enum(['resolved', 'dismissed', 'in_review']).default('resolved') });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'INVALID', message: 'Invalid status.' } });
  const ok = resolveReviewTask(req.params.id as string, parsed.data.status);
  if (!ok) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Task not found.' } });
  res.json({ success: true });
});

router.post('/governance/freshness/run', requirePlatformPermission('governance.sources.manage'), async (req: Request, res: Response) => {
  const schema = z.object({ maxSources: z.number().int().min(0).max(100).optional(), timeoutMs: z.number().int().min(200).max(15000).optional() }).strict();
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'INVALID', message: 'Invalid input.' } });
  const result = await runFreshnessCheck({ maxSources: parsed.data.maxSources ?? 25, timeoutMs: parsed.data.timeoutMs ?? 8000 });
  PlatformAdminService.recordAccess({
    actorUserId: (req as PlatformAdminRequest).platformAdmin?.userId ?? null,
    actorPermission: 'governance.sources.manage',
    action: 'governance.freshness.run',
    target: result.runId,
    outcome: 'allowed',
    correlationId: req.correlationId ?? null,
    details: result.stats as unknown as Record<string, unknown>,
  });
  res.json({ success: true, ...result });
});

router.get('/governance/freshness/runs', requirePlatformPermission('governance.sources.read'), (_req: Request, res: Response) => {
  const db = getDatabase();
  const rows = db.prepare(`SELECT * FROM governance_freshness_runs ORDER BY started_at DESC LIMIT 20`).all() as any[];
  res.json({ success: true, runs: rows });
});

router.get('/governance/retrieval-attempts', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const db = getDatabase();
  const sourceId = typeof req.query.source_id === 'string' ? req.query.source_id : null;
  const rows = sourceId
    ? (db.prepare(`SELECT * FROM governance_retrieval_attempts WHERE source_id = ? ORDER BY attempted_at DESC LIMIT 50`).all(sourceId) as any[])
    : (db.prepare(`SELECT * FROM governance_retrieval_attempts ORDER BY attempted_at DESC LIMIT 50`).all() as any[]);
  res.json({ success: true, attempts: rows });
});

// --- Platform MFA ---

router.get('/mfa/status', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const userId = (req as PlatformAdminRequest).platformAdmin!.userId;
  const sessionId = (req as any).user?.sessionId ?? null;
  res.json({ success: true, enrolled: PlatformMfaService.isEnrolled(userId), recent: PlatformMfaService.hasRecentMfa(userId, sessionId) });
});

router.post('/mfa/enroll', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const userId = (req as PlatformAdminRequest).platformAdmin!.userId;
  try {
    const { secret } = PlatformMfaService.enroll(userId);
    // The secret is shown once for authenticator enrollment; it is never logged.
    res.json({ success: true, secret, hint: 'Add this secret to your authenticator app, then POST /api/platform/operations/mfa/verify with a 6-digit code.' });
  } catch (err: any) {
    res.status(err?.statusCode ?? 400).json({ success: false, error: { code: 'MFA_ENROLL_FAILED', message: String(err?.message ?? err) } });
  }
});

router.post('/mfa/verify', requirePlatformPermission('governance.sources.read'), (req: Request, res: Response) => {
  const parsed = MfaCodeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'INVALID', message: 'A 6-digit code is required.' } });
  const userId = (req as PlatformAdminRequest).platformAdmin!.userId;
  const sessionId = (req as any).user?.sessionId ?? null;
  try {
    const ok = PlatformMfaService.verifyCodeAndChallenge(userId, parsed.data.code, 'privileged_action', sessionId);
    if (!ok) {
      PlatformAdminService.recordAccess({ actorUserId: userId, actorPermission: 'mfa', action: 'platform.mfa.failed', outcome: 'denied', correlationId: req.correlationId ?? null });
      return res.status(401).json({ success: false, error: { code: 'MFA_INVALID', message: 'Invalid authenticator code.' } });
    }
    PlatformAdminService.recordAccess({ actorUserId: userId, actorPermission: 'mfa', action: 'platform.mfa.verified', outcome: 'allowed', correlationId: req.correlationId ?? null });
    res.json({ success: true, verified: true });
  } catch (err: any) {
    res.status(err?.statusCode ?? 400).json({ success: false, error: { code: err?.code ?? 'MFA_FAILED', message: String(err?.message ?? err) } });
  }
});

// --- Regional price books (internal read; customer pricing page uses /api/pricing/catalog) ---

router.get('/price-books/:region', requirePlatformPermission('platform.security.read'), (req: Request, res: Response) => {
  const region = req.params.region === 'INTL' ? 'INTL' : 'IN';
  seedRegionalPriceBooks();
  res.json({ success: true, region, plans: listRegionalPlans(region) });
});

router.post('/price-books/recommend', requirePlatformPermission('platform.security.read'), (req: Request, res: Response) => {
  const schema = z
    .object({
      region: z.enum(['IN', 'INTL']),
      campaignsPerMonth: z.number().int().min(0).max(100000).nullable().optional(),
      connectedChannels: z.number().int().min(0).max(100).nullable().optional(),
      aiActionsPerMonth: z.number().int().min(0).max(1000000).nullable().optional(),
      features: z.array(z.string().min(1).max(80)).max(40).default([]),
      integrations: z.array(z.string().min(1).max(40)).max(20).default([]),
      seats: z.number().int().min(0).max(1000).nullable().optional(),
      brands: z.number().int().min(0).max(1000).nullable().optional(),
    })
    .strict();
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'INVALID', message: 'Invalid requirements.' } });
  const result = recommendRegionalPlan(parsed.data.region, {
    campaignsPerMonth: parsed.data.campaignsPerMonth ?? null,
    connectedChannels: parsed.data.connectedChannels ?? null,
    aiActionsPerMonth: parsed.data.aiActionsPerMonth ?? null,
    features: parsed.data.features,
    integrations: parsed.data.integrations,
    seats: parsed.data.seats ?? null,
    brands: parsed.data.brands ?? null,
  });
  res.json({ success: true, region: parsed.data.region, ...result });
});

// --- Unit economics (internal; never customer-facing) ---

router.get('/economics/summary', requirePlatformPermission('platform.security.read'), (req: Request, res: Response) => {
  const region = req.query.region === 'IN' ? 'IN' : req.query.region === 'INTL' ? 'INTL' : 'ALL';
  const db = getDatabase();
  seedRegionalPriceBooks();
  const budgets = db.prepare(`SELECT * FROM plan_cost_budgets WHERE active = 1`).all() as any[];
  const costs = summarizeCosts(region as any, 30);
  res.json({ success: true, region, budgets, costs, methodology: 'Contribution = recognized subscription revenue - COGS - payment processing fees. COGS = AI + hosting allocation + storage + integration processing + direct support + other direct servicing costs. Budgets are provisional simulation inputs, not invoices.' });
});

export default router;
