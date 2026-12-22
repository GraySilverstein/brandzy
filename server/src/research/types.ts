/**
 * Deterministic web-research evidence intelligence.
 *
 * Tavily is a retrieval source, never the authority on what Brandzy believes.
 * Every material claim keeps provenance (claim id, source URL, canonical URL,
 * timestamps, passages, independence group, confidence, temporal validity)
 * from retrieval through synthesis, and synthesis never upgrades weak
 * evidence by presenting it more confidently.
 *
 * All evaluation here is deterministic and offline-testable. An LLM may later
 * assist with semantic extraction, but it is never the authority for whether
 * evidence is valid — these rules are.
 */

/** Research intent: drives query planning and tier enforcement. */
export type ResearchIntent = 'general' | 'brand' | 'reviews' | 'competitor' | 'market';

/** A single planned search query derived from a research intent. */
export interface PlannedQuery {
  query: string;
  topicKey: string;
  timeRange?: 'day' | 'week' | 'month' | 'year';
  maxResults?: number;
}

/** Raw document as returned by the retrieval provider. */
export interface RawDocument {
  url: string;
  title: string;
  snippet: string;
  content?: string;
  publishedDate?: string;
  score?: number;
}

/** Document after normalization: canonical identity, clean text, flags. */
export interface NormalizedDocument {
  id: string;
  url: string;
  canonicalUrl: string;
  domain: string;
  title: string;
  passage: string;
  publishedAt: string | null;
  retrievedAt: string;
  sourceType: 'first_party' | 'review' | 'aggregator' | 'secondary' | 'unknown';
  extractionFailed: boolean;
  injectionFlags: string[];
  independenceGroup: string;
}

/** A material claim Brandzy may assert, with full provenance. */
export interface EvidenceClaim {
  id: string;
  topicKey: string;
  text: string;
  claimType: 'fact' | 'statistic' | 'quote' | 'positioning' | 'sentiment' | 'offer';
  /** Normalized comparable value for contradiction detection (number or text). */
  value?: number | string;
  unit?: string;
  polarity?: 'positive' | 'negative' | 'neutral';
  sourceDocId: string;
  passage: string;
  publishedAt: string | null;
  /** Zero-based sentence position within the source passage. Same-sentence claims are facets of one observation and never corroborate or contradict each other. */
  sentenceIndex?: number;
}

/** Deterministic confidence ladder. Never a manufactured probability. */
export type ClaimConfidence =
  | 'verified_fact'
  | 'supported'
  | 'hypothesis'
  | 'unverified'
  | 'contested';

/** Temporal validity of a claim relative to retrieval time. */
export type TemporalValidity = 'current' | 'stale' | 'historical' | 'unknown';

/** Evaluation outcome for one claim. */
export interface ClaimEvaluation {
  claimId: string;
  confidence: ClaimConfidence;
  temporalValidity: TemporalValidity;
  independentConfirmations: number;
  /** Confirmations from non-weak, dated sources in distinct groups. Verification requires datedConfirmations >= 2: undated or weak-origin copies can support, never verify. */
  datedConfirmations: number;
  supportingClaimIds: string[];
  contradictingClaimIds: string[];
  limitations: string[];
}

/** Structured synthesis: organized intelligence, never a raw snippet dump. */
export interface ResearchSynthesis {
  intent: ResearchIntent;
  keyFindings: Array<{ text: string; claimIds: string[]; confidence: ClaimConfidence }>;
  supportingEvidence: Array<{ claimId: string; sourceUrl: string; domain: string; publishedAt: string | null }>;
  contradictions: Array<{ topicKey: string; claimIds: string[]; note: string }>;
  entities: string[];
  trends: string[];
  customerVoice: { praise: string[]; complaints: string[] };
  opportunities: string[];
  risks: string[];
  unknowns: string[];
  researchGaps: string[];
  nextSteps: string[];
  overallConfidence: ClaimConfidence;
  generatedAt: string;
}

/** Persisted research run bookkeeping. */
export interface ResearchRunRecord {
  id: string;
  organizationId: string;
  userId: string | null;
  purpose: string;
  feature: string;
  intent: ResearchIntent;
  queries: PlannedQuery[];
  status: 'running' | 'completed' | 'failed' | 'blocked';
  documentsRetrieved: number;
  sourcesUsed: number;
  extractionsUsed: number;
  providerTokens: number;
  estimatedCostUsd: number | null;
}
