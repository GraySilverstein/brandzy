import React, { useCallback, useMemo, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import './MarketingComposer.css';

/**
 * Marketing Composer (Stage 12).
 *
 * Two governed steps, both visible to the operator:
 *   1. Generate Draft → POST /api/creative/draft (OpenRouter creative gateway).
 *   2. Send Email     → POST /api/creative/send  (Brevo transactional dispatch).
 *
 * The generated copy is never sent as-is: it lands in an editable subject and
 * body, and only what the operator sees in the proof panel leaves the building.
 * The recipient list is typed explicitly — there is no contact-book expansion.
 * Nothing is optimistically reported: success carries Brevo's message id, and
 * a failure states which stage failed and why.
 */

type CreativeFormat = 'email' | 'ad_copy' | 'social_post' | 'product_description';

interface DraftResponse {
  success: boolean;
  text: string;
  provider: string;
  model: string;
  format: CreativeFormat;
  tone?: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

interface SendResponse {
  success: boolean;
  dispatchId: string;
  provider: string;
  messageId: string;
  recipientCount: number;
}

interface Notice {
  kind: 'success' | 'error' | 'info';
  title: string;
  message: string;
}

const FORMATS: Array<{ id: CreativeFormat; label: string }> = [
  { id: 'email', label: 'Email' },
  { id: 'ad_copy', label: 'Ad copy' },
  { id: 'social_post', label: 'Social post' },
  { id: 'product_description', label: 'Product description' },
];

function stripInlineMarkdown(value: string): string {
  return value.replace(/\*\*/g, '').replace(/^#+\s*/, '').replace(/^["“](.*)["”]$/, '$1').trim();
}

/** Split generated copy into an editable subject + body without inventing text. */
function splitDraft(text: string): { subject: string; body: string } {
  const clean = (text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return { subject: '', body: '' };
  const lines = clean.split('\n');
  const firstIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstIdx < 0) return { subject: '', body: '' };
  const head = lines[firstIdx];
  const subjectMatch = head.match(/^\**\s*subject\s*\**\s*[:\-—]\s*(.+)$/i);
  const rest = lines.slice(firstIdx + 1).join('\n').trim();
  if (subjectMatch) {
    return { subject: stripInlineMarkdown(subjectMatch[1]), body: rest || clean };
  }
  return { subject: stripInlineMarkdown(head), body: rest };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Plain body → the minimal, honest HTML Brevo receives (paragraphs, no styling tricks). */
function toHtmlContent(body: string): string {
  const blocks = body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return blocks.map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`).join('\n');
}

function parseRecipients(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\s,;]+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
    )
  );
}

export const MarketingComposer: React.FC = () => {
  const [topic, setTopic] = useState('');
  const [tone, setTone] = useState('restrained, institutional');
  const [audience, setAudience] = useState('');
  const [format, setFormat] = useState<CreativeFormat>('email');

  const [generating, setGenerating] = useState(false);
  const [draftMeta, setDraftMeta] = useState<{ provider: string; model: string } | null>(null);

  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [recipientsText, setRecipientsText] = useState('');

  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const recipients = useMemo(() => parseRecipients(recipientsText), [recipientsText]);
  const htmlContent = useMemo(() => toHtmlContent(body), [body]);
  const canGenerate = topic.trim().length >= 3 && !generating;
  const canSend =
    !sending &&
    subject.trim().length > 0 &&
    body.trim().length > 0 &&
    recipients.length > 0;

  const generateDraft = useCallback(async () => {
    if (!canGenerate) return;
    setGenerating(true);
    setNotice(null);
    try {
      const result = await apiClient<DraftResponse>('/creative/draft', {
        method: 'POST',
        body: JSON.stringify({
          prompt: topic.trim(),
          format,
          ...(tone.trim() ? { tone: tone.trim() } : {}),
          ...(audience.trim() ? { audience: audience.trim() } : {}),
        }),
      });
      const parsed = splitDraft(result.text);
      setSubject(parsed.subject);
      setBody(parsed.body || result.text);
      setDraftMeta({ provider: result.provider, model: result.model });
      setNotice({
        kind: 'info',
        title: 'Draft ready for review',
        message: `Generated by ${result.provider} · ${result.model}. Edit anything below — only the text in this proof panel is sent.`,
      });
    } catch (err: any) {
      const apiErr = err instanceof ApiError ? err : null;
      setNotice({
        kind: 'error',
        title: 'Draft generation failed',
        message: apiErr?.message || err?.message || 'The creative gateway did not return copy.',
      });
    } finally {
      setGenerating(false);
    }
  }, [audience, canGenerate, format, tone, topic]);

  const sendEmail = useCallback(async () => {
    if (!canSend) return;
    setSending(true);
    setNotice(null);
    try {
      const result = await apiClient<SendResponse>('/creative/send', {
        method: 'POST',
        body: JSON.stringify({
          subject: subject.trim(),
          htmlContent,
          textContent: body.trim(),
          recipients,
          tags: ['marketing_composer'],
        }),
      });
      setNotice({
        kind: 'success',
        title: 'Accepted by Brevo',
        message: `Queued to ${result.recipientCount} recipient${result.recipientCount === 1 ? '' : 's'}. Provider message id ${result.messageId}. Dispatch ${result.dispatchId} is on the audit trail.`,
      });
    } catch (err: any) {
      const apiErr = err instanceof ApiError ? err : null;
      setNotice({
        kind: 'error',
        title: 'Dispatch failed',
        message:
          apiErr?.message ||
          err?.message ||
          'The email was not accepted. Nothing was sent; the attempt is on the audit trail.',
      });
    } finally {
      setSending(false);
    }
  }, [body, canSend, htmlContent, recipients, subject]);

  return (
    <section className="marketing-composer" aria-labelledby="marketing-composer-title">
      <header className="marketing-composer-head">
        <div>
          <span className="marketing-composer-eyebrow">Creative dispatch</span>
          <h3 id="marketing-composer-title" className="marketing-composer-title">
            Marketing Composer
          </h3>
          <p className="marketing-composer-subtitle">
            Draft the copy, review every line, then send through Brevo. The recipient list is exactly
            what you type — no list expansion, no silent sends.
          </p>
        </div>
        <span className="marketing-composer-seal">{draftMeta ? `${draftMeta.provider} · ${draftMeta.model}` : 'Gateway idle'}</span>
      </header>

      <div className="marketing-composer-grid">
        <div className="marketing-composer-panel">
          <div className="marketing-composer-panel-head">
            <h4>Brief</h4>
            <span>Step 1</span>
          </div>

          <label className="marketing-composer-field">
            <span>Campaign topic</span>
            <textarea
              className="talos-textarea marketing-composer-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              placeholder="e.g. The winter archive — a quiet launch for the slate collection"
              rows={3}
              maxLength={2000}
            />
          </label>

          <div className="marketing-composer-row">
            <label className="marketing-composer-field">
              <span>Format</span>
              <select
                className="talos-select"
                value={format}
                onChange={(event) => setFormat(event.target.value as CreativeFormat)}
              >
                {FORMATS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="marketing-composer-field">
              <span>Tone</span>
              <input
                className="talos-input"
                value={tone}
                onChange={(event) => setTone(event.target.value)}
                maxLength={80}
                placeholder="restrained, institutional"
              />
            </label>
          </div>

          <label className="marketing-composer-field">
            <span>Audience</span>
            <input
              className="talos-input"
              value={audience}
              onChange={(event) => setAudience(event.target.value)}
              maxLength={200}
              placeholder="Existing clients, quiet-luxury buyers"
            />
          </label>

          <button
            type="button"
            className="talos-btn-primary-sm marketing-composer-generate"
            onClick={generateDraft}
            disabled={!canGenerate}
            aria-busy={generating}
          >
            {generating ? 'Drafting…' : 'Generate Draft'}
          </button>
          <p className="marketing-composer-hint">
            Drafting runs on the metered creative gateway and is recorded against this workspace.
          </p>
        </div>

        <div className="marketing-composer-panel">
          <div className="marketing-composer-panel-head">
            <h4>Proof</h4>
            <span>Step 2</span>
          </div>

          <label className="marketing-composer-field">
            <span>Subject</span>
            <input
              className="talos-input"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              maxLength={300}
              placeholder="Generated subject line, editable"
            />
          </label>

          <label className="marketing-composer-field">
            <span>Body</span>
            <textarea
              className="talos-textarea marketing-composer-body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Generated copy lands here for review and editing."
              rows={10}
            />
          </label>

          <label className="marketing-composer-field">
            <span>Recipients</span>
            <textarea
              className="talos-textarea marketing-composer-recipients"
              value={recipientsText}
              onChange={(event) => setRecipientsText(event.target.value)}
              placeholder="archivist@example.com, studio@example.com"
              rows={2}
            />
            <em className="marketing-composer-meta">
              {recipients.length} recipient{recipients.length === 1 ? '' : 's'} · comma, space or newline separated
            </em>
          </label>

          <button
            type="button"
            className="talos-btn-primary-sm marketing-composer-send"
            onClick={sendEmail}
            disabled={!canSend}
            aria-busy={sending}
          >
            {sending ? 'Dispatching…' : 'Send Email'}
          </button>
          <p className="marketing-composer-hint">
            Sending is immediate and irreversible. Delivery is reported by Brevo, not assumed here.
          </p>
        </div>
      </div>

      <div
        className={`marketing-composer-notice ${notice ? notice.kind : 'idle'}`}
        role="status"
        aria-live="polite"
      >
        {notice ? (
          <>
            <strong>{notice.title}</strong>
            <span>{notice.message}</span>
          </>
        ) : (
          <span>No dispatch yet. Generated copy stays local to this screen until you send it.</span>
        )}
      </div>
    </section>
  );
};

export default MarketingComposer;
