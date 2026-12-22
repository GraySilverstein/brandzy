import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser, optionalAuthenticate } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { discoveryCreateLimiter, discoveryLimiter } from '../middleware/limits.js';
import { sha256Hex } from '../middleware/rate-limit.js';
import {
  DiscoveryError,
  DiscoveryService,
  discoveryTokenHash,
  type DiscoveryScope,
} from '../discovery/assessment.service.js';
import { getDb } from '../db/connection.js';
import { AuditService } from '../services/audit.service.js';
import { recordSecuritySignal } from '../services/security-alert.service.js';
import { GOAL_LABELS } from '../discovery/types.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Business Discovery API.
 *
 * Two kinds of caller share these endpoints:
 *
 *  - Anonymous visitors, who must present the opaque token returned once at
 *    creation. They can read their own assessment and nothing else.
 *  - Authenticated organization members. Their organization comes from
 *    `X-Organization-Id` and is verified against an active membership row before
 *    any query runs, never from a request body or a client-supplied owner.
 *
 * Mounted at /api/discovery, which no tenant route uses. Every read is scoped,
 * every generation is versioned, and no handler trusts an identifier alone.
 */

const router = Router();

const ClaimSchema = z
  .object({
    assessmentId: z.string().trim().min(1).max(80),
    token: z.string().trim().min(10).max(200),
  })
  .strict();

function fail(res: Response, req: AuthenticatedRequest, err: unknown): void {
  if (err instanceof DiscoveryError) {
    res.status(err.statusCode).json({
      success: false,
      error: { code: err.code, message: err.message, correlationId: req.correlationId },
    });
    return;
  }
  // Never echo an internal error message: it can contain SQL or file paths.
  console.error('[DISCOVERY_ERROR]', {
    correlationId: req.correlationId,
    error: err instanceof Error ? err.message : String(err),
  });
  res.status(500).json({
    success: false,
    error: {
      code: 'DISCOVERY_FAILED',
      message: 'The assessment could not be completed. Please try again.',
      correlationId: req.correlationId,
    },
  });
}

function ipHash(req: AuthenticatedRequest): string {
  const raw = (req.ip || (req.socket as any)?.remoteAddress || 'unknown').toString().slice(0, 64);
  return sha256Hex(`discovery:${raw}`);
}

function presentedToken(req: AuthenticatedRequest): string | null {
  const header = req.header('x-discovery-token');
  if (!header || header.length > 200) return null;
  return header;
}

/** Verified membership, or null. Never trusts the header without a membership row. */
function membershipFor(req: AuthenticatedRequest, orgId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT role FROM memberships
       WHERE organization_id = ? AND user_id = ? AND status = 'active'`
    )
    .get(orgId, req.user!.userId);
  return Boolean(row);
}

function scopeFor(req: AuthenticatedRequest): DiscoveryScope {
  const token = presentedToken(req);
  return {
    userId: req.user?.userId ?? null,
    organizationId: req.tenant?.organizationId ?? null,
    tokenHash: token ? discoveryTokenHash(token) : null,
    ipHash: ipHash(req),
    correlationId: req.correlationId,
  };
}

/**
 * POST /api/discovery/assessments
 * Public: an anonymous visitor may create an assessment. Authenticated users
 * must supply a verified organization header so the report is saved to a tenant.
 */
router.post(
  '/assessments',
  discoveryCreateLimiter,
  optionalAuthenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      let organizationId: string | null = null;
      if (req.user) {
        const orgId = (req.header('x-organization-id') || '').trim();
        if (!orgId) {
          res.status(400).json({
            success: false,
            error: {
              code: 'TENANT_REQUIRED',
              message: 'Signed-in assessments must specify X-Organization-Id so they are saved to an organization.',
              correlationId: req.correlationId,
            },
          });
          return;
        }
        if (!membershipFor(req, orgId)) {
          recordSecuritySignal({
            kind: 'cross_tenant_attempt',
            route: '/api/discovery/assessments',
            reason: 'discovery_create_membership_denied',
          });
          res.status(403).json({
            success: false,
            error: {
              code: 'FORBIDDEN_TENANT_ACCESS',
              message: 'User does not belong to this organization or membership is inactive',
              correlationId: req.correlationId,
            },
          });
          return;
        }
        organizationId = orgId;
      }

      const result = await DiscoveryService.create(
        {
          userId: req.user?.userId ?? null,
          organizationId,
          tokenHash: null,
          ipHash: ipHash(req),
          correlationId: req.correlationId,
        },
        req.body
      );

      if (organizationId && req.user) {
        AuditService.log({
          organizationId,
          userId: req.user.userId,
          action: 'discovery.assessment.created',
          entityType: 'discovery_assessment',
          entityId: result.assessmentId,
          correlationId: req.correlationId,
          details: { type: result.view.type, reportVersion: 1 },
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      // A replayed identical submission reuses the stored assessment, so it is
      // a 200 with the same id rather than a second 201 and a second report.
      res.status(result.duplicate ? 200 : 201).json({
        success: true,
        assessmentId: result.assessmentId,
        // Returned exactly once for anonymous callers; only its hash is stored.
        anonymousToken: result.anonymousToken ?? null,
        duplicate: Boolean(result.duplicate),
        assessment: result.view,
      });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/assessments — organization history. */
router.get(
  '/assessments',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const limit = Number(req.query.limit) || 25;
      const assessments = DiscoveryService.list(req.tenant!.organizationId, limit);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, assessments });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/assessments/:id — tenant member or token holder only. */
router.get(
  '/assessments/:id',
  discoveryLimiter,
  optionalAuthenticate,
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const orgId = (req.header('x-organization-id') || '').trim();
      let organizationId: string | null = null;
      if (req.user && orgId && membershipFor(req, orgId)) {
        organizationId = orgId;
      } else if (req.user && orgId) {
        recordSecuritySignal({
          kind: 'cross_tenant_attempt',
          route: '/api/discovery/assessments/:id',
          reason: 'discovery_read_membership_denied',
        });
      }

      const view = DiscoveryService.get(
        {
          userId: req.user?.userId ?? null,
          organizationId,
          tokenHash: presentedToken(req) ? discoveryTokenHash(presentedToken(req)!) : null,
          ipHash: ipHash(req),
          correlationId: req.correlationId,
        },
        String(req.params.id)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, assessment: view });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/assessments/:id/versions — full version history. */
router.get(
  '/assessments/:id/versions',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const versions = DiscoveryService.versions(req.tenant!.organizationId, String(req.params.id));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, versions });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** POST /api/discovery/assessments/:id/versions — regenerate, never overwrite. */
router.post(
  '/assessments/:id/versions',
  discoveryCreateLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer', 'member']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const view = await DiscoveryService.regenerate(scopeFor(req), String(req.params.id));
      AuditService.log({
        organizationId: req.tenant!.organizationId,
        userId: req.user!.userId,
        action: 'discovery.assessment.regenerated',
        entityType: 'discovery_assessment',
        entityId: view.id,
        correlationId: req.correlationId,
        details: { reportCount: view.reportCount, reportVersion: view.latestReport?.version ?? null },
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ success: true, assessment: view });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/**
 * POST /api/discovery/assessments/claim
 * Verified ownership transfer: the token must match, the row must be unowned
 * and unexpired, and the destination organization must be one the caller
 * actually belongs to.
 */
router.post(
  '/assessments/claim',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const parsed = ClaimSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_CLAIM',
            message: 'Both assessmentId and token are required.',
            correlationId: req.correlationId,
          },
        });
        return;
      }
      const view = DiscoveryService.claim(
        parsed.data.assessmentId,
        parsed.data.token,
        req.user!.userId,
        req.tenant!.organizationId
      );
      AuditService.log({
        organizationId: req.tenant!.organizationId,
        userId: req.user!.userId,
        action: 'discovery.assessment.claimed',
        entityType: 'discovery_assessment',
        entityId: view.id,
        correlationId: req.correlationId,
        details: { reportCount: view.reportCount },
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, assessment: view });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** DELETE /api/discovery/assessments/:id — soft delete, owner/admin only. */
router.delete(
  '/assessments/:id',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      DiscoveryService.delete(req.tenant!.organizationId, String(req.params.id));
      AuditService.log({
        organizationId: req.tenant!.organizationId,
        userId: req.user!.userId,
        action: 'discovery.assessment.deleted',
        entityType: 'discovery_assessment',
        entityId: String(req.params.id),
        correlationId: req.correlationId,
      });
      res.json({ success: true });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/objectives */
router.get(
  '/objectives',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, objectives: DiscoveryService.objectives(req.tenant!.organizationId) });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** POST /api/discovery/objectives — turn a recommendation into a tracked goal. */
router.post(
  '/objectives',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer', 'member']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const objective = DiscoveryService.createObjective(
        req.tenant!.organizationId,
        req.user!.userId,
        req.body
      );
      AuditService.log({
        organizationId: req.tenant!.organizationId,
        userId: req.user!.userId,
        action: 'discovery.objective.created',
        entityType: 'discovery_objective',
        entityId: objective.id,
        correlationId: req.correlationId,
        details: { assessmentId: objective.assessmentId },
      });
      res.status(201).json({ success: true, objective });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** PATCH /api/discovery/objectives/:id */
router.patch(
  '/objectives/:id',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer', 'member']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const objective = DiscoveryService.updateObjective(
        req.tenant!.organizationId,
        String(req.params.id),
        req.body
      );
      res.json({ success: true, objective });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/objectives/:id/progress — recorded readings, newest first. */
router.get(
  '/objectives/:id/progress',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        success: true,
        progress: DiscoveryService.objectiveProgress(req.tenant!.organizationId, String(req.params.id)),
      });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** POST /api/discovery/objectives/:id/progress — append a measured reading. */
router.post(
  '/objectives/:id/progress',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer', 'member']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = DiscoveryService.addObjectiveProgress(
        req.tenant!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body
      );
      AuditService.log({
        organizationId: req.tenant!.organizationId,
        userId: req.user!.userId,
        action: 'discovery.objective.progress_recorded',
        entityType: 'discovery_objective',
        entityId: result.objective.id,
        correlationId: req.correlationId,
        details: { progress: result.entry.progress },
      });
      res.status(201).json({ success: true, objective: result.objective, entry: result.entry });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/**
 * GET /api/discovery/assessments/:id/compare?against=<assessmentId>
 * Without `against`, the latest two versions of the same assessment are used.
 * Both sides are scoped to the caller's organization inside the service.
 */
router.get(
  '/assessments/:id/compare',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const against = typeof req.query.against === 'string' ? req.query.against.trim() : '';
      const comparison = DiscoveryService.compare(
        req.tenant!.organizationId,
        String(req.params.id),
        against || undefined
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, comparison });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/insights — report history and objective progress. */
router.get(
  '/insights',
  discoveryLimiter,
  authenticateUser,
  enforceTenantBoundary(),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, insights: DiscoveryService.insights(req.tenant!.organizationId) });
    } catch (err) {
      fail(res, req, err);
    }
  }
);

/** GET /api/discovery/catalog — goal labels for the assessment forms. */
router.get('/catalog', (_req, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    success: true,
    goals: GOAL_LABELS,
  });
});

export default router;
