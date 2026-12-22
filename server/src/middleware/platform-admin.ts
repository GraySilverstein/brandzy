import type { Response, NextFunction } from 'express';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { PlatformAdminService } from '../platform/platform-admin.service.js';
import type { PlatformPermission } from '../platform/permissions.js';
import { recordSecuritySignal } from '../services/security-alert.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

export interface PlatformAdminContext {
  userId: string;
  permissions: PlatformPermission[];
  /** True when the grant required a step-up (fresh) session check. */
  steppedUp: boolean;
}

export interface PlatformAdminRequest extends AuthenticatedRequest {
  platformAdmin?: PlatformAdminContext;
}

function deny(
  req: AuthenticatedRequest,
  res: Response,
  status: number,
  code: string,
  message: string
): void {
  res.status(status).json({
    success: false,
    error: { code, message, correlationId: req.correlationId },
  });
}

/**
 * Require a specific platform permission.
 *
 * Deliberately independent of `requireRole` and of any tenant header: platform
 * authority comes from `platform_admins` + `platform_admin_permissions`, both
 * server-side rows. A request cannot influence it with `X-Organization-Id`, a
 * body field, or a JWT claim, because none of those are consulted here.
 *
 * Also enforces session freshness (step-up): an operator grant is powerful
 * enough that an hours-old browser session should re-authenticate before
 * reading the global security feed. Firebase ID tokens already expire within
 * about an hour, so the same bound applies to them by construction.
 */
export function requirePlatformPermission(permission: PlatformPermission) {
  return (req: PlatformAdminRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      deny(req, res, 401, 'UNAUTHORIZED', 'Authentication required.');
      return;
    }

    const userId = req.user.userId;
    const audit = (outcome: 'allowed' | 'denied', reason: string) => {
      PlatformAdminService.recordAccess({
        actorUserId: userId,
        actorPermission: permission,
        action: `platform.access.${permission}`,
        target: req.originalUrl?.slice(0, 200) ?? null,
        outcome,
        correlationId: req.correlationId ?? null,
        ipAddress: (req.ip || '').slice(0, 64) || null,
        details: { reason },
      });
    };

    if (!PlatformAdminService.isActiveAdmin(userId)) {
      audit('denied', 'not_a_platform_admin');
      recordSecuritySignal({
        kind: 'platform_admin_denied',
        route: req.originalUrl?.split('?')[0],
        reason: 'not_a_platform_admin',
      });
      // Same response as a missing permission: the caller learns nothing about
      // whether an account exists or what it would need.
      deny(req, res, 403, 'PLATFORM_ACCESS_DENIED', 'Platform access denied.');
      return;
    }

    if (!PlatformAdminService.hasPermission(userId, permission)) {
      audit('denied', 'missing_permission');
      recordSecuritySignal({
        kind: 'platform_admin_denied',
        route: req.originalUrl?.split('?')[0],
        reason: 'missing_permission',
      });
      deny(req, res, 403, 'PLATFORM_ACCESS_DENIED', 'Platform access denied.');
      return;
    }

    const freshness = sessionFreshness(req.user.sessionId);
    if (!freshness.ok) {
      audit('denied', freshness.reason);
      recordSecuritySignal({
        kind: 'platform_admin_denied',
        route: req.originalUrl?.split('?')[0],
        reason: freshness.reason,
      });
      deny(
        req,
        res,
        403,
        'PLATFORM_REAUTH_REQUIRED',
        'Platform operations require a recent sign-in. Please sign in again.'
      );
      return;
    }

    req.platformAdmin = {
      userId,
      permissions: PlatformAdminService.permissionsFor(userId),
      steppedUp: freshness.steppedUp,
    };
    audit('allowed', 'granted');
    next();
  };
}

/**
 * Super-admin guard for the Stage 8 platform-observability surface
 * (tenant health, global audit feed, API usage, kill-switch status).
 *
 * This is deliberately NOT an env-email allowlist: platform authority in this
 * codebase is a server-side `platform_admins` grant with step-up session
 * freshness, and every allow/deny decision is recorded in
 * `platform_admin_audit`. The guard name is kept separate so the observability
 * routes read as `requireSuperAdmin` while sharing the exact enforcement of
 * `requirePlatformPermission('platform.security.read')`.
 */
export const requireSuperAdmin = requirePlatformPermission('platform.security.read');

type FreshnessResult =
  | { ok: true; steppedUp: boolean; reason?: undefined }
  | { ok: false; steppedUp: boolean; reason: string };

/**
 * Native sessions are rows in `sessions`, so their age is checkable. Firebase
 * sessions carry no row (id is `fb_<uid>`); they are treated as fresh because
 * Firebase ID tokens expire within ~1 hour, inside the same bound.
 */
function sessionFreshness(sessionId: string | undefined): FreshnessResult {
  if (!sessionId || sessionId.startsWith('fb_')) {
    return { ok: true, steppedUp: false };
  }
  try {
    const db = getDb();
    const row = db.prepare('SELECT created_at FROM sessions WHERE id = ?').get(sessionId) as
      | { created_at: string }
      | undefined;
    if (!row) return { ok: false, steppedUp: true, reason: 'session_not_found' };

    const createdAt = Date.parse(`${row.created_at.replace(' ', 'T')}Z`);
    if (Number.isNaN(createdAt)) return { ok: false, steppedUp: true, reason: 'session_timestamp_invalid' };

    const maxAgeMs = config.PLATFORM_ADMIN_SESSION_MAX_AGE_MINUTES * 60_000;
    if (Date.now() - createdAt > maxAgeMs) {
      return { ok: false, steppedUp: true, reason: 'session_too_old' };
    }
    return { ok: true, steppedUp: true };
  } catch {
    return { ok: false, steppedUp: true, reason: 'session_lookup_failed' };
  }
}
