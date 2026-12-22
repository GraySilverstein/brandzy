import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { sealSecret, openSecret } from '../lib/secret-box.js';

const STEP_SECONDS = 30;
const WINDOW_STEPS = 1;
const RECENT_MFA_MINUTES = 30;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function totp(secret: Buffer, counter: bigint): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(counter);
  const hmac = crypto.createHmac('sha1', secret).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1000000).padStart(6, '0');
}

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): boolean {
  return verifyTotpCodeWithStep(secretBase32, code, nowMs).ok;
}

export function verifyTotpCodeWithStep(secretBase32: string, code: string, nowMs = Date.now()): { ok: boolean; step: number | null } {
  const secret = base32Decode(secretBase32);
  const step = Math.floor(nowMs / 1000 / STEP_SECONDS);
  const clean = String(code).replace(/\D/g, '');
  // Check furthest-future first so the stored step is the maximum accepted,
  // preventing a wider window from weakening single-use enforcement.
  for (let d = WINDOW_STEPS; d >= -WINDOW_STEPS; d--) {
    if (totp(secret, BigInt(step + d)) === clean) return { ok: true, step: step + d };
  }
  return { ok: false, step: null };
}

export class PlatformMfaService {
  static isEnrolled(userId: string): boolean {
    const db = getDatabase();
    const row = db.prepare(`SELECT user_id FROM platform_admin_mfa WHERE user_id = ?`).get(userId) as any;
    return Boolean(row);
  }

  static enroll(userId: string): { secret: string } {
    const db = getDatabase();
    if (this.isEnrolled(userId)) throw Object.assign(new Error('MFA is already enrolled for this operator.'), { statusCode: 409 });
    const secret = generateTotpSecret();
    db.prepare(
      `INSERT INTO platform_admin_mfa (user_id, secret_encrypted, enrolled_at, failed_attempts) VALUES (?, ?, datetime('now'), 0)`
    ).run(userId, sealSecret(secret));
    db.prepare(`UPDATE platform_admins SET mfa_enrolled_at = datetime('now') WHERE user_id = ?`).run(userId);
    return { secret };
  }

  static verifyEnrollmentCode(userId: string, code: string): boolean {
    const db = getDatabase();
    const row = db.prepare(`SELECT secret_encrypted, locked_until, failed_attempts, last_used_step FROM platform_admin_mfa WHERE user_id = ?`).get(userId) as any;
    if (!row) throw Object.assign(new Error('MFA is not enrolled. Enroll before verifying.'), { statusCode: 404 });
    if (row.locked_until && Date.parse(String(row.locked_until).replace(' ', 'T') + 'Z') > Date.now()) {
      throw Object.assign(new Error('Too many failed attempts. Try again later.'), { statusCode: 429 });
    }
    const secret = openSecret(row.secret_encrypted);
    if (!secret) throw Object.assign(new Error('MFA secret cannot be opened. Re-enrollment is required.'), { statusCode: 500 });
    const { ok, step } = verifyTotpCodeWithStep(secret, code);
    if (!ok || step == null) {
      const failed = Number(row.failed_attempts ?? 0) + 1;
      db.prepare(`UPDATE platform_admin_mfa SET failed_attempts = ?, locked_until = ${failed >= MAX_FAILED ? `datetime('now', '+${LOCK_MINUTES} minutes')` : 'NULL'} WHERE user_id = ?`).run(failed, userId);
      return false;
    }
    // Single-use: a code from an already-consumed time-step is rejected even
    // though it is cryptographically valid. This defeats replay within the
    // ±1-step clock-drift window.
    const lastUsed = row.last_used_step == null ? null : Number(row.last_used_step);
    if (lastUsed != null && Number.isFinite(lastUsed) && step <= lastUsed) {
      const failed = Number(row.failed_attempts ?? 0) + 1;
      db.prepare(`UPDATE platform_admin_mfa SET failed_attempts = ?, locked_until = ${failed >= MAX_FAILED ? `datetime('now', '+${LOCK_MINUTES} minutes')` : 'NULL'} WHERE user_id = ?`).run(failed, userId);
      return false;
    }
    db.prepare(`UPDATE platform_admin_mfa SET failed_attempts = 0, locked_until = NULL, last_verified_at = datetime('now'), last_used_step = ? WHERE user_id = ?`).run(step, userId);
    return true;
  }

  /** Record a successful step-up challenge (called after code verification). Bound to the session when known. */
  static recordChallenge(userId: string, purpose = 'privileged_action', sessionId?: string | null): string {
    const db = getDatabase();
    const id = crypto.randomUUID();
    try {
      db.prepare(
        `INSERT INTO platform_admin_mfa_challenges (id, user_id, purpose, session_id, expires_at) VALUES (?, ?, ?, ?, datetime('now', '+${RECENT_MFA_MINUTES} minutes'))`
      ).run(id, userId, purpose, sessionId ?? null);
    } catch {
      // Migration 031 predates some dev DBs: fall back to the pre-binding shape.
      db.prepare(
        `INSERT INTO platform_admin_mfa_challenges (id, user_id, purpose, expires_at) VALUES (?, ?, ?, datetime('now', '+${RECENT_MFA_MINUTES} minutes'))`
      ).run(id, userId, purpose);
    }
    db.prepare(`UPDATE platform_admin_mfa SET last_verified_at = datetime('now') WHERE user_id = ?`).run(userId);
    return id;
  }

  static verifyCodeAndChallenge(userId: string, code: string, purpose = 'privileged_action', sessionId?: string | null): boolean {
    const ok = this.verifyEnrollmentCode(userId, code);
    if (!ok) return false;
    this.recordChallenge(userId, purpose, sessionId);
    return true;
  }

  static hasRecentMfa(userId: string, sessionId?: string | null): boolean {
    const db = getDatabase();
    // Session-bound step-up: a challenge granted to one session never satisfies
    // another. Firebase sessions (fb_<uid>) carry a synthetic id; they are
    // still bound by the same rule, which is safe because the id is stable
    // per Firebase user and the underlying ID token expires within ~1 hour.
    if (sessionId) {
      try {
        const row = db
          .prepare(
            `SELECT id FROM platform_admin_mfa_challenges WHERE user_id = ? AND session_id = ? AND verified_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC LIMIT 1`
          )
          .get(userId, sessionId) as any;
        if (row) return true;
      } catch {
        /* pre-031 shape: fall through to the user-level check */
      }
      return false;
    }
    const row = db
      .prepare(
        `SELECT id FROM platform_admin_mfa_challenges WHERE user_id = ? AND verified_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId) as any;
    // Challenges are single-row grants: recordChallenge inserts an unexpired row.
    // verified_at is reserved for future consume-once semantics.
    if (row) return true;
    // Fallback: last_verified_at within window (e.g. verified during enrollment flow).
    const mfa = db.prepare(`SELECT last_verified_at FROM platform_admin_mfa WHERE user_id = ?`).get(userId) as any;
    if (!mfa?.last_verified_at) return false;
    const t = Date.parse(String(mfa.last_verified_at).replace(' ', 'T') + 'Z');
    if (Number.isNaN(t)) return false;
    return Date.now() - t < RECENT_MFA_MINUTES * 60_000;
  }

  static requireRecentMfa(userId: string, sessionId?: string | null): void {
    if (!this.isEnrolled(userId)) {
      throw Object.assign(new Error('MFA enrollment is required before privileged governance actions.'), { statusCode: 403, code: 'MFA_REQUIRED' });
    }
    if (!this.hasRecentMfa(userId, sessionId)) {
      throw Object.assign(new Error('A recent MFA verification is required. Verify your authenticator code first.'), { statusCode: 403, code: 'MFA_STEP_UP_REQUIRED' });
    }
  }

  /** Invalidate step-up grants: called on logout, rotation, revocation and password reset. */
  static clearChallenges(userId: string, sessionId?: string | null): void {
    try {
      const db = getDatabase();
      if (sessionId) {
        try {
          db.prepare(`DELETE FROM platform_admin_mfa_challenges WHERE user_id = ? AND session_id = ?`).run(userId, sessionId);
          return;
        } catch {
          /* pre-031 shape has no session_id column */
        }
      }
      db.prepare(`DELETE FROM platform_admin_mfa_challenges WHERE user_id = ?`).run(userId);
    } catch {
      /* challenge cleanup is best-effort; auth must not fail because of it */
    }
  }
}
