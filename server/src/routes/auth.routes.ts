import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authService } from '../services/auth.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { validateBody } from '../middleware/validation.js';
import { createRateLimiter, sha256Hex } from '../middleware/rate-limit.js';
import { setSessionCookies, clearSessionCookies, generateCsrfToken, isTrustedOrigin } from '../lib/cookies.js';
import { getAdminAuth } from '../lib/firebase-admin.js';
import { config } from '../config.js';

const router = Router();

// Fixed-window limiters. Buckets are per-process memory: sufficient for a
// single instance, but a multi-replica deployment must front this with a
// shared store for global enforcement.
const loginIpLimiter = createRateLimiter({
  windowMs: () => config.AUTH_LOGIN_WINDOW_MS,
  max: () => config.AUTH_LOGIN_IP_MAX,
  prefix: 'login_ip',
});
// Per-account bucket prevents bypass by rotating usernames/IPs. Account
// buckets only throttle, never lock: the threshold is separate from the IP
// bucket so a distributed attack cannot lock out a legitimate account.
const loginAcctLimiter = createRateLimiter({
  windowMs: () => config.AUTH_LOGIN_WINDOW_MS,
  max: () => config.AUTH_LOGIN_ACCOUNT_MAX,
  prefix: 'login_acct',
  extraKeys: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    return email ? [`acct:${sha256Hex(email)}`] : [];
  },
});

const registerLimiter = createRateLimiter({
  windowMs: () => config.AUTH_REGISTER_WINDOW_MS,
  max: () => config.AUTH_REGISTER_IP_MAX,
  prefix: 'register_ip',
});

const forgotLimiter = createRateLimiter({
  windowMs: () => config.AUTH_LOGIN_WINDOW_MS,
  max: () => config.AUTH_LOGIN_IP_MAX,
  prefix: 'forgot_ip',
});

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2),
  organizationName: z.string().min(2),
  termsAccepted: z.literal(true, { message: 'You must accept the Terms of Service.' }),
  termsVersion: z.string().min(1),
});

const ForgotSchema = z.object({
  email: z.string().email(),
});

const ResetSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(8),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const EarlyAccessSchema = z.object({
  email: z.string().email(),
  fullName: z.string().optional(),
  company: z.string().optional(),
  useCase: z.string().optional(),
});

// POST /api/auth/register — terms acceptance is required server-side.
router.post('/register', registerLimiter, validateBody(RegisterSchema), async (req: Request, res: Response) => {
  try {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN_ORIGIN', message: 'This origin is not permitted.', correlationId: req.correlationId } });
      return;
    }
    const result = await authService.register({
      ...req.body,
      ipAddress: req.ip || req.socket.remoteAddress,
      userAgent: req.header('user-agent'),
    });
    const csrfToken = setSessionCookies(res, req, result.token);
    res.status(201).json({ ...result, csrfToken });
  } catch (err: any) {
    const statusCode = err.statusCode || 400;
    res.status(statusCode).json({
      success: false,
      error: {
        code: err.code || 'REGISTRATION_FAILED',
        message: err.message,
        correlationId: req.correlationId,
      },
    });
  }
});

// POST /api/auth/login
router.post('/login', loginIpLimiter, loginAcctLimiter, validateBody(LoginSchema), async (req: Request, res: Response) => {
  try {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN_ORIGIN', message: 'This origin is not permitted.', correlationId: req.correlationId } });
      return;
    }
    const result = await authService.login({
      email: req.body.email,
      password: req.body.password,
    });
    const csrfToken = setSessionCookies(res, req, result.token);
    res.json({ ...result, csrfToken });
  } catch (err: any) {
    const statusCode = err.statusCode || 401;
    res.status(statusCode).json({
      success: false,
      error: {
        code: err.code || 'INVALID_CREDENTIALS',
        message: err.message,
        correlationId: req.correlationId,
      },
    });
  }
});

// POST /api/auth/rotate — reauthentication rotation: the presented session is
// revoked and a fresh token is issued. Clients must store the new token.
router.post('/rotate', authenticateUser, async (req: Request, res: Response) => {
  try {
    const sessionId = req.user?.sessionId;
    const userId = req.user?.userId || req.user?.id;
    if (!sessionId || !userId || sessionId.startsWith('fb_')) {
      res.status(400).json({
        success: false,
        error: {
          code: 'ROTATION_NOT_SUPPORTED',
          message: 'Only native sessions can be rotated',
          correlationId: req.correlationId,
        },
      });
      return;
    }
    const result = await authService.rotateSession(sessionId, userId);
    const csrfToken = setSessionCookies(res, req, result.token);
    res.json({ token: result.token, csrfToken });
  } catch (err: any) {
    res.status(err.statusCode || 401).json({
      success: false,
      error: { code: err.code || 'ROTATION_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

// GET /api/auth/csrf — mints/refreshes the double-submit CSRF cookie for an
// existing cookie session (or an anonymous visitor preparing to log in).
router.get('/csrf', (_req: Request, res: Response) => {
  const csrfToken = generateCsrfToken();
  const secure = config.NODE_ENV === 'production';
  const existing = res.getHeader('Set-Cookie');
  const cookies: string[] = Array.isArray(existing) ? existing.map(String) : existing ? [String(existing)] : [];
  cookies.push(`brandzy_csrf=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax;${secure ? ' Secure;' : ''} Max-Age=${7 * 24 * 60 * 60}`);
  res.setHeader('Set-Cookie', cookies);
  res.json({ csrfToken });
});

// POST /api/auth/firebase/exchange — verifies the Firebase ID token
// server-side via the Admin SDK, then establishes a native Brandzy session
// cookie. The Firebase token is never stored as the application session.
router.post('/firebase/exchange', loginIpLimiter, async (req: Request, res: Response) => {
  try {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN_ORIGIN', message: 'This origin is not permitted.', correlationId: req.correlationId } });
      return;
    }
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ success: false, error: { code: 'ID_TOKEN_REQUIRED', message: 'Firebase ID token is required.', correlationId: req.correlationId } });
      return;
    }
    const adminAuth = getAdminAuth();
    if (!adminAuth) {
      res.status(503).json({ success: false, error: { code: 'FIREBASE_AUTH_UNAVAILABLE', message: 'Server is not configured with Firebase Admin credentials.', correlationId: req.correlationId } });
      return;
    }
    let decoded: any;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (err: any) {
      res.status(401).json({ success: false, error: { code: 'INVALID_FIREBASE_TOKEN', message: `Firebase token verification failed: ${err?.message || 'Invalid token'}`, correlationId: req.correlationId } });
      return;
    }
    const result = await authService.exchangeFirebaseSession({ uid: decoded.uid, email: decoded.email, name: decoded.name });
    const csrfToken = setSessionCookies(res, req, result.token);
    res.json({ ...result, csrfToken });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ success: false, error: { code: err.code || 'EXCHANGE_FAILED', message: err.message, correlationId: req.correlationId } });
  }
});

// POST /api/auth/logout
router.post('/logout', authenticateUser, async (req: Request, res: Response) => {
  try {
    if (req.user?.sessionId) {
      await authService.logout(req.user.sessionId);
    }
    clearSessionCookies(res, req);
    res.json({ message: 'Logged out successfully' });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/auth/change-password — requires current password (reauthentication).
// Revokes all other sessions; the current session continues.
router.post('/change-password', authenticateUser, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.', correlationId: req.correlationId } });
      return;
    }
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    await authService.changePassword(userId, currentPassword, newPassword, req.user?.sessionId);
    res.json({ success: true, message: 'Password changed. Other sessions were signed out.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'PASSWORD_CHANGE_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

// GET /api/auth/sessions — active sessions for the security view.
router.get('/sessions', authenticateUser, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.', correlationId: req.correlationId } });
      return;
    }
    const sessions = (authService.listSessions(userId) as any[]).map((s) => ({
      ...s,
      current: req.user?.sessionId ? s.id === req.user.sessionId : false,
    }));
    res.json({ success: true, sessions });
  } catch (err: any) {
    res.status(500).json({ success: false, error: { code: 'SESSIONS_FAILED', message: err.message, correlationId: req.correlationId } });
  }
});

// DELETE /api/auth/sessions/:id — revoke another session (not the current one).
router.delete('/sessions/:id', authenticateUser, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.', correlationId: req.correlationId } });
      return;
    }
    authService.revokeSession(userId, String(req.params.id), req.user?.sessionId);
    res.json({ success: true, message: 'Session revoked.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'SESSION_REVOKE_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

// GET /api/auth/me
router.get('/me', authenticateUser, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id || req.user?.userId;
    if (userId) {
      try {
        const profile = authService.getMe(userId);
        res.json({
          user: profile.user || req.user,
          currentOrganization: profile.currentOrganization,
          currentRole: profile.currentRole,
          organizations: profile.organizations,
        });
        return;
      } catch {
        // Fall back to attached authenticated user
      }
    }
    res.json({ user: req.user });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// Simple in-memory rate limiting for public early-access endpoint (10 requests per minute per IP)
const earlyAccessRateLimits = new Map<string, { count: number; resetAt: number }>();

function checkEarlyAccessRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = earlyAccessRateLimits.get(ip);
  if (!record || now > record.resetAt) {
    earlyAccessRateLimits.set(ip, { count: 1, resetAt: now + 60000 });
    return true;
  }
  if (record.count >= 10) {
    return false;
  }
  record.count++;
  return true;
}

// POST /api/auth/forgot-password — always 200 (no account enumeration).
// Delivery requires configured email; the token is still minted so operator
// logs show the request. `deliveryConfigured` is a platform capability, not a
// per-account fact, so the client can stay truthful about delivery without
// revealing whether the address has an account.
router.post('/forgot-password', forgotLimiter, validateBody(ForgotSchema), async (req: Request, res: Response) => {
  try {
    const result = await authService.requestPasswordReset(req.body.email, req.correlationId);
    res.json({
      success: true,
      deliveryConfigured: result.deliveryConfigured,
      // Same wording for any address; the only thing that changes is whether
      // this deployment can deliver email at all, which is not an account fact.
      message: result.deliveryConfigured
        ? 'If an account exists for this email, a reset link is on its way.'
        : 'If an account exists for this email, a reset link will be sent once email delivery is configured for this deployment.',
    });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({
      success: false,
      error: { code: err.code || 'RESET_REQUEST_FAILED', message: 'Could not process the request.', correlationId: req.correlationId },
    });
  }
});

// POST /api/auth/reset-password — single-use token, session revocation.
router.post('/reset-password', forgotLimiter, validateBody(ResetSchema), async (req: Request, res: Response) => {
  try {
    await authService.resetPassword(req.body.token, req.body.newPassword);
    res.json({ success: true, message: 'Password updated. All sessions were signed out — please log in again.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'RESET_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

const RequestVerificationSchema = z.object({
  email: z.string().email(),
});

const VerifyEmailSchema = z.object({
  token: z.string().min(16),
});

const DeleteAccountSchema = z.object({
  password: z.string().min(1),
  confirmation: z.literal('DELETE', { message: "Type DELETE to confirm account deletion." }),
});

// POST /api/auth/request-verification — throttled, enumeration-safe.
// Mints a single-use hashed token (24h). Delivery requires Brevo config;
// the endpoint never claims delivery when unconfigured.
router.post('/request-verification', forgotLimiter, validateBody(RequestVerificationSchema), async (req: Request, res: Response) => {
  try {
    const out = await authService.requestEmailVerification(req.body.email, req.correlationId);
    res.json({ success: true, delivered: out.delivered, message: out.delivered ? 'Verification link sent.' : 'If an account exists, a verification link will be sent when email is configured.' });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({
      success: false,
      error: { code: err.code || 'VERIFICATION_REQUEST_FAILED', message: 'Could not process the request.', correlationId: req.correlationId },
    });
  }
});

// POST /api/auth/verify-email — consumes the single-use token.
router.post('/verify-email', forgotLimiter, validateBody(VerifyEmailSchema), async (req: Request, res: Response) => {
  try {
    await authService.verifyEmail(req.body.token);
    res.json({ success: true, message: 'Email verified.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'VERIFICATION_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

// DELETE /api/auth/account — self-service deletion with reauthentication.
// Requires password + explicit DELETE confirmation. Revokes all sessions,
// removes memberships, anonymizes the user, withdraws consents, and — when
// the subject is the last active member — deletes org operational data via
// the audited DSR erasure path. Shared org records are never deleted for
// remaining members. Financial/audit rows are retained minimized.
router.delete('/account', authenticateUser, validateBody(DeleteAccountSchema), async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.', correlationId: req.correlationId } });
      return;
    }
    const out = await authService.deleteAccount(userId, req.body.password, req.correlationId);
    res.json({ success: true, ...out });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'ACCOUNT_DELETION_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

// POST /api/auth/early-access (Connected directly to TalosModal.tsx)
router.post('/early-access', validateBody(EarlyAccessSchema), async (req: Request, res: Response) => {
  try {
    const ipAddress = (req.ip || req.socket.remoteAddress || 'unknown_ip').toString();
    if (!checkEarlyAccessRateLimit(ipAddress)) {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many registration requests. Please wait a moment before trying again.',
          correlationId: req.correlationId,
        },
      });
      return;
    }

    const lead = await authService.saveEarlyAccessLead(
      { ...req.body, ipAddress },
      req.correlationId
    );
    res.status(201).json({ success: true, lead });
  } catch (err: any) {
    res.status(400).json({ success: false, error: { code: 'EARLY_ACCESS_FAILED', message: 'The request could not be processed.', correlationId: req.correlationId } });
  }
});

export default router;
