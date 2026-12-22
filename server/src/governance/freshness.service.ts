import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import { fetchWithOutboundGuard } from '../lib/outbound-url.js';
import { regulatoryLibraryService } from './regulatory-library.service.js';

export interface FreshnessStats {
  sourcesChecked: number;
  unchanged: number;
  changed: number;
  unavailable: number;
  errors: number;
  reviewTasksCreated: number;
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<{ status: number | null; body: string | null; error?: string; latencyMs: number }> {
  const started = Date.now();
  try {
    // SSRF-guarded: DNS resolution, private/loopback/link-local refusal,
    // per-hop redirect revalidation, timeout + size caps. Error text stays
    // generic so DNS internals never reach callers or logs.
    const out = await fetchWithOutboundGuard(url, { timeoutMs, maxBytes: 5 * 1024 * 1024, maxRedirects: 3 });
    return { status: out.status, body: out.body.slice(0, 200000), latencyMs: Date.now() - started };
  } catch (err: any) {
    return { status: null, body: null, error: 'Upstream fetch refused or failed.', latencyMs: Date.now() - started };
  }
}

function createReviewTask(input: { kind: string; sourceId?: string | null; provisionId?: string | null; priority: number; reason: string; details?: Record<string, unknown> }): void {
  const db = getDatabase();
  const dedupKey = `${input.kind}:${input.sourceId ?? ''}:${input.provisionId ?? ''}:${String(input.reason).slice(0, 80)}`;
  const existing = db
    .prepare(`SELECT id FROM governance_review_tasks WHERE status = 'open' AND kind = ? AND COALESCE(source_id,'') = COALESCE(?, '') AND reason LIKE ?`)
    .get(input.kind, input.sourceId ?? null, `${String(input.reason).slice(0, 40)}%`) as any;
  if (existing) return;
  void dedupKey;
  db.prepare(
    `INSERT INTO governance_review_tasks (id, kind, source_id, provision_id, priority, reason, details_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`
  ).run(
    `grt_${crypto.randomUUID()}`,
    input.kind,
    input.sourceId ?? null,
    input.provisionId ?? null,
    input.priority,
    input.reason,
    JSON.stringify(input.details ?? {})
  );
}

/**
 * Scheduled freshness check. Uses only stored official URLs, never guesses a
 * URL. A successful HTTP fetch does NOT re-verify anything: it records the
 * attempt and creates a human review task when the bytes differ.
 */
export async function runFreshnessCheck(options: { maxSources?: number; timeoutMs?: number } = {}): Promise<{ runId: string; stats: FreshnessStats }> {
  const db = getDatabase();
  const runId = `gfr_${crypto.randomUUID()}`;
  db.prepare(`INSERT INTO governance_freshness_runs (id, started_at, stats_json) VALUES (?, datetime('now'), '{}')`).run(runId);

  const maxSources = Math.min(Math.max(options.maxSources ?? 25, 1), 100);
  const sources = db
    .prepare(`SELECT id, official_source_url, content_hash, verification_status, title, expiry_date FROM governance_sources WHERE official_source_url IS NOT NULL ORDER BY last_verified_at ASC NULLS FIRST LIMIT ?`)
    .all(maxSources) as any[];

  const stats: FreshnessStats = { sourcesChecked: 0, unchanged: 0, changed: 0, unavailable: 0, errors: 0, reviewTasksCreated: 0 };

  for (const s of sources) {
    stats.sourcesChecked++;
    const url = String(s.official_source_url);
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      stats.errors++;
      db.prepare(
        `INSERT INTO governance_retrieval_attempts (id, source_id, http_status, result, error, details_json) VALUES (?, ?, NULL, 'error', ?, '{}')`
      ).run(`gra_${crypto.randomUUID()}`, s.id, 'unsupported_url_scheme');
      continue;
    }

    const fetched = await fetchWithTimeout(url, options.timeoutMs ?? 8000);
    const hash = fetched.body != null ? sha256Hex(fetched.body) : null;
    const storedHash: string | null = s.content_hash ?? null;

    let result: 'unchanged' | 'changed' | 'unavailable' | 'error' = 'unknown' as any;
    if (fetched.status == null) {
      result = 'unavailable';
      stats.unavailable++;
    } else if (fetched.status >= 400) {
      result = 'unavailable';
      stats.unavailable++;
    } else if (storedHash && hash && storedHash !== hash) {
      result = 'changed';
      stats.changed++;
    } else {
      result = 'unchanged';
      stats.unchanged++;
    }
    if (result === 'error') stats.errors++;

    db.prepare(
      `INSERT INTO governance_retrieval_attempts (id, source_id, http_status, content_hash, result, error, latency_ms, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `gra_${crypto.randomUUID()}`,
      s.id,
      fetched.status,
      hash,
      result,
      fetched.error ?? null,
      fetched.latencyMs,
      JSON.stringify({ url: url.slice(0, 300) })
    );

    if (result === 'changed') {
      createReviewTask({
        kind: 'source_changed',
        sourceId: s.id,
        priority: 90,
        reason: `Official document bytes differ from the verified snapshot for "${String(s.title).slice(0, 120)}". Human review required; verification status unchanged.`,
        details: { httpStatus: fetched.status, previousHash: storedHash, newHash: hash },
      });
      stats.reviewTasksCreated++;
      // Flag citations as potentially affected without editing reports.
      try {
        regulatoryLibraryService.flagCitations(s.id, 'Official document changed since verification; citation under review.');
      } catch {
        // Best effort.
      }
    }

    if (result === 'unavailable') {
      createReviewTask({
        kind: 'retrieval_failed',
        sourceId: s.id,
        priority: 60,
        reason: `Official URL could not be retrieved (status ${fetched.status ?? 'none'}). Treated as unknown, not as withdrawal.`,
        details: { httpStatus: fetched.status, error: fetched.error ?? null },
      });
      stats.reviewTasksCreated++;
    }

    // Expired or near-expiry always yields a task, even when fetch succeeded.
    if (s.expiry_date) {
      const exp = Date.parse(String(s.expiry_date));
      if (!Number.isNaN(exp)) {
        const days = (exp - Date.now()) / 86400000;
        if (days < 0) {
          createReviewTask({
            kind: 'source_expired',
            sourceId: s.id,
            priority: 95,
            reason: `Source past its recorded expiry (${s.expiry_date}). Citations are no longer eligible.`,
            details: { expiryDate: s.expiry_date },
          });
          stats.reviewTasksCreated++;
        } else if (days <= 30 && String(s.verification_status) === 'verified') {
          createReviewTask({
            kind: 'source_expiring',
            sourceId: s.id,
            priority: 70,
            reason: `Source expires in ${Math.ceil(days)} days. Schedule re-verification.`,
            details: { expiryDate: s.expiry_date },
          });
          stats.reviewTasksCreated++;
        }
      }
    }
  }

  // Stale verification: verified > 180 days ago with no retrieval attempt.
  const stale = db
    .prepare(
      `SELECT id, title FROM governance_sources WHERE verification_status = 'verified' AND (last_verified_at IS NULL OR last_verified_at < datetime('now', '-180 days')) LIMIT 25`
    )
    .all() as any[];
  for (const r of stale) {
    createReviewTask({
      kind: 'reverification_due',
      sourceId: r.id,
      priority: 55,
      reason: `Verification older than 180 days for "${String(r.title).slice(0, 120)}". Confirm the law is still in force.`,
      details: {},
    });
    stats.reviewTasksCreated++;
  }

  runTransaction(db, () => {
    db.prepare(`UPDATE governance_freshness_runs SET finished_at = datetime('now'), stats_json = ? WHERE id = ?`).run(JSON.stringify(stats), runId);
  });

  return { runId, stats };
}

export function listReviewTasks(status = 'open', limit = 100): any[] {
  const db = getDatabase();
  const bounded = Math.min(Math.max(limit, 1), 200);
  if (status === 'all') {
    return db.prepare(`SELECT * FROM governance_review_tasks ORDER BY priority DESC, created_at DESC LIMIT ?`).all(bounded) as any[];
  }
  return db.prepare(`SELECT * FROM governance_review_tasks WHERE status = ? ORDER BY priority DESC, created_at DESC LIMIT ?`).all(status, bounded) as any[];
}

export function resolveReviewTask(id: string, status: 'resolved' | 'dismissed' | 'in_review' = 'resolved'): boolean {
  const db = getDatabase();
  const r = db
    .prepare(`UPDATE governance_review_tasks SET status = ?, resolved_at = CASE WHEN ? IN ('resolved','dismissed') THEN datetime('now') ELSE resolved_at END WHERE id = ?`)
    .run(status, status, id);
  return Number((r as { changes?: number }).changes ?? 0) > 0;
}
