import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrations.js';
import { getDb, closeDb } from '../src/db/connection.js';

export function setupTestEnvironment() {
  const testDbDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(testDbDir)) {
    fs.mkdirSync(testDbDir, { recursive: true });
  }

  // Ensure migrations run
  runMigrations();
  const app = createApp();

  return { app, db: getDb() };
}

export function cleanupTestDatabase() {
  closeDb();
}
