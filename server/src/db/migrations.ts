import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, runTransaction } from './connection.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function runMigrations(db?: DatabaseSync): { applied: string[]; total: number } {
  const database = db || getDb();

  // Create migrations table
  database.exec(`
    CREATE TABLE IF NOT EXISTS _schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const migrationsDir = path.resolve(__dirname, 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    return { applied: [], total: 0 };
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRows = database.prepare('SELECT version, name, checksum FROM _schema_migrations ORDER BY version ASC').all() as Array<{
    version: number;
    name: string;
    checksum: string;
  }>;

  const appliedMap = new Map<number, string>(appliedRows.map((r) => [r.version, r.checksum]));
  const newlyApplied: string[] = [];

  for (const file of files) {
    const versionMatch = file.match(/^(\d+)/);
    if (!versionMatch) continue;

    const version = parseInt(versionMatch[1], 10);
    const filePath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(filePath, 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');

    if (appliedMap.has(version)) {
      const existingChecksum = appliedMap.get(version);
      if (existingChecksum !== checksum) {
        throw new Error(
          `Checksum mismatch for migration version ${version} (${file}). Expected ${existingChecksum}, calculated ${checksum}. Existing migrations must be immutable.`
        );
      }
      continue;
    }

    // Apply migration
    runTransaction(database, () => {
      database.exec(sql);
      const insert = database.prepare('INSERT INTO _schema_migrations (version, name, checksum) VALUES (?, ?, ?)');
      insert.run(version, file, checksum);
    });

    newlyApplied.push(file);
    console.log(`[Database Migration] Applied: ${file}`);
  }

  return { applied: newlyApplied, total: files.length };
}
