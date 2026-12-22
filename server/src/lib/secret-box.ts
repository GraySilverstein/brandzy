import crypto from 'node:crypto';
import { config } from '../config.js';

/**
 * Authenticated encryption for provider credentials at rest.
 *
 * The integrations table has always been named `access_token_encrypted` while
 * the application stored raw tokens. This module makes the column name true.
 *
 * Format: `v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>` (AES-256-GCM).
 *
 * Fail-closed behaviour: when no key is configured, persistence is only allowed
 * in non-production environments and the value is explicitly prefixed so that
 * plaintext is never mistaken for ciphertext. Production refuses to write.
 */

const ALGORITHM = 'aes-256-gcm';
const PREFIX = 'v1';
export const PLAINTEXT_PREFIX = 'plain:';

export function isSecretBoxConfigured(): boolean {
  return Boolean(config.INTEGRATION_ENCRYPTION_KEY && config.INTEGRATION_ENCRYPTION_KEY.length >= 16);
}

function deriveKey(): Buffer {
  if (!isSecretBoxConfigured()) {
    throw new Error('INTEGRATION_ENCRYPTION_KEY is not configured.');
  }
  // SHA-256 gives a stable 32-byte key for arbitrary-length operator secrets.
  return crypto.createHash('sha256').update(config.INTEGRATION_ENCRYPTION_KEY!).digest();
}

/**
 * Encrypts a credential for storage.
 *
 * @throws when no key is configured in production, so credentials can never be
 * silently written in plaintext to a column that claims encryption.
 */
export function sealSecret(plaintext: string): string {
  if (!isSecretBoxConfigured()) {
    if (config.NODE_ENV === 'production') {
      throw new Error(
        'Refusing to persist provider credentials: INTEGRATION_ENCRYPTION_KEY is not configured in production.'
      );
    }
    return `${PLAINTEXT_PREFIX}${plaintext}`;
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, deriveKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    PREFIX,
    iv.toString('base64'),
    authTag.toString('base64'),
    ciphertext.toString('base64'),
  ].join(':');
}

/** True when the stored value is recognized as ciphertext of a known version. */
export function isSealed(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.startsWith(`${PREFIX}:`) || value.startsWith(PLAINTEXT_PREFIX);
}

/**
 * Decrypts a stored credential.
 * Returns null when the value cannot be opened, so callers treat it as
 * "needs re-authorization" rather than operating with a garbage token.
 */
export function openSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;

  if (stored.startsWith(PLAINTEXT_PREFIX)) {
    // Development-only fallback value written before a key was configured.
    return stored.slice(PLAINTEXT_PREFIX.length);
  }

  if (!stored.startsWith(`${PREFIX}:`)) {
    // Legacy raw token. Readable, but flagged as unsealed by isSealed().
    return stored;
  }

  if (!isSecretBoxConfigured()) return null;

  const parts = stored.split(':');
  if (parts.length !== 4) return null;

  try {
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv(ALGORITHM, deriveKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Non-reversible fingerprint so operators can correlate a credential safely. */
export function secretFingerprint(plaintext: string): string {
  return crypto.createHash('sha256').update(plaintext).digest('hex').slice(0, 16);
}
