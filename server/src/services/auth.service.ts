import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getDb, runTransaction } from '../db/connection.js';
import { config } from '../config.js';
import { AppError } from '../middleware/errorHandler.js';
import { AuditService } from './audit.service.js';
import { FirestoreService } from './firestore.service.js';
import type { Role } from '../types/index.js';

export class AuthService {
  public static async register(data: {
    email: string;
    password: string;
    fullName: string;
    organizationName: string;
    termsAccepted?: boolean;
    termsVersion?: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const db = getDb();
    // Server-side terms acceptance: frontend checkbox alone is never trusted.
    if (data.termsAccepted !== true || !data.termsVersion) {
      throw new AppError(400, 'TERMS_ACCEPTANCE_REQUIRED', 'You must accept the current Terms of Service to create an account.');
    }
    if (data.termsVersion !== config.TERMS_CURRENT_VERSION) {
      throw new AppError(400, 'TERMS_VERSION_MISMATCH', `Terms version '${data.termsVersion}' is not current. Please accept ${config.TERMS_CURRENT_VERSION}.`);
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email.toLowerCase().trim());
    if (existing) {
      throw new AppError(409, 'USER_EXISTS', 'A user with this email address already exists');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(data.password, salt);

    const userId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const membershipId = crypto.randomUUID();
    const profileId = crypto.randomUUID();
    const slug = data.organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `org-${Date.now()}`;

    runTransaction(db, () => {
      // 1. Create Organization
      db.prepare(
        `INSERT INTO organizations (id, name, slug, tier) VALUES (?, ?, ?, 'starter')`
      ).run(orgId, data.organizationName, `${slug}-${orgId.substring(0, 6)}`);

      // 2. Create User
      db.prepare(
        `INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)`
      ).run(userId, data.email.toLowerCase().trim(), passwordHash, data.fullName);

      // 3. Create Owner Membership
      db.prepare(
        `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'active')`
      ).run(membershipId, orgId, userId);

      // 4. Initialize Canonical Business Profile (Version 1)
      db.prepare(
        `INSERT INTO business_profiles 
         (id, organization_id, version, business_name, updated_by)
         VALUES (?, ?, 1, ?, ?)`
      ).run(profileId, orgId, data.organizationName, userId);

      // 5. Record versioned terms acceptance (server-side proof, privacy-preserving).
      const termsVersion: string = data.termsVersion as string;
      const ipAddr: string | null = (data.ipAddress as string | undefined) || null;
      const ua: string | null = ((data.userAgent as string | undefined) || '').slice(0, 200) || null;
      db.prepare(
        `INSERT INTO terms_acceptances (id, user_id, organization_id, terms_version, ip_address, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), userId, orgId, termsVersion, ipAddr, ua);
    });

    AuditService.log({
      organizationId: orgId,
      userId,
      action: 'ORGANIZATION_REGISTERED',
      entityType: 'organization',
      entityId: orgId,
      details: { organizationName: data.organizationName, email: data.email, termsVersion: data.termsVersion },
    });
    AuditService.log({
      organizationId: orgId,
      userId,
      action: 'auth.terms_accepted',
      entityType: 'user',
      entityId: userId,
      details: { termsVersion: data.termsVersion },
    });

    this.pruneExpiredSessions();
    const token = this.generateToken(userId, data.email.toLowerCase().trim(), data.fullName, orgId, 'owner');
    this.recordSession(userId, orgId, token);

    return {
      token,
      user: { id: userId, email: data.email.toLowerCase().trim(), fullName: data.fullName },
      organization: { id: orgId, name: data.organizationName, role: 'owner' as Role },
    };
  }

  public static async login(data: { email: string; password: string; organizationId?: string }) {
    const db = getDb();
    const user = db
      .prepare('SELECT id, email, password_hash, full_name FROM users WHERE email = ?')
      .get(data.email.toLowerCase().trim()) as any;

    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const isValid = await bcrypt.compare(data.password, user.password_hash);
    if (!isValid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    // Determine target organization (closed workspaces are never selected).
    let membershipQuery = `
      SELECT m.organization_id, m.role, o.name as org_name
      FROM memberships m
      JOIN organizations o ON m.organization_id = o.id
      WHERE m.user_id = ? AND m.status = 'active' AND o.status = 'active'
    `;
    const params: any[] = [user.id];

    if (data.organizationId) {
      membershipQuery += ' AND m.organization_id = ?';
      params.push(data.organizationId);
    } else {
      membershipQuery += ' ORDER BY m.created_at ASC LIMIT 1';
    }

    const membership = db.prepare(membershipQuery).get(...params) as any;
    if (!membership) {
      throw new AppError(403, 'NO_ACTIVE_MEMBERSHIP', 'No active organization membership found for this user');
    }

    this.pruneExpiredSessions();
    const token = this.generateToken(user.id, user.email, user.full_name, membership.organization_id, membership.role);
    this.recordSession(user.id, membership.organization_id, token);

    return {
      token,
      user: { id: user.id, email: user.email, fullName: user.full_name },
      organization: { id: membership.organization_id, name: membership.org_name, role: membership.role as Role },
    };
  }

  /**
   * Firebase exchange: verify the Firebase ID token server-side (Admin SDK),
   * provision the Brandzy user row without ever trusting the browser's claims,
   * ensure an active organization membership, then issue a native Brandzy
   * session. The browser receives the session via HttpOnly cookie; the
   * Firebase token itself is never stored as the application session.
   */
  public static async exchangeFirebaseSession(decoded: { uid: string; email?: string; name?: string }) {
    const db = getDb();
    const fbUid = decoded.uid;
    if (!fbUid) {
      throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Firebase token payload did not contain a valid user identity (uid)');
    }
    const fbEmail = (decoded.email || '').toLowerCase().trim();
    const fbName = decoded.name || fbEmail.split('@')[0] || 'Brandzy Operator';

    let userRow = db
      .prepare('SELECT id, email, full_name FROM users WHERE id = ?')
      .get(fbUid) as { id: string; email: string; full_name: string } | undefined;

    if (!userRow) {
      if (fbEmail) {
        const conflict = db
          .prepare('SELECT id, email FROM users WHERE email = ? AND id != ?')
          .get(fbEmail, fbUid) as { id: string; email: string } | undefined;
        if (conflict) {
          throw new AppError(409, 'ACCOUNT_PROVIDER_CONFLICT', 'An existing account is already associated with this email address under a different identity.');
        }
      }
      try {
        db.prepare('INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)').run(
          fbUid,
          fbEmail,
          'FIREBASE_AUTH_MANAGED',
          fbName
        );
        userRow = { id: fbUid, email: fbEmail, full_name: fbName };
      } catch {
        userRow = db.prepare('SELECT id, email, full_name FROM users WHERE id = ?').get(fbUid) as any;
      }
    }

    let membership = db
      .prepare(
        `SELECT m.organization_id, m.role, o.name as org_name
         FROM memberships m JOIN organizations o ON m.organization_id = o.id
         WHERE m.user_id = ? AND m.status = 'active' AND o.status = 'active' ORDER BY m.created_at ASC LIMIT 1`
      )
      .get(fbUid) as { organization_id: string; role: Role; org_name: string } | undefined;

    if (!membership) {
      const orgId = crypto.randomUUID();
      const orgName = fbName ? `${fbName}'s Business` : 'My Business';
      const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `org-${Date.now()}`;
      runTransaction(db, () => {
        db.prepare(`INSERT INTO organizations (id, name, slug, tier) VALUES (?, ?, ?, 'starter')`).run(
          orgId,
          orgName,
          `${slug}-${orgId.substring(0, 6)}`
        );
        db.prepare(`INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'active')`).run(
          crypto.randomUUID(),
          orgId,
          fbUid
        );
      });
      membership = { organization_id: orgId, role: 'owner', org_name: orgName };
    }

    this.pruneExpiredSessions();
    const token = this.generateToken(fbUid, userRow?.email || fbEmail, userRow?.full_name || fbName, membership.organization_id, membership.role);
    this.recordSession(fbUid, membership.organization_id, token);
    return {
      token,
      user: { id: fbUid, email: userRow?.email || fbEmail, fullName: userRow?.full_name || fbName },
      organization: { id: membership.organization_id, name: membership.org_name, role: membership.role as Role },
    };
  }

  /**
   * Password reset, step 1: mint a single-use hashed token. Always succeeds
   * from the caller's perspective (no account enumeration); delivery itself
   * goes through the email queue and fails closed when unconfigured.
   */
  public static async requestPasswordReset(
    email: string,
    correlationId?: string
  ): Promise<{ delivered: boolean; deliveryConfigured: boolean }> {
    const db = getDb();
    // Platform-level capability, not per-account: reporting it cannot be used to
    // learn whether an address has an account.
    const { EmailService: EmailCapability } = await import('./email.service.js');
    // A reset link is only usable when it points at a public origin: without one
    // the URL would be relative and resolve against the recipient's mail client.
    const deliveryConfigured = EmailCapability.isConfigured() && Boolean(config.APP_ORIGIN);
    const user = db
      .prepare('SELECT id, email FROM users WHERE email = ?')
      .get(email.toLowerCase().trim()) as { id: string; email: string } | undefined;
    if (!user) return { delivered: false, deliveryConfigured };

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    runTransaction(db, () => {
      db.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL`).run(user.id);
      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, datetime('now', '+60 minutes'))`
      ).run(crypto.randomUUID(), user.id, tokenHash);
    });

    const requesterOrg = db
      .prepare(`SELECT organization_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`)
      .get(user.id) as { organization_id: string } | undefined;
    // Audit rows are tenant-scoped by FK: users without any org are rare
    // (deleted orgs); skip the audit row rather than violating integrity.
    if (requesterOrg) {
      AuditService.log({
        organizationId: requesterOrg.organization_id,
        userId: user.id,
        action: 'auth.password_reset_requested',
        entityType: 'user',
        entityId: user.id,
        correlationId,
        details: {},
      });
    }

    // Dynamic import avoids a hard email dependency at module load.
    const { EmailService } = await import('./email.service.js');
    if (!deliveryConfigured) {
      console.warn(
        '[AUTH] Password reset requested but delivery is unconfigured (BREVO_API_KEY / BREVO_SENDER_EMAIL / APP_ORIGIN); token minted, no delivery.'
      );
      return { delivered: false, deliveryConfigured };
    }
    const resetUrl = `${config.APP_ORIGIN.replace(/\/$/, '')}/reset-password?token=${rawToken}`;
    const membership = db
      .prepare(`SELECT organization_id FROM memberships WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1`)
      .get(user.id) as { organization_id: string } | undefined;
    // background_jobs.organization_id is a tenant FK: never queue under a
    // synthetic org. Orphaned users keep a usable token; delivery is logged.
    if (!membership) return { delivered: false, deliveryConfigured };
    EmailService.queueEmail(membership.organization_id, {
      to: user.email,
      template: 'password_reset',
      vars: { resetUrl },
    }, { userId: user.id, correlationId });
    return { delivered: true, deliveryConfigured };
  }

  /** Password reset, step 2: consume the token, set the new password, revoke sessions. */
  public static async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const db = getDb();
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const row = db
      .prepare(`SELECT user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?`)
      .get(tokenHash) as { user_id: string; expires_at: string; used_at: string | null } | undefined;
    if (!row || row.used_at) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'This reset link is invalid or has already been used.');
    }
    const expired = db.prepare(`SELECT datetime('now') > ? AS e`).get(row.expires_at) as { e: number };
    if (expired.e) {
      throw new AppError(400, 'RESET_TOKEN_EXPIRED', 'This reset link has expired. Request a new one.');
    }
    if (newPassword.length < 8) {
      throw new AppError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
    }
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(newPassword, salt);
    runTransaction(db, () => {
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, row.user_id);
      db.prepare(`UPDATE password_reset_tokens SET used_at = datetime('now') WHERE token_hash = ?`).run(tokenHash);
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
      try {
        db.prepare(`DELETE FROM platform_admin_mfa_challenges WHERE user_id = ?`).run(row.user_id);
      } catch {
        /* pre-031 dev DBs */
      }
    });
    const completedOrg = db
      .prepare(`SELECT organization_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`)
      .get(row.user_id) as { organization_id: string } | undefined;
    if (completedOrg) {
      AuditService.log({
        organizationId: completedOrg.organization_id,
        userId: row.user_id,
        action: 'auth.password_reset_completed',
        entityType: 'user',
        entityId: row.user_id,
        details: {},
      });
    }
  }

  public static async logout(sessionOrToken: string): Promise<void> {
    const db = getDb();
    const tokenHash = crypto.createHash('sha256').update(sessionOrToken).digest('hex');
    const session = db.prepare('SELECT id, user_id FROM sessions WHERE id = ? OR token_hash = ?').get(sessionOrToken, tokenHash) as
      | { id: string; user_id: string }
      | undefined;
    db.prepare('DELETE FROM sessions WHERE id = ? OR token_hash = ?').run(sessionOrToken, tokenHash);
    if (session) {
      const { PlatformMfaService } = await import('../platform/mfa.service.js');
      PlatformMfaService.clearChallenges(session.user_id, session.id);
    }
  }

  public static async saveEarlyAccessLead(
    data: { email: string; fullName?: string; company?: string; useCase?: string; businessName?: string; ipAddress?: string },
    correlationId?: string
  ) {
    const db = getDb();
    const id = `lead_${crypto.randomUUID()}`;
    const cleanEmail = data.email.toLowerCase().trim();
    const bName = data.company || data.businessName || data.fullName || 'Prospective Merchant';

    // Check for recent duplicate submission (within 60 seconds)
    const recentDuplicate = db
      .prepare(
        `SELECT id, email, business_name FROM early_access_leads 
         WHERE email = ? AND created_at > datetime('now', '-60 seconds') LIMIT 1`
      )
      .get(cleanEmail) as { id: string; email: string; business_name: string } | undefined;

    if (recentDuplicate) {
      return {
        id: recentDuplicate.id,
        email: recentDuplicate.email,
        businessName: recentDuplicate.business_name,
        status: 'already_captured',
        store: FirestoreService.isAvailable() ? 'firestore' : 'sqlite_development',
      };
    }

    // Always maintain SQLite local persistence for audit & local dev
    db.prepare(`
      INSERT INTO early_access_leads (id, business_name, email, source, ip_address)
      VALUES (?, ?, ?, 'landing_modal', ?)
    `).run(id, bName, cleanEmail, data.ipAddress || null);

    // If Firestore is configured, persist to Cloud Firestore as primary cloud store
    let primaryStore = 'sqlite_development';
    if (FirestoreService.isAvailable()) {
      const fbResult = await FirestoreService.recordEarlyAccessLead({
        id,
        businessName: bName,
        email: cleanEmail,
        source: 'landing_modal',
        ipAddress: data.ipAddress,
      });
      if (fbResult.recorded) {
        primaryStore = 'firestore';
      }
    }

    return {
      id,
      email: cleanEmail,
      businessName: bName,
      status: 'captured',
      store: primaryStore,
    };
  }

  public static getMe(userId: string, organizationId?: string) {
    const db = getDb();
    const user = db.prepare('SELECT id, email, full_name, avatar_url, created_at FROM users WHERE id = ?').get(userId) as any;

    let targetOrgId = organizationId;
    if (!targetOrgId) {
      const primaryMembership = db
        .prepare(
          `SELECT m.organization_id FROM memberships m
           JOIN organizations o ON o.id = m.organization_id
           WHERE m.user_id = ? AND m.status = 'active' AND o.status = 'active' ORDER BY m.created_at ASC LIMIT 1`
        )
        .get(userId) as { organization_id: string } | undefined;
      targetOrgId = primaryMembership?.organization_id;
    }

    const membership = targetOrgId
      ? (db.prepare('SELECT role, status FROM memberships WHERE organization_id = ? AND user_id = ?').get(targetOrgId, userId) as any)
      : null;
    // Only an active member may see an organization's details or their role there.
    const activeMembership = membership?.status === 'active' ? membership : null;
    const org = activeMembership && targetOrgId
      ? (db.prepare('SELECT id, name, slug, tier, status FROM organizations WHERE id = ?').get(targetOrgId) as any)
      : null;

    const allMemberships = db
      .prepare(
        `SELECT o.id, o.name, o.slug, o.tier, o.status, m.role
         FROM memberships m
         JOIN organizations o ON m.organization_id = o.id
         WHERE m.user_id = ? AND m.status = 'active'`
      )
      .all(userId) as any[];

    return {
      user,
      currentOrganization: org,
      currentRole: activeMembership?.role,
      organizations: allMemberships,
    };
  }

  private static generateToken(userId: string, email: string, fullName: string, organizationId: string, role: Role): string {
    return jwt.sign(
      { userId, email, fullName, organizationId, role, jti: crypto.randomUUID() },
      config.JWT_SECRET,
      { expiresIn: config.JWT_EXPIRES_IN as any }
    );
  }

  /** Rotate the current native session: issue a fresh token and revoke the presented one atomically. */
  public static rotateSession(currentSessionId: string, userId: string): { token: string; sessionId: string } {
    const db = getDb();
    const row = db.prepare('SELECT id, user_id, organization_id FROM sessions WHERE id = ?').get(currentSessionId) as
      | { id: string; user_id: string; organization_id: string }
      | undefined;
    if (!row || row.user_id !== userId) {
      throw new AppError(401, 'SESSION_REVOKED', 'Session has expired or was revoked. Please log in again.');
    }
    const membership = db.prepare(
      `SELECT m.role, o.name as org_name FROM memberships m JOIN organizations o ON m.organization_id = o.id
       WHERE m.organization_id = ? AND m.user_id = ? AND m.status = 'active'`
    ).get(row.organization_id, userId) as { role: Role; org_name: string } | undefined;
    if (!membership) {
      throw new AppError(403, 'NO_ACTIVE_MEMBERSHIP', 'No active organization membership found for this user');
    }
    const user = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(userId) as
      | { email: string; full_name: string }
      | undefined;
    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    const token = this.generateToken(userId, user.email, user.full_name, row.organization_id, membership.role);
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const newId = crypto.randomUUID();
    // Parameterize the expiry offset: SQLite datetime modifier cannot bind '? days'.
    const days = Math.max(1, Math.floor(config.SESSION_MAX_AGE_DAYS));
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO sessions (id, user_id, organization_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?, datetime('now', ?))`
      ).run(newId, userId, row.organization_id, tokenHash, `+${days} days`);
      db.prepare('DELETE FROM sessions WHERE id = ?').run(currentSessionId);
      try {
        db.prepare(`DELETE FROM platform_admin_mfa_challenges WHERE user_id = ? AND session_id = ?`).run(userId, currentSessionId);
      } catch {
        /* pre-031 dev DBs */
      }
    });
    return { token, sessionId: newId };
  }

  /** Email verification: mint a single-use hashed token (24h). Throttled to 5/hour per user. */
  public static async requestEmailVerification(email: string, correlationId?: string): Promise<{ delivered: boolean }> {
    const db = getDb();
    const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(email.toLowerCase().trim()) as { id: string; email: string } | undefined;
    if (!user) return { delivered: false };
    const recent = db.prepare(`SELECT COUNT(*) as c FROM email_verification_tokens WHERE user_id = ? AND created_at > datetime('now', '-1 hour')`).get(user.id) as { c: number };
    if ((recent?.c || 0) >= 5) {
      throw new AppError(429, 'VERIFICATION_THROTTLED', 'Too many verification requests. Try again later.');
    }
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    runTransaction(db, () => {
      db.prepare(`DELETE FROM email_verification_tokens WHERE user_id = ? AND used_at IS NULL`).run(user.id);
      db.prepare(`INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+24 hours'))`).run(crypto.randomUUID(), user.id, tokenHash);
    });
    const membership = db.prepare(`SELECT organization_id FROM memberships WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1`).get(user.id) as { organization_id: string } | undefined;
    if (membership) {
      AuditService.log({ organizationId: membership.organization_id, userId: user.id, action: 'auth.verification_requested', entityType: 'user', entityId: user.id, correlationId, details: {} });
    }
    const { EmailService } = await import('./email.service.js');
    // Same rule as password reset: a verification link without a public origin
    // would be relative and resolve against the recipient's mail client.
    if (!EmailService.isConfigured() || !config.APP_ORIGIN) {
      console.warn('[AUTH] Email verification requested but delivery is unconfigured (BREVO_API_KEY / BREVO_SENDER_EMAIL / APP_ORIGIN); token minted, no delivery.');
      return { delivered: false };
    }
    if (!membership) return { delivered: false };
    const verifyUrl = `${config.APP_ORIGIN.replace(/\/$/, '')}/verify-email?token=${rawToken}`;
    EmailService.queueEmail(membership.organization_id, { to: user.email, template: 'welcome', vars: { businessName: 'Brandzy', verifyUrl } } as any, { userId: user.id, correlationId });
    return { delivered: true };
  }

  public static async verifyEmail(rawToken: string): Promise<void> {
    const db = getDb();
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const row = db.prepare(`SELECT user_id, expires_at, used_at FROM email_verification_tokens WHERE token_hash = ?`).get(tokenHash) as { user_id: string; expires_at: string; used_at: string | null } | undefined;
    if (!row || row.used_at) throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'This verification link is invalid or already used.');
    const expired = db.prepare(`SELECT datetime('now') > ? AS e`).get(row.expires_at) as { e: number };
    if (expired.e) throw new AppError(400, 'VERIFICATION_TOKEN_EXPIRED', 'This verification link has expired. Request a new one.');
    runTransaction(db, () => {
      try { db.prepare(`UPDATE users SET email_verified = 1 WHERE id = ?`).run(row.user_id); } catch { /* column may predate migration on old dev DBs */ }
      db.prepare(`UPDATE email_verification_tokens SET used_at = datetime('now') WHERE token_hash = ?`).run(tokenHash);
    });
    const org = db.prepare(`SELECT organization_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`).get(row.user_id) as { organization_id: string } | undefined;
    if (org) AuditService.log({ organizationId: org.organization_id, userId: row.user_id, action: 'auth.email_verified', entityType: 'user', entityId: row.user_id, details: {} });
  }

  /** Change password with current-password reauthentication; revokes other sessions. */
  public static async changePassword(userId: string, currentPassword: string, newPassword: string, keepSessionId?: string): Promise<void> {
    const db = getDb();
    const user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(userId) as { id: string; password_hash: string } | undefined;
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');
    if (user.password_hash === 'FIREBASE_AUTH_MANAGED' || user.password_hash === 'FIREVOO_AUTH_MANAGED') {
      throw new AppError(400, 'FEDERATED_PASSWORD_CHANGE', 'This account signs in with Firebase. Use password reset to set a new password.');
    }
    if (user.password_hash === 'REDACTED') throw new AppError(400, 'ACCOUNT_ALREADY_DELETED', 'This account has already been deleted.');
    if (!newPassword || newPassword.length < 8) throw new AppError(400, 'WEAK_PASSWORD', 'New password must be at least 8 characters long.');
    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    if (!ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
    const hash = await bcrypt.hash(newPassword, 12);
    runTransaction(db, () => {
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, userId);
      if (keepSessionId) {
        db.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).run(userId, keepSessionId);
      } else {
        db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
      }
    });
    const org = db.prepare(`SELECT organization_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`).get(userId) as { organization_id: string } | undefined;
    if (org) AuditService.log({ organizationId: org.organization_id, userId, action: 'auth.password_changed', entityType: 'user', entityId: userId, details: {} });
  }

  /** List active sessions for the settings security view (no token hashes). */
  public static listSessions(userId: string) {
    const db = getDb();
    return db
      .prepare(`SELECT id, organization_id, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC`)
      .all(userId);
  }

  /** Revoke one session; the current session must use logout instead. */
  public static revokeSession(userId: string, sessionId: string, currentSessionId?: string): void {
    if (currentSessionId && sessionId === currentSessionId) {
      throw new AppError(400, 'CANNOT_REVOKE_CURRENT_SESSION', 'Use sign out to end the current session.');
    }
    const db = getDb();
    const row = db.prepare(`SELECT id FROM sessions WHERE id = ? AND user_id = ?`).get(sessionId, userId) as { id: string } | undefined;
    if (!row) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
    const org = db.prepare(`SELECT organization_id FROM memberships WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`).get(userId) as { organization_id: string } | undefined;
    if (org) AuditService.log({ organizationId: org.organization_id, userId, action: 'auth.session_revoked', entityType: 'session', entityId: sessionId, details: {} });
  }

  /** Self-service account deletion: reauthenticate, revoke, anonymize via DSR erasure. */
  public static async deleteAccount(userId: string, password: string, correlationId?: string): Promise<{ status: string }> {
    const db = getDb();
    const user = db.prepare('SELECT id, email, password_hash FROM users WHERE id = ?').get(userId) as { id: string; email: string; password_hash: string } | undefined;
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');
    if (user.password_hash === 'FIREVOO_AUTH_MANAGED' || user.password_hash === 'FIREBASE_AUTH_MANAGED') {
      throw new AppError(400, 'REAUTHENTICATION_REQUIRED', 'Federated accounts must delete via organization owner.');
    }
    if (user.password_hash === 'REDACTED') throw new AppError(400, 'ACCOUNT_ALREADY_DELETED', 'This account has already been deleted.');
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Password confirmation failed.');
    const memberships = db.prepare(`SELECT organization_id FROM memberships WHERE user_id = ? AND status = 'active'`).all(userId) as { organization_id: string }[];
    const { privacyService } = await import('./privacy.service.js');
    for (const m of memberships) {
      const dsr = await privacyService.submitDataSubjectRequest(m.organization_id, userId, 'erasure', { via: 'self_service_account_deletion' }, correlationId);
      await privacyService.executeErasureRequest(m.organization_id, dsr.id, userId, correlationId);
      try { db.prepare(`DELETE FROM memberships WHERE organization_id = ? AND user_id = ?`).run(m.organization_id, userId); } catch { /* already handled by erasure */ }
    }
    runTransaction(db, () => {
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
      try { db.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ?`).run(userId); } catch { /* ignore */ }
      try { db.prepare(`DELETE FROM email_verification_tokens WHERE user_id = ?`).run(userId); } catch { /* ignore */ }
      try { db.prepare(`DELETE FROM platform_admin_mfa_challenges WHERE user_id = ?`).run(userId); } catch { /* ignore */ }
    });
    if (memberships[0]) AuditService.log({ organizationId: memberships[0].organization_id, userId, action: 'auth.account_deleted', entityType: 'user', entityId: userId, correlationId, details: { orgs: memberships.length } });
    return { status: 'deleted' };
  }

  private static pruneExpiredSessions(): void {
    try {
      const db = getDb();
      db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
      try {
        const idleMin = Math.max(0, Math.floor((config as any).SESSION_IDLE_TIMEOUT_MINUTES ?? 30));
        if (idleMin > 0) db.prepare("DELETE FROM sessions WHERE idle_expires_at IS NOT NULL AND idle_expires_at <= datetime('now')").run();
      } catch { /* column may predate migration */ }
    } catch {
      // Pruning is best-effort; authentication must not fail because of it.
    }
  }

  private static recordSession(userId: string, organizationId: string, token: string): void {
    const db = getDb();
    const id = crypto.randomUUID();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const days = Math.max(1, Math.floor(config.SESSION_MAX_AGE_DAYS));
    const idleMin = Math.max(0, Math.floor((config as any).SESSION_IDLE_TIMEOUT_MINUTES ?? 30));
    const idleClause = idleMin > 0 ? `, datetime('now', '+${idleMin} minutes')` : `, NULL`;
    try {
      db.prepare(
        `INSERT INTO sessions (id, user_id, organization_id, token_hash, expires_at, last_seen_at, idle_expires_at)
         VALUES (?, ?, ?, ?, datetime('now', ?), datetime('now')${idleClause})`
      ).run(id, userId, organizationId, tokenHash, `+${days} days`);
    } catch {
      db.prepare(
        `INSERT INTO sessions (id, user_id, organization_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?, datetime('now', ?))`
      ).run(id, userId, organizationId, tokenHash, `+${days} days`);
    }
  }
}

export const authService = AuthService;


