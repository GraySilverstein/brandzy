import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { DatabaseBackupService, backupFileName, startBackupScheduler } from '../src/services/backup.service.js';

/**
 * Stage 15 — /healthz and WAL-safe backups, hermetic.
 *
 * The backup tests operate on the real test database (WAL mode) and then open
 * the produced dump read-only to prove it is a usable snapshot, not just a
 * file that appeared on disk.
 */

let app: any;
const tempDirs: string[] = [];

beforeAll(() => {
  ({ app } = setupTestEnvironment());
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  cleanupTestDatabase();
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
});

function tempDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `brandzy-${label}-`));
  tempDirs.push(dir);
  return dir;
}

describe('GET /healthz', () => {
  it('answers 200 with a liveness + database verdict and no configuration details', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('ok');
    expect(res.body.timestamp).toBeTruthy();

    // Nothing that would help a scanner: no paths, versions, table names or counts.
    const keys = Object.keys(res.body).sort();
    expect(keys).toEqual(['database', 'status', 'timestamp']);
    const serialized = JSON.stringify(res.body).toLowerCase();
    expect(serialized).not.toContain('talos.db');
    expect(serialized).not.toContain('sqlite');
    expect(serialized).not.toContain('migration');
    expect(serialized).not.toContain('1.0.0');
  });

  it('answers 503 when the database cannot be opened, without leaking the reason', async () => {
    const { config } = await import('../src/config.js');
    const { closeDb } = await import('../src/db/connection.js');
    const savedPath = (config as any).DATABASE_PATH;

    // A directory under a *file* is unopenable on every platform (ENOTDIR), so
    // the connection genuinely fails instead of being mocked into failing.
    (config as any).DATABASE_PATH = path.resolve(process.cwd(), 'data', 'talos.db', 'nested', 'impossible.db');
    closeDb();
    try {
      const res = await request(app).get('/healthz');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('unavailable');
      expect(res.body.database).toBe('unavailable');
      expect(JSON.stringify(res.body)).not.toContain('impossible.db');
    } finally {
      (config as any).DATABASE_PATH = savedPath;
      closeDb();
    }

    // The probe recovers as soon as the database is reachable again.
    const recovered = await request(app).get('/healthz');
    expect(recovered.status).toBe(200);
  });
});

describe('WAL-safe database backups', () => {
  it('writes, verifies and preserves committed data without locking the live database', async () => {
    const account = await createTierAccount(app, 'Business');
    const directory = tempDir('backup');

    const result = await DatabaseBackupService.run({ directory });
    expect(result.ok).toBe(true);
    expect(result.verified).toBe(true);
    expect(result.error).toBeNull();
    expect(result.path).toBeTruthy();
    expect(path.basename(result.path!)).toMatch(/^talos-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.sqlite$/);
    expect(result.bytes).toBeGreaterThan(0);
    expect(fs.existsSync(result.path!)).toBe(true);

    // The live database was never blocked by the backup: it still accepts writes.
    const { getDatabase } = await import('../src/db/connection.js');
    const live = getDatabase();
    const liveRow = live.prepare('SELECT email FROM users WHERE id = ?').get(account.userId) as any;
    expect(liveRow?.email).toBeTruthy();
    live
      .prepare(
        `INSERT INTO audit_logs (id, organization_id, user_id, action, entity_type, entity_id, details_json)
         VALUES (?, ?, ?, 'backup.test_marker', 'backup', ?, '{}')`
      )
      .run(`audit_${account.userId}_post_backup`, account.organizationId, account.userId, `marker_${Date.now()}`);

    // The dump is a real database: integrity ok, schema present, and the data
    // committed *before* the backup is inside it.
    const dump = new DatabaseSync(result.path!, { readOnly: true });
    try {
      const integrity = dump.prepare('PRAGMA integrity_check').get() as any;
      expect(String(Object.values(integrity)[0]).toLowerCase()).toBe('ok');
      const migrations = dump.prepare('SELECT COUNT(*) AS n FROM _schema_migrations').get() as any;
      expect(migrations.n).toBeGreaterThan(0);
      const recovered = dump.prepare('SELECT email FROM users WHERE id = ?').get(account.userId) as any;
      expect(recovered?.email).toBe(liveRow.email);
    } finally {
      dump.close();
    }

    expect(DatabaseBackupService.verifyDump(result.path!)).toBe(true);
  });

  it('produces distinct, timestamped file names', async () => {
    const directory = tempDir('names');
    const first = await DatabaseBackupService.run({ directory, now: new Date('2026-11-12T12:00:00.000Z') });
    const second = await DatabaseBackupService.run({ directory, now: new Date('2026-11-12T12:00:01.500Z') });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(path.basename(first.path!)).toBe('talos-backup-2026-11-12T12-00-00.000Z.sqlite');
    expect(path.basename(second.path!)).toBe('talos-backup-2026-11-12T12-00-01.500Z.sqlite');
    expect(first.path).not.toBe(second.path);
    const files = fs.readdirSync(directory);
    expect(files.filter((name) => name.endsWith('.sqlite')).length).toBe(2);
    // Each dump is a single self-contained file: no WAL/shm sidecars left behind.
    expect(files.filter((name) => !name.endsWith('.sqlite'))).toEqual([]);
    expect(backupFileName(new Date('2026-11-12T12:00:00.000Z'))).toBe('talos-backup-2026-11-12T12-00-00.000Z.sqlite');
  });

  it('fails honestly instead of leaving an unverified dump', async () => {
    const notADirectory = path.join(tempDir('bad'), 'file-not-dir');
    fs.writeFileSync(notADirectory, 'x');

    const result = await DatabaseBackupService.run({ directory: path.join(notADirectory, 'nested') });
    expect(result.ok).toBe(false);
    expect(result.verified).toBe(false);
    expect(result.path).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('retains only the newest verified dumps and never prunes when a backup fails', async () => {
    const { config } = await import('../src/config.js');
    const directory = tempDir('retention');
    const saved = (config as any).BACKUP_RETENTION_COUNT;
    (config as any).BACKUP_RETENTION_COUNT = 2;

    // Files that must never be considered for pruning.
    const foreign = ['notes.sqlite', 'talos-backup-manual.bak', 'other.db'];
    for (const name of foreign) fs.writeFileSync(path.join(directory, name), 'not a backup');

    try {
      const base = Date.parse('2026-11-12T13:00:00.000Z');
      const results = [];
      for (let i = 0; i < 4; i += 1) {
        const result = await DatabaseBackupService.run({ directory, now: new Date(base + i * 1000) });
        expect(result.ok).toBe(true);
        expect(result.verified).toBe(true);
        results.push(result);
      }

      // First two runs have nothing to retire; runs three and four remove one each.
      expect(results.map((r) => r.prunedPaths.length)).toEqual([0, 0, 1, 1]);
      expect(path.basename(results[2].prunedPaths[0])).toBe('talos-backup-2026-11-12T13-00-00.000Z.sqlite');
      expect(path.basename(results[3].prunedPaths[0])).toBe('talos-backup-2026-11-12T13-00-01.000Z.sqlite');

      const dumps = fs
        .readdirSync(directory)
        .filter((name) => /^talos-backup-.*\.sqlite$/.test(name))
        .sort();
      expect(dumps).toEqual([
        'talos-backup-2026-11-12T13-00-02.000Z.sqlite',
        'talos-backup-2026-11-12T13-00-03.000Z.sqlite',
      ]);

      // What survived is what a restore would actually need: two usable dumps.
      for (const name of dumps) {
        expect(DatabaseBackupService.verifyDump(path.join(directory, name))).toBe(true);
      }

      // Non-matching files are untouched by retention.
      for (const name of foreign) {
        expect(fs.existsSync(path.join(directory, name))).toBe(true);
      }

      // A dump that fails verification must not prune anything.
      const verifySpy = vi.spyOn(DatabaseBackupService, 'verifyDump').mockReturnValue(false);
      const failed = await DatabaseBackupService.run({ directory, now: new Date(base + 5000) });
      verifySpy.mockRestore();

      expect(failed.ok).toBe(false);
      expect(failed.verified).toBe(false);
      expect(failed.prunedPaths).toEqual([]);
      const afterFailure = fs
        .readdirSync(directory)
        .filter((name) => /^talos-backup-.*\.sqlite$/.test(name));
      // The two verified dumps are still there; the unverified one was not kept
      // as a replacement, and nothing was deleted.
      expect(afterFailure.sort()).toEqual([
        'talos-backup-2026-11-12T13-00-02.000Z.sqlite',
        'talos-backup-2026-11-12T13-00-03.000Z.sqlite',
        'talos-backup-2026-11-12T13-00-05.000Z.sqlite',
      ]);
    } finally {
      (config as any).BACKUP_RETENTION_COUNT = saved;
    }
  });

  it('schedules periodic backups, skips overlapping ticks and stops cleanly', async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    let resolveRun: (() => void) | null = null;

    const handle = startBackupScheduler({
      intervalMs: 1000,
      run: async () => {
        calls.push(Date.now());
        // Hold the first run open to prove the next tick is skipped, not stacked.
        if (calls.length === 1) {
          await new Promise<void>((resolve) => {
            resolveRun = resolve;
          });
        }
        return {
          ok: true,
          path: '/tmp/fake.sqlite',
          bytes: 1,
          createdAt: new Date().toISOString(),
          durationMs: 1,
          verified: true,
          error: null,
          prunedPaths: [],
        };
      },
    });

    expect(handle.isRunning()).toBe(true);
    expect(calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);

    // Second tick fires while run #1 is still in flight: skipped.
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);

    resolveRun!();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(2);

    handle.stop();
    expect(handle.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(2);
  });
});
