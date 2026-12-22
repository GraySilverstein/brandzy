/**
 * Development-only credit seeder.
 *
 * Tops up a LOCAL dev tenant's derived-balance credit ledger (SUM(delta) —
 * there is no stored balance) so metered work such as Sarvam transcription
 * can run without a payment checkout. It writes an ordinary ledger row with
 * the reason `dev_local_credit_seed`, so the grant is visible in the audit
 * trail exactly like any other credit movement.
 *
 * There is NO payment bypass anywhere in the app: the 402 gate still demands
 * a backend-verified payment transaction and an active subscription. This
 * script funds credits only; a tenant that has not paid still gets 402 for
 * operational features.
 *
 * SAFETY: refuses to run when NODE_ENV=production (and when DATABASE_URL
 * looks hosted) via the same guard the tier seeder uses.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs server/scripts/grant-dev-credits.ts \
 *     --email business@brandzy.dev --amount 500 [--kind ai_call]
 */
import { assertSeedAllowed } from './seed-guard.js';

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  assertSeedAllowed();

  const email = (arg('email') || '').trim().toLowerCase();
  const amount = Number(arg('amount'));
  const kind = (arg('kind') || 'ai_call') as 'ai_call' | 'video_credit';

  if (!email) throw new Error('--email is required.');
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('--amount must be a positive integer.');
  if (kind !== 'ai_call' && kind !== 'video_credit') throw new Error("--kind must be 'ai_call' or 'video_credit'.");

  const { getDatabase } = await import('../src/db/connection.js');
  const { CreditService } = await import('../src/services/credit.service.js');

  const db = getDatabase();
  const org = db
    .prepare(
      `SELECT o.id AS organization_id, o.name
       FROM users u
       JOIN memberships m ON m.user_id = u.id
       JOIN organizations o ON o.id = m.organization_id
       WHERE lower(u.email) = ?
       ORDER BY m.created_at ASC
       LIMIT 1`
    )
    .get(email) as { organization_id: string; name: string } | undefined;

  if (!org) throw new Error(`No organization found for '${email}'.`);

  const before = CreditService.balance(org.organization_id, kind);
  const after = CreditService.grant(
    org.organization_id,
    kind,
    amount,
    'dev_local_credit_seed',
    undefined,
    `cli:grant-dev-credits:${Date.now()}`
  );

  console.log(
    `granted ${amount} ${kind} to ${org.name} (${org.organization_id.slice(0, 8)}…) for ${email}: ${before} -> ${after}`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
