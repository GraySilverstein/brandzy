/**
 * Sarvam AI Saaras Speech-to-Text integration (Option A, Workers-compatible).
 *
 * Preserves Brandzy's exact validation contract order:
 *   empty (400) -> key configured (501) -> container (415) -> duration (413) -> consent (403) -> provider
 *
 * Supports automatic language detection & Indian code-switching (`language_code: "unknown"` by default)
 * so users never have to manually pick a language before every voice interaction.
 */

export type AudioContainer = "wav" | "webm" | "ogg" | "mp3" | "m4a" | "flac";

export const VOICE_UPLOAD_MIN_BYTES = 256;
export const VOICE_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const VOICE_UPLOAD_MAX_DURATION_SECONDS = 600;
export const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";

function ascii(bytes: Uint8Array, offset: number, len: number): string {
  let out = "";
  for (let i = offset; i < Math.min(bytes.length, offset + len); i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** Structural audio container check beyond client-supplied MIME header. */
export function validateAudioBytes(bytes: Uint8Array): { ok: boolean; container?: AudioContainer; reason?: string } {
  if (!bytes || bytes.length < VOICE_UPLOAD_MIN_BYTES) return { ok: false, reason: "too_small" };
  if (bytes.length > VOICE_UPLOAD_MAX_BYTES) return { ok: false, reason: "too_large" };

  // WAV: RIFF....WAVE + fmt chunk
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    if (bytes.length < 16 || ascii(bytes, 8, 4) !== "WAVE") return { ok: false, reason: "wav_missing_wave" };
    if (!ascii(bytes, 0, Math.min(bytes.length, 64)).includes("fmt ")) return { ok: false, reason: "wav_missing_fmt" };
    return { ok: true, container: "wav" };
  }
  // WebM / Matroska: EBML + webm|matroska
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const head = ascii(bytes, 0, Math.min(bytes.length, 128));
    if (!head.includes("webm") && !head.includes("matroska")) return { ok: false, reason: "ebml_missing_doctype" };
    return { ok: true, container: "webm" };
  }
  // Ogg: OggS + version 0
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    if (bytes.length < 8 || bytes[4] !== 0x00) return { ok: false, reason: "ogg_bad_version" };
    return { ok: true, container: "ogg" };
  }
  // FLAC: fLaC
  if (ascii(bytes, 0, 4) === "fLaC") return { ok: true, container: "flac" };
  // M4A/MP4: ftyp at offset 4
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") return { ok: true, container: "m4a" };
  // MP3: ID3 tag or MPEG frame sync
  if (ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { ok: true, container: "mp3" };
  }

  return { ok: false, reason: "unrecognized_container" };
}

export interface TranscribeResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

export async function transcribeWithSarvam(params: {
  bytes: Uint8Array;
  fileName: string;
  consentGranted: boolean;
  durationSeconds?: number;
  languageHint?: string;
  apiKey: string | null;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<TranscribeResult> {
  if (!params.bytes || params.bytes.length === 0) {
    return { httpStatus: 400, body: { error: "Audio payload is empty." } };
  }
  // Key check precedes container check (matches original Brandzy contract).
  if (!params.apiKey) {
    return {
      httpStatus: 501,
      body: {
        error: "Voice transcription is not configured (SARVAM_API_KEY unset in Wix Secrets Manager). Brandzy will not fabricate transcripts.",
        code: "voice_provider_unconfigured",
      },
    };
  }
  const check = validateAudioBytes(params.bytes);
  if (!check.ok) {
    return { httpStatus: 415, body: { error: `Unsupported or invalid audio file (${check.reason}).`, code: check.reason } };
  }
  if (params.durationSeconds !== undefined && params.durationSeconds > VOICE_UPLOAD_MAX_DURATION_SECONDS) {
    return { httpStatus: 413, body: { error: `Audio exceeds maximum duration (${VOICE_UPLOAD_MAX_DURATION_SECONDS}s).` } };
  }
  if (!params.consentGranted) {
    return { httpStatus: 403, body: { error: "Explicit voice-processing consent is required before transcription.", code: "CONSENT_REQUIRED" } };
  }

  const fetchImpl = params.fetchImpl || fetch;
  const model = params.model || "saaras:v4";
  const form = new FormData();
  const safeCopy = new Uint8Array(params.bytes.byteLength);
  safeCopy.set(params.bytes);
  form.append("file", new Blob([safeCopy], { type: `audio/${check.container}` }), params.fileName || `voice.${check.container}`);
  form.append("model", model);
  form.append("language_code", params.languageHint?.trim() || "unknown");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11_000);
  try {
    const resp = await fetchImpl(SARVAM_STT_URL, {
      method: "POST",
      headers: { "api-subscription-key": params.apiKey },
      body: form,
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { httpStatus: 502, body: { error: `Sarvam returned HTTP ${resp.status}`, code: "upstream_error" } };
    }
    const json: any = await resp.json();
    return {
      httpStatus: 200,
      body: {
        verified: true,
        provider: "sarvam",
        model,
        container: check.container,
        transcript: String(json?.transcript || ""),
        languageCode: String(json?.language_code || params.languageHint || "unknown"),
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      httpStatus: isAbort ? 504 : 502,
      body: { error: isAbort ? "Voice transcription timed out (11s Wix budget)." : "Sarvam transcription failed." },
    };
  } finally {
    clearTimeout(timer);
  }
}
