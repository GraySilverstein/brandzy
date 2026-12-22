import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { requirePlatformPermission } from '../middleware/platform-admin.js';
import { platformLimiter } from '../middleware/limits.js';
import { PlatformAdminService } from '../platform/platform-admin.service.js';
import type { PlatformAdminRequest } from '../middleware/platform-admin.js';
import { regulatoryLibraryService } from '../governance/regulatory-library.service.js';
import { PlatformMfaService } from '../platform/mfa.service.js';
import { SOURCE_STATUSES, PROVISION_STATUSES } from '../governance/types.js';
import type { SourceKind } from '../governance/types.js';

/**
 * Platform governance evidence API.
 *
 * Mounted at /api/platform/governance. Every route requires an active platform
 * administrator grant AND an explicit permission row:
 *
 *   governance.sources.read    inspect the library, history and impact
 *   governance.sources.manage  create drafts, edit metadata, register provisions
 *   governance.sources.verify  verify or reject a source or provision
 *
 * Tenant ownership and tenant administrator roles grant nothing here. No route
 * accepts an organization id, and none returns tenant business content — the
 * only tenant-linked output is which reports cited a source (identifiers and
 * timestamps), not what those reports said.
 */

const router = Router();

const KindSchema = z.enum(['legislation', 'guidance', 'industry_standard', 'platform_policy']);
const CategoryList = z.array(z.string().trim().min(1).max(60)).max(20);

const SourceBaseSchema = z
  .object({
    title: z.string().trim().min(4).max(240),
    issuingAuthority: z.string().trim().min(2).max(160),
    kind: KindSchema,
    jurisdiction: z.string().trim().min(2).max(8).default('IN'),
    officialSourceUrl: z.string().trim().url().max(500).nullable().optional(),
    documentIdentifier: z.string().trim().max(200).nullable().optional(),
    publicationDate: z.string().trim().max(40).nullable().optional(),
    effectiveDate: z.string().trim().max(40).nullable().optional(),
    expiryDate: z.string().trim().max(40).nullable().optional(),
    versionLabel: z.string().trim().max(80).nullable().optional(),
    originalReference: z.string().trim().max(500).nullable().optional(),
    applicableCategories: CategoryList.optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

const CreateSourceSchema = SourceBaseSchema;
const UpdateSourceSchema = SourceBaseSchema.partial().strict();

const VerifySourceSchema = z
  .object({
    officialSourceUrl: z.string().trim().url().max(500),
    documentIdentifier: z.string().trim().max(200).nullable().optional(),
    publicationDate: z.string().trim().max(40).nullable().optional(),
    effectiveDate: z.string().trim().max(40).nullable().optional(),
    amendmentDate: z.string().trim().max(40).nullable().optional(),
    expiryDate: z.string().trim().max(40).nullable().optional(),
    versionLabel: z.string().trim().max(80).nullable().optional(),
    versionStatus: z.enum(['current', 'superseded', 'repealed', 'not_yet_in_force']).optional(),
    retrievalDate: z.string().trim().max(40).nullable().optional(),
    contentHash: z.string().trim().max(200).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    originalReference: z.string().trim().max(500).nullable().optional(),
    applicableCategories: CategoryList.optional(),
    verificationRationale: z.string().trim().min(20).max(2000),
  })
  .strict();

const ReasonSchema = z.object({ reason: z.string().trim().min(10).max(2000) }).strict();
const OptionalReasonSchema = z.object({ reason: z.string().trim().max(2000).optional() }).strict();

const RegisterProvisionSchema = z
  .object({
    sectionRef: z.string().trim().min(1).max(120),
    clauseRef: z.string().trim().max(120).nullable().optional(),
    excerpt: z.string().trim().max(8000).nullable().optional(),
    isDirectQuotation: z.boolean().optional(),
    interpretation: z.string().trim().max(4000).nullable().optional(),
    pageRef: z.string().trim().max(120).nullable().optional(),
    provisionTitle: z.string().trim().max(240).nullable().optional(),
    jurisdiction: z.string().trim().max(8).nullable().optional(),
    applicabilityConditions: z.string().trim().max(2000).nullable().optional(),
    effectiveDate: z.string().trim().max(40).nullable().optional(),
    expiryDate: z.string().trim().max(40).nullable().optional(),
    officialLocation: z.string().trim().max(500).nullable().optional(),
    applicableCategories: CategoryList.optional(),
  })
  .strict();

const VerifyProvisionSchema = z
  .object({ verificationRationale: z.string().trim().min(20).max(2000) })
  .strict();

const ListQuerySchema = z
  .object({
    status: z.enum(SOURCE_STATUSES as unknown as [string, ...string[]]).optional(),
    provisionStatus: z.enum(PROVISION_STATUSES as unknown as [string, ...string[]]).optional(),
    jurisdiction: z.string().max(8).optional(),
    q: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function fail(res: Response, req: Request, err: any, fallback = 500): void {
  res.status(err?.statusCode || fallback).json({
    success: false,
    error: {
      code: err?.code || 'GOVERNANCE_OPERATION_FAILED',
      message: err?.message || 'The governance operation failed.',
      correlationId: req.correlationId,
    },
  });
}

function badRequest(res: Response, req: Request, message: string): void {
  res.status(400).json({
    success: false,
    error: { code: 'INVALID_REQUEST', message, correlationId: req.correlationId },
  });
}

/** Enforce a recent MFA step-up for consequential evidence actions. Server-side only. */
function requireMfaStepUp(req: Request, res: Response, next: () => void): void {
  const userId = (req as any).user?.userId as string | undefined;
  if (!userId) {
    res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.', correlationId: (req as any).correlationId } });
    return;
  }
  try {
    PlatformMfaService.requireRecentMfa(userId, (req as any).user?.sessionId ?? null);
    next();
  } catch (err: any) {
    PlatformAdminService.recordAccess({
      actorUserId: userId,
      actorPermission: 'mfa',
      action: 'governance.mfa_step_up_denied',
      target: (req as any).originalUrl?.slice(0, 200) ?? null,
      outcome: 'denied',
      correlationId: (req as any).correlationId ?? null,
      ipAddress: ((req as any).ip || '').slice(0, 64) || null,
      details: { code: err?.code ?? 'MFA_REQUIRED' },
    });
    res.status(err?.statusCode ?? 403).json({
      success: false,
      error: { code: err?.code ?? 'MFA_REQUIRED', message: String(err?.message ?? 'MFA verification required.'), correlationId: (req as any).correlationId },
    });
  }
}

/** Record the operator action. Auditing never blocks the operation itself. */
function audit(req: PlatformAdminRequest, permission: string, action: string, target: string, details?: Record<string, unknown>): void {
  PlatformAdminService.recordAccess({
    actorUserId: req.user?.userId ?? null,
    actorPermission: permission,
    action,
    target,
    outcome: 'allowed',
    correlationId: req.correlationId ?? null,
    ipAddress: (req.ip || '').slice(0, 64) || null,
    details,
  });
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** GET /api/platform/governance/sources */
router.get(
  '/sources',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (req: Request, res: Response) => {
    const parsed = ListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid query');
      return;
    }
    try {
      const { status, provisionStatus, jurisdiction, q, limit } = parsed.data;
      const query = (q ?? '').toLowerCase();
      const max = limit ?? 100;

      const sources = regulatoryLibraryService
        .listSources()
        .filter((source) => (status ? source.verificationStatus === status : true))
        .filter((source) => (jurisdiction ? source.jurisdiction === jurisdiction.toUpperCase() : true))
        .filter((source) =>
          query
            ? `${source.title} ${source.issuingAuthority} ${source.documentIdentifier ?? ''}`
                .toLowerCase()
                .includes(query)
            : true
        )
        .slice(0, max)
        .map((source) => {
          const provisions = regulatoryLibraryService.listProvisions(source.id);
          return {
            ...source,
            provisions: provisionStatus
              ? provisions.filter((provision) => provision.verificationStatus === provisionStatus)
              : provisions,
            provisionCounts: {
              total: provisions.length,
              verified: provisions.filter((p) => p.verificationStatus === 'verified').length,
              pending: provisions.filter((p) => p.verificationStatus === 'pending_verification').length,
            },
          };
        });

      noStore(res);
      res.json({
        success: true,
        sources,
        counts: {
          total: sources.length,
          verified: sources.filter((s) => s.verificationStatus === 'verified').length,
          needsReview: sources.filter((s) =>
            ['pending_verification', 'pending_retrieval', 'draft'].includes(s.verificationStatus)
          ).length,
          unavailable: sources.filter((s) =>
            ['expired', 'superseded', 'withdrawn', 'rejected'].includes(s.verificationStatus)
          ).length,
        },
        disclaimer:
          'A verified source requires an operator-recorded official document and rationale. Reachability alone never verifies a source, and no AI can change a verification status.',
      });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

/** GET /api/platform/governance/checks — the deterministic check catalogue. */
router.get(
  '/checks',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (_req: Request, res: Response) => {
    noStore(res);
    res.json({
      success: true,
      checks: regulatoryLibraryService.listChecks().map((check) => ({
        ...check,
        coverage: regulatoryLibraryService.coverageForCheck(check.key),
        citableProvisionCount: regulatoryLibraryService.citableProvisionsForCheck(check.key).provisions.length,
      })),
    });
  }
);

/** GET /api/platform/governance/sources/:id */
router.get(
  '/sources/:id',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (req: Request, res: Response) => {
    try {
      const source = regulatoryLibraryService.getSource(req.params.id as string);
      if (!source) {
        res.status(404).json({
          success: false,
          error: { code: 'SOURCE_NOT_FOUND', message: 'Regulatory source not found.', correlationId: req.correlationId },
        });
        return;
      }
      noStore(res);
      res.json({
        success: true,
        source,
        provisions: regulatoryLibraryService.listProvisions(source.id),
        events: regulatoryLibraryService.listEvents('source', source.id, 50),
        snapshots: regulatoryLibraryService.listSnapshots('source', source.id, 20),
        impact: regulatoryLibraryService.citationImpact(source.id),
      });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

/** GET /api/platform/governance/sources/:id/impact — reports that cited it. */
router.get(
  '/sources/:id/impact',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (req: Request, res: Response) => {
    try {
      noStore(res);
      res.json({ success: true, impact: regulatoryLibraryService.citationImpact(req.params.id as string) });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

/** GET /api/platform/governance/provisions/:id */
router.get(
  '/provisions/:id',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (req: Request, res: Response) => {
    try {
      const provision = regulatoryLibraryService.getProvision(req.params.id as string);
      if (!provision) {
        res.status(404).json({
          success: false,
          error: {
            code: 'PROVISION_NOT_FOUND',
            message: 'Regulatory provision not found.',
            correlationId: req.correlationId,
          },
        });
        return;
      }
      noStore(res);
      res.json({
        success: true,
        provision,
        events: regulatoryLibraryService.listEvents('provision', provision.id, 50),
        snapshots: regulatoryLibraryService.listSnapshots('provision', provision.id, 20),
        impact: regulatoryLibraryService.citationImpact(provision.sourceId, provision.id),
      });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

/** GET /api/platform/governance/events — recent evidence lifecycle activity. */
router.get(
  '/events',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.read'),
  (req: Request, res: Response) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
      noStore(res);
      res.json({ success: true, events: regulatoryLibraryService.listRecentEvents(limit) });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

// ---------------------------------------------------------------------------
// Manage (drafts, metadata, provisions)
// ---------------------------------------------------------------------------

/** POST /api/platform/governance/sources */
router.post(
  '/sources',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.manage'),
  (req: Request, res: Response) => {
    const parsed = CreateSourceSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid source');
      return;
    }
    try {
      const source = regulatoryLibraryService.createSource({
        ...parsed.data,
        kind: parsed.data.kind as SourceKind,
        userId: req.user!.userId,
        userPermission: 'governance.sources.manage',
      });
      audit(req, 'governance.sources.manage', 'governance.source.create', source.id, {
        title: source.title,
        issuingAuthority: source.issuingAuthority,
      });
      res.status(201).json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** PATCH /api/platform/governance/sources/:id */
router.patch(
  '/sources/:id',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.manage'),
  (req: Request, res: Response) => {
    const parsed = UpdateSourceSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid source update');
      return;
    }
    try {
      const source = regulatoryLibraryService.updateSource(req.params.id as string, {
        ...parsed.data,
        userId: req.user!.userId,
        userPermission: 'governance.sources.manage',
      });
      audit(req, 'governance.sources.manage', 'governance.source.update', source.id, {
        status: source.verificationStatus,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/submit */
router.post(
  '/sources/:id/submit',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.manage'),
  (req: Request, res: Response) => {
    try {
      const source = regulatoryLibraryService.submitForVerification(req.params.id as string, {
        userId: req.user!.userId,
        userPermission: 'governance.sources.manage',
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
      });
      audit(req, 'governance.sources.manage', 'governance.source.submit', source.id);
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/provisions */
router.post(
  '/sources/:id/provisions',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.manage'),
  (req: Request, res: Response) => {
    const parsed = RegisterProvisionSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid provision');
      return;
    }
    try {
      const provision = regulatoryLibraryService.registerProvision({
        sourceId: req.params.id as string,
        ...parsed.data,
        userId: req.user!.userId,
        userPermission: 'governance.sources.manage',
      });
      audit(req, 'governance.sources.manage', 'governance.provision.register', provision.id, {
        sourceId: provision.sourceId,
        sectionRef: provision.sectionRef,
      });
      res.status(201).json({
        success: true,
        provision,
        note: 'Registered provisions are unverified until an operator verifies them individually.',
      });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

// ---------------------------------------------------------------------------
// Verify (separate permission)
// ---------------------------------------------------------------------------

/** POST /api/platform/governance/sources/:id/verify */
router.post(
  '/sources/:id/verify',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = VerifySourceSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid verification');
      return;
    }
    try {
      const source = regulatoryLibraryService.verifySource(req.params.id as string, {
        ...parsed.data,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.source.verify', source.id, {
        officialSourceUrl: source.officialSourceUrl,
        documentIdentifier: source.documentIdentifier,
        versionLabel: source.versionLabel,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/reject */
router.post(
  '/sources/:id/reject',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = ReasonSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    try {
      const source = regulatoryLibraryService.rejectSource(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.source.reject', source.id, {
        reason: parsed.data.reason,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/expire */
router.post(
  '/sources/:id/expire',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = OptionalReasonSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'Invalid request');
      return;
    }
    try {
      const source = regulatoryLibraryService.expireSource(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.source.expire', source.id, {
        reason: parsed.data.reason ?? null,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/supersede */
router.post(
  '/sources/:id/supersede',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = ReasonSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    try {
      const source = regulatoryLibraryService.supersedeSource(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.source.supersede', source.id, {
        reason: parsed.data.reason,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/sources/:id/withdraw */
router.post(
  '/sources/:id/withdraw',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = ReasonSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    try {
      const source = regulatoryLibraryService.withdrawSource(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.source.withdraw', source.id, {
        reason: parsed.data.reason,
      });
      res.json({ success: true, source });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/provisions/:id/verify */
router.post(
  '/provisions/:id/verify',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = VerifyProvisionSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A verification rationale is required');
      return;
    }
    try {
      const provision = regulatoryLibraryService.verifyProvision(req.params.id as string, {
        rationale: parsed.data.verificationRationale,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.provision.verify', provision.id, {
        sourceId: provision.sourceId,
        sectionRef: provision.sectionRef,
      });
      res.json({ success: true, provision });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/provisions/:id/reject */
router.post(
  '/provisions/:id/reject',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = ReasonSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    try {
      const provision = regulatoryLibraryService.rejectProvision(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.provision.reject', provision.id, {
        reason: parsed.data.reason,
      });
      res.json({ success: true, provision });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/provisions/:id/expire */
router.post(
  '/provisions/:id/expire',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    try {
      const provision = regulatoryLibraryService.expireProvision(req.params.id as string, {
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.provision.expire', provision.id, {
        reason: req.body?.reason ?? null,
      });
      res.json({ success: true, provision });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

/** POST /api/platform/governance/provisions/:id/withdraw */
router.post(
  '/provisions/:id/withdraw',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('governance.sources.verify'),
  requireMfaStepUp as any,
  (req: Request, res: Response) => {
    const parsed = ReasonSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, req, parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    try {
      const provision = regulatoryLibraryService.withdrawProvision(req.params.id as string, {
        reason: parsed.data.reason,
        userId: req.user!.userId,
        userPermission: 'governance.sources.verify',
      });
      audit(req, 'governance.sources.verify', 'governance.provision.withdraw', provision.id, {
        reason: parsed.data.reason,
      });
      res.json({ success: true, provision });
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

export default router;
