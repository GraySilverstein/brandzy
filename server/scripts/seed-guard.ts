/**
 * Production guard for development seeders. Imported by seed scripts and by
 * tests that prove the refusal (without executing any seeder main()).
 */
export function assertSeedAllowed(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('REFUSED: tier seeding is disabled in production.');
  }
  const dbUrl = process.env.DATABASE_URL || '';
  if (/postgres|neon|supabase|turso|libsql/i.test(dbUrl) && !/localhost|127\.0\.0\.1|file:|:memory:/i.test(dbUrl)) {
    throw new Error('REFUSED: DATABASE_URL looks hosted. Seed only local dev databases.');
  }
}
