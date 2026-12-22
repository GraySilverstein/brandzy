/**
 * Platform-administrator operations (operator CLI).
 *
 * This is the ONLY way to create, revoke or inspect a platform administrator.
 * There is no HTTP endpoint that grants platform authority, so a user cannot
 * self-promote and a compromised tenant account cannot escalate by calling the
 * API.
 *
 * Usage (run from the repository root):
 *   npx tsx server/src/scripts/platform-admin.ts list
 *   npx tsx server/src/scripts/platform-admin.ts grant --email ops@example.com \
 *       --permissions system_audit.read,system_audit.export --reason "on-call security"
 *   npx tsx server/src/scripts/platform-admin.ts revoke --email ops@example.com \
 *       --reason "left the on-call rotation"
 *
 * Grants are additive per permission: re-running with an additional permission
 * adds it and leaves the others intact. `revoke` also deletes every session for
 * that user so an already-issued JWT cannot outlive the revocation.
 */
import { getDb, closeDb } from '../db/connection.js';
import { runMigrations } from '../db/migrations.js';
import { PlatformAdminService } from '../platform/platform-admin.service.js';
import { PLATFORM_PERMISSIONS, isPlatformPermission } from '../platform/permissions.js';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function resolveUserId(): string {
  const explicitId = arg('user-id');
  if (explicitId) return explicitId;

  const email = arg('email');
  if (!email) fail('provide --email <address> or --user-id <id>');

  const db = getDb();
  const row = db
    .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
    .get(email.trim()) as { id: string } | undefined;
  if (!row) fail(`no user with email ${email}`);
  return row.id;
}

function main(): void {
  runMigrations();
  const command = (process.argv[2] || '').toLowerCase();

  if (command === 'list') {
    const admins = PlatformAdminService.list();
    if (admins.length === 0) {
      console.log('No platform administrators.');
      return;
    }
    for (const admin of admins) {
      console.log(
        `${admin.userId}  ${admin.status.padEnd(7)}  [${admin.permissions.join(', ')}]` +
          `  granted ${admin.grantedAt}` +
          (admin.revokedAt ? `  revoked ${admin.revokedAt}` : '')
      );
    }
    return;
  }

  if (command === 'grant') {
    const requested = (arg('permissions') || '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (requested.length === 0) {
      fail(`provide --permissions <comma-separated>. Known: ${PLATFORM_PERMISSIONS.join(', ')}`);
    }
    const unknown = requested.filter((p) => !isPlatformPermission(p));
    if (unknown.length > 0) {
      fail(`unknown permission(s): ${unknown.join(', ')}. Known: ${PLATFORM_PERMISSIONS.join(', ')}`);
    }

    const userId = resolveUserId();
    const record = PlatformAdminService.grant({
      userId,
      permissions: requested,
      grantedBy: 'cli',
      reason: arg('reason'),
    });
    console.log(`granted ${record.permissions.length} permission(s) to ${record.userId}`);
    console.log(`permissions now: [${record.permissions.join(', ')}]`);
    return;
  }

  if (command === 'revoke') {
    const userId = resolveUserId();
    const revoked = PlatformAdminService.revoke({
      userId,
      revokedBy: 'cli',
      reason: arg('reason'),
    });
    if (!revoked) fail(`user ${userId} is not a platform administrator`);
    console.log(`revoked platform access for ${userId} and deleted their sessions`);
    return;
  }

  fail('usage: platform-admin.ts <list|grant|revoke> [--email|--user-id] [--permissions] [--reason]');
}

try {
  main();
} finally {
  closeDb();
}
