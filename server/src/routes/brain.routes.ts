import { Router, Request, Response } from 'express';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { BrainService } from '../brain/conversation.service.js';
import { listLanguages, getLanguagePreferences, saveLanguagePreferences } from '../brain/languages.js';
import {
  BrainChatRequestSchema,
  BrainFactInputSchema,
  LanguagePreferencesSchema,
} from '../brain/types.js';

/**
 * Business Brain API.
 *
 * Every route derives the tenant from the verified session — never from the
 * request body — and returns only that tenant's evidence. The Brain is a reader
 * of Discovery, governance, objectives and entitlements; it has no privileged
 * path into any of them and cannot write a score, a citation or an entitlement.
 */
const router = Router();

function fail(res: Response, req: Request, err: any, fallback = 500): void {
  res
    .status(err?.statusCode || fallback)
    .json({ error: err?.message || 'Business Brain request failed', correlationId: req.correlationId });
}

// GET /api/brain/languages — public catalogue for the language window.
// Contains no tenant data, which is what lets it render before sign-in.
router.get('/languages', (_req: Request, res: Response) => {
  res.json({ languages: listLanguages() });
});

// GET /api/brain/languages/preferences — the signed-in user's selection.
router.get('/languages/preferences', authenticateUser, (req: Request, res: Response) => {
  try {
    res.json(getLanguagePreferences(req.user!.id));
  } catch (err: any) {
    fail(res, req, err);
  }
});

// PUT /api/brain/languages/preferences — platform-wide, not Brain-only.
router.put(
  '/languages/preferences',
  authenticateUser,
  validateBody(LanguagePreferencesSchema),
  (req: Request, res: Response) => {
    try {
      res.json(saveLanguagePreferences(req.user!.id, req.body));
    } catch (err: any) {
      fail(res, req, err, 400);
    }
  }
);

// GET /api/brain/context — the evidence-classified business picture.
router.get('/context', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json(BrainService.context({ userId: req.user!.id, organizationId: req.organizationId! }));
  } catch (err: any) {
    fail(res, req, err);
  }
});

// POST /api/brain/chat — one conversational turn.
router.post(
  '/chat',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(BrainChatRequestSchema),
  async (req: Request, res: Response) => {
    try {
      const answer = await BrainService.chat(
        { userId: req.user!.id, organizationId: req.organizationId! },
        req.body
      );
      res.json(answer);
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

// GET /api/brain/turns — what was asked and answered, newest first.
router.get('/turns', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 100);
    res.json({
      turns: BrainService.turnHistory(
        { userId: req.user!.id, organizationId: req.organizationId! },
        limit
      ),
    });
  } catch (err: any) {
    fail(res, req, err);
  }
});

// POST /api/brain/facts — record a fact the owner explicitly states or confirms.
// The evidence class is required, so an AI hypothesis cannot be stored as
// verified by omission.
router.post(
  '/facts',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(BrainFactInputSchema),
  (req: Request, res: Response) => {
    try {
      BrainService.recordFact(
        { userId: req.user!.id, organizationId: req.organizationId! },
        req.body
      );
      res.status(201).json({
        recorded: true,
        evidenceClass: req.body.evidenceClass,
        note:
          req.body.evidenceClass === 'verified_external'
            ? 'Stored as verified external evidence. Only the regulatory library may create verified sources; this records your confirmation of an already-verified source.'
            : 'Stored with the evidence class you supplied. Brandzy will not upgrade it to a verified fact.',
      });
    } catch (err: any) {
      fail(res, req, err);
    }
  }
);

// DELETE /api/brain/facts/:key — supersede a fact; history is preserved.
router.delete('/facts/:key', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const removed = BrainService.retractFact(
      { userId: req.user!.id, organizationId: req.organizationId! },
      String(req.params.key).slice(0, 80)
    );
    if (!removed) {
      res.status(404).json({ error: 'No live fact with that key.', correlationId: req.correlationId });
      return;
    }
    res.json({ retracted: true, note: 'The record is marked superseded, not deleted.' });
  } catch (err: any) {
    fail(res, req, err);
  }
});

// GET /api/brain/known-facts — keys the Brain will not ask about again.
router.get('/known-facts', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json({
      keys: Array.from(
        BrainService.knownFacts({ userId: req.user!.id, organizationId: req.organizationId! })
      ),
    });
  } catch (err: any) {
    fail(res, req, err);
  }
});

export default router;
