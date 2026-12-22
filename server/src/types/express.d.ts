import type { AuthenticatedUser, TenantContext } from './index.js';

declare global {
  namespace Express {
    interface Request {
      correlationId?: string;
      organizationId?: string;
      user?: AuthenticatedUser & { id: string; sessionId?: string };
      tenant?: TenantContext;
      rawBody?: Buffer;
    }
  }
}

export {};
