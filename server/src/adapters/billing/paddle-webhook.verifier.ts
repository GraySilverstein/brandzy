import crypto from 'node:crypto';

export interface PaddleHeaders {
  signature?: string;
  eventId?: string;
}

export type PaddleTopic =
  | 'subscription.created'
  | 'subscription.updated'
  | 'subscription.cancelled'
  | 'subscription.paused'
  | 'transaction.completed'
  | 'transaction.failed'
  | 'transaction.refunded';

const SUPPORTED: PaddleTopic[] = [
  'subscription.created',
  'subscription.updated',
  'subscription.cancelled',
  'subscription.paused',
  'transaction.completed',
  'transaction.failed',
  'transaction.refunded',
];

export function isSupportedPaddleEvent(topic: string): topic is PaddleTopic {
  return (SUPPORTED as string[]).includes(topic);
}

/**
 * Paddle Billing webhook signature (HMAC-SHA256 over raw body with the webhook
 * secret, delivered as `Paddle-Signature: ts=...;h1=...`). Fail closed when the
 * secret is missing. Uses timing-safe comparison.
 */
export function verifyPaddleSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined, secret: string | undefined): boolean {
  if (!rawBody || !signatureHeader || !secret) return false;
  const match = signatureHeader.match(/h1=([a-f0-9]+)/i);
  const presented = match?.[1];
  if (!presented) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(presented.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function paddleTimestampToIso(value: unknown): string | null {
  if (value == null) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
