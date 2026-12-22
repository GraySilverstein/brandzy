import { Router, type Response } from 'express';
import { voiceUpload } from '../middleware/upload.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { transcribeVoice, SarvamServiceError } from '../services/sarvam.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

/**
 * POST /api/voice/transcribe — canonical speech-to-text surface (Stage 9).
 *
 * The browser sends the recorded audio (webm/wav/…) to Brandzy; the Sarvam
 * key never leaves this server. multipart `audio` = the recording, optional
 * `languageHint` = language to transcribe as (omitted = auto-detect, which
 * covers Hindi / Telugu / English code-switching). Multer uses memory
 * storage: the buffer is processed and dropped, never written to disk.
 *
 * Guard chain (tenant isolation): authenticateUser → tenant boundary →
 * operational access for `voice_transcription` (includes the
 * voice_processing consent check) → upload bounds. The full pipeline —
 * structural container validation, duration ceiling, metered Sarvam call —
 * lives in sarvam.service.ts, shared with the legacy
 * `/api/conversations/voice/transcribe` route so both surfaces agree.
 */
router.post(
  '/transcribe',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('voice_transcription'),
  voiceUpload.single('audio'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const file = (req as any).file as { buffer: Buffer; mimetype: string; size: number } | undefined;
      const result = await transcribeVoice({
        audioBuffer: file?.buffer ?? Buffer.alloc(0),
        mimeType: file?.mimetype,
        organizationId: req.organizationId!,
        userId: req.user!.id,
        correlationId: req.correlationId,
        languageHint: typeof req.body?.languageHint === 'string' ? req.body.languageHint : undefined,
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err instanceof SarvamServiceError) {
        res.status(err.status).json({ success: false, error: { code: err.code, message: err.message, correlationId: req.correlationId } });
        return;
      }
      const status = err?.statusCode === 413 ? 413 : err?.statusCode === 429 ? 429 : 502;
      res.status(status).json({
        success: false,
        error: { code: 'TRANSCRIBE_FAILED', message: err?.message || 'Transcription failed', correlationId: req.correlationId },
      });
    }
  }
);

export default router;
