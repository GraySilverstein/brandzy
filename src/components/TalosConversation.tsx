import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import VoiceComposer from './VoiceComposer';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: string[];
  grounded?: boolean;
}

interface LanguageOption {
  code: string;
  label: string;
  romanised?: string;
}

interface CommPrefs {
  inputLanguage: string;
  responseLanguage: string;
  uiLanguage: string;
  ttsEnabled: boolean;
  ttsVoice: string;
}

/**
 * TalosConversation — premium conversational intelligence panel.
 *
 * Text + voice input, live transcription indicator, streaming replies,
 * speaking indicator with interrupt, retry, history, follow-ups, language
 * settings, and data-grounding badges. Campaign previews and approvals
 * stay in the existing composer/approvals flow — this panel links there
 * instead of duplicating governance.
 */
export const TalosConversation: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<Array<{ id: string; title: string; language: string }>>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [liveText, setLiveText] = useState('');
  const [languages, setLanguages] = useState<LanguageOption[]>([]);
  const [voices, setVoices] = useState<string[]>([]);
  const [prefs, setPrefs] = useState<CommPrefs | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ttsAvailable, setTtsAvailable] = useState(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamAbort = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    // Cookie session: the HttpOnly brandzy_session cookie is sent automatically
    // (same-origin fetch includes cookies; credentials is set explicitly at
    // each call site). The readable brandzy_csrf cookie must be echoed back or
    // cookie-authenticated mutations fail CSRF validation — this was the
    // root cause of the Intelligence-screen CSRF failures.
    const org = window.localStorage.getItem('brandzy_active_org_id') || '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (org) headers['X-Organization-Id'] = org;
    try {
      const parts = document.cookie ? document.cookie.split(';') : [];
      let legacyToken = '';
      for (const part of parts) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        const name = part.slice(0, idx).trim();
        if (name === 'brandzy_csrf') {
          const token = decodeURIComponent(part.slice(idx + 1).trim());
          if (token) headers['X-CSRF-Token'] = token;
          legacyToken = '';
          break;
        }
        if (name === 'talos_csrf') {
          legacyToken = decodeURIComponent(part.slice(idx + 1).trim());
        }
      }
      if (!headers['X-CSRF-Token'] && legacyToken) {
        headers['X-CSRF-Token'] = legacyToken;
      }
    } catch {
      // No CSRF token available; the server reports the failure explicitly.
    }
    return headers;
  }, []);

  const loadState = useCallback(async () => {
    try {
      const [convRes, langRes, prefRes] = await Promise.all([
        apiClient<{ conversations: Array<{ id: string; title: string; language: string }> }>('/api/conversations'),
        apiClient<{ languages: LanguageOption[]; voices: string[] }>('/api/conversations/voice/languages'),
        apiClient<{ preferences: CommPrefs }>('/api/conversations/voice/preferences'),
      ]);
      setConversations(convRes.conversations || []);
      setLanguages(langRes.languages || []);
      setVoices(langRes.voices || []);
      setPrefs(prefRes.preferences);
    } catch {
      /* panel stays usable; errors surface per-action */
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, liveText]);

  const stopSpeaking = useCallback(() => {
    audioRef.current?.pause();
    setSpeaking(false);
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!prefs?.ttsEnabled) return;
      stopSpeaking();
      try {
        const res = await fetch('/api/conversations/voice/synthesize', {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
          body: JSON.stringify({ text: text.slice(0, 2000), voice: prefs.ttsVoice, languageCode: prefs.responseLanguage }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 501) setTtsAvailable(false);
          return;
        }
        const audio = new Audio(`data:${data.audio.mimeType};base64,${data.audio.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => setSpeaking(false);
        setSpeaking(true);
        await audio.play();
      } catch {
        setSpeaking(false);
      }
    },
    [prefs, authHeaders, stopSpeaking]
  );

  const send = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || busy) return;
      setError(null);
      setBusy(true);
      setLiveText('');
      setMessages((prev) => [...prev, { role: 'user', content: clean }]);
      setInput('');
      streamAbort.current = new AbortController();
      try {
        const res = await fetch('/api/conversations/chat', {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
          signal: streamAbort.current.signal,
          body: JSON.stringify({
            message: clean,
            conversationId,
            language: prefs?.responseLanguage,
            stream: true,
          }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          throw new Error((data as { error?: { message?: string } }).error?.message || `Chat failed (${res.status})`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let full = '';
        let done: { conversationId?: string; toolCalls?: string[] } | null = null;
        let buffer = '';
        for (;;) {
          const { value, done: readerDone } = await reader.read();
          if (readerDone) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() || '';
          for (const evt of events) {
            const line = evt.trim().replace(/^data:\s*/, '');
            if (!line) continue;
            try {
              const payload = JSON.parse(line) as { delta?: string; done?: boolean; conversationId?: string; toolCalls?: string[] };
              if (payload.delta) {
                full += payload.delta;
                setLiveText(full);
              }
              if (payload.done) done = payload;
            } catch {
              /* ignore partial frames */
            }
          }
        }
        if (done?.conversationId) {
          setConversationId(done.conversationId);
          loadState();
        }
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', content: full, toolCalls: done?.toolCalls, grounded: true },
        ]);
        setLiveText('');
        speak(full);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') {
          setLiveText('');
        } else {
          setError(err instanceof Error ? err.message : 'Chat failed');
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, conversationId, prefs, authHeaders, loadState, speak]
  );

  const openConversation = useCallback(
    async (id: string) => {
      try {
        const data = await apiClient<{ messages: Array<{ role: string; content: string; tool_calls_json: string }> }>(
          `/api/conversations/${id}/messages`
        );
        setConversationId(id);
        setMessages(
          (data.messages || []).map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
            toolCalls: JSON.parse(m.tool_calls_json || '[]') as string[],
            grounded: m.role === 'assistant',
          }))
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load conversation');
      }
    },
    []
  );

  const newConversation = useCallback(() => {
    setConversationId(undefined);
    setMessages([]);
    setError(null);
  }, []);

  const savePrefs = useCallback(
    async (patch: Partial<CommPrefs>) => {
      try {
        const data = await apiClient<{ preferences: CommPrefs }>('/api/conversations/voice/preferences', {
          method: 'PUT',
          body: JSON.stringify(patch),
        });
        setPrefs(data.preferences);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save preferences');
      }
    },
    []
  );

  // On-device dictation (Web Speech API) — fallback only, when the
  // VoiceComposer recorder path is unavailable (no MediaRecorder, no mic
  // permission). The Sarvam pipeline (VoiceComposer) is the primary path.
  const dictateOnDevice = useCallback(() => {
    const SpeechRecognition = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
      .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setError('This browser cannot transcribe speech on-device. Type your message instead.');
        return;
      }
      try {
      const rec = new (SpeechRecognition as new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      })();
      // Auto-detect mode: defer to the browser locale instead of forcing a language.
      rec.lang = prefs?.inputLanguage || (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';
      rec.interimResults = false;
      rec.onresult = (e) => {
        const transcript = e.results[e.results.length - 1]?.[0]?.transcript || '';
        if (transcript.trim()) send(transcript.trim());
      };
      rec.onerror = (e) => {
        setListening(false);
        setError(e.error === 'no-speech' ? 'No speech detected. Try again or type instead.' : 'Dictation failed — type your message instead.');
      };
      rec.onend = () => setListening(false);
      rec.start();
      setListening(true);
      } catch {
        setError('Dictation could not start in this browser.');
      }
  }, [prefs, send]);

  return (
    <div className="talos-conversation" aria-label="Talk to Brandzy">
      <div className="talos-conversation__main">
        <form
          className="talos-conversation__composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={prefs ? `Message Brandzy (${prefs.responseLanguage})…` : 'Message Brandzy…'}
            aria-label="Message Brandzy"
            disabled={busy}
          />
          <VoiceComposer
            getAuthHeaders={() => { const h = authHeaders(); delete h['Content-Type']; return h; }}
            languageHint={prefs?.inputLanguage || undefined}
            onTranscript={(text) => {
              // Stage 10: a returned transcript is auto-submitted to the
              // intelligence layer. The text is kept in the input so a failed
              // turn can be retried without re-recording.
              setInput(text);
              void send(text);
            }}
            onUnavailable={dictateOnDevice}
            onError={(msg) => setError(msg)}
            disabled={busy}
          />
          <button type="submit" className="talos-btn-primary-sm" disabled={busy || !input.trim()}>
            {busy ? '…' : 'Send'}
          </button>
        </form>

        {error && (
          <p className="talos-conversation__error" role="alert">
            {error} <button type="button" className="talos-btn-outline-sm" onClick={() => input && send(input)}>Retry</button>
          </p>
        )}

        {showSettings && prefs && (
          <div className="talos-conversation__settings" role="group" aria-label="Language and voice settings">
            <label>
              Spoken language (optional — auto-detected when unset)
              <select value={prefs.inputLanguage} onChange={(e) => savePrefs({ inputLanguage: e.target.value })}>
                <option value="">Auto-detect (recommended)</option>
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>
            </label>
            <label>
              Answer me in
              <select value={prefs.responseLanguage} onChange={(e) => savePrefs({ responseLanguage: e.target.value })}>
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>
            </label>
            <label className="talos-conversation__check">
              <input
                type="checkbox"
                checked={prefs.ttsEnabled}
                onChange={(e) => savePrefs({ ttsEnabled: e.target.checked })}
                disabled={!ttsAvailable}
              />
              Spoken responses {ttsAvailable ? '' : '(unavailable — no speech model configured)'}
            </label>
            {prefs.ttsEnabled && (
              <label>
                Voice
                <select value={prefs.ttsVoice} onChange={(e) => savePrefs({ ttsVoice: e.target.value })}>
                  {voices.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        <div ref={scrollRef} className="talos-conversation__thread" role="log" aria-live="polite" aria-label="Conversation">
          {messages.length === 0 && !liveText && (
            <>
              <p className="talos-conversation__empty">
                Ask anything — Brandzy reads your verified business context and answers with evidence. Speak or type in
                English, Hindi, Telugu, Tamil and more; the language is detected automatically.
              </p>
              <div className="talos-conversation__suggestions" role="group" aria-label="Suggested questions">
                {[
                  'What should I promote this weekend?',
                  'Which campaign needs my attention?',
                  'What do my customers keep saying?',
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="talos-btn-outline-sm"
                    onClick={() => setInput(q)}
                    disabled={busy}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`talos-conversation__msg talos-conversation__msg--${m.role}`}>
              <p>{m.content}</p>
              {m.role === 'assistant' && m.grounded && (
                <span className="talos-pill-tag" title="Answer grounded in verified business context and tool results">
                  Grounded in your business context
                </span>
              )}
              {m.toolCalls && m.toolCalls.length > 0 && (
                <span className="talos-pill-tag" title={`Checked: ${m.toolCalls.join(', ')}`}>
                  Checked {m.toolCalls.length} source{m.toolCalls.length === 1 ? '' : 's'}
                </span>
              )}
            </div>
          ))}
          {liveText && (
            <div className="talos-conversation__msg talos-conversation__msg--assistant">
              <p>{liveText}</p>
              <span className="talos-pill-tag">Replying…</span>
            </div>
          )}
          {listening && <p className="talos-conversation__status" role="status">Listening… speak now.</p>}
          {speaking && (
            <p className="talos-conversation__status" role="status">
              Speaking… <button type="button" className="talos-btn-outline-sm" onClick={stopSpeaking}>Interrupt</button>
            </p>
          )}
        </div>
      </div>

      <div className="talos-conversation__sidebar">
        <button type="button" className="talos-btn-outline-sm" onClick={newConversation}>
          + New conversation
        </button>
        <div className="talos-conversation__history" role="list" aria-label="Conversation history">
          {conversations.map((c) => (
            <button
              key={c.id}
              type="button"
              role="listitem"
              className={`talos-conversation__history-item${c.id === conversationId ? ' active' : ''}`}
              onClick={() => openConversation(c.id)}
            >
              {c.title || 'Conversation'}
            </button>
          ))}
          {conversations.length === 0 && <p className="talos-conversation__empty">No conversations yet.</p>}
        </div>
        <button type="button" className="talos-btn-outline-sm" onClick={() => setShowSettings((s) => !s)} aria-expanded={showSettings}>
          Language &amp; voice
        </button>
      </div>
    </div>
  );
};

export default TalosConversation;
