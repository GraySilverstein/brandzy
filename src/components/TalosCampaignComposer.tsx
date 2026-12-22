import React, { useMemo, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { track as trackAnalytics } from '../lib/analytics';
import { useCurrency } from '../lib/currency-context';
import { convertForDisplay, formatMoney } from '../lib/money';

export interface ComposerDraft {
  id: string;
  name: string;
  objective: string;
  status: string;
  channels: string[];
  budget: string;
  dateRange: string;
  featuredProduct: string;
  description: string;
}

interface ComposerProps {
  onDraftSaved: (draft: ComposerDraft) => void;
  onClose: () => void;
}

interface PlanResult {
  status: 'draft_created' | 'needs_clarification';
  campaign?: any;
  planVersion?: number;
  plan?: any;
  questions?: Array<{ field: string; question: string; severity: string }>;
  publishNote?: string | null;
  deduplicated?: boolean;
}

function newRequestId(): string {
  try {
    return `web_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
  } catch {
    return `web_${Date.now()}_manual`;
  }
}

function mapCampaign(c: any): ComposerDraft {
  return {
    id: c.id,
    name: c.name,
    objective: c.objective,
    status: c.lifecycle_status || c.lifecycleStatus || 'draft',
    channels: c.target_channels || c.targetChannels || ['instagram'],
    budget: formatMoney(c.budget_allocated ?? c.budgetAllocated ?? 0, c.currency || 'USD'),
    dateRange: `${c.start_date || c.startDate || ''} – ${c.end_date || c.endDate || ''}`,
    featuredProduct: (c.product_ids || c.productIds || [])[0] || 'Catalog Featured Item',
    description: c.objective,
  };
}

/**
 * Natural-language campaign composer.
 * Typed text AND corrected voice transcripts enter the SAME backend pipeline
 * (POST /api/campaigns/from-text). Speech recognition runs in the browser so
 * raw audio never leaves the device; the /bi/voice upload fallback is only
 * used when the browser has no speech recognition, and its transcript is
 * shown as editable text with the provider's verified flag before submit.
 */
export const TalosCampaignComposer: React.FC<ComposerProps> = ({ onDraftSaved, onClose }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlanResult | null>(null);
  const [revision, setRevision] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const { displayCurrency, fxRates } = useCurrency();
  const planBudgetText = (plan: any): string => {
    const amount = plan?.budgetAllocated ?? 0;
    const source = plan?.currency || 'USD';
    try {
      const v = convertForDisplay(amount, source, displayCurrency, fxRates);
      return formatMoney(v.amount, v.currency);
    } catch {
      return `${formatMoney(amount, source)} (conversion unavailable)`;
    }
  };
  const fileRef = useRef<HTMLInputElement>(null);

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as any;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  async function submit(currentText: string, campaignId?: string) {
    const trimmed = currentText.trim();
    if (trimmed.length < 3) {
      setError('Describe the campaign in a few words first.');
      return;
    }
    setBusy(true);
    setError(null);
    trackAnalytics('ai_generation_started', { feature: 'campaign_plan', regenerated: Boolean(campaignId) });
    try {
      const res = await apiClient<PlanResult>('/api/campaigns/from-text', {
        method: 'POST',
        body: JSON.stringify(
          campaignId ? { text: trimmed, campaignId } : { text: trimmed, clientRequestId: requestId }
        ),
      });
      setResult(res);
      if (res.status === 'draft_created' && res.campaign && !campaignId) {
        onDraftSaved(mapCampaign(res.campaign));
      } else if (res.status === 'draft_created' && res.campaign && campaignId) {
        onDraftSaved(mapCampaign({ ...res.campaign, lifecycle_status: res.campaign.lifecycle_status }));
      }
      setRevision('');
      trackAnalytics('ai_generation_completed', { feature: 'campaign_plan', status: res.status });
    } catch (e: any) {
      setError(e?.message || 'Could not plan this campaign. Try shorter, concrete wording.');
      trackAnalytics('ai_generation_failed', { feature: 'campaign_plan' });
    } finally {
      setBusy(false);
    }
  }

  function toggleListening() {
    if (listening) return;
    const w = window as any;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setError('This browser cannot transcribe speech on-device. Upload a voice note instead, or type your message.');
      fileRef.current?.click();
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev: any) => {
        const transcript = Array.from(ev.results || [])
          .map((r: any) => r?.[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      rec.onerror = (ev: any) => {
        const code = ev?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('Microphone access was denied. Allow microphone use, upload a voice note, or type instead.');
        } else if (code === 'no-speech') {
          setError('No speech was detected. Try again, upload a voice note, or type instead.');
        } else {
          setError('Speech recognition hit an error. Upload a voice note instead, or type your message.');
        }
        setListening(false);
      };
      rec.onend = () => setListening(false);
      rec.start();
      setListening(true);
      setVoiceNotice('Listening on-device — audio never leaves this browser. Edit the text before generating the plan.');
    } catch {
      setError('Speech recognition could not start here. Upload a voice note instead, or type your message.');
    }
  }

  async function uploadVoiceNote(file: File) {
    setBusy(true);
    setError(null);
    try {
      let orgId: string | null = null;
      let csrf: string | null = null;
      try {
        orgId = localStorage.getItem('brandzy_active_org_id');
        const m =
          document.cookie.match(/(?:^|; )brandzy_csrf=([^;]*)/) ||
          document.cookie.match(/(?:^|; )talos_csrf=([^;]*)/);
        csrf = m ? decodeURIComponent(m[1]) : null;
      } catch {
        /* storage unavailable */
      }
      const form = new FormData();
      form.append('audio', file, file.name || 'voice_note.wav');
      const headers: Record<string, string> = {};
      if (orgId) headers['X-Organization-Id'] = orgId;
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const res = await fetch('/api/bi/voice', { method: 'POST', headers, body: form, credentials: 'include' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || body?.message || `Voice upload failed (${res.status}).`);
      const t = body?.transcription || {};
      setText((prev) => (prev ? `${prev} ${t.editableTranscript || t.text || ''}` : t.editableTranscript || t.text || ''));
      setVoiceNotice(
        t.verified
          ? 'Transcript ready — review and edit it before generating the plan.'
          : t.disclaimer || 'Sample transcript only: no speech provider is configured. Type your message for an accurate plan.'
      );
    } catch (e: any) {
      setError(e?.message || 'Voice upload failed. Type your message instead.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="talos-form-group">
        <label>Describe the campaign in plain words</label>
        <textarea
          className="talos-textarea"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='e.g. "Create a Diwali campaign for my best-selling products" or "Bring back customers who have not ordered recently"'
        />
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <button type="button" className="talos-btn-outline-sm" onClick={toggleListening} disabled={busy || listening}>
          {listening ? '● Listening…' : '🎙 Speak instead'}
        </button>
        {!speechSupported && (
          <button type="button" className="talos-btn-outline-sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            ⬆ Upload voice note
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadVoiceNote(f);
            e.target.value = '';
          }}
        />
      </div>

      {voiceNotice && (
        <div className="talos-modal-section">
          <label>VOICE NOTE</label>
          <p>{voiceNotice}</p>
        </div>
      )}

      {error && (
        <div className="talos-modal-section">
          <label>ATTENTION NEEDED</label>
          <p>{error}</p>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
        <button
          type="button"
          className="talos-btn-primary-sm"
          disabled={busy || text.trim().length < 3}
          onClick={() => void submit(text)}
        >
          {busy ? 'Planning…' : result?.campaign ? 'Regenerate plan' : 'Generate draft plan'}
        </button>
        <button type="button" className="talos-btn-secondary-sm" onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>

      {result?.status === 'needs_clarification' && (
        <div className="talos-modal-section">
          <label>CLARIFICATION NEEDED — NO DRAFT SAVED</label>
          {(result.questions || []).map((q, i) => (
            <p key={i}>
              <strong>{q.field}:</strong> {q.question}
            </p>
          ))}
          <p>Answer above in your own words and generate again.</p>
        </div>
      )}

      {result?.status === 'draft_created' && result.plan && (
        <div>
          <div className="talos-modal-section">
            <label>
              DRAFT SAVED{result.planVersion ? ` — PLAN v${result.planVersion}` : ''}
              {result.deduplicated ? ' (DUPLICATE REQUEST REUSED)' : ''}
            </label>
            <p>
              <strong>{result.plan.name}</strong>
            </p>
            <p>{result.plan.objective}</p>
            <p>
              Audience: {result.plan.targetAudience} · Channels: {(result.plan.targetChannels || []).join(', ') || '—'} ·
              Budget: {planBudgetText(result.plan)} · {result.plan.startDate} → {result.plan.endDate}
            </p>
            {result.plan.unsupportedChannels?.length > 0 && (
              <p>Not covered: {result.plan.unsupportedChannels.join(', ')} (unsupported — plan covers listed channels only).</p>
            )}
          </div>

          {(result.plan.assumptions || []).length > 0 && (
            <div className="talos-modal-section">
              <label>ASSUMPTIONS (CONFIRM BEFORE APPROVAL)</label>
              {(result.plan.assumptions || []).map((a: string, i: number) => (
                <p key={i}>• {a}</p>
              ))}
            </div>
          )}

          {(result.plan.risks || []).length > 0 && (
            <div className="talos-modal-section">
              <label>RISKS & LIMITS</label>
              {(result.plan.risks || []).map((r: string, i: number) => (
                <p key={i}>• {r}</p>
              ))}
            </div>
          )}

          {(result.questions || []).length > 0 && (
            <div className="talos-modal-section">
              <label>OPEN QUESTIONS</label>
              {(result.questions || []).map((q: any, i: number) => (
                <p key={i}>• {typeof q === 'string' ? q : q.question}</p>
              ))}
            </div>
          )}

          {result.publishNote && (
            <div className="talos-modal-section">
              <label>PUBLISHING</label>
              <p>{result.publishNote}</p>
            </div>
          )}

          <div className="talos-form-group">
            <label>Revise this draft in words (e.g. “make it more premium”)</label>
            <textarea
              className="talos-textarea"
              rows={2}
              value={revision}
              onChange={(e) => setRevision(e.target.value)}
              placeholder="Describe the change; approval is invalidated if already approved."
            />
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="talos-btn-outline-sm"
              disabled={busy || revision.trim().length < 3 || !result.campaign}
              onClick={() => void submit(revision, result.campaign.id)}
            >
              {busy ? 'Revising…' : 'Apply revision'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
