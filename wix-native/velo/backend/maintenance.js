/**
 * Brandzy — scheduled maintenance for the native Wix site.
 * Runs from jobs.config on the site's backend (UTC). No public endpoint.
 */
import wixData from 'wix-data';

const RATE_COLLECTION = 'BrandzyRateLimits';
const MAX_PASSES = 10;
const PAGE_SIZE = 100;

function log(level, message, data) {
  const line = `[brandzy-maintenance] ${message}`;
  if (level === 'error') console.error(line, data || '');
  else console.info(line, data || '');
}

/**
 * Delete expired rate-limit rows in bounded batches.
 * Idempotent: a failed run leaves remaining rows for the next run.
 */
export async function cleanupRateLimits() {
  const now = new Date();
  let removed = 0;

  try {
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      const result = await wixData
        .query(RATE_COLLECTION)
        .lt('expiresAt', now)
        .limit(PAGE_SIZE)
        .find({ suppressAuth: true });

      if (!result.items.length) break;

      const ids = result.items.map((item) => item._id);
      await wixData.bulkRemove(RATE_COLLECTION, ids, { suppressAuth: true });
      removed += ids.length;
      if (ids.length < PAGE_SIZE) break;
    }
    log('info', 'rate limit cleanup complete', { removed });
    return { ok: true, removed };
  } catch (error) {
    log('error', 'rate limit cleanup failed', { removed, error: error && error.name ? error.name : 'Error' });
    return { ok: false, removed };
  }
}
