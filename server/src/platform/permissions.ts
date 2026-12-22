/**
 * Platform-level permissions.
 *
 * These are deliberately NOT tenant roles. `memberships.role` answers "what may
 * this person do inside their own organization"; this catalog answers "what may
 * this person do across the whole platform". Keeping them in separate types
 * means a tenant `admin` is not assignable where a platform grant is expected.
 */

export const PLATFORM_PERMISSIONS = [
  'system_audit.read',
  'system_audit.export',
  'system_audit.retention.manage',
  'platform.security.read',
  'platform.users.manage',
  'platform.sessions.revoke',
  // Regulatory evidence operations. Read is separate from write, and
  // verification is separate from management: an operator who can prepare a
  // source is not automatically allowed to declare it authoritative.
  'governance.sources.read',
  'governance.sources.manage',
  'governance.sources.verify',
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

const PERMISSION_SET: ReadonlySet<string> = new Set(PLATFORM_PERMISSIONS);

export function isPlatformPermission(value: string): value is PlatformPermission {
  return PERMISSION_SET.has(value);
}

/** Reject unknown permission strings before they reach the database. */
export function assertPlatformPermissions(values: readonly string[]): PlatformPermission[] {
  const unknown = values.filter((v) => !PERMISSION_SET.has(v));
  if (unknown.length > 0) {
    throw new Error(`Unknown platform permission(s): ${unknown.join(', ')}`);
  }
  return values as PlatformPermission[];
}

export interface PlatformGrant {
  userId: string;
  permissions: PlatformPermission[];
}
