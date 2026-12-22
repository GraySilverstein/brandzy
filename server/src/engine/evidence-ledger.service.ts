import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import type { EvidenceRecord, ReliabilityLevel } from './types.js';

export class EvidenceLedgerService {
  /**
   * Log an empirical observation with source provenance and freshness expiry
   */
  public recordEvidence(input: {
    organizationId: string;
    entityType: string;
    entityId: string;
    source: string;
    observationText: string;
    metrics?: Record<string, number | string>;
    confidence?: number;
    reliability?: ReliabilityLevel;
    freshnessExpiryHours?: number;
    contextVersion?: number;
  }): EvidenceRecord {
    const db = getDatabase();
    const id = `evi_${crypto.randomUUID()}`;
    const now = new Date();
    const confidence = input.confidence ?? 1.0;
    const reliability = input.reliability ?? 'high';
    const contextVersion = input.contextVersion ?? 1;

    let freshnessExpiry: string | null = null;
    if (input.freshnessExpiryHours) {
      freshnessExpiry = new Date(now.getTime() + input.freshnessExpiryHours * 3600 * 1000).toISOString();
    }

    db.prepare(
      `INSERT INTO evidence_records (
        id, organization_id, entity_type, entity_id, source, observation_text,
        metrics_json, confidence, reliability, observed_at, freshness_expiry, context_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.organizationId,
      input.entityType,
      input.entityId,
      input.source,
      input.observationText,
      JSON.stringify(input.metrics || {}),
      confidence,
      reliability,
      now.toISOString(),
      freshnessExpiry,
      contextVersion
    );

    return {
      id,
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      source: input.source,
      observationText: input.observationText,
      metrics: input.metrics,
      confidence,
      reliability,
      observedAt: now.toISOString(),
      freshnessExpiry: freshnessExpiry || undefined,
      contextVersion,
    };
  }

  /**
   * Retrieve active evidence records for an entity, filtering out expired records
   */
  public getEvidenceForEntity(organizationId: string, entityType: string, entityId: string): EvidenceRecord[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT * FROM evidence_records
         WHERE organization_id = ? AND entity_type = ? AND entity_id = ?
         AND (freshness_expiry IS NULL OR freshness_expiry > datetime('now'))
         ORDER BY confidence DESC, observed_at DESC`
      )
      .all(organizationId, entityType, entityId) as any[];

    return rows.map((r) => this.mapRowToRecord(r));
  }

  /**
   * Check if a set of evidence references are still fresh and verifiable
   */
  public validateEvidenceRefs(
    organizationId: string,
    evidenceIds: string[]
  ): { valid: boolean; staleIds: string[]; missingIds: string[] } {
    if (evidenceIds.length === 0) return { valid: true, staleIds: [], missingIds: [] };

    const db = getDatabase();
    const staleIds: string[] = [];
    const missingIds: string[] = [];

    for (const eid of evidenceIds) {
      const row = db
        .prepare(`SELECT id, freshness_expiry FROM evidence_records WHERE organization_id = ? AND id = ?`)
        .get(organizationId, eid) as any;

      if (!row) {
        missingIds.push(eid);
      } else if (row.freshness_expiry && new Date(row.freshness_expiry) < new Date()) {
        staleIds.push(eid);
      }
    }

    return {
      valid: staleIds.length === 0 && missingIds.length === 0,
      staleIds,
      missingIds,
    };
  }

  /**
   * Formats structured answers to the 7 core evidence questions.
   *
   * Every field is derived from the ledger. The previous implementation
   * returned fixed sentences ("Direct causal connection between observed
   * inventory, audience demand, and suggested action.") regardless of the
   * evidence, which presented an assertion as if it were the reasoning. When a
   * question cannot be answered from recorded evidence it is reported as
   * unknown instead of being filled with plausible text.
   */
  public explainEvidenceForRecommendation(
    organizationId: string,
    evidenceIds: string[]
  ): {
    whatTalosObserved: string[];
    sources: string[];
    freshnessAndReliability: string;
    reasoningBridge: string;
    assumptionsRemaining: string[];
    whatIsUncertain: string;
    additionalDataNeeded: string;
    evidenceCount: number;
    missingEvidenceIds: string[];
  } {
    if (evidenceIds.length === 0) {
      return {
        whatTalosObserved: [],
        sources: [],
        freshnessAndReliability: 'No evidence linked to this decision.',
        reasoningBridge:
          'This decision is not linked to any recorded observation, so Brandzy cannot state an evidence-based reason for it.',
        assumptionsRemaining: ['The recommendation rests on unstated assumptions rather than recorded evidence.'],
        whatIsUncertain: 'Everything about this recommendation that depends on observed business facts.',
        additionalDataNeeded:
          'Link at least one ledger observation (for example a catalogue sync or an order event) to this recommendation.',
        evidenceCount: 0,
        missingEvidenceIds: [],
      };
    }

    const db = getDatabase();
    const observations: string[] = [];
    const sources: Set<string> = new Set();
    const missingEvidenceIds: string[] = [];
    let minReliability: ReliabilityLevel = 'high';
    let oldestObservedAt: string | null = null;

    for (const id of evidenceIds) {
      const row = db
        .prepare(
          `SELECT * FROM evidence_records WHERE organization_id = ? AND id = ?
           AND (freshness_expiry IS NULL OR freshness_expiry > datetime('now'))`
        )
        .get(organizationId, id) as any;

      if (!row) {
        // Missing or stale evidence is reported explicitly rather than skipped.
        missingEvidenceIds.push(id);
        continue;
      }

      observations.push(row.observation_text);
      sources.add(row.source);
      if (!oldestObservedAt || row.observed_at < oldestObservedAt) {
        oldestObservedAt = row.observed_at;
      }
      if (row.reliability === 'low' || row.reliability === 'unverified') {
        minReliability = row.reliability;
      } else if (row.reliability === 'medium' && minReliability === 'high') {
        minReliability = 'medium';
      }
    }

    if (observations.length === 0) {
      return {
        whatTalosObserved: [],
        sources: [],
        freshnessAndReliability: 'All linked evidence is missing or stale.',
        reasoningBridge:
          'The evidence referenced by this decision is no longer available or has expired, so it cannot support the recommendation.',
        assumptionsRemaining: [],
        whatIsUncertain: 'Whether the conditions that produced this recommendation still hold.',
        additionalDataNeeded: 'Refresh the provider synchronization to replace stale evidence.',
        evidenceCount: 0,
        missingEvidenceIds,
      };
    }

    const reliabilityNote =
      minReliability === 'high'
        ? 'all linked observations report high reliability'
        : `the weakest linked observation is rated '${minReliability}'`;

    return {
      whatTalosObserved: observations,
      sources: Array.from(sources),
      freshnessAndReliability: `${observations.length} linked observation(s); ${reliabilityNote}. Oldest observation: ${
        oldestObservedAt || 'unknown'
      }.`,
      reasoningBridge: `Recommendation is grounded in the ${observations.length} observation(s) above from ${
        Array.from(sources).join(', ') || 'unrecorded sources'
      }.`, // No causal claim is asserted beyond what was observed.
      assumptionsRemaining: [],
      whatIsUncertain:
        minReliability === 'high'
          ? 'Whether the observed conditions persist through the execution window.'
          : 'The accuracy of the lower-reliability observations underpinning this recommendation.',
      additionalDataNeeded:
        missingEvidenceIds.length > 0
          ? `Re-link ${missingEvidenceIds.length} missing or stale evidence record(s), or refresh provider synchronization.`
          : 'Post-execution outcome observations to evaluate the effect.',
      evidenceCount: observations.length,
      missingEvidenceIds,
    };
  }

  private mapRowToRecord(r: any): EvidenceRecord {
    return {
      id: r.id,
      organizationId: r.organization_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      source: r.source,
      observationText: r.observation_text,
      metrics: JSON.parse(r.metrics_json || '{}'),
      confidence: r.confidence,
      reliability: r.reliability,
      observedAt: r.observed_at,
      freshnessExpiry: r.freshness_expiry || undefined,
      contextVersion: r.context_version,
    };
  }
}

export const evidenceLedgerService = new EvidenceLedgerService();
