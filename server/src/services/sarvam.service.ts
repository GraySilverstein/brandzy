import { config } from '../config.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { entitlementService } from './entitlements.service.js';
import { isSupportedLanguage } from './voice.service.js';

/**
 * Sarvam speech-to-text service (Stage 9).
 *
 * Owns the whole transcribe pipeline so both routers agree:
 * - `POST /api/conversations/voice/transcribe` (legacy surface)
 * - `POST /api/voice/transcribe` (canonical surface)
 *
 * Guarantees:
 * - The Sarvam key never leaves the server: callers send audio to Brandzy,
 *   this service makes the authenticated provider call.
 * - Audio is handled in memory only (multer memory storage upstream); no
 *   buffer is ever written to disk, and rejected uploads never reach the
 *   provider or its bill.
 * - Validation order is contract: empty (400) -> language hint (400) ->
 *   key configured (501) -> container (415) -> duration (413) -> consent
 *   (403) -> provider. Tests pin this order (e.g. the 501 must precede the
 *   415 so an unconfigured deployment never mislabels valid audio).
 *
 * `verified` is always true on success: the deterministic mock has no
 * speech model, so without a key this is an honest 501 — never sample text
 * presented as transcription.
 */

export type AudioContainer = 'wav' | 'webm' | 'ogg' | 'mp3' | 'm4a' | 'flac';

/** Voice upload bounds: multer already caps at 15MB; structural + duration
 *  caps below stop malformed/giant buffers before any provider call or bill. */
export const VOICE_UPLOAD_MIN_BYTES = 256;
export const VOICE_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const VOICE_UPLOAD_MAX_DURATION_SECONDS = 600;

/**
 * Structural audio validation (beyond magic bytes). The multipart MIME type
 * is client-controlled, so the bytes decide — and a matching signature alone
 * is not enough: each container needs its mandatory structural marker too
 * (WAV fmt chunk, Ogg version/headers, EBML DocType, ftyp brand, FLAC
 * STREAMINFO, MP3 frame header). Returns the detected container or a
 * machine-readable refusal reason for tests and the 415 path.
 */
export function validateAudioUpload(buf: Buffer): { ok: boolean; container?: AudioContainer; reason?: string } {
  if (!buf || buf.length < VOICE_UPLOAD_MIN_BYTES) return { ok: false, reason: 'too_small' };
  if (buf.length > VOICE_UPLOAD_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const ascii = (off: number, len: number): string => buf.subarray(off, off + len).toString('ascii');
  // WAV: RIFF....WAVE + fmt chunk within the first 64 bytes.
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    if (buf.length < 16 || ascii(8, 4) !== 'WAVE') return { ok: false, reason: 'wav_missing_wave' };
    const head = buf.subarray(0, Math.min(buf.length, 64)).toString('binary');
    if (!head.includes('fmt ')) return { ok: false, reason: 'wav_missing_fmt' };
    return { ok: true, container: 'wav' };
  }
  // WebM/Matroska: EBML header + DocType webm|matroska nearby.
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const head = buf.subarray(0, Math.min(buf.length, 128)).toString('binary');
    if (!head.includes('webm') && !head.includes('matroska')) return { ok: false, reason: 'ebml_missing_doctype' };
    return { ok: true, container: 'webm' };
  }
  // Ogg: OggS + version 0 + Vorbis/Opus/Theora/FLAC header within 128B.
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    if (buf.length < 8 || buf[4] !== 0x00) return { ok: false, reason: 'ogg_bad_version' };
    const head = buf.subarray(0, Math.min(buf.length, 128)).toString('binary');
    if (!/vorbis|OpusHead|theora|fLaC/.test(head)) return { ok: false, reason: 'ogg_missing_codec' };
    return { ok: true, container: 'ogg' };
  }
  // MP3: optional ID3v2 header then at least one valid frame header
  // (sync + MPEG version/layer + bitrate index nonzero + sample-rate valid).
  const mp3Offset = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33
    ? 10 + ((buf[6] & 0x7f) << 21) + ((buf[7] & 0x7f) << 14) + ((buf[8] & 0x7f) << 7) + (buf[9] & 0x7f)
    : 0;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    if (buf.length < 10 || buf[3] === 0xff || buf[4] === 0xff) return { ok: false, reason: 'mp3_bad_id3' };
    if (mp3Offset <= 0 || mp3Offset + 2 > buf.length) return { ok: false, reason: 'mp3_no_frame' };
  }
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33 ? true : buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    const o = mp3Offset;
    const b1 = buf[o]; const b2 = buf[o + 1];
    if (b1 === 0xff && (b2 & 0xe0) === 0xe0) {
      const version = (b2 >> 3) & 0x03; const layer = (b2 >> 1) & 0x03;
      const bitrate = (buf[o + 2] >> 4) & 0x0f; const sampleRate = (buf[o + 2] >> 2) & 0x03;
      if (version !== 0x01 && layer !== 0x00 && bitrate !== 0x00 && bitrate !== 0x0f && sampleRate !== 0x03) {
        return { ok: true, container: 'mp3' };
      }
    }
    return { ok: false, reason: 'mp3_bad_frame' };
  }
  // MP4/M4A: ftyp at offset 4 + recognised brand, size sane.
  if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = ascii(8, 4);
    if (!/^(M4A |M4B |mp41|mp42|isom|3gp5|qt  )/ .test(brand)) return { ok: false, reason: 'mp4_bad_brand' };
    const size = buf.readUInt32BE(0);
    if (size < 8 || size > buf.length + 1024 * 1024) return { ok: false, reason: 'mp4_bad_size' };
    return { ok: true, container: 'm4a' };
  }
  // FLAC: fLaC + STREAMINFO marker (0x10) + min header length.
  if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) {
    if (buf.length < 38 || (buf[4] & 0x7f) !== 0x10) return { ok: false, reason: 'flac_bad_streaminfo' };
    return { ok: true, container: 'flac' };
  }
  return { ok: false, reason: 'unknown_container' };
}

/** Backwards-compatible magic check used by older tests: structural verdict. */
function looksLikeAudio(buf: Buffer): boolean {
  return validateAudioUpload(buf).ok;
}

/** Conservative duration ceiling by container so a 15MB buffer cannot claim
 *  hours of audio and bypass downstream budgets. Over-estimates refuse only
 *  absurd inputs; real voice notes are far below every bound. */
export function estimateAudioDurationSeconds(buf: Buffer, container?: AudioContainer): number | null {
  const bytesPerSec: Record<AudioContainer, number> = {
    wav: 16000 * 2, webm: 4000, ogg: 6000, mp3: 16000, m4a: 12000, flac: 20000,
  };
  if (!container) return null;
  const rate = bytesPerSec[container] || 16000;
  return Math.ceil(buf.length / rate);
}

/** Typed pipeline failure: status + machine code for the route layer. */
export class SarvamServiceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'SarvamServiceError';
  }
}

export interface TranscribeInput {
  audioBuffer: Buffer;
  mimeType: string | undefined;
  organizationId: string;
  userId: string;
  correlationId?: string;
  /** Optional language hint; omitted = provider auto-detect (English, Indian
   *  languages, Telugu-English code-switching, Hinglish). */
  languageHint?: string;
}

export interface TranscribeResult {
  text: string;
  language: string | null;
  verified: true;
  durationSeconds: number | null;
}

/**
 * Transcribe a voice upload via Sarvam with all Brandzy guards applied.
 * Throws SarvamServiceError for every refusal (400/403/413/415/501/502/504);
 * on success returns the provider transcript. The caller drops the buffer.
 */
export async function transcribeVoice(input: TranscribeInput): Promise<TranscribeResult> {
  const { audioBuffer, organizationId, userId, correlationId } = input;
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new SarvamServiceError(400, 'EMPTY_AUDIO', 'No audio data was received. Record a message and try again.');
  }
  // Cheap input validation first: unknown language hints are rejected before
  // audio bytes are even inspected (and before any provider spend).
  const hint = typeof input.languageHint === 'string' && input.languageHint.trim() !== ''
    ? input.languageHint.trim()
    : undefined;
  if (hint !== undefined && !isSupportedLanguage(hint)) {
    throw new SarvamServiceError(400, 'UNSUPPORTED_LANGUAGE', `Unsupported language hint '${hint}'. Omit it for automatic detection.`);
  }
  if (!config.SARVAM_API_KEY) {
    throw new SarvamServiceError(501, 'TRANSCRIBE_UNAVAILABLE', 'Speech transcription is not configured (SARVAM_API_KEY unset). Type your message instead, or use on-device dictation where the browser offers it.');
  }
  // The multipart MIME type is attacker-controlled, so verify container
  // structure before the buffer leaves for a remote provider. Rejected
  // uploads never reach the provider or its bill.
  const audioCheck = validateAudioUpload(audioBuffer);
  if (!audioCheck.ok) {
    throw new SarvamServiceError(415, 'UNSUPPORTED_AUDIO_TYPE', 'Voice input must be an audio file (WAV, WebM, Ogg, MP3, M4A or FLAC).');
  }
  const estSeconds = estimateAudioDurationSeconds(audioBuffer, audioCheck.container);
  if (estSeconds !== null && estSeconds > VOICE_UPLOAD_MAX_DURATION_SECONDS) {
    throw new SarvamServiceError(413, 'AUDIO_TOO_LONG', 'Voice input exceeds the maximum supported duration.');
  }
  // Raw audio leaves this server for a remote speech provider, so explicit
  // voice_processing consent is required first — same rule as the BI voice
  // path. No surprise recordings, ever. (The operational-access middleware
  // also enforces this; the check stays here so direct service callers
  // cannot bypass it.)
  const consent = entitlementService.getConsentState(organizationId, 'voice_processing');
  if (!consent.granted) {
    throw new SarvamServiceError(403, 'CONSENT_REQUIRED', 'Voice processing consent is required before audio can be transcribed. Grant it in Privacy settings, or type your message instead.');
  }
  const { SarvamAIAdapter } = await import('../adapters/ai/sarvam.adapter.js');
  try {
    const transcription = await AIOrchestratorService.meteredCall({
      organizationId,
      userId,
      kind: 'transcribeAudio',
      feature: 'voice_transcription',
      promptChars: audioBuffer.length,
      correlationId,
      adapter: new SarvamAIAdapter(),
      modelLabel: config.SARVAM_MODEL,
      runWith: (adapter) => adapter.transcribeAudio(audioBuffer, input.mimeType || 'audio/webm', { correlationId, languageHint: hint }),
    });
    return {
      text: transcription.text,
      language: transcription.language ?? null,
      verified: true,
      durationSeconds: transcription.durationSeconds ?? null,
    };
  } catch (err: any) {
    if (err instanceof SarvamServiceError) throw err;
    const status = err?.statusCode === 413 ? 413 : err?.statusCode === 429 ? 429 : err?.statusCode === 504 ? 504 : 502;
    throw new SarvamServiceError(status, 'TRANSCRIBE_FAILED', err?.message || 'Transcription failed');
  }
}

// Keep parity with the routes module: older tests import the magic check
// from conversation.routes.ts, which re-exports it from here.
export { looksLikeAudio };
