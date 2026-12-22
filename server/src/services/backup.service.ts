import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';

/**
 * Database backups (Stage 15).
 *
 * The driver here is Node's built-in `node:sqlite` (`DatabaseSync`), and the
 * database runs in WAL mode. Copying the `.db` file from the filesystem is
 * therefore unsafe: committed pages may still live in `-wal`, so a plain copy
 * can produce a dump missing recent transactions (or, mid-checkpoint, a torn
 * one).
 *
 * Instead this uses SQLite's native **online backup API** through
 * `node:sqlite`'s `backup()` function. That runs `sqlite3_backup_*` against the
 * live connection: it takes a consistent snapshot, cooperates with WAL and
 * checkpointing, and copies in restartable steps without holding an exclusive
 * lock — so the API keeps serving reads and writes while the dump is written.
 *
 * Every dump is verified before it is reported as a success: the file is
 * reopened read-only and `PRAGMA integrity_check` must return `ok`. A backup
 * that cannot be read back is a failure, not a "probably fine" file.
 */

export interface BackupResult {
  ok: boolean;
  path: string | null;
  bytes: number;
  createdAt: string;
  durationMs: number;
  /** True only when the dump was reopened and passed `PRAGMA integrity_check`. */
  verified: boolean;
  error: string | null;
  /**
   * Older dumps deleted by retention **after** this dump verified. Always empty
   * for a failed backup: retention must never shrink the recovery set when the
   * new dump is unusable.
   */
  prunedPaths: string[];
}

export interface BackupOptions {
  directory?: string;
  now?: Date;
  /** Overridable for tests; defaults to the live application connection. */
  source?: DatabaseSync;
}

/** `talos-backup-2026-11-12T12-00-00Z.sqlite` — ISO-8601 with ms, filesystem-safe. */
export function backupFileName(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/\.(\d{3})Z$/, '.$1Z').replace(/:/g, '-');
  return `talos-backup-${stamp}.sqlite`;
}

export class DatabaseBackupService {
  public static directory(): string {
    return config.BACKUP_DIRECTORY;
  }

  public static isEnabled(): boolean {
    return config.ENABLE_AUTO_BACKUP;
  }

  /**
   * Writes one verified dump. Never throws: a failed backup is returned as
   * `ok: false` with the reason, so a scheduler tick cannot crash the process.
   */
  public static async run(options: BackupOptions = {}): Promise<BackupResult> {
    const started = Date.now();
    const createdAt = (options.now ?? new Date()).toISOString();
    const directory = options.directory ?? this.directory();
    const target = path.join(directory, backupFileName(options.now ?? new Date()));

    let source: DatabaseSync | null = null;
    try {
      fs.mkdirSync(directory, { recursive: true });
      source = options.source ?? (getDb() as DatabaseSync);

      // Native online backup: consistent snapshot, no exclusive lock, WAL-safe.
      await sqliteBackup(source, target);

      this.finaliseDump(target);

      const stat = fs.statSync(target);
      const verified = this.verifyDump(target);
      if (!verified) {
        return {
          ok: false,
          path: target,
          bytes: stat.size,
          createdAt,
          durationMs: Date.now() - started,
          verified: false,
          error: 'Backup file failed PRAGMA integrity_check.',
          // Deliberately no pruning here: the new dump is not usable, so the
          // existing recovery set must be left exactly as it was.
          prunedPaths: [],
        };
      }

      // Only now, with a verified dump on disk, is it safe to retire old ones.
      const prunedPaths = this.pruneOldDumps(directory, config.BACKUP_RETENTION_COUNT);

      return {
        ok: true,
        path: target,
        bytes: stat.size,
        createdAt,
        durationMs: Date.now() - started,
        verified: true,
        error: null,
        prunedPaths,
      };
    } catch (err: any) {
      return {
        ok: false,
        path: null,
        bytes: 0,
        createdAt,
        durationMs: Date.now() - started,
        verified: false,
        error: err?.message || String(err),
        prunedPaths: [],
      };
    }
  }

  /**
   * Retention pruning (Stage 19).
   *
   * Keeps the newest `keep` dumps in `directory` and removes the rest. Two
   * deliberate restrictions:
   *
   *  - Only files matching `^talos-backup-.*\.sqlite$` are considered. Anything
   *    else in the directory (a manual copy, an operator's notes, a snapshot
   *    from another tool) is never touched, and subdirectories are skipped.
   *  - The caller invokes this only after the new dump passed `verifyDump()`, so
   *    a failed backup can never cause older good dumps to be deleted.
   *
   * Names are ISO-8601 timestamps, so a descending name sort is a newest-first
   * chronological sort without depending on filesystem mtime (which a copy or
   * restore can rewrite). An individual unlink failure is non-fatal: the backup
   * itself already succeeded, and a stuck file simply gets retried next run.
   */
  public static pruneOldDumps(directory: string, keep: number): string[] {
    const pruned: string[] = [];
    const retain = Math.max(0, Math.floor(keep));

    let entries: string[];
    try {
      entries = fs.readdirSync(directory);
    } catch {
      return pruned;
    }

    const dumps = entries
      .filter((name) => /^talos-backup-.*\.sqlite$/.test(name))
      .filter((name) => {
        try {
          return fs.statSync(path.join(directory, name)).isFile();
        } catch {
          return false;
        }
      })
      .sort((a, b) => b.localeCompare(a));

    for (const name of dumps.slice(retain)) {
      const file = path.join(directory, name);
      try {
        fs.unlinkSync(file);
        pruned.push(file);
      } catch {
        // Leave it for the next run rather than failing a verified backup.
      }
    }

    return pruned;
  }

  /**
   * Makes the dump a single self-contained file.
   *
   * The backup target inherits WAL mode, which leaves `-wal`/`-shm` sidecars
   * beside the dump. They are harmless here (the WAL is empty because the copy
   * is complete) but a restored directory containing a stale `-shm` is exactly
   * the kind of thing that makes a recovery go wrong months later, so the dump
   * is checkpointed into DELETE journal mode and any empty sidecars removed.
   */
  private static finaliseDump(file: string): void {
    let dump: DatabaseSync | null = null;
    try {
      dump = new DatabaseSync(file);
      dump.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      dump.exec('PRAGMA journal_mode = DELETE;');
    } catch {
      // Leave the file as-is: verifyDump decides whether it is usable.
    } finally {
      try {
        dump?.close();
      } catch {
        // already closed
      }
    }
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${file}${suffix}`;
      try {
        if (fs.existsSync(sidecar) && fs.statSync(sidecar).size === 0) fs.unlinkSync(sidecar);
      } catch {
        // a sidecar we cannot remove must not fail the backup
      }
    }
  }

  /** Reopens the dump read-only and proves it is a readable database. */
  public static verifyDump(file: string): boolean {
    let dump: DatabaseSync | null = null;
    try {
      if (!fs.existsSync(file) || fs.statSync(file).size === 0) return false;
      dump = new DatabaseSync(file, { readOnly: true });
      const result = dump.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
      const verdict = result ? Object.values(result)[0] : undefined;
      // The dump must also contain the migration ledger: a database with no
      // schema would pass integrity_check and still be useless for recovery.
      const migrations = dump.prepare('SELECT COUNT(*) AS n FROM _schema_migrations').get() as { n: number } | undefined;
      return String(verdict).toLowerCase() === 'ok' && Number(migrations?.n ?? 0) > 0;
    } catch {
      return false;
    } finally {
      try {
        dump?.close();
      } catch {
        // already closed
      }
    }
  }
}

export interface BackupSchedulerHandle {
  stop: () => void;
  intervalMs: number;
  /** True while the timer is armed. */
  isRunning: () => boolean;
}

/**
 * Lightweight in-process scheduler. Deliberately `setInterval` rather than a
 * cron dependency: one periodic task does not justify a new library, and an
 * `unref`'d timer never keeps the process alive on shutdown.
 *
 * Ticks never overlap: if a backup is still running when the next tick fires,
 * that tick is skipped (a second concurrent dump could double disk use).
 */
export function startBackupScheduler(options: {
  intervalMs?: number;
  directory?: string;
  run?: (options?: BackupOptions) => Promise<BackupResult>;
  onResult?: (result: BackupResult) => void;
} = {}): BackupSchedulerHandle {
  const intervalMs = options.intervalMs ?? config.BACKUP_INTERVAL_HOURS * 60 * 60 * 1000;
  const run = options.run ?? ((opts?: BackupOptions) => DatabaseBackupService.run(opts));
  let inFlight = false;
  let armed = true;

  const timer = setInterval(() => {
    if (inFlight) {
      console.warn('[BACKUP] Previous backup still running; skipping this tick.');
      return;
    }
    inFlight = true;
    void run(options.directory ? { directory: options.directory } : undefined)
      .then((result) => {
        if (options.onResult) {
          options.onResult(result);
        } else if (result.ok) {
          const prunedNote = result.prunedPaths.length ? `, pruned ${result.prunedPaths.length} old dump(s)` : '';
          console.log(`[BACKUP] Wrote ${result.path} (${result.bytes} bytes, verified) in ${result.durationMs}ms${prunedNote}.`);
        } else {
          console.error(`[BACKUP] Failed: ${result.error}`);
        }
      })
      .catch((err) => console.error('[BACKUP] Unexpected failure:', err?.message || err))
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);

  // Never hold the event loop open just for backups.
  if (typeof timer.unref === 'function') timer.unref();

  return {
    intervalMs,
    stop: () => {
      armed = false;
      clearInterval(timer);
    },
    isRunning: () => armed,
  };
}

export const databaseBackupService = DatabaseBackupService;
