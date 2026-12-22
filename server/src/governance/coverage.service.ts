import { getDatabase } from '../db/connection.js';
import { regulatoryLibraryService } from './regulatory-library.service.js';

export interface CoverageMetrics {
  totals: {
    sources: number;
    verifiedSources: number;
    pendingRetrieval: number;
    awaitingVerification: number;
    expired: number;
    superseded: number;
    withdrawn: number;
    verifiedProvisions: number;
    pendingProvisions: number;
    checksWithoutEvidence: number;
    reportsAffected: number;
    approachingExpiry: number;
  };
  byJurisdiction: Array<{ jurisdiction: string; sources: number; verified: number }>;
  byAuthority: Array<{ authority: string; sources: number; verified: number }>;
  byCategory: Array<{ category: string; checks: number; covered: number }>;
  byStatus: Array<{ status: string; sources: number }>;
  byProvisionStatus: Array<{ status: string; provisions: number }>;
  checks: Array<{
    key: string;
    title: string;
    category: string;
    citable: number;
    covered: boolean;
    exclusionReasons: string[];
  }>;
  indicators: {
    verifiedCoverage: number;
    unverifiedCoverage: number;
    missingEvidence: number;
    expiringEvidence: number;
    conflictingEvidence: number;
    unknownApplicability: number;
    totalChecks: number;
  };
}

const EXPIRY_WINDOW_DAYS = 30;

export function computeCoverage(): CoverageMetrics {
  const db = getDatabase();
  const now = new Date();

  const sourceRows = db.prepare(
    `SELECT verification_status, jurisdiction, issuing_authority, expiry_date FROM governance_sources`
  ).all() as any[];
  const provisionRows = db.prepare(
    `SELECT verification_status FROM governance_provisions`
  ).all() as any[];

  const byStatus = new Map<string, number>();
  const byJuris = new Map<string, { sources: number; verified: number }>();
  const byAuth = new Map<string, { sources: number; verified: number }>();
  let verifiedSources = 0;
  let pendingRetrieval = 0;
  let awaitingVerification = 0;
  let expired = 0;
  let superseded = 0;
  let withdrawn = 0;
  let approachingExpiry = 0;

  for (const r of sourceRows) {
    const st = String(r.verification_status || 'unknown');
    byStatus.set(st, (byStatus.get(st) ?? 0) + 1);
    if (st === 'verified') verifiedSources++;
    if (st === 'pending_retrieval') pendingRetrieval++;
    if (st === 'pending_verification' || st === 'draft') awaitingVerification++;
    if (st === 'expired') expired++;
    if (st === 'superseded') superseded++;
    if (st === 'withdrawn') withdrawn++;

    const j = String(r.jurisdiction || 'UNKNOWN');
    const je = byJuris.get(j) ?? { sources: 0, verified: 0 };
    je.sources++;
    if (st === 'verified') je.verified++;
    byJuris.set(j, je);

    const a = String(r.issuing_authority || 'UNKNOWN');
    const ae = byAuth.get(a) ?? { sources: 0, verified: 0 };
    ae.sources++;
    if (st === 'verified') ae.verified++;
    byAuth.set(a, ae);

    if (r.expiry_date && st === 'verified') {
      const exp = Date.parse(String(r.expiry_date));
      if (!Number.isNaN(exp)) {
        const days = (exp - now.getTime()) / 86400000;
        if (days >= 0 && days <= EXPIRY_WINDOW_DAYS) approachingExpiry++;
        if (days < 0) {
          // Stored as verified but past expiry: count as expired for operations.
          expired++;
        }
      }
    }
  }

  const byProvStatus = new Map<string, number>();
  let verifiedProvisions = 0;
  let pendingProvisions = 0;
  for (const r of provisionRows) {
    const st = String(r.verification_status || 'unknown');
    byProvStatus.set(st, (byProvStatus.get(st) ?? 0) + 1);
    if (st === 'verified') verifiedProvisions++;
    if (st === 'pending_verification' || st === 'draft') pendingProvisions++;
  }

  const checks = regulatoryLibraryService.listChecks();
  const checkViews = checks.map((c) => {
    const { provisions, excluded } = regulatoryLibraryService.citableProvisionsForCheck(c.key);
    return {
      key: c.key,
      title: c.title,
      category: c.category,
      citable: provisions.length,
      covered: provisions.length > 0,
      exclusionReasons: excluded.map((e) => e.reason).slice(0, 5),
    };
  });
  const checksWithoutEvidence = checkViews.filter((c) => !c.covered).length;

  // Reports affected: distinct reports with a flagged citation.
  let reportsAffected = 0;
  try {
    const row = db.prepare(
      `SELECT COUNT(DISTINCT report_id) AS n FROM discovery_report_citations WHERE flagged_at IS NOT NULL`
    ).get() as { n: number } | undefined;
    reportsAffected = Number(row?.n ?? 0);
  } catch {
    reportsAffected = 0;
  }

  // Category rollup from check coverage.
  const byCat = new Map<string, { checks: number; covered: number }>();
  for (const c of checkViews) {
    const e = byCat.get(c.category) ?? { checks: 0, covered: 0 };
    e.checks++;
    if (c.covered) e.covered++;
    byCat.set(c.category, e);
  }

  const totalChecks = checkViews.length || 1;
  const covered = checkViews.filter((c) => c.covered).length;
  const conflicting = checkViews.filter((c) =>
    c.exclusionReasons.some((r) => r.toLowerCase().includes('conflict') || r.toLowerCase().includes('superseded'))
  ).length;

  return {
    totals: {
      sources: sourceRows.length,
      verifiedSources,
      pendingRetrieval,
      awaitingVerification,
      expired,
      superseded,
      withdrawn,
      verifiedProvisions,
      pendingProvisions,
      checksWithoutEvidence,
      reportsAffected,
      approachingExpiry,
    },
    byJurisdiction: Array.from(byJuris.entries()).map(([jurisdiction, v]) => ({ jurisdiction, ...v })),
    byAuthority: Array.from(byAuth.entries()).map(([authority, v]) => ({ authority, ...v })),
    byCategory: Array.from(byCat.entries()).map(([category, v]) => ({ category, ...v })),
    byStatus: Array.from(byStatus.entries()).map(([status, sources]) => ({ status, sources })),
    byProvisionStatus: Array.from(byProvStatus.entries()).map(([status, provisions]) => ({ status, provisions })),
    checks: checkViews,
    indicators: {
      verifiedCoverage: covered / totalChecks,
      unverifiedCoverage: (totalChecks - covered - checksWithoutEvidence) / totalChecks,
      missingEvidence: checksWithoutEvidence / totalChecks,
      expiringEvidence: approachingExpiry,
      conflictingEvidence: conflicting,
      unknownApplicability: checksWithoutEvidence,
      totalChecks: checkViews.length,
    },
  };
}
