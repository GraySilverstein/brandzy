import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Minimal security headers (no new dependency).
 *
 * - X-Content-Type-Options: nosniff — blocks MIME-sniffing XSS.
 * - X-Frame-Options: DENY — Brandzy is never embeddable (clickjacking).
 * - Referrer-Policy: strict-origin-when-cross-origin.
 * - Content-Security-Policy: baseline for the JSON API + SPA shell. The SPA
 *   needs Google Fonts + Firebase + Shopify CDN imagery; inline scripts are
 *   not used by the Brandzy bundle. Adjust directives only after testing the
 *   built client, never by adding 'unsafe-inline'.
 * - HSTS is intentionally NOT set here: it must only be served over HTTPS in
 *   production. Enable it at the TLS-terminating proxy / host.
 */
export function securityHeaders(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  // API responses are JSON; the SPA shell is served for non-API GETs.
  if (req.path.startsWith('/api')) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
  }
  next();
}
