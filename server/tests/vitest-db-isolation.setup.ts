import crypto from 'node:crypto';
import path from 'node:path';

/**
 * Per-test-file database isolation.
 *
 * Vitest runs this setup file before each test file, ahead of that file's
 * imports, so the `config` module reads the path set here. Every file gets its
 * own SQLite database, so parallel files cannot write into each other's state.
 * The name keeps the `talos.test.db` prefix; global-setup removes these files
 * before each run. Nothing here touches the development database.
 */
const name = `talos.test.db.${crypto.randomUUID()}`;
process.env.DATABASE_PATH = path.resolve(process.cwd(), 'data', name);
