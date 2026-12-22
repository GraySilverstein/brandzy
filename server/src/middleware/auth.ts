import type { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { getAdminAuth } from '../lib/firebase-admin.js';
import { extractSessionToken, csrfCheck } from '../lib/cookies.js';
import type { AuthenticatedRequest, AuthenticatedUser } from '../types/index.js';

/**
 * Express Authentication Middleware
 * Explicitly distinguishes and verifies:
 * 1. Firebase ID Tokens (RS256, securetoken.google.com) verified exclusively via Firebase Admin SDK
 * 2. Native Brandzy JWT Session Tokens (HS256) verified via secret and active SQLite session check
 *
 * Invariants enforced:
 * - Never accept an unverified or merely decoded token
 * - Never fall back to weaker authentication after Firebase verification fails
 * - Never infer account identity solely from matching email addresses
 * - Never bypass authentication because Firebase configuration is missing
 */
export async function authenticate(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Cookie-first, Bearer-fallback. Browsers send the HttpOnly session cookie
  // automatically (credentials: include); non-browser API clients and the
  // existing test suite send Authorization: Bearer. Both carry the same
  // server-issued JWT verified below — there is one session system, not two.
  const { token, viaCookie } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required (session cookie or bearer token missing)',
        correlationId: req.correlationId,
      },
    });
    return;
  }
  (req as any).authViaCookie = viaCookie;

  // CSRF: cookie-authenticated mutations must echo the double-submit token.
  // Bearer requests skip this (Bearer is never auto-sent by a browser).
  if (viaCookie) {
    const csrf = csrfCheck(req);
    if (!csrf.ok) {
      res.status(403).json({
        success: false,
        error: {
          code: 'CSRF_INVALID',
          message: 'CSRF validation failed. Refresh and try again.',
          correlationId: req.correlationId,
        },
      });
      return;
    }
  }

  // Inspect unverified token structure to determine token type safely
  const unverified = jwt.decode(token, { complete: true });
  if (!unverified || typeof unverified !== 'object') {
    res.status(401).json({
      success: false,
      error: {
        code: 'INVALID_TOKEN',
        message: 'Authentication token is malformed',
        correlationId: req.correlationId,
      },
    });
    return;
  }

  const payloadObj = typeof unverified.payload === 'object' && unverified.payload !== null ? unverified.payload : {};
  const issuer = (payloadObj as any).iss;

  const isFirebaseToken =
    unverified.header?.alg === 'RS256' ||
    (typeof issuer === 'string' && issuer.startsWith('https://securetoken.google.com/'));

  // =========================================================================
  // PATH A: FIREBASE ID TOKEN VERIFICATION
  // =========================================================================
  if (isFirebaseToken) {
    const adminAuth = getAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        success: false,
        error: {
          code: 'FIREBASE_AUTH_UNAVAILABLE',
          message: 'Server is not configured with Firebase Admin credentials to verify Firebase ID tokens',
          correlationId: req.correlationId,
        },
      });
      return;
    }

    try {
      const decodedFirebase = await adminAuth.verifyIdToken(token);
      if (!decodedFirebase || !decodedFirebase.uid) {
        res.status(401).json({
          success: false,
          error: {
            code: 'INVALID_FIREBASE_TOKEN',
            message: 'Firebase token payload did not contain a valid user identity (uid)',
            correlationId: req.correlationId,
          },
        });
        return;
      }

      const db = getDb();
      const fbUid = decodedFirebase.uid;
      const fbEmail = (decodedFirebase.email || '').toLowerCase().trim();
      const fbName = decodedFirebase.name || fbEmail.split('@')[0] || 'Brandzy Operator';

      // Look up user strictly by unique ID
      let userRow = db
        .prepare('SELECT id, email, full_name FROM users WHERE id = ?')
        .get(fbUid) as { id: string; email: string; full_name: string } | undefined;

      if (!userRow) {
        // Enforce: Never infer account identity solely from matching email addresses if IDs differ
        if (fbEmail) {
          const emailConflict = db
            .prepare('SELECT id, email FROM users WHERE email = ? AND id != ?')
            .get(fbEmail, fbUid) as { id: string; email: string } | undefined;

          if (emailConflict) {
            res.status(409).json({
              success: false,
              error: {
                code: 'ACCOUNT_PROVIDER_CONFLICT',
                message:
                  'An existing account is already associated with this email address under a different identity.',
                correlationId: req.correlationId,
              },
            });
            return;
          }
        }

        // Provision user with verified Firebase UID
        try {
          db.prepare(
            'INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)'
          ).run(fbUid, fbEmail, 'FIREBASE_AUTH_MANAGED', fbName);
          userRow = { id: fbUid, email: fbEmail, full_name: fbName };
        } catch {
          userRow = db
            .prepare('SELECT id, email, full_name FROM users WHERE id = ?')
            .get(fbUid) as any;
        }
      }

      const userObj: AuthenticatedUser = {
        id: fbUid,
        userId: fbUid,
        email: userRow?.email || fbEmail,
        fullName: userRow?.full_name || fbName,
        sessionId: `fb_${fbUid}`,
      };

      (req as any).user = userObj;
      return next();
    } catch (fbErr: any) {
      // Rule: Never fall back to weaker authentication after Firebase verification fails
      res.status(401).json({
        success: false,
        error: {
          code: 'INVALID_FIREBASE_TOKEN',
          message: `Firebase token verification failed: ${fbErr?.message || 'Invalid token'}`,
          correlationId: req.correlationId,
        },
      });
      return;
    }
  }

  // =========================================================================
  // PATH B: NATIVE BRANDZY JWT SESSION VERIFICATION
  // =========================================================================
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as {
      userId: string;
      email: string;
      fullName: string;
    };

    // Verify session has not been revoked in database (absolute + idle expiry).
    const db = getDb();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    let session: { id: string; expires_at: string; idle_expires_at?: string | null } | undefined;
    try {
      session = db.prepare("SELECT id, expires_at, idle_expires_at FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')").get(tokenHash) as any;
    } catch {
      session = db.prepare("SELECT id, expires_at FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')").get(tokenHash) as any;
    }

    if (!session) {
      res.status(401).json({
        success: false,
        error: {
          code: 'SESSION_REVOKED',
          message: 'Session has expired or was revoked. Please log in again.',
          correlationId: req.correlationId,
        },
      });
      return;
    }
    if (session.idle_expires_at && (session.idle_expires_at as string) <= new Date().toISOString().slice(0, 19).replace('T', ' ')) {
      try { db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id); } catch { /* ignore */ }
      res.status(401).json({
        success: false,
        error: { code: 'SESSION_IDLE_TIMEOUT', message: 'Session expired due to inactivity. Please log in again.', correlationId: req.correlationId },
      });
      return;
    }
    // Refresh activity (best-effort, throttled to 1 write/min per session).
    try {
      const idleMin = Math.max(0, Math.floor((config as any).SESSION_IDLE_TIMEOUT_MINUTES ?? 30));
      if (idleMin > 0) {
        db.prepare(`UPDATE sessions SET last_seen_at = datetime('now'), idle_expires_at = datetime('now', '+${idleMin} minutes') WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at <= datetime('now', '-1 minute'))`).run(session.id);
      } else {
        db.prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at <= datetime('now', '-1 minute'))`).run(session.id);
      }
    } catch { /* column may predate migration on old dev DBs */ }

    const userObj: AuthenticatedUser = {
      id: payload.userId,
      userId: payload.userId,
      email: payload.email,
      fullName: payload.fullName,
      sessionId: session.id,
    };
    (req as any).user = userObj;

    next();
  } catch (err: any) {
    res.status(401).json({
      success: false,
      error: {
        code: 'INVALID_TOKEN',
        message: 'Invalid, malformed, or expired authentication token',
        details: err?.message,
        correlationId: req.correlationId,
      },
    });
  }
}

export const authenticateUser = authenticate;

/**
 * Optional authentication for endpoints that serve anonymous visitors but
 * personalise for a signed-in merchant (public pricing assessment).
 *
 * Behaviour is strictly additive: a valid token populates `req.user`, and any
 * invalid/expired token leaves the request anonymous instead of failing.
 * Routes using this MUST treat `req.user` as absent unless it is set, and must
 * never expose tenant-scoped data based on an unverified header.
 */
export async function optionalAuthenticate(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const hasCookie = Boolean(
    req?.headers?.cookie &&
      (req.headers.cookie.includes('brandzy_session=') || req.headers.cookie.includes('talos_session='))
  );
  if (!req.header('authorization') && !hasCookie) {
    return next();
  }
  const sink: any = {
    status() {
      return this;
    },
    json() {
      return this;
    },
    setHeader() {
      return this;
    },
  };
  try {
    await authenticate(req, sink, () => undefined);
  } catch {
    /* ignore: an unverified token simply yields an anonymous request */
  }
  next();
}
