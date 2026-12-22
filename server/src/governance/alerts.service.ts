import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { computeCoverage } from './coverage.service.js';
import { regulatoryLibraryService } from './regulatory-library.service.js';

export interface GovernanceAlert {
  id: string;
  alertKey: string;
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  details: Record<string, unknown>;
  sourceId: string | null;
  provisionId: string | null;
  checkKey: string | null;
  reportCount: number;
  status: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

const ALERT_HISTORY_LIMIT = 200;

function upsertAlert(input: {
  alertKey: string;
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  details?: Record<string, unknown>;
  sourceId?: string | null;
  provisionId?: string | null;
  checkKey?: string | null;
  reportCount?: number;
}): GovernanceAlert {
  const db = getDatabase();
  const now = new Date().toISOString();
  const existing = db.prepare(`SELECT * FROM governance_alerts WHERE alert_key = ?`).get(input.alertKey) as any;
  if (existing) {
    db.prepare(
      `UPDATE governance_alerts SET last_seen_at = ?, report_count = ?, details_json = ?, status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END WHERE alert_key = ?`
    ).run(now, input.reportCount ?? existing.report_count ?? 0, JSON.stringify(input.details ?? {}), input.alertKey);
    const row = db.prepare(`SELECT * FROM governance_alerts WHERE alert_key = ?`).get(input.alertKey) as any;
    return mapAlert(row);
  }
  const id = `galt_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO governance_alerts (id, alert_key, kind, severity, title, details_json, source_id, provision_id, check_key, report_count, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`
  ).run(
    id,
    input.alertKey,
    input.kind,
    input.severity,
    input.title,
    JSON.stringify(input.details ?? {}),
    input.sourceId ?? null,
    input.provisionId ?? null,
    input.checkKey ?? null,
    input.reportCount ?? 0
  );
  const row = db.prepare(`SELECT * FROM governance_alerts WHERE id = ?`).get(id) as any;
  return mapAlert(row);
}

function mapAlert(row: any): GovernanceAlert {
  let details: Record<string, unknown> = {};
  try {
    details = JSON.parse(row.details_json || '{}');
  } catch {
    details = {};
  }
  return {
    id: row.id,
    alertKey: row.alert_key,
    kind: row.kind,
    severity: row.severity,
    title: row.title,
    details,
    sourceId: row.source_id ?? null,
    provisionId: row.provision_id ?? null,
    checkKey: row.check_key ?? null,
    reportCount: Number(row.report_count ?? 0),
    status: row.status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  };
}

export function listAlerts(status = 'open', limit = 100): GovernanceAlert[] {
  const db = getDatabase();
  const bounded = Math.min(Math.max(limit, 1), ALERT_HISTORY_LIMIT);
  const rows =
    status === 'all'
      ? (db.prepare(`SELECT * FROM governance_alerts ORDER BY last_seen_at DESC LIMIT ?`).all(bounded) as any[])
      : (db.prepare(`SELECT * FROM governance_alerts WHERE status = ? ORDER BY last_seen_at DESC LIMIT ?`).all(status, bounded) as any[]);
  return rows.map(mapAlert);
}

export function acknowledgeAlert(id: string): boolean {
  const db = getDatabase();
  const r = db.prepare(`UPDATE governance_alerts SET status = 'acknowledged' WHERE id = ? AND status = 'open'`).run(id);
  return Number((r as { changes?: number }).changes ?? 0) > 0;
}

export function resolveAlert(id: string): boolean {
  const db = getDatabase();
  const r = db
    .prepare(`UPDATE governance_alerts SET status = 'resolved', resolved_at = datetime('now') WHERE id = ? AND status != 'resolved'`)
    .run(id);
  return Number((r as { changes?: number }).changes ?? 0) > 0;
}

/**
 * Recompute operational alerts from current library state. Deduplicated by
 * alert_key so repeated runs do not spam; re-occurring conditions reopen.
 * Never invents evidence: it only describes what is missing or changing.
 */
export function refreshGovernanceAlerts(): GovernanceAlert[] {
  const coverage = computeCoverage();
  const out: GovernanceAlert[] = [];
  const nowDays = 30;

  if (coverage.totals.sources === 0 || coverage.totals.verifiedSources === 0) {
    out.push(
      upsertAlert({
        alertKey: 'library.zero_verified',
        kind: 'zero_evidence',
        severity: 'critical',
        title: 'Regulatory library has zero verified sources',
        details: {
          what: 'No verified regulatory source exists, so every governance check reports insufficient evidence.',
          jurisdiction: 'IN',
          detectedAt: new Date().toISOString(),
          action: 'Verify an official source against the publisher allowlist, then register its provisions.',
          consolePath: '/platform/governance/evidence',
        },
        reportCount: 0,
      })
    );
  }

  for (const check of coverage.checks.filter((c) => !c.covered)) {
    out.push(
      upsertAlert({
        alertKey: `check.no_evidence.${check.key}`,
        kind: 'check_without_evidence',
        severity: 'warning',
        title: `Check without citable evidence: ${check.title}`,
        details: {
          what: `No citable provision exists for ${check.key}.`,
          exclusionReasons: check.exclusionReasons,
          category: check.category,
          detectedAt: new Date().toISOString(),
          action: 'Register and verify a provision for this check, or record why it is out of scope.',
          consolePath: '/platform/governance/evidence',
        },
        checkKey: check.key,
      })
    );
  }

  // Expiry / approaching expiry from stored sources.
  const db = getDatabase();
  const rows = db.prepare(`SELECT id, title, expiry_date, verification_status FROM governance_sources WHERE expiry_date IS NOT NULL`).all() as any[];
  const nowMs = Date.now();
  for (const r of rows) {
    const exp = Date.parse(String(r.expiry_date));
    if (Number.isNaN(exp)) continue;
    const days = (exp - nowMs) / 86400000;
    if (days < 0) {
      out.push(
        upsertAlert({
          alertKey: `source.expired.${r.id}`,
          kind: 'source_expired',
          severity: 'critical',
          title: `Source expired: ${String(r.title).slice(0, 120)}`,
          details: { expiryDate: r.expiry_date, detectedAt: new Date().toISOString(), action: 'Re-verify against the current official document or supersede it.', consolePath: `/platform/governance/evidence?source=${r.id}` },
          sourceId: r.id,
        })
      );
    } else if (days <= nowDays && String(r.verification_status) === 'verified') {
      out.push(
        upsertAlert({
          alertKey: `source.expiring.${r.id}`,
          kind: 'source_expiring',
          severity: 'warning',
          title: `Source expiring in ${Math.ceil(days)} days: ${String(r.title).slice(0, 120)}`,
          details: { expiryDate: r.expiry_date, detectedAt: new Date().toISOString(), action: 'Schedule re-verification before expiry; citations stop at expiry.', consolePath: `/platform/governance/evidence?source=${r.id}` },
          sourceId: r.id,
        })
      );
    }
  }

  // Withdrawn / superseded sources that still have citations.
  for (const s of ['superseded', 'withdrawn'] as const) {
    const changed = db.prepare(`SELECT id, title FROM governance_sources WHERE verification_status = ?`).all(s) as any[];
    for (const r of changed) {
      const impact = regulatoryLibraryService.citationImpact(r.id);
      if (impact.totalCitations > 0) {
        out.push(
          upsertAlert({
            alertKey: `source.${s}.${r.id}`,
            kind: s === 'withdrawn' ? 'source_withdrawn' : 'source_superseded',
            severity: 'warning',
            title: `Source ${s}: ${String(r.title).slice(0, 120)} (${impact.totalCitations} citations)`,
            details: {
              affectedReports: impact.totalCitations,
              flagged: impact.flaggedCitations,
              detectedAt: new Date().toISOString(),
              action: 'Review affected reports; offer reassessment without rewriting history.',
              consolePath: `/platform/governance/evidence?source=${r.id}`,
            },
            sourceId: r.id,
            reportCount: impact.totalCitations,
          })
        );
      }
    }
  }

  return out;
}
