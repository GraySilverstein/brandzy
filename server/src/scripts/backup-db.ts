/**
 * Manual database backup entry point (Stage 15).
 *
 *   npx tsx server/src/scripts/backup-db.ts [--dir <path>]
 *
 * Uses the same WAL-safe online backup path as the scheduler, verifies the
 * dump by reopening it, and exits non-zero when the backup did not verify —
 * so cron/CI treat a bad dump as a failure rather than a success with a file.
 */
import path from 'node:path';
import { DatabaseBackupService, backupFileName } from '../services/backup.service.js';
import { config } from '../config.js';

function parseDirectory(argv: string[]): string | undefined {
  const flagIndex = argv.findIndex((arg) => arg === '--dir' || arg === '-d');
  if (flagIndex >= 0 && argv[flagIndex + 1]) return path.resolve(argv[flagIndex + 1]);
  const inline = argv.find((arg) => arg.startsWith('--dir='));
  if (inline) return path.resolve(inline.slice('--dir='.length));
  return undefined;
}

async function main() {
  const directory = parseDirectory(process.argv.slice(2)) ?? DatabaseBackupService.directory();
  // One timestamp for the whole run: the logged plan and the file on disk must
  // be the same name, or the log lies about what was written.
  const now = new Date();
  console.log(`[BACKUP] Source: ${config.DATABASE_PATH}`);
  console.log(`[BACKUP] Target directory: ${directory}`);
  console.log(`[BACKUP] Planned file: ${path.join(directory, backupFileName(now))}`);

  const result = await DatabaseBackupService.run({ directory, now });
  if (!result.ok) {
    console.error(`[BACKUP] FAILED after ${result.durationMs}ms: ${result.error}`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `[BACKUP] OK ${result.path} (${result.bytes} bytes, integrity verified) in ${result.durationMs}ms`
  );
}

main().catch((err) => {
  console.error('[BACKUP] Unexpected failure:', err?.message || err);
  process.exitCode = 1;
});
