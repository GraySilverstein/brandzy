import type { Response, NextFunction } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/connection.js';
import type { AuthenticatedRequest } from '../types/index.js';

export function idempotencyMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  // Only apply to mutating requests with an Idempotency-Key
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }

  const key = req.header('idempotency-key');
  if (!key) {
    return next();
  }

  const orgId = req.tenant?.organizationId || 'global';
  const db = getDb();

  // Check if key already processed
  const existing = db
    .prepare(
      `SELECT response_code, response_body FROM idempotency_keys
       WHERE organization_id = ? AND key = ? AND expires_at > datetime('now')`
    )
    .get(orgId, key) as { response_code: number; response_body: string } | undefined;

  if (existing) {
    res.setHeader('x-idempotent-hit', 'true');
    res.status(existing.response_code).type('application/json').send(existing.response_body);
    return;
  }

  // Intercept response to store upon completion
  const originalJson = res.json.bind(res);
  const requestHash = crypto.createHash('sha256').update(JSON.stringify(req.body || {})).digest('hex');

  res.json = (body: any) => {
    // Only cache successful or client error statuses (avoid caching transient 500s)
    if (res.statusCode < 500) {
      try {
        const id = crypto.randomUUID();
        const bodyStr = JSON.stringify(body);
        db.prepare(
          `INSERT OR REPLACE INTO idempotency_keys 
           (id, organization_id, key, request_hash, response_code, response_body, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+24 hours'))`
        ).run(id, orgId, key, requestHash, res.statusCode, bodyStr);
      } catch (err) {
        console.error('Failed to store idempotency key:', err);
      }
    }
    return originalJson(body);
  };

  next();
}
