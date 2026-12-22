import { config } from '../config.js';
import { auditService } from './audit.service.js';
import { QueueService } from './queue.service.js';

export class EmailProviderError extends Error {
  public readonly statusCode: number;
  public readonly retryable: boolean;
  constructor(message: string, opts: { statusCode?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = 'EmailProviderError';
    this.statusCode = opts.statusCode ?? 502;
    this.retryable = opts.retryable ?? false;
  }
}

export type EmailTemplate =
  | 'welcome'
  | 'password_reset'
  | 'approval_requested'
  | 'execution_report'
  | 'subscription_receipt'
  | 'integration_failure'
  | 'security_alert';

/** Minimal HTML escaping: template fields may contain business names. */
function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const WRAP = (title: string, body: string) =>
  `<!doctype html><html><body style="font-family:sans-serif;color:#111"><h2>${esc(title)}</h2>${body}<hr><p style="color:#666;font-size:12px">Brandzy · automated transactional message. Do not reply.</p></body></html>`;

function renderTemplate(template: EmailTemplate, vars: Record<string, string>): { subject: string; html: string; text: string } {
  switch (template) {
    case 'welcome':
      return {
        subject: `Welcome to Brandzy, ${vars.businessName || 'operator'}`,
        html: WRAP('Welcome to Brandzy', `<p>Your workspace <strong>${esc(vars.businessName || '')}</strong> is ready. Connect your store to unlock grounded recommendations.</p>`),
        text: `Welcome to Brandzy. Your workspace ${vars.businessName || ''} is ready.`,
      };
    case 'password_reset':
      return {
        subject: 'Reset your Brandzy password',
        html: WRAP('Password reset', `<p>Use this link within 60 minutes:</p><p><a href=\"${esc(vars.resetUrl || '#')}\">Reset password</a></p><p>If you did not request this, ignore this message.</p>`),
        text: `Reset your Brandzy password within 60 minutes: ${vars.resetUrl || ''}`,
      };
    case 'approval_requested':
      return {
        subject: `Approval needed: ${vars.campaignName || 'campaign'}`,
        html: WRAP('Approval requested', `<p>Campaign <strong>${esc(vars.campaignName || '')}</strong> (plan v${esc(vars.planVersion || '?')}) is waiting for owner approval.</p>`),
        text: `Campaign ${vars.campaignName || ''} (plan v${vars.planVersion || '?'}) needs owner approval.`,
      };
    case 'execution_report':
      return {
        subject: `Publishing ${vars.outcome || 'report'}: ${vars.campaignName || ''}`,
        html: WRAP('Execution report', `<p>Campaign <strong>${esc(vars.campaignName || '')}</strong>: ${esc(vars.outcome || '')}.</p><p>${esc(vars.detail || '')}</p>`),
        text: `Campaign ${vars.campaignName || ''}: ${vars.outcome || ''}. ${vars.detail || ''}`,
      };
    case 'subscription_receipt':
      return {
        subject: `Brandzy receipt ${vars.receiptNumber || ''}`,
        html: WRAP('Payment receipt', `<p>Plan <strong>${esc(vars.planName || '')}</strong> · ${esc(vars.amount || '')} ${esc(vars.currency || '')} · receipt <strong>${esc(vars.receiptNumber || '')}</strong>.</p>`),
        text: `Plan ${vars.planName || ''} · ${vars.amount || ''} ${vars.currency || ''} · receipt ${vars.receiptNumber || ''}.`,
      };
    case 'integration_failure':
      return {
        subject: `Brandzy integration needs attention: ${vars.provider || ''}`,
        html: WRAP('Integration failure', `<p>The <strong>${esc(vars.provider || '')}</strong> connection failed: ${esc(vars.error || '')}. Reconnect in Integrations.</p>`),
        text: `The ${vars.provider || ''} connection failed: ${vars.error || ''}.`,
      };
    case 'security_alert':
      return {
        subject: 'Brandzy security notice',
        html: WRAP('Security notice', `<p>${esc(vars.message || 'A security-relevant event occurred on your account.')}</p>`),
        text: vars.message || 'A security-relevant event occurred on your account.',
      };
  }
}

export interface QueuedEmail {
  to: string;
  template: EmailTemplate;
  vars: Record<string, string>;
  tags?: string[];
}

export class EmailService {
  public static isConfigured(): boolean {
    return Boolean(config.BREVO_API_KEY && config.BREVO_SENDER_EMAIL);
  }

  public static configStatus(): { configured: boolean; senderConfigured: boolean; blockers: string[] } {
    const blockers: string[] = [];
    if (!config.BREVO_API_KEY) blockers.push('BREVO_API_KEY is not set.');
    if (!config.BREVO_SENDER_EMAIL) blockers.push('BREVO_SENDER_EMAIL is not set (verified sender required).');
    return { configured: blockers.length === 0, senderConfigured: Boolean(config.BREVO_SENDER_EMAIL), blockers };
  }

  /**
   * Enqueue a transactional email. Fails closed when unconfigured so callers
   * never assume delivery — the queue row is only created when sending is
   * actually possible.
   */
  public static queueEmail(
    organizationId: string,
    email: QueuedEmail,
    options?: { userId?: string; correlationId?: string }
  ): string {
    if (!this.isConfigured()) {
      throw new EmailProviderError(
        'Email is not configured: set BREVO_API_KEY and BREVO_SENDER_EMAIL. Nothing was queued.',
        { statusCode: 503 }
      );
    }
    const jobId = QueueService.enqueue(organizationId, 'email_send', {
      to: email.to,
      template: email.template,
      vars: email.vars,
      tags: email.tags || [],
      userId: options?.userId,
      correlationId: options?.correlationId,
    });
    auditService.log({
      organizationId,
      userId: options?.userId,
      action: 'email.queued',
      entityType: 'email',
      entityId: jobId,
      correlationId: options?.correlationId,
      // Recipient address is PII: never in audit details.
      details: { template: email.template },
    });
    return jobId;
  }

  /** Worker execution: send one queued email. Recipient never logged. */
  public static async sendQueued(payload: {
    to: string;
    template: EmailTemplate;
    vars: Record<string, string>;
    tags?: string[];
  }): Promise<{ messageId: string }> {
    if (!this.isConfigured()) {
      throw new EmailProviderError('Email is not configured.', { statusCode: 503 });
    }
    const { subject, html, text } = renderTemplate(payload.template, payload.vars || {});
    return this.sendBrevo({
      to: payload.to,
      subject,
      html,
      text,
      tags: payload.tags,
    });
  }

  private static async sendBrevo(input: {
    to: string;
    subject: string;
    html: string;
    text: string;
    tags?: string[];
  }): Promise<{ messageId: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': config.BREVO_API_KEY!,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: config.BREVO_SENDER_NAME, email: config.BREVO_SENDER_EMAIL },
          to: [{ email: input.to }],
          subject: input.subject,
          htmlContent: input.html,
          textContent: input.text,
          tags: input.tags && input.tags.length > 0 ? input.tags : undefined,
        }),
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) {
        throw new EmailProviderError('Brevo authentication failed (invalid API key).', { statusCode: 502 });
      }
      if (res.status === 429) {
        throw new EmailProviderError('Brevo rate limit exceeded.', { statusCode: 502, retryable: true });
      }
      if (!res.ok) {
        const retryable = res.status >= 500;
        throw new EmailProviderError(`Brevo returned HTTP ${res.status}.`, { statusCode: 502, retryable });
      }
      const data = (await res.json()) as { messageId?: string };
      if (!data?.messageId) {
        throw new EmailProviderError('Brevo returned no message id.', { statusCode: 502 });
      }
      return { messageId: data.messageId };
    } catch (err: any) {
      if (err instanceof EmailProviderError) throw err;
      if (err?.name === 'AbortError') {
        throw new EmailProviderError('Brevo request timed out.', { statusCode: 504, retryable: true });
      }
      throw new EmailProviderError(`Email network error: ${err?.message || err}`, { statusCode: 502, retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

}

export const emailService = EmailService;
