import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { PlatformMfaService, generateTotpSecret, verifyTotpCodeWithStep } from '../src/platform/mfa.service.js';
import { openSecret, sealSecret } from '../src/lib/secret-box.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';

let app: any;
let operator: { token: string; organizationId: string; userId: string; email: string };
let other: { token: string; organizationId: string; userId: string };

function auth(token: string, organizationId: string) {
  return { Authorization: `Bearer ${token}`, 'X-Organization-Id': organizationId };
}

function sessionIdFor(userId: string): string | null {
  try {
    const row = (getDatabase().prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId) as any);
    return row?.id ?? null;
  } catch {
    return null;
  }
}

function currentCodeForSecret(secretBase32: string): string {
  // Test-only TOTP derivation (SHA-1, 30s step) to produce a live code.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secretBase32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const key = Buffer.from(bytes);
  const step = Math.floor(Date.now() / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1000000).padStart(6, '0');
}

describe('MFA step-up hardening', () => {
  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const mk = async (label: string) => {
      const email = `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`.toLowerCase();
      const res = await request(app).post('/api/auth/register').send({
        email,
        password: 'Password123!',
        fullName: `${label} Owner`,
        organizationName: `${label} Goods`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30',
      });
      expect(res.status).toBe(201);
      return { token: res.body.token as string, organizationId: res.body.organization.id as string, userId: res.body.user.id as string, email };
    };
    operator = await mk('MfaOperator');
    other = await mk('MfaOther');
    for (const u of [operator, other]) {
      PlatformAdminService.grant({
        userId: u.userId,
        permissions: ['governance.sources.read', 'governance.sources.manage', 'governance.sources.verify'],
        grantedBy: 'cli',
        reason: 'mfa hardening fixture',
      });
      PlatformMfaService.enroll(u.userId);
    }
  });

  beforeEach(() => {
    resetRateLimiters();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('rejects a replayed TOTP code within the same time-step', () => {
    const db = getDatabase();
    const row = db.prepare('SELECT secret_encrypted FROM platform_admin_mfa WHERE user_id = ?').get(operator.userId) as any;
    const secret = openSecret(row.secret_encrypted)!;
    const code = currentCodeForSecret(secret);
    expect(verifyTotpCodeWithStep(secret, code).ok).toBe(true);
    expect(PlatformMfaService.verifyEnrollmentCode(operator.userId, code)).toBe(true);
    // Same code replayed in the same step must fail (single-use).
    expect(PlatformMfaService.verifyEnrollmentCode(operator.userId, code)).toBe(false);
  });

  it('binds step-up grants to the session that performed them', () => {
    const operatorSession = sessionIdFor(operator.userId);
    const otherSession = sessionIdFor(other.userId);
    expect(operatorSession).toBeTruthy();
    expect(otherSession).toBeTruthy();
    PlatformMfaService.recordChallenge(operator.userId, 'test_binding', operatorSession);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, operatorSession)).toBe(true);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, otherSession)).toBe(false);
    expect(PlatformMfaService.hasRecentMfa(other.userId, operatorSession)).toBe(false);
  });

  it('expires step-up grants after the window', () => {
    const sess = sessionIdFor(operator.userId);
    PlatformMfaService.clearChallenges(operator.userId, sess);
    const id = PlatformMfaService.recordChallenge(operator.userId, 'test_expiry', sess);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, sess)).toBe(true);
    getDatabase().prepare(`UPDATE platform_admin_mfa_challenges SET expires_at = datetime('now', '-1 minute') WHERE id = ?`).run(id);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, sess)).toBe(false);
  });

  it('clears step-up grants on logout without breaking the operator token', async () => {
    // Use a throwaway login session so the fixture token stays valid.
    const login = await request(app).post('/api/auth/login').send({ email: operator.email, password: 'Password123!' });
    expect(login.status).toBe(200);
    const { AuthService } = await import('../src/services/auth.service.js');
    const db = getDatabase();
    const sessRow = db.prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(operator.userId) as any;
    PlatformMfaService.recordChallenge(operator.userId, 'test_logout', sessRow.id);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, sessRow.id)).toBe(true);
    await AuthService.logout(sessRow.id);
    expect(PlatformMfaService.hasRecentMfa(operator.userId, sessRow.id)).toBe(false);
    void login;
  });

  it('locks out after repeated invalid codes', () => {
    const db = getDatabase();
    db.prepare('UPDATE platform_admin_mfa SET failed_attempts = 0, locked_until = NULL WHERE user_id = ?').run(other.userId);
    for (let i = 0; i < 5; i++) {
      expect(PlatformMfaService.verifyEnrollmentCode(other.userId, '000000')).toBe(false);
    }
    expect(() => PlatformMfaService.verifyEnrollmentCode(other.userId, '000000')).toThrow(/Too many failed attempts/);
    db.prepare('UPDATE platform_admin_mfa SET failed_attempts = 0, locked_until = NULL WHERE user_id = ?').run(other.userId);
  });

  it('does not expose secrets through the status endpoint', async () => {
    const sess = sessionIdFor(operator.userId);
    // Ensure no live grant for this session so the endpoint reports recent:false.
    PlatformMfaService.clearChallenges(operator.userId, sess);
    const res = await request(app).get('/api/platform/operations/mfa/status').set(auth(operator.token, operator.organizationId));
    expect(res.status).toBe(200);
    expect(res.body.enrolled).toBe(true);
    expect(res.body.recent).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|otpauth/i);
    void generateTotpSecret;
    void sealSecret;
  });
});
