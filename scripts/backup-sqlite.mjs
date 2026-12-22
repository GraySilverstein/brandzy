#!/usr/bin/env node
// Brandzy SQLite backup — WAL-safe, verified, with retention.
//
// Uses node:sqlite's online backup API, which produces a consistent snapshot
// even while the server holds WAL frames (never copy the raw .db/.db-wal
// files by hand). No sqlite3 CLI required — runs anywhere Node 22+ runs.
//
// Usage:
//   node scripts/backup-sqlite.mjs [--verify] [source] [backup-dir]
//   DATABASE_PATH=./data/talos.db BACKUP_DIR=./backups RETENTION_DAYS=30 node scripts/backup-sqlite.mjs --verify
//
// Restore drill (disposable copy only, never over live data):
//   1. node scripts/backup-sqlite.mjs --verify            # verified backup in ./backups
//   2. cp ./backups/talos-<ts>.db /tmp/restore-check.db
//   3. DATABASE_PATH=/tmp/restore-check.db PORT=4100 npx tsx watch server/src/index.ts
//   4. curl localhost:4100/api/ready && exercise a login journey
//   5. stop server, rm /tmp/restore-check.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const verify = args.includes('--verify');
const positional = args.filter((a) => !a.startsWith('--'));
const source = positional[0] || process.env.DATABASE_PATH || './data/talos.db';
const backupDir = positional[1] || process.env.BACKUP_DIR || './backups';
const retentionDays = Number(process.env.RETENTION_DAYS || '30');

if (!fs.existsSync(source)) {
  console.error(`backup: database not found at ${source}`);
  process.exit(1);
}
fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '') + 'Z';
const out = path.join(backupDir, `talos-${stamp}.db`);

const src = new DatabaseSync(source);
try {
  // VACUUM INTO writes a transactionally-consistent copy; safe on a live WAL database.
  src.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
} finally {
  src.close();
}

const dst = new DatabaseSync(out);
try {
  const check = dst.prepare('PRAGMA integrity_check;').get();
  if (check?.integrity_check !== 'ok') {
    console.error(`backup: integrity_check FAILED on ${out}`);
    dst.close();
    process.exit(1);
  }
  if (verify) {
    const tables = ['users', 'organizations', 'memberships', 'campaigns', 'subscriptions', 'background_jobs', '_schema_migrations'];
    const counts = {};
    for (const t of tables) {
      try {
        counts[t] = dst.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()?.n;
      } catch {
        counts[t] = 'missing';
      }
    }
    const migrations = dst.prepare('SELECT version, name FROM _schema_migrations ORDER BY version').all();
    console.log(JSON.stringify({ backup: out, integrity: 'ok', counts, migrations: migrations.length }, null, 2));
  } else {
    console.log(`backup: verified ${out} (integrity ok)`);
  }
} finally {
  dst.close();
}

// Retention
const cutoff = Date.now() - retentionDays * 86400000;
for (const f of fs.readdirSync(backupDir)) {
  if (!/^talos-.*\.db$/.test(f)) continue;
  const p = path.join(backupDir, f);
  if (p === out) continue;
  if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p);
}
