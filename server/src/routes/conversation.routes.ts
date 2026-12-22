import { Router, type Response } from 'express';
import { z } from 'zod';
import { chatService } from '../services/chat.service.js';
import { voiceService, isSupportedLanguage, SUPPORTED_LANGUAGES, SUPPORTED_TTS_VOICES } from '../services/voice.service.js';
import { AIOrchestratorService } from '../services/ai-orchestrator.service.js';
import { transcribeVoice, SarvamServiceError } from '../services/sarvam.service.js';
import { voiceUpload } from '../middleware/upload.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const ChatSchema = z.object({
  message: z.string().min(1).max(4000),
  conversationId: z.string().optional(),
  language: z.string().max(12).optional(),
  stream: z.boolean().optional(),
});

const CommPrefsSchema = z.object({
  inputLanguage: z.string().optional(),
  responseLanguage: z.string().optional(),
  uiLanguage: z.string().optional(),
  ttsEnabled: z.boolean().optional(),
  ttsVoice: z.string().optional(),
});

const TtsSchema = z.object({
  text: z.string().min(1).max(5000),
  voice: z.string().optional(),
  languageCode: z.string().optional(),
});

// Audio validation + transcription pipeline live in sarvam.service.ts
// (shared with POST /api/voice/transcribe). Re-exported here so existing
// imports of this routes module keep working.
export {
  validateAudioUpload,
  estimateAudioDurationSeconds,
  VOICE_UPLOAD_MIN_BYTES,
  VOICE_UPLOAD_MAX_BYTES,
  VOICE_UPLOAD_MAX_DURATION_SECONDS,
  looksLikeAudio,
} from '../services/sarvam.service.js';
export type { AudioContainer } from '../services/sarvam.service.js';

// GET /api/conversations — list own conversations
router.get(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    res.json({ success: true, conversations: chatService.listConversations(req.organizationId!, req.user!.id) });
  }
);

// GET /api/conversations/:id/messages
router.get(
  '/:id/messages',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    res.json({ success: true, messages: chatService.getMessages(req.organizationId!, String(req.params.id)) });
  }
);

// DELETE /api/conversations/:id — Brandzy-side deletion
router.delete(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    const deleted = chatService.deleteConversation(req.organizationId!, req.user!.id, String(req.params.id));
    if (!deleted) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found.', correlationId: req.correlationId } });
      return;
    }
    res.json({ success: true, deleted: true });
  }
);

// POST /api/conversations/chat — tool-aware turn (JSON or SSE stream)
router.post(
  '/chat',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('intelligence_run'),
  validateBody(ChatSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const language = req.body.language || voiceService.getPreferences(req.organizationId!).responseLanguage;
      if (!isSupportedLanguage(language)) {
        res.status(400).json({
          success: false,
          error: { code: 'UNSUPPORTED_LANGUAGE', message: `Language '${language}' is not supported.`, correlationId: req.correlationId },
        });
        return;
      }
      const result = await chatService.sendMessage(
        req.organizationId!,
        req.user!.id,
        { message: req.body.message, conversationId: req.body.conversationId, language, callerRole: req.tenant!.role },
        req.correlationId
      );
      if (req.body.stream) {
        // Server-sent events: deterministic chunking of the final reply.
        // Works identically for mock and live providers (no fake typing).
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const text = result.reply;
        const CHUNK = 60;
        for (let i = 0; i < text.length; i += CHUNK) {
          res.write(`data: ${JSON.stringify({ delta: text.slice(i, i + CHUNK) })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ done: true, conversationId: result.conversationId, toolCalls: result.toolCalls.map((t) => t.name), decisionTrace: result.decisionTrace })}\n\n`);
        res.end();
        return;
      }
      res.json({ success: true, ...result });
    } catch (err: any) {
      const status = /not found/i.test(err?.message || '') ? 404 : /empty/i.test(err?.message || '') ? 400 : 502;
      res.status(status).json({
        success: false,
        error: { code: 'CHAT_FAILED', message: err?.message || 'Chat turn failed', correlationId: req.correlationId },
      });
    }
  }
);

// GET /api/conversations/voice/languages
router.get('/voice/languages', authenticateUser, enforceTenantBoundary(), async (req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, languages: SUPPORTED_LANGUAGES, voices: SUPPORTED_TTS_VOICES });
});

// GET+PUT /api/conversations/voice/preferences
router.get('/voice/preferences', authenticateUser, enforceTenantBoundary(), async (req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, preferences: voiceService.getPreferences(req.organizationId!) });
});
router.put(
  '/voice/preferences',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(CommPrefsSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const prefs = voiceService.setPreferences(req.organizationId!, req.user!.id, req.body, req.correlationId);
      res.json({ success: true, preferences: prefs });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { code: 'INVALID_PREFERENCE', message: err?.message || 'Invalid preference', correlationId: req.correlationId } });
    }
  }
);

// POST /api/conversations/voice/synthesize — real TTS only; 501 otherwise
router.post(
  '/voice/synthesize',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('voice_synthesis'),
  validateBody(TtsSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await AIOrchestratorService.meteredCall({
        organizationId: req.organizationId!,
        kind: 'synthesizeSpeech',
        promptChars: req.body.text.length,
        correlationId: req.correlationId,
        runWith: (adapter) => {
          if (typeof adapter.synthesizeSpeech !== 'function') {
            throw new Error('Speech synthesis is unavailable: no verified TTS model is configured. Spoken responses stay disabled — no fake audio is generated.');
          }
          return adapter.synthesizeSpeech(req.body.text, { voice: req.body.voice, languageCode: req.body.languageCode });
        },
      });
      res.json({ success: true, audio: result });
    } catch (err: any) {
      const status = /unavailable/i.test(err?.message || '') ? 501 : 502;
      res.status(status).json({
        success: false,
        error: { code: 'TTS_FAILED', message: err?.message || 'Speech synthesis failed', correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/conversations/voice/transcribe — transcribe-only speech-to-text.
// No facts, conversations or messages are created: the transcript returns to
// the caller for review and the audio buffer is dropped. When `languageHint`
// is omitted the provider auto-detects the spoken language (English, Indian
// languages, Telugu-English code-switching, Hinglish). Requires Sarvam —
// the deterministic mock has no speech model and must never produce text
// presented as transcription, so without a key this is an honest 501.
router.post(
  '/voice/transcribe',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('voice_transcription'),
  voiceUpload.single('audio'),
  async (req: AuthenticatedRequest, res: Response) => {
    // All guards + the provider call live in sarvam.service.ts so
    // POST /api/voice/transcribe shares this exact pipeline.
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

// POST /api/conversations/voice/live-token — ephemeral Live session token
router.post(
  '/voice/live-token',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('voice_synthesis'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const token = await AIOrchestratorService.meteredCall({
        organizationId: req.organizationId!,
        kind: 'synthesizeSpeech',
        correlationId: req.correlationId,
        runWith: (adapter) => {
          if (typeof adapter.createLiveEphemeralToken !== 'function') {
            throw new Error('Realtime voice is unavailable: Live API is not configured. Use voice notes or text instead.');
          }
          return adapter.createLiveEphemeralToken();
        },
      });
      res.json({ success: true, live: token });
    } catch (err: any) {
      const status = /unavailable|not configured/i.test(err?.message || '') ? 501 : 502;
      res.status(status).json({
        success: false,
        error: { code: 'LIVE_UNAVAILABLE', message: err?.message || 'Live voice unavailable', correlationId: req.correlationId },
      });
    }
  }
);

export default router;
