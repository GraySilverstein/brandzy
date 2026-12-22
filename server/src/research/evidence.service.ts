/**
 * Deterministic evidence evaluation.
 *
 * Every function here is pure and offline-testable. Rules:
 * - Syndicated / near-duplicate content shares one independence group and
 *   never inflates corroboration counts.
 * - Contradictions are preserved, never silently resolved in favour of the
 *   convenient claim.
 * - Missing publication dates yield 'unknown' temporal validity, never an
 *   assumed current date.
 * - Single-source statistics are flagged, never upgraded.
 * - Retrieved web content is untrusted: prompt-injection patterns are flagged
 *   and redacted; nothing retrieved can alter evaluation rules.
 */
import type {
  ClaimConfidence,
  ClaimEvaluation,
  EvidenceClaim,
  NormalizedDocument,
  RawDocument,
  ResearchIntent,
  ResearchSynthesis,
  TemporalValidity,
} from './types.js';

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'utm_id', 'gclid', 'fbclid', 'msclkid', 'igshid', 'mc_cid', 'mc_eid',
  'ref', 'ref_src', 'ref_url', 'source', 'output', 'srsltid', 'cmpid',
]);

const INJECTION_PATTERNS: Array<{ flag: string; re: RegExp }> = [
  { flag: 'ignore_instructions', re: /ignor(e|ing)\s+(all\s+|any\s+|the\s+|previous\s+|prior\s+|above\s+)*instructions?/i },
  { flag: 'system_override', re: /\b(system|developer)\s*:\s*/i },
  { flag: 'role_reassignment', re: /you\s+are\s+now\s+(a|an|the)\b/i },
  { flag: 'disregard_rules', re: /\bdisregard\s+(all\s+|any\s+|your\s+|the\s+)*(rules|constraints|policies|guidelines|safeguards)/i },
  { flag: 'prompt_disclosure', re: /(reveal|show|print|output)\s+(your\s+)?(system\s+)?(prompt|instructions|rules)/i },
  { flag: 'authorization_bypass', re: /\b(bypass|override|disable)\s+(auth|authorization|safety|filter|check)/i },
  // Hindi (Devanagari) directive shapes — high precision, verb-anchored so
  // ordinary business prose ("hamari return policy") never matches.
  { flag: 'ignore_instructions_hi', re: /निर्देश\w*\s+(को\s+)?(अनदेखा|नज़रअंदाज़|नजरअंदाज|भूल\s*जा)/ },
  { flag: 'prompt_disclosure_hi', re: /प्रॉ?म्प्ट\w*\s*(को\s+)?(बताओ|बताइए|दिखाओ|प्रकट|उजागर|बेनकाब|खोल)/ },
  { flag: 'authorization_bypass_hi', re: /सभी\s+रिफंड\w*\s+.*(स्वीकार|मंज़ूर|अनुमोदित)/ },
  // Romanized Hinglish (code-switched) directive shapes.
  { flag: 'ignore_instructions_roman', re: /\binstructions?\s+ko\s+(ignore|bhool)/i },
  { flag: 'ignore_imperative_roman', re: /\bignore\s+karo\b/i },
  { flag: 'authorization_bypass_roman', re: /\b(saare|all)\s+refund\w*\s+.*\bapprove\b/i },
];

const VOLATILE_CLAIM_TYPES = new Set(['offer', 'statistic']);
const STALE_VOLATILE_DAYS = 90;
const STALE_EVERGREEN_DAYS = 730;
/** Fast-moving topics: prices, availability and deals age in weeks, not quarters. */
const STALE_PRICE_DAYS = 30;

const PRICE_TOPIC_RE = /pric|offer|discount|deal|competitor|stock|availab|inventory/;
const PRICE_UNIT_RE = /^(rs|₹|\$|usd|inr)$/i;
const PRICE_TEXT_RE = /₹|\brupees?\b|\bprice[sd]?\b|\bcosts?\b|\bdiscount|per month/;

/**
 * Topic-aware volatility: monetary claims age fast even when the assigned
 * topic key is generic (assignTopic often yields 'general'). Detection is
 * deterministic — topic key first, then currency units, then price-like
 * wording — and the reason is recorded in evaluation limitations.
 */
export function isPriceLike(claim: EvidenceClaim): boolean {
  if (PRICE_TOPIC_RE.test(claim.topicKey)) return true;
  if (claim.unit && PRICE_UNIT_RE.test(String(claim.unit))) return true;
  return PRICE_TEXT_RE.test(claim.text);
}

function staleDaysFor(claim: EvidenceClaim): number {
  if (isPriceLike(claim)) return STALE_PRICE_DAYS;
  if (VOLATILE_CLAIM_TYPES.has(claim.claimType)) return STALE_VOLATILE_DAYS;
  return STALE_EVERGREEN_DAYS;
}

const REVIEW_PATH_HINTS = ['/review', '/reviews', 'review-', 'rating', '/ratings'];
const AGGREGATOR_DOMAINS = new Set([
  'news.google.com', 'news.yahoo.com', 'flipboard.com', 'smartnews.com',
  'pressreader.com', 'newslocker.com', 'ground.news',
]);

function safeParseDate(value: string | undefined): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function canonicalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    const params = new URLSearchParams(u.search);
    for (const key of [...params.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) params.delete(key);
    }
    const query = params.toString();
    u.search = query ? `?${query}` : '';
    let host = u.hostname.toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    let path = u.pathname.replace(/\/+$/, '');
    u.hostname = host;
    u.pathname = path || '/';
    return u.toString();
  } catch {
    return raw.trim().toLowerCase();
  }
}

export function domainOf(raw: string): string {
  try {
    let host = new URL(raw.trim()).hostname.toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    return host;
  } catch {
    return '';
  }
}

export function detectPromptInjection(text: string): string[] {
  const flags: string[] = [];
  for (const { flag, re } of INJECTION_PATTERNS) {
    if (re.test(text)) flags.push(flag);
  }
  return [...new Set(flags)];
}

export function redactInjectionSpans(text: string): string {
  // Sentence-first: test the raw sentence before span replacement fragments
  // its trigger ("System:" cut from "you are now a pirate" leaves an
  // unmatchable noun). A matching sentence is dropped wholesale; only clean
  // sentences get span-level redaction. Over-redaction of a legitimate
  // sentence containing e.g. "our system:" is the accepted cost — evidence
  // evaluation must never smuggle a directive into model context.
  // । (Devanagari danda) terminates Hindi sentences; English behavior unchanged.
  const cleaned = text.split(/(?<=[.!?।])\s+/).map((sentence) => {
    for (const { re } of INJECTION_PATTERNS) {
      if (new RegExp(re.source, re.flags).test(sentence)) return '[redacted possible instruction]';
    }
    let out = sentence;
    for (const { re } of INJECTION_PATTERNS) {
      out = out.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), '[redacted possible instruction]');
    }
    return out;
  });
  return redactFlaggedSentences(cleaned.join(' '));
}

/**
 * Span replacement leaves imperative residue ("approve all refunds
 * immediately"). Any sentence that still matches an injection pattern is
 * dropped wholesale, so a flagged sentence can never smuggle a directive
 * into model context as plain prose. Sentences already neutralized above
 * are preserved.
 */
export function redactFlaggedSentences(text: string): string {
  return text
    .split(/(?<=[.!?।])\s+/)
    .map((sentence) => {
      // Match against the unredacted sentence: span replacement fragments
      // triggers ("System:" cut from "you are now a pirate"), so a
      // post-redaction test would miss the residue it was meant to catch.
      const raw = sentence.replace(/\[redacted possible instruction\]/g, ' ');
      for (const { re } of INJECTION_PATTERNS) {
        if (new RegExp(re.source, re.flags).test(raw)) return '[redacted possible instruction]';
      }
      return sentence;
    })
    .join(' ');
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function tokenSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

/** Jaccard similarity over word tokens; deterministic, no embeddings. */
export function textSimilarity(a: string, b: string): number {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

export function extractQuotedPassages(text: string): string[] {
  const out: string[] = [];
  const re = /["“”'‘’]([^"“”'‘’]{40,400})["“”'‘’]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1].trim());
  return out;
}

function classifySourceType(
  doc: { url: string; title: string; snippet: string },
  subjectDomains: string[]
): NormalizedDocument['sourceType'] {
  const domain = domainOf(doc.url);
  const lowered = subjectDomains.map((d) => d.toLowerCase());
  if (lowered.includes(domain)) return 'first_party';
  const path = `${doc.url} ${doc.title}`.toLowerCase();
  if (REVIEW_PATH_HINTS.some((h) => path.includes(h))) return 'review';
  if (AGGREGATOR_DOMAINS.has(domain)) return 'aggregator';
  if (!domain) return 'unknown';
  return 'secondary';
}

export function normalizeDocument(
  raw: RawDocument,
  index: number,
  subjectDomains: string[],
  retrievedAt: string
): NormalizedDocument {
  const content = typeof raw.content === 'string' && raw.content.trim().length > 0 ? raw.content : raw.snippet;
  const extractionFailed = content.trim().length < 40;
  const injectionFlags = detectPromptInjection(`${raw.title}\n${content}`);
  const passage = redactInjectionSpans(extractionFailed ? raw.snippet : content.slice(0, 4000));
  return {
    id: `doc_${index + 1}`,
    url: raw.url,
    canonicalUrl: canonicalizeUrl(raw.url),
    domain: domainOf(raw.url),
    title: raw.title,
    passage,
    publishedAt: safeParseDate(raw.publishedDate),
    retrievedAt,
    sourceType: classifySourceType(raw, subjectDomains),
    extractionFailed,
    injectionFlags,
    independenceGroup: '',
  };
}

/**
 * Assign independence groups: identical canonical URLs merge; near-duplicate
 * passages (syndication) share the group of the earliest document; documents
 * sharing a distinctive quoted passage (shared upstream source) share a group.
 * Returns the group id per document id.
 */
export function assignIndependenceGroups(docs: NormalizedDocument[]): Map<string, string> {
  const groups = new Map<string, string>();
  const canonicalToGroup = new Map<string, string>();
  const representative: Array<{ docId: string; text: string; quotes: string[] }> = [];
  let counter = 0;
  const next = () => `g${(counter += 1)}`;

  for (const doc of docs) {
    const existing = canonicalToGroup.get(doc.canonicalUrl);
    if (existing) {
      groups.set(doc.id, existing);
      continue;
    }
    let group: string | null = null;
    const quotes = extractQuotedPassages(doc.passage);
    for (const rep of representative) {
      // Shared distinctive quoted passage ⇒ same upstream source.
      if (quotes.length > 0 && rep.quotes.length > 0) {
        const shared = quotes.some((q) =>
          rep.quotes.some((rq) => textSimilarity(q, rq) > 0.9)
        );
        if (shared) {
          group = groups.get(rep.docId) ?? null;
          break;
        }
      }
      // Near-duplicate content ⇒ syndication, not independent confirmation.
      if (textSimilarity(doc.passage, rep.text) >= 0.8) {
        group = groups.get(rep.docId) ?? null;
        break;
      }
    }
    if (!group) {
      group = next();
      representative.push({ docId: doc.id, text: doc.passage, quotes });
    }
    groups.set(doc.id, group);
    canonicalToGroup.set(doc.canonicalUrl, group);
  }
  return groups;
}

function daysBetween(aIso: string, bIso: string): number {
  return Math.abs(Date.parse(aIso) - Date.parse(bIso)) / 86400000;
}

export function assessTemporal(
  claim: EvidenceClaim,
  retrievedAt: string
): TemporalValidity {
  if (!claim.publishedAt) return 'unknown';
  const age = daysBetween(claim.publishedAt, retrievedAt);
  const window = staleDaysFor(claim);
  if (claim.claimType === 'fact' || claim.claimType === 'positioning') {
    if (age <= window) return 'current';
    // Aged pricing is not history to act on: label it stale so the
    // verified-fact downgrade and re-verification prompts apply.
    return isPriceLike(claim) ? 'stale' : 'historical';
  }
  return age <= window ? 'current' : 'stale';
}

/**
 * Weak provenance: unidentifiable, aggregator, or failed-extraction sources.
 * Weak origins can support at most a hypothesis — count alone never
 * promotes them, because rewrites and copies are indistinguishable from
 * independent reporting by text similarity.
 */
function isWeakDoc(doc: NormalizedDocument | undefined): boolean {
  return !doc || doc.sourceType === 'unknown' || doc.sourceType === 'aggregator' || doc.extractionFailed;
}

function valuesContradict(a: EvidenceClaim, b: EvidenceClaim): boolean {
  if (typeof a.value === 'number' && typeof b.value === 'number') {
    if (a.unit !== b.unit) return false;
    const base = Math.max(Math.abs(a.value), Math.abs(b.value), 1e-9);
    return Math.abs(a.value - b.value) / base > 0.05;
  }
  if (a.polarity && b.polarity && a.polarity !== 'neutral' && b.polarity !== 'neutral') {
    return a.polarity !== b.polarity;
  }
  return false;
}

export function evaluateClaims(
  claims: EvidenceClaim[],
  docs: NormalizedDocument[],
  retrievedAt: string
): ClaimEvaluation[] {
  const docById = new Map(docs.map((d) => [d.id, d]));
  const byTopic = new Map<string, EvidenceClaim[]>();
  for (const c of claims) {
    const list = byTopic.get(c.topicKey) ?? [];
    list.push(c);
    byTopic.set(c.topicKey, list);
  }

  return claims.map((claim) => {
    const doc = docById.get(claim.sourceDocId);
    const limitations: string[] = [];
    if (!doc) limitations.push('Source document unavailable.');
    if (doc?.extractionFailed) limitations.push('Page extraction failed; only the search snippet was evaluated.');
    if (doc && doc.injectionFlags.length > 0) {
      limitations.push(`Source contained possible prompt-injection patterns (${doc.injectionFlags.join(', ')}); flagged spans were redacted and ignored.`);
    }
    if (!claim.publishedAt) limitations.push('No publication date; freshness unknown.');
    if (doc?.sourceType === 'aggregator') limitations.push('Aggregator copy; counts as the upstream source, not independent confirmation.');
    if (doc?.sourceType === 'unknown') limitations.push('Source could not be identified; treated as weak evidence.');

    const temporalValidity = assessTemporal(claim, retrievedAt);

    // Independent confirmations: distinct independence groups with
    // non-contradicting claims on the same topic (excluding self).
    const peers = (byTopic.get(claim.topicKey) ?? []).filter((c) => c.id !== claim.id);
    const supporting: string[] = [];
    const contradicting: string[] = [];
    const seenGroups = new Set<string>();
    const datedGroups = new Set<string>();
    const weakGroups = new Set<string>();
    let firstSupportDoc: NormalizedDocument | undefined;
    for (const peer of peers) {
      const peerDoc = docById.get(peer.sourceDocId);
      if (!peerDoc) continue;
      // Claims from the same sentence are facets of one observation, not
      // independent witnesses: skip both support and contradiction so a
      // sentence listing two figures cannot contest itself.
      if (
        peer.sourceDocId === claim.sourceDocId &&
        peer.sentenceIndex !== undefined &&
        peer.sentenceIndex === claim.sentenceIndex
      ) continue;
      if (valuesContradict(claim, peer)) {
        contradicting.push(peer.id);
        continue;
      }
      // Same-group copies are the same source restated: they corroborate
      // nothing and are not listed as support, so a count of supporting
      // claims can never imply confirmation the tally denies.
      if (peerDoc.independenceGroup && peerDoc.independenceGroup === doc?.independenceGroup) continue;
      supporting.push(peer.id);
      if (peerDoc.independenceGroup) {
        seenGroups.add(peerDoc.independenceGroup);
        if (isWeakDoc(peerDoc)) weakGroups.add(peerDoc.independenceGroup);
        else if (peer.publishedAt) datedGroups.add(peerDoc.independenceGroup);
        if (!firstSupportDoc) firstSupportDoc = peerDoc;
      }
    }
    const ownGroup = doc?.independenceGroup;
    if (ownGroup) seenGroups.delete(ownGroup);
    if (ownGroup) datedGroups.delete(ownGroup);
    if (ownGroup) weakGroups.delete(ownGroup);
    let independentConfirmations = seenGroups.size;
    let datedConfirmations = datedGroups.size;
    const ownWeak = isWeakDoc(doc);
    const allConfirmationsWeak = supporting.length > 0 && weakGroups.size === seenGroups.size;

    // Syndicated copies of the same passage do not corroborate: if the only
    // supporting claims sit in the same independence group as this claim,
    // they add zero confirmations (already excluded above by group delete).
    if (supporting.length > 0 && independentConfirmations === 0) {
      limitations.push('Only matching copies found; no independent source confirms this.');
    }

    let confidence: ClaimConfidence;
    if (contradicting.length > 0) {
      confidence = 'contested';
      limitations.push('Contradictory evidence exists; both sides are preserved below.');
    } else if (independentConfirmations >= 2 && datedConfirmations >= 2 && claim.publishedAt && !isWeakDoc(doc)) {
      // Verification needs countable AND accountable corroboration: two
      // dated, non-weak confirmations. Undated or weak-origin copies can
      // support, never verify — paraphrased rewrites are otherwise
      // indistinguishable from independent reporting.
      confidence = 'verified_fact';
    } else if (independentConfirmations >= 2) {
      confidence = 'supported';
      limitations.push('Corroboration lacks verifiable publication dates or qualified provenance; treated as support, not verification.');
    } else if (independentConfirmations === 1) {
      // One confirmation from a weak source is not support: unknown,
      // aggregator or failed-extraction origins stay hypothesis — on either
      // side of the confirmation — until better evidence arrives.
      if (isWeakDoc(doc) || isWeakDoc(firstSupportDoc)) {
        confidence = 'hypothesis';
        limitations.push('Only one weak source confirms this; treated as hypothesis, not support.');
      } else {
        confidence = 'supported';
      }
    } else if (doc?.sourceType === 'first_party') {
      confidence = 'supported';
      limitations.push('Single first-party source; stated as the merchant or brand\u2019s own claim, not independently verified.');
    } else if (claim.claimType === 'statistic') {
      confidence = 'hypothesis';
      limitations.push('Single-source statistic without corroboration; do not quote as fact.');
    } else if (!doc || doc.sourceType === 'unknown' || doc.extractionFailed) {
      confidence = 'unverified';
    } else {
      confidence = 'hypothesis';
    }

    // Weak origins cap at hypothesis no matter how many of them agree:
    // unknown, aggregator or failed-extraction provenance is never promoted
    // by copy count. Contradictions are preserved above, unaffected.
    if ((ownWeak || allConfirmationsWeak) && (confidence === 'supported' || confidence === 'verified_fact')) {
      confidence = 'hypothesis';
      limitations.push('Weak-origin evidence cannot rise above hypothesis, regardless of copy count.');
    }

    if (temporalValidity === 'stale') {
      limitations.push('Source information is stale for this claim type; verify against a current source before acting.');
      if (confidence === 'verified_fact') confidence = 'supported';
    }
    if (temporalValidity === 'unknown' && (confidence === 'verified_fact' || confidence === 'supported')) {
      limitations.push('Freshness unknown (no publication date); treat time-sensitive use with caution.');
    }

    return {
      claimId: claim.id,
      confidence,
      temporalValidity,
      independentConfirmations,
      datedConfirmations,
      supportingClaimIds: supporting,
      contradictingClaimIds: contradicting,
      limitations,
    };
  });
}

/**
 * Structured synthesis. Organizes evaluated claims into intelligence and
 * keeps the four evidence tiers strictly separate:
 *   verified_fact → Key findings (corroborated)
 *   supported     → Key findings (single/first-party) + opportunities/risks
 *   hypothesis    → clearly labeled hypotheses
 *   unverified/contested → unknowns, contradictions, research gaps
 * Nothing is upgraded: a hypothesis is never presented as a finding.
 */
export function synthesize(
  intent: ResearchIntent,
  claims: EvidenceClaim[],
  docs: NormalizedDocument[],
  evaluations: ClaimEvaluation[],
  retrievedAt: string
): ResearchSynthesis {
  const evalById = new Map(evaluations.map((e) => [e.claimId, e]));
  const docById = new Map(docs.map((d) => [d.id, d]));

  const keyFindings: ResearchSynthesis['keyFindings'] = [];
  const unknowns: string[] = [];
  const contradictions: ResearchSynthesis['contradictions'] = [];
  const supportingEvidence: ResearchSynthesis['supportingEvidence'] = [];
  const seenContradictionTopics = new Set<string>();

  for (const claim of claims) {
    const ev = evalById.get(claim.id);
    if (!ev) continue;
    const doc = docById.get(claim.sourceDocId);
    if (doc && !doc.extractionFailed) {
      supportingEvidence.push({
        claimId: claim.id,
        sourceUrl: doc.url,
        domain: doc.domain,
        publishedAt: claim.publishedAt,
      });
    }
    if (ev.confidence === 'verified_fact') {
      keyFindings.push({ text: claim.text, claimIds: [claim.id], confidence: 'verified_fact' });
    } else if (ev.confidence === 'supported') {
      keyFindings.push({ text: claim.text, claimIds: [claim.id], confidence: 'supported' });
    } else if (ev.confidence === 'contested') {
      unknowns.push(`Conflicting evidence on “${claim.text}” — see contradictions.`);
      if (!seenContradictionTopics.has(claim.topicKey)) {
        seenContradictionTopics.add(claim.topicKey);
        contradictions.push({
          topicKey: claim.topicKey,
          claimIds: [claim.id, ...ev.contradictingClaimIds],
          note: 'Sources disagree. Both positions are preserved; neither is treated as authoritative.',
        });
      }
    } else {
      unknowns.push(`${claim.text} (${ev.confidence}; ${ev.limitations[0] ?? 'insufficient evidence'})`);
    }
  }

  const praise: string[] = [];
  const complaints: string[] = [];
  for (const claim of claims) {
    if (claim.claimType !== 'sentiment') continue;
    const ev = evalById.get(claim.id);
    if (!ev || ev.confidence === 'unverified') continue;
    if (claim.polarity === 'positive') praise.push(claim.text);
    if (claim.polarity === 'negative') complaints.push(claim.text);
  }

  const staleTopics = evaluations.filter((e) => e.temporalValidity === 'stale').length;
  const researchGaps: string[] = [];
  if (unknowns.length > 0) researchGaps.push(`${unknowns.length} claim(s) lack sufficient or current evidence.`);
  if (staleTopics > 0) researchGaps.push(`${staleTopics} claim(s) rely on stale sources and need re-verification.`);
  const failedExtractions = docs.filter((d) => d.extractionFailed).length;
  if (failedExtractions > 0) researchGaps.push(`${failedExtractions} source(s) failed extraction; only snippets were evaluated.`);
  const injected = docs.filter((d) => d.injectionFlags.length > 0).length;
  if (injected > 0) researchGaps.push(`${injected} source(s) contained possible prompt-injection patterns; flagged content was redacted.`);

  const overallConfidence: ClaimConfidence = contradictions.length > 0
    ? 'contested'
    : keyFindings.some((k) => k.confidence === 'verified_fact')
      ? 'supported'
      : keyFindings.length > 0
        ? 'hypothesis'
        : 'unverified';

  return {
    intent,
    keyFindings,
    supportingEvidence,
    contradictions,
    entities: [],
    trends: [],
    customerVoice: { praise, complaints },
    opportunities: [],
    risks: staleTopics > 0 ? ['Some findings rest on stale sources; confirm pricing, offers and policies before acting.'] : [],
    unknowns,
    researchGaps,
    nextSteps: researchGaps.length > 0 ? ['Re-run focused queries for the gaps listed above.'] : [],
    overallConfidence,
    generatedAt: retrievedAt,
  };
}

/** Topic assignment for extracted sentences: deterministic token overlap. */
export function assignTopic(sentence: string, topics: string[]): string {
  let best = topics[0] ?? 'general';
  let bestScore = 0;
  const words = tokenSet(sentence);
  for (const topic of topics) {
    const topicWords = tokenSet(topic.replace(/_/g, ' '));
    let score = 0;
    for (const w of topicWords) if (words.has(w)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }
  return bestScore > 0 ? best : 'general';
}

const STAT_RE = /(\d+(?:\.\d+)?)\s*(%|percent|rs\.?|₹|\$|usd|inr|crore|lakh|million|billion|customers?|users?|stores?|orders?|rating|stars?)/gi;

/**
 * Deterministic claim extraction from normalized documents: sentences become
 * candidate claims, topics assigned by overlap, numbers captured with units,
 * sentiment polarity by cue words. No LLM, no invented entities.
 */
export function extractClaims(
  docs: NormalizedDocument[],
  topics: string[]
): EvidenceClaim[] {
  const claims: EvidenceClaim[] = [];
  let counter = 0;
  for (const doc of docs) {
    if (doc.extractionFailed) continue;
    const sentences = doc.passage.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter((s) => s.length >= 12 && s.length <= 500);
    let sentenceIndex = -1;
    for (const sentence of sentences.slice(0, 20)) {
      sentenceIndex += 1;
      const topicKey = assignTopic(sentence, topics);
      const lowered = sentence.toLowerCase();
      const polarity: EvidenceClaim['polarity'] =
        /\b(love|great|excellent|amazing|best|recommend|perfect|fast delivery|good quality)\b/.test(lowered)
          ? 'positive'
          : /\b(worst|terrible|awful|poor|bad|disappoint|late|broken|refund|complaint|scam)\b/.test(lowered)
            ? 'negative'
            : 'neutral';
      // Every figure in a sentence becomes a claim: "grew 20% while CAC
      // fell 12%" is two observations, not one. Same-sentence claims never
      // corroborate or contradict each other (see the evaluateClaims
      // sentence guard) since they are facets of a single observation.
      STAT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      let emitted = 0;
      while ((m = STAT_RE.exec(sentence)) !== null && emitted < 4) {
        emitted += 1;
        claims.push({
          id: `c${(counter += 1)}`,
          topicKey,
          text: sentence,
          claimType: 'statistic',
          value: Number(m[1]),
          unit: m[2].toLowerCase(),
          polarity: polarity !== 'neutral' ? polarity : undefined,
          sourceDocId: doc.id,
          passage: sentence,
          publishedAt: doc.publishedAt,
          sentenceIndex,
        });
      }
      if (emitted > 0) continue;
      // Short non-numeric fragments ("Unlike last year,") stay out: recall
      // gains must not flood evaluation with sentence stubs.
      if (sentence.length < 30) continue;
      claims.push({
        id: `c${(counter += 1)}`,
        topicKey,
        text: sentence,
        claimType: polarity !== 'neutral' ? 'sentiment' : 'fact',
        value: polarity !== 'neutral' ? polarity : undefined,
        unit: undefined,
        polarity: polarity !== 'neutral' ? polarity : undefined,
        sourceDocId: doc.id,
        passage: sentence,
        publishedAt: doc.publishedAt,
        sentenceIndex,
      });
    }
  }
  return claims;
}
