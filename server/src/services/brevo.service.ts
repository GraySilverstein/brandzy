import { BrevoClient, BrevoError } from '@getbrevo/brevo';
import { config } from '../config.js';

/**
 * Brevo transactional dispatch (Stage 12).
 *
 * Uses the official SDK (`@getbrevo/brevo`) rather than hand-rolled HTTP so
 * request shaping, retries and timeout handling are the provider's own. This
 * service is deliberately narrow: it sends one already-finalized message to
 * an explicit recipient list, and it fails closed when the environment is not
 * configured. Nothing here drafts copy, queues a campaign, or invents a
 * delivery receipt — a dispatch either returns Brevo's message id or throws.
 *
 * The API key never leaves the server and is never logged.
 */

export type BrevoFailureCode =
  | 'BREVO_NOT_CONFIGURED'
  | 'INVALID_SENDER'
  | 'INVALID_RECIPIENTS'
  | 'BREVO_AUTH_FAILED'
  | 'BREVO_RATE_LIMITED'
  | 'BREVO_TIMEOUT'
  | 'BREVO_REJECTED'
  | 'BREVO_NO_MESSAGE_ID';

export class BrevoDispatchError extends Error {
  public readonly statusCode: number;
  public readonly code: BrevoFailureCode;
  public readonly retryable: boolean;

  constructor(message: string, opts: { statusCode?: number; code: BrevoFailureCode; retryable?: boolean }) {
    super(message);
    this.name = 'BrevoDispatchError';
    this.statusCode = opts.statusCode ?? 502;
    this.code = opts.code;
    this.retryable = opts.retryable ?? false;
  }
}

export interface BrevoSender {
  name: string;
  email: string;
}

export interface BrevoRecipient {
  email: string;
  name?: string;
}

export interface BrevoDispatchResult {
  provider: 'brevo';
  messageId: string;
  recipientCount: number;
}

export interface BrevoSendOptions {
  textContent?: string;
  tags?: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function assertEmail(value: string, field: string, code: BrevoFailureCode): string {
  const clean = (value || '').trim();
  if (!EMAIL_RE.test(clean)) {
    throw new BrevoDispatchError(`${field} '${clean.slice(0, 80)}' is not a valid email address.`, {
      statusCode: 400,
      code,
    });
  }
  return clean;
}

export class BrevoService {
  public static isConfigured(): boolean {
    return Boolean(config.BREVO_API_KEY && config.BREVO_SENDER_EMAIL);
  }

  /** Honest configuration state for operators. Never returns the key. */
  public static configStatus(): { configured: boolean; senderConfigured: boolean; blockers: string[] } {
    const blockers: string[] = [];
    if (!config.BREVO_API_KEY) blockers.push('BREVO_API_KEY is not set.');
    if (!config.BREVO_SENDER_EMAIL) blockers.push('BREVO_SENDER_EMAIL is not set (a verified sender is required).');
    return { configured: blockers.length === 0, senderConfigured: Boolean(config.BREVO_SENDER_EMAIL), blockers };
  }

  /**
   * Sends one transactional/marketing email. Returns Brevo's message id, which
   * is the delivery lineage handle the audit trail and webhook events use.
   */
  public static async sendEmail(
    subject: string,
    htmlContent: string,
    sender: BrevoSender,
    recipients: Array<BrevoRecipient | string>,
    options: BrevoSendOptions = {}
  ): Promise<BrevoDispatchResult> {
    const cleanSubject = (subject || '').trim();
    if (!cleanSubject) {
      throw new BrevoDispatchError('A subject line is required.', { statusCode: 400, code: 'BREVO_REJECTED' });
    }
    if (!htmlContent || htmlContent.trim().length === 0) {
      throw new BrevoDispatchError('Email body content is required.', { statusCode: 400, code: 'BREVO_REJECTED' });
    }

    const status = this.configStatus();
    if (!status.configured) {
      throw new BrevoDispatchError(
        `Brevo dispatch is not configured: ${status.blockers.join(' ')} Nothing was sent.`,
        { statusCode: 503, code: 'BREVO_NOT_CONFIGURED' }
      );
    }

    const senderEmail = assertEmail(sender?.email || '', 'Sender email', 'INVALID_SENDER');
    const to: BrevoRecipient[] = (recipients || []).map((r) => {
      const raw = typeof r === 'string' ? { email: r } : r;
      return { email: assertEmail(raw?.email || '', 'Recipient', 'INVALID_RECIPIENTS'), ...(raw?.name ? { name: raw.name } : {}) };
    });
    if (to.length === 0) {
      throw new BrevoDispatchError('At least one recipient is required.', { statusCode: 400, code: 'INVALID_RECIPIENTS' });
    }

    const client = new BrevoClient({
      apiKey: config.BREVO_API_KEY as string,
      timeoutInSeconds: 20,
      // One retry: a duplicate marketing send is worse than a surfaced failure,
      // so retries stay minimal and idempotency is not assumed by the provider.
      maxRetries: 1,
    });

    try {
      const response = await client.transactionalEmails.sendTransacEmail({
        sender: { name: sender?.name || config.BREVO_SENDER_NAME, email: senderEmail },
        to,
        subject: cleanSubject,
        htmlContent,
        ...(options.textContent ? { textContent: options.textContent } : {}),
        ...(options.tags && options.tags.length > 0 ? { tags: options.tags } : {}),
      });

      const messageId = response?.messageId || response?.messageIds?.[0];
      if (!messageId) {
        throw new BrevoDispatchError(
          'Brevo accepted the request but returned no message id, so delivery cannot be verified. Treating this as a failure.',
          { statusCode: 502, code: 'BREVO_NO_MESSAGE_ID' }
        );
      }
      return { provider: 'brevo', messageId, recipientCount: to.length };
    } catch (err: any) {
      if (err instanceof BrevoDispatchError) throw err;

      if (err instanceof BrevoError) {
        // Brevo's own wording matters here: a 401 is not always a bad key — an
        // unlisted source IP and a revoked key both come back unauthorized, and
        // the operator can only fix the right one if we pass the reason on.
        const providerMessage =
          typeof (err as any).message === 'string' ? (err as any).message.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        if (err.statusCode === 401 || err.statusCode === 403) {
          throw new BrevoDispatchError(
            `Brevo authentication failed (HTTP ${err.statusCode})${providerMessage ? `: ${providerMessage}` : ''}. Nothing was sent.`,
            { statusCode: 502, code: 'BREVO_AUTH_FAILED' }
          );
        }
        if (err.statusCode === 429) {
          throw new BrevoDispatchError('Brevo rate limit reached. Nothing was sent; retry shortly.', {
            statusCode: 429,
            code: 'BREVO_RATE_LIMITED',
            retryable: true,
          });
        }
        throw new BrevoDispatchError(
          `Brevo returned HTTP ${err.statusCode ?? '?'}${providerMessage ? `: ${providerMessage}` : ''}.`,
          { statusCode: 502, code: 'BREVO_REJECTED', retryable: (err.statusCode ?? 500) >= 500 }
        );
      }

      if (err?.name === 'BrevoTimeoutError' || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new BrevoDispatchError('Brevo request timed out. Delivery is unconfirmed.', {
          statusCode: 504,
          code: 'BREVO_TIMEOUT',
          retryable: true,
        });
      }

      throw new BrevoDispatchError(`Brevo dispatch failed: ${err?.message || 'unknown error'}`, {
        statusCode: 502,
        code: 'BREVO_REJECTED',
        retryable: true,
      });
    }
  }
}

export const brevoService = BrevoService;
