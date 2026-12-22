import crypto from 'node:crypto';

/**
 * Brevo webhook authentication.
 *
 * Verified against Brevo's own documentation (developers.brevo.com/docs/
 * secured-webhooks): **Brevo does not sign webhook payloads.** There is no
 * HMAC and no `brevo-signature` header. The options Brevo documents are
 * username/password in the notify URL (sent as `Authorization: Basic`),
 * a bearer token (sent as `Authorization: Bearer`), custom headers, and
 * IP allowlisting.
 *
 * This verifier therefore accepts the credentials Brevo can actually send,
 * in constant time, and fails closed when no secret is configured:
 *
 *   1. `X-Brevo-Webhook-Secret: <secret>`   (custom header; recommended here)
 *   2. `?secret=<secret>`                   (query string)
 *   3. `Authorization: Bearer <secret>`     (Brevo's documented bearer option)
 *   4. `Authorization: Basic user:<secret>` (Brevo's documented URL-credential
 *      option, password position)
 *
 * An HMAC over the raw body is also supported, because a deployment that puts
 * a signing proxy in front of Brevo (or that migrates to a provider which does
 * sign) needs one: when a `brevo-signature` header is present it is treated as
 * HMAC-SHA256(rawBody, secret) in hex or base64 and must match. It is never
 * required, since Brevo itself never sends it.
 */

export const BREVO_SIGNATURE_HEADER = 'brevo-signature';
export const BREVO_SECRET_HEADER = 'x-brevo-webhook-secret';

export type BrevoVerificationOutcome = 'verified' | 'missing_config' | 'unauthenticated';

export interface BrevoVerificationInput {
  rawBody?: Buffer | string;
  signatureHeader?: string;
  secretHeader?: string;
  querySecret?: string;
  authorizationHeader?: string;
  expectedSecret?: string;
}

/** Constant-time string comparison that never short-circuits on content. */
export function safeEqualStrings(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** HMAC-SHA256 over the exact raw bytes, compared in constant time. */
export function verifyBrevoSignatureHmac(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined,
  secret: string | undefined
): boolean {
  if (!signatureHeader || !secret) return false;
  const body = !rawBody ? undefined : typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  if (!body || body.length === 0) return false;

  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  const presented = signatureHeader.trim().replace(/^sha256=/i, '');

  const candidates: Buffer[] = [];
  if (/^[0-9a-f]{64}$/i.test(presented)) candidates.push(Buffer.from(presented, 'hex'));
  if (/^[A-Za-z0-9+/=]+$/.test(presented)) {
    try {
      const decoded = Buffer.from(presented, 'base64');
      if (decoded.length === expected.length) candidates.push(decoded);
    } catch {
      // not base64; the hex candidate still decides
    }
  }

  return candidates.some((candidate) => candidate.length === expected.length && crypto.timingSafeEqual(expected, candidate));
}

/** Extracts the password from a Basic authorization header, if present. */
function basicAuthPassword(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Basic\s+(.+)$/i.exec(header.trim());
  if (!match) return undefined;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    return separator >= 0 ? decoded.slice(separator + 1) : undefined;
  } catch {
    return undefined;
  }
}

function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : undefined;
}

/**
 * Authenticates a Brevo delivery.
 *
 * Order: fail closed when unconfigured, then a presented signature header (if
 * any) must verify, then any documented shared credential must match. A
 * missing credential is `unauthenticated`, never `verified`.
 */
export function verifyBrevoWebhook(input: BrevoVerificationInput): BrevoVerificationOutcome {
  const secret = input.expectedSecret;
  if (!secret) return 'missing_config';

  if (input.signatureHeader) {
    return verifyBrevoSignatureHmac(input.rawBody, input.signatureHeader, secret) ? 'verified' : 'unauthenticated';
  }

  const presentedSecret =
    input.secretHeader ||
    input.querySecret ||
    bearerToken(input.authorizationHeader) ||
    basicAuthPassword(input.authorizationHeader);

  if (!presentedSecret) return 'unauthenticated';
  return safeEqualStrings(presentedSecret, secret) ? 'verified' : 'unauthenticated';
}
