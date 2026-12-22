import { useEffect, useRef, useState } from 'react';

/**
 * VoiceComposer — microphone capture + Sarvam transcription (Stage 9).
 *
 * Flow: operator taps the mic → browser asks for microphone permission →
 * `MediaRecorder` captures webm (or a browser-supported container) →
 * the blob is POSTed to `POST /api/voice/transcribe` on the Brandzy backend
 * (the SARVAM_API_KEY never leaves the server) → the transcript is handed
 * back via `onTranscript` and populates the command input upstream.
 *
 * Failure contract:
 * - Recorder/mic failure (no MediaRecorder, permission denied, no stream)
 *   → `onUnavailable()` so the caller can offer on-device dictation.
 * - Server failure (transcription unavailable/refused) → `onError(msg)`.
 *
 * Audio is handled entirely in the browser as a Blob; nothing is persisted.
 */

export interface VoiceComposerProps {
  /** Extra auth headers for the upload (org + CSRF), from the parent. */
  getAuthHeaders: () => Record<string, string>;
  languageHint?: string;
  onTranscript: (text: string) => void;
  onUnavailable: () => void;
  onError: (message: string) => void;
  disabled?: boolean;
}

type RecorderState = 'idle' | 'requesting' | 'recording' | 'transcribing';

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  try {
    return candidates.find((c) => MediaRecorder.isTypeSupported(c));
  } catch {
    return undefined;
  }
}

export default function VoiceComposer({
  getAuthHeaders,
  languageHint,
  onTranscript,
  onUnavailable,
  onError,
  disabled = false,
}: VoiceComposerProps) {
  const [state, setState] = useState<RecorderState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => () => {
    stopTimer();
    stopStream();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try { recorderRef.current.stop(); } catch { /* already stopped */ }
    }
  }, []);

  const transcribe = async (blob: Blob) => {
    setState('transcribing');
    try {
      const form = new FormData();
      const ext = blob.type.includes('webm') ? 'webm' : blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm';
      form.append('audio', blob, `voice-note.${ext}`);
      if (languageHint) form.append('languageHint', languageHint);
      const res = await fetch('/api/voice/transcribe', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: form,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || typeof body.text !== 'string' || body.text.trim() === '') {
        throw new Error(body?.error?.message || 'Transcription failed. Try again or type your message.');
      }
      onTranscript(body.text.trim());
    } catch (err: any) {
      onError(err?.message || 'Transcription failed. Try again or type your message.');
    } finally {
      setState('idle');
    }
  };

  const startRecording = async () => {
    if (state !== 'idle' || disabled) return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onUnavailable();
      return;
    }
    setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setState('idle');
      onUnavailable();
      return;
    }
    streamRef.current = stream;
    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      stopStream();
      setState('idle');
      onUnavailable();
      return;
    }
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      stopStream();
      stopTimer();
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      if (blob.size === 0) {
        setState('idle');
        onError('Recording was empty. Hold the microphone near your mouth and try again.');
        return;
      }
      void transcribe(blob);
    };
    try {
      recorder.start(250);
    } catch {
      stopStream();
      setState('idle');
      onUnavailable();
      return;
    }
    startedAtRef.current = Date.now();
    setElapsed(0);
    setState('recording');
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 500);
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const isRecording = state === 'recording';
  const busy = state === 'requesting' || state === 'transcribing';
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  return (
    <div className="voice-composer" aria-live="polite">
      <button
        type="button"
        className={`voice-composer__button${isRecording ? ' voice-composer__button--recording' : ''}`}
        onClick={isRecording ? stopRecording : startRecording}
        disabled={disabled || busy}
        aria-pressed={isRecording}
        aria-label={isRecording ? 'Stop recording' : 'Record voice message'}
        title={isRecording ? 'Stop recording' : 'Dictate a voice message'}
      >
        {isRecording ? (
          <span className="voice-composer__stop" aria-hidden="true" />
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3zm5-.5v-.4H15.4v.4a3.27 3.27 0 0 1-2.3 1.6v3.9h3.4v1.6H7.5V19h3.4v-3.9a3.27 3.27 0 0 1-2.3-1.6v-.4H7v.4a5 5 0 0 0 3.5 4.5v3h-1.6v1.6h6.2V21h-1.6v-3A5 5 0 0 0 17 13.5z" /></svg>
        )}
      </button>
      {isRecording && (
        <span className="voice-composer__status" role="status">
          <span className="voice-composer__dot" aria-hidden="true" />
          Recording {mm}:{ss} — tap again to transcribe
        </span>
      )}
      {state === 'transcribing' && (
        <span className="voice-composer__status voice-composer__status--busy" role="status">Transcribing…</span>
      )}
      {state === 'requesting' && (
        <span className="voice-composer__status voice-composer__status--busy" role="status">Requesting microphone…</span>
      )}
    </div>
  );
}
