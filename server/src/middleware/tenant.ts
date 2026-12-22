import type { Response, NextFunction } from 'express';
import { getDb } from '../db/connection.js';
import type { AuthenticatedRequest, Role } from '../types/index.js';

export function requireTenant(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required prior to tenant resolution',
        correlationId: req.correlationId,
      },
    });
    return;
  }

  // Tenant ID from header, query, or path params
  const orgId =
    (req.header('x-organization-id') as string) ||
    (req.params.orgId as string) ||
    (req.query.orgId as string);

  if (!orgId) {
    res.status(400).json({
      success: false,
      error: {
        code: 'TENANT_REQUIRED',
        message: 'Header X-Organization-Id is required for multi-tenant isolation',
        correlationId: req.correlationId,
      },
    });
    return;
  }

  const db = getDb();
  const membership = db
    .prepare(
      `SELECT m.role, m.status, o.status AS org_status FROM memberships m
       JOIN organizations o ON o.id = m.organization_id
       WHERE m.organization_id = ? AND m.user_id = ? AND m.status = 'active'`
    )
    .get(orgId, req.user.userId) as { role: Role; status: string; org_status: string } | undefined;

  if (!membership) {
    res.status(403).json({
      success: false,
      error: {
        code: 'FORBIDDEN_TENANT_ACCESS',
        message: 'User does not belong to this organization or membership is inactive',
        correlationId: req.correlationId,
      },
    });
    return;
  }

  // Closed workspaces keep their rows for financial/audit retention but
  // accept no further operations.
  if (membership.org_status === 'closed') {
    res.status(403).json({
      success: false,
      error: {
        code: 'WORKSPACE_CLOSED',
        message: 'This workspace has been closed. Its operational data was deleted; financial and audit records are retained under the privacy retention schedule.',
        correlationId: req.correlationId,
      },
    });
    return;
  }

  req.tenant = {
    organizationId: orgId,
    role: membership.role,
    userId: req.user.userId,
  };
  (req as any).organizationId = orgId;

  next();
}

export const enforceTenantBoundary = () => requireTenant;

export function requireRole(allowedRoles: Role[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.tenant) {
      res.status(403).json({
        success: false,
        error: {
          code: 'TENANT_NOT_SET',
          message: 'Tenant context is missing',
          correlationId: req.correlationId,
        },
      });
      return;
    }

    if (!allowedRoles.includes(req.tenant.role)) {
      res.status(403).json({
        success: false,
        error: {
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Role '${req.tenant.role}' is not authorized. Required: ${allowedRoles.join(', ')}`,
          correlationId: req.correlationId,
        },
      });
      return;
    }

    next();
  };
}
