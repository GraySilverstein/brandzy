import type { Response, NextFunction } from 'express';
import crypto from 'crypto';
import type { AuthenticatedRequest } from '../types/index.js';

export function correlationMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const correlationId = (req.header('x-correlation-id') || crypto.randomUUID()) as string;
  req.correlationId = correlationId;
  res.setHeader('x-correlation-id', correlationId);

  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const logLevel = res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO';
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: logLevel,
        correlationId,
        method: req.method,
        path: req.originalUrl || req.url,
        statusCode: res.statusCode,
        durationMs,
        tenantId: req.tenant?.organizationId,
        userId: req.user?.userId,
      })
    );
  });

  next();
}
