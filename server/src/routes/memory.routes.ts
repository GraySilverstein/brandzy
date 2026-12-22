import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { merchantMemoryService, type MemoryKind } from '../memory/merchant-memory.service.js';

const router = Router();

/**
 * Merchant memory.
 *
 * The merchant owns this data: they can record facts and preferences, correct
 * them, promote a hypothesis they accept, and delete anything. Conversation
 * fragments are never written here by any route.
 */

const KIND = z.enum(['verified_fact', 'merchant_preference', 'historical_observation', 'ai_hypothesis', 'conversation_context']);

const WriteSchema = z.object({
  kind: KIND,
  key: z.string().min(2).max(120),
  statement: z.string().min(3).max(2000),
  source: z.string().min(2).max(60).default('merchant_input'),
  evidenceRefIds: z.array(z.string().max(120)).max(20).optional(),
  expiresInHours: z.number().int().min(1).max(8760).optional(),
});

router.get('/', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  const kinds = typeof req.query.kind === 'string' ? (req.query.kind.split(',') as MemoryKind[]) : undefined;
  const records = merchantMemoryService.list(req.organizationId!, {
    kinds,
    includeSuperseded: req.query.includeSuperseded === 'true',
  });
  res.json({
    organizationId: req.organizationId,
    digest: merchantMemoryService.digest(req.organizationId!),
    records,
  });
});

router.post(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  validateBody(WriteSchema),
  (req: Request, res: Response) => {
    try {
      const record = merchantMemoryService.remember({
        organizationId: req.organizationId!,
        kind: req.body.kind,
        key: req.body.key,
        statement: req.body.statement,
        source: req.body.source,
        evidenceRefIds: req.body.evidenceRefIds,
        expiresInHours: req.body.expiresInHours,
        createdBy: (req as any).user?.userId,
      });
      res.status(201).json(record);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

router.get('/:id/history', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  const record = merchantMemoryService.get(req.organizationId!, String(req.params.id));
  if (!record) {
    res.status(404).json({ error: 'Memory record not found for this business.' });
    return;
  }
  res.json({ memory: record, history: merchantMemoryService.history(req.organizationId!, String(req.params.id)) });
});

router.patch(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(z.object({ correctedStatement: z.string().min(3).max(2000), reason: z.string().max(300).optional() })),
  (req: Request, res: Response) => {
    try {
      const record = merchantMemoryService.correct({
        organizationId: req.organizationId!,
        memoryId: String(req.params.id),
        correctedStatement: req.body.correctedStatement,
        actorUserId: (req as any).user?.userId,
        reason: req.body.reason,
      });
      res.json(record);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

router.post(
  '/:id/promote',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(
    z.object({
      reason: z.string().min(3).max(300),
      evidenceRefIds: z.array(z.string().max(120)).max(20).optional(),
    })
  ),
  (req: Request, res: Response) => {
    try {
      const record = merchantMemoryService.promote({
        organizationId: req.organizationId!,
        memoryId: String(req.params.id),
        actorUserId: (req as any).user?.userId,
        reason: req.body.reason,
        evidenceRefIds: req.body.evidenceRefIds,
      });
      res.json(record);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

router.delete(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  (req: Request, res: Response) => {
    try {
      const record = merchantMemoryService.forget({
        organizationId: req.organizationId!,
        memoryId: String(req.params.id),
        actorUserId: (req as any).user?.userId,
        reason: typeof req.query.reason === 'string' ? req.query.reason : undefined,
      });
      res.json({ deleted: true, record });
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
