import fs from 'node:fs';
import path from 'node:path';

/**
 * Vitest global setup.
 *
 * Each test file gets its own database (see vitest-db-isolation.setup.ts), named
 * `talos.test.db.<uuid>` with its WAL and SHM files. This setup removes any
 * leftovers from earlier runs before the new run starts, so results are
 * reproducible. It never touches the development database (`talos.db`).
 */
const TEST_DB_PREFIX = 'talos.test.db';

export function setup(): void {
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) return;
  for (const file of fs.readdirSync(dataDir)) {
    if (file === TEST_DB_PREFIX || file.startsWith(`${TEST_DB_PREFIX}.`)) {
      // OneDrive/AV can briefly lock test DB files (EPERM on Windows).
      // Never fail the whole run because a stale leftover cannot be removed;
      // per-file isolation gives each test file a fresh UUID database anyway.
      try {
        fs.rmSync(path.join(dataDir, file), { force: true });
      } catch (err: any) {
        if (err?.code === 'EPERM' || err?.code === 'EBUSY') {
          try {
            const stale = path.join(dataDir, `${file}.stale-${Date.now()}`);
            fs.renameSync(path.join(dataDir, file), stale);
          } catch {
            // Leave the locked leftover in place; the new UUID db is unaffected.
          }
        } else {
          throw err;
        }
      }
    }
  }
}

export function teardown(): void {
  // Database files are left in place for post-run inspection; the next run's
  // setup() removes them.
}
