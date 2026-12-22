import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { isOfficialHost } from './regulatory-library.service.js';

/**
 * Retrieved regulatory documents.
 *
 * This service exists so the critic can read real legal text instead of
 * remembering it. Two rules shape everything here:
 *
 *  1. A retrieved document is NOT a verified source. Retrieval records what was
 *     fetched, from where, when and with which hash. Publication into the
 *     assessment library still requires a human to verify the source and
 *     register the provision.
 *  2. Nothing is ever reconstructed. If a format cannot be read (a PDF without
 *     a parser) the text stays NULL, extraction fails honestly, and the
 *     limitation is reported instead of padded with plausible prose.
 *
 * The fetch path is SSRF-guarded: HTTPS only, official publisher domains only,
 * literal private/loopback/link-local addresses refused, redirects re-validated
 * hop by hop, and a hard response-size cap.
 */

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_EXTRACTED_SECTIONS = 50;
const ALLOWED_MIME_TYPES = new Set([
  'text/html',
  'text/plain',
  'application/xhtml+xml',
  'application/pdf',
]);

export class DocumentFetchError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 422) {
    super(message);
    this.name = 'DocumentFetchError';
    this.statusCode = statusCode;
  }
}

/** Loopback, link-local, private ranges and local-only suffixes. */
function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  return false;
}

/**
 * Validate one hop. Exported so the tool layer can refuse a URL before any
 * network work happens, and so tests can assert the refusals directly.
 */
export function assertFetchableOfficialUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DocumentFetchError('official_url must be a valid absolute URL.');
  }
  if (url.protocol !== 'https:') {
    throw new DocumentFetchError('Only https official URLs can be retrieved.');
  }
  if (url.username || url.password) {
    throw new DocumentFetchError('Credentials are not permitted in a document URL.');
  }
  const host = url.hostname.toLowerCase();
  if (isPrivateHostname(host)) {
    throw new DocumentFetchError('Private, loopback and link-local addresses are refused.');
  }
  if (!isOfficialHost(host)) {
    throw new DocumentFetchError(
      `Only official publisher domains can be retrieved (${host} is not one of them).`
    );
  }
  return url;
}

/** HTML → plain text. Tags become spaces; the wording itself is untouched. */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|head|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const HEADING_RE = /(?:^|\n)\s*((?:section|sec\.?|rule|regulation|clause|article|para(?:graph)?)\s+\d+[A-Za-z]?(?:\s*\(\s*[0-9a-z]+\s*\))*)/gi;

function normaliseHeading(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.,]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Locate one requested identifier in the stored text, or report it missing. */
function locateSection(
  text: string,
  identifier: string
): { start: number; end: number; confidence: number } | null {
  const wanted = normaliseHeading(identifier);
  if (!wanted) return null;

  const bare = wanted.match(/\d+[a-z]?(?:\s*\(\s*[0-9a-z]+\s*\))*$/);
  const pattern = new RegExp(
    `(?:^|\\n)\\s*((?:section|sec\\.?|rule|regulation|clause|article|para(?:graph)?)\\s+${bare ? bare[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') : '\\d+'})`,
    'i'
  );

  const found = pattern.exec(text);
  if (!found || found.index === undefined) return null;

  const start = found.index + (found[0].startsWith('\n') ? 1 : 0);
  const matchedHeading = normaliseHeading(found[1]);
  // Exact heading match is a real find; a bare-number match is weaker evidence
  // and is scored lower rather than presented as equally reliable.
  const confidence = matchedHeading === wanted ? 0.95 : 0.6;

  const rest = text.slice(start + found[0].length);
  const next = HEADING_RE.exec(rest);
  HEADING_RE.lastIndex = 0;
  const end = next && next.index !== undefined ? start + found[0].length + next.index : text.length;
  return { start, end, confidence };
}

export interface DocumentRow {
  id: string;
  organizationId: string | null;
  sourceId: string | null;
  title: string | null;
  authority: string | null;
  officialUrl: string;
  documentType: string | null;
  publicationDate: string | null;
  effectiveDate: string | null;
  versionLabel: string | null;
  currentVersion: string | null;
  latestKnownVersion: string | null;
  contentHash: string | null;
  byteSize: number | null;
  mimeType: string | null;
  verificationStatus: string;
  retrievalStatus: string;
  lastRetrievedAt: string | null;
  lastVerifiedAt: string | null;
  supersessionStatus: string;
  notes: string[];
}

function mapDocument(row: any): DocumentRow {
  return {
    id: row.id,
    organizationId: row.organization_id ?? null,
    sourceId: row.source_id ?? null,
    title: row.title ?? null,
    authority: row.authority ?? null,
    officialUrl: row.official_url,
    documentType: row.document_type ?? null,
    publicationDate: row.publication_date ?? null,
    effectiveDate: row.effective_date ?? null,
    versionLabel: row.version_label ?? null,
    currentVersion: row.current_version ?? null,
    latestKnownVersion: row.latest_known_version ?? null,
    contentHash: row.content_hash ?? null,
    byteSize: row.byte_size ?? null,
    mimeType: row.mime_type ?? null,
    verificationStatus: row.verification_status,
    retrievalStatus: row.retrieval_status,
    lastRetrievedAt: row.last_retrieved_at ?? null,
    lastVerifiedAt: row.last_verified_at ?? null,
    supersessionStatus: row.supersession_status ?? 'unknown',
    notes: JSON.parse(row.notes_json || '[]'),
  };
}

export interface FetchDocumentResult {
  documentId: string | null;
  title: string | null;
  authority: string | null;
  officialUrl: string;
  documentType: string | null;
  publicationDate: string | null;
  effectiveDate: string | null;
  retrievedAt: string;
  contentHash: string | null;
  contentReference: string | null;
  verificationStatus: 'pending' | 'verified' | 'failed';
  retrievalStatus: 'success' | 'failed';
  versionLabel: string;
  byteSize: number;
  textExtracted: boolean;
  notes: string[];
}

class GovernanceDocumentService {
  /** Download an official document and record it as a pending ingestion. */
  async fetchDocument(input: {
    officialUrl: string;
    sourceId?: string | null;
    organizationId: string;
    userId: string;
    now?: () => number;
  }): Promise<FetchDocumentResult> {
    const target = assertFetchableOfficialUrl(input.officialUrl);
    const retrievedAt = new Date(input.now ? input.now() : Date.now()).toISOString();

    const db = getDatabase();
    const source = input.sourceId
      ? (db.prepare('SELECT * FROM governance_sources WHERE id = ?').get(input.sourceId) as any)
      : null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response: Response;
    let current = target;
    try {
      let hops = 0;
      for (;;) {
        response = await fetch(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { Accept: 'text/html,text/plain,application/pdf;q=0.9' },
        });
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {
          if (hops >= MAX_REDIRECTS) {
            throw new DocumentFetchError('Document redirect chain is too long.', 502);
          }
          // Every hop is re-validated, so a redirect cannot escape the allowlist.
          current = assertFetchableOfficialUrl(new URL(location, current).toString());
          hops += 1;
          continue;
        }
        break;
      }
    } finally {
      clearTimeout(timer);
    }

    if (!response!.ok) {
      throw new DocumentFetchError(`Official source returned HTTP ${response!.status}.`, 502);
    }

    const contentType = (response!.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType && !ALLOWED_MIME_TYPES.has(contentType)) {
      throw new DocumentFetchError(`Unsupported document content type: ${contentType}.`, 415);
    }
    const declaredLength = Number(response!.headers.get('content-length') || '0');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_DOCUMENT_BYTES) {
      throw new DocumentFetchError('Document exceeds the 5 MB retrieval limit.', 413);
    }

    const buffer = Buffer.from(await response!.arrayBuffer());
    if (buffer.length === 0) throw new DocumentFetchError('Official source returned an empty document.', 502);
    if (buffer.length > MAX_DOCUMENT_BYTES) {
      throw new DocumentFetchError('Document exceeds the 5 MB retrieval limit.', 413);
    }

    const mime = contentType || 'application/octet-stream';
    const isPdf = mime === 'application/pdf';
    const raw = isPdf ? null : buffer.toString('utf8');
    const text = raw ? (mime === 'text/plain' ? htmlToText(raw) : htmlToText(raw)) : null;
    const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');
    const extractedTitle = raw ? (raw.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1]?.trim() ?? null) : null;
    const versionLabel = source?.version_label || 'retrieved';

    const notes: string[] = [];
    if (isPdf) {
      notes.push(
        'PDF retrieved but text extraction is unavailable in this deployment; the document is stored by hash only and remains pending verification.'
      );
    }
    notes.push('Retrieval is not verification. A human must confirm the official source and register provisions before any finding may cite it.');

    const notesJson = JSON.stringify(notes);
    const title = extractedTitle || source?.title || null;
    const authority = source?.issuing_authority || null;

    const existing = db
      .prepare('SELECT * FROM governance_documents WHERE official_url = ? AND IFNULL(version_label, \'\') = ?')
      .get(current.toString(), versionLabel) as any;

    const documentId = existing?.id ?? `gdc_${crypto.randomUUID()}`;
    if (existing) {
      db.prepare(
        `UPDATE governance_documents SET
           title = COALESCE(?, title), authority = COALESCE(?, authority),
           document_type = COALESCE(?, document_type), content_hash = ?,
           byte_size = ?, mime_type = ?, retrieval_status = 'success',
           last_retrieved_at = ?, notes_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, authority, source?.kind ?? null, contentHash, buffer.length, mime, retrievedAt, notesJson, retrievedAt, documentId);
    } else {
      db.prepare(
        `INSERT INTO governance_documents
           (id, organization_id, source_id, title, authority, official_url, document_type,
            version_label, current_version, latest_known_version, content_hash, byte_size, mime_type,
            verification_status, retrieval_status, last_retrieved_at, supersession_status, notes_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'success', ?, 'unknown', ?)`
      ).run(
        documentId,
        input.organizationId,
        input.sourceId ?? null,
        title,
        authority,
        current.toString(),
        source?.kind ?? null,
        versionLabel,
        versionLabel,
        versionLabel,
        contentHash,
        buffer.length,
        mime,
        retrievedAt,
        notesJson
      );
    }

    db.prepare(
      `INSERT INTO governance_document_versions
         (id, document_id, organization_id, version_label, content_hash, content_text, bytes, retrieved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(document_id, version_label) DO UPDATE SET
         content_hash = excluded.content_hash, content_text = excluded.content_text,
         bytes = excluded.bytes, retrieved_at = excluded.retrieved_at`
    ).run(
      `gdv_${crypto.randomUUID()}`,
      documentId,
      input.organizationId,
      versionLabel,
      contentHash,
      text,
      buffer.length,
      retrievedAt
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'governance.document_retrieved',
      entityType: 'governance_document',
      entityId: documentId,
      details: { officialUrl: current.toString(), contentHash, byteSize: buffer.length, textExtracted: Boolean(text) },
    });

    return {
      documentId,
      title,
      authority,
      officialUrl: current.toString(),
      documentType: source?.kind ?? null,
      publicationDate: source?.publication_date ?? null,
      effectiveDate: source?.effective_date ?? null,
      retrievedAt,
      contentHash,
      contentReference: text ? `governance_document_versions:${documentId}:${versionLabel}` : null,
      verificationStatus: 'pending',
      retrievalStatus: 'success',
      versionLabel,
      byteSize: buffer.length,
      textExtracted: Boolean(text),
      notes,
    };
  }

  getDocument(documentId: string): DocumentRow | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM governance_documents WHERE id = ?').get(documentId) as any;
    return row ? mapDocument(row) : null;
  }

  /** Documents a tenant may read: its own, plus jurisdiction-level records. */
  listVisibleDocuments(organizationId: string, limit = 50): DocumentRow[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT * FROM governance_documents
          WHERE organization_id IS NULL OR organization_id = ?
          ORDER BY IFNULL(last_retrieved_at, created_at) DESC LIMIT ?`
      )
      .all(organizationId, limit) as any[];
    return rows.map(mapDocument);
  }

  listVersions(documentId: string): Array<{ versionLabel: string; contentHash: string | null; hasText: boolean; retrievedAt: string }> {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT version_label, content_hash, content_text, retrieved_at FROM governance_document_versions WHERE document_id = ? ORDER BY retrieved_at ASC')
      .all(documentId) as any[];
    return rows.map((row) => ({
      versionLabel: row.version_label,
      contentHash: row.content_hash ?? null,
      hasText: Boolean(row.content_text),
      retrievedAt: row.retrieved_at,
    }));
  }

  /**
   * Extract exact sections. Text is copied verbatim from the stored retrieval,
   * section numbers are never invented, and everything lands as
   * pending_verification.
   */
  extractSections(input: {
    organizationId: string;
    userId: string;
    documentId: string;
    sectionIdentifiers?: string[];
    extractAll?: boolean;
  }): {
    documentId: string;
    provisions: Array<{
      provisionId: string;
      sectionIdentifier: string;
      originalText: string;
      pageReference: string | null;
      documentVersion: string;
      extractionConfidence: number;
      verificationStatus: 'pending_verification';
    }>;
    extractionStatus: 'success' | 'partial' | 'failed';
    limitations: string[];
  } {
    const db = getDatabase();
    const document = this.getDocument(input.documentId);
    const limitations: string[] = [];
    if (!document) {
      throw new DocumentFetchError('Document not found.', 404);
    }
    if (document.organizationId && document.organizationId !== input.organizationId) {
      throw new DocumentFetchError('Document not found.', 404);
    }

    const version = db
      .prepare('SELECT * FROM governance_document_versions WHERE document_id = ? ORDER BY retrieved_at DESC LIMIT 1')
      .get(input.documentId) as any;
    if (!version) {
      throw new DocumentFetchError('No retrieved version is stored for this document.', 404);
    }
    if (!version.content_text) {
      limitations.push('No readable text is stored for this document version, so nothing could be extracted.');
      return { documentId: input.documentId, provisions: [], extractionStatus: 'failed', limitations };
    }

    const text: string = version.content_text;
    const documentVersion = version.version_label;

    const wanted: string[] = [];
    if (input.extractAll) {
      HEADING_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = HEADING_RE.exec(text)) !== null) {
        wanted.push(match[1].trim());
        if (wanted.length >= MAX_EXTRACTED_SECTIONS) {
          limitations.push(
            `Extraction stopped at ${MAX_EXTRACTED_SECTIONS} sections; the document may contain more and coverage is therefore partial.`
          );
          break;
        }
      }
      if (wanted.length === 0) {
        limitations.push('No recognisable section headings were found in the stored text.');
        return { documentId: input.documentId, provisions: [], extractionStatus: 'failed', limitations };
      }
    } else {
      for (const identifier of input.sectionIdentifiers ?? []) {
        const trimmed = String(identifier || '').trim();
        if (trimmed) wanted.push(trimmed);
      }
      if (wanted.length === 0) {
        throw new DocumentFetchError('Provide section_identifiers or set extract_all.', 422);
      }
    }

    const found: Array<{
      provisionId: string;
      sectionIdentifier: string;
      originalText: string;
      pageReference: string | null;
      documentVersion: string;
      extractionConfidence: number;
      verificationStatus: 'pending_verification';
    }> = [];
    const missing: string[] = [];

    for (const identifier of wanted) {
      const located = locateSection(text, identifier);
      if (!located) {
        missing.push(identifier);
        continue;
      }
      const originalText = text.slice(located.start, located.end).trim();
      if (!originalText) {
        missing.push(identifier);
        continue;
      }
      const existing = db
        .prepare(
          'SELECT id FROM governance_extracted_provisions WHERE document_id = ? AND document_version = ? AND section_identifier = ?'
        )
        .get(input.documentId, documentVersion, identifier) as any;
      const provisionId = existing?.id ?? `gxp_${crypto.randomUUID()}`;
      if (!existing) {
        db.prepare(
          `INSERT INTO governance_extracted_provisions
             (id, document_id, organization_id, section_identifier, original_text, page_reference,
              document_version, extraction_confidence, verification_status)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'pending_verification')`
        ).run(provisionId, input.documentId, input.organizationId, identifier, originalText, documentVersion, located.confidence);
      }
      found.push({
        provisionId,
        sectionIdentifier: identifier,
        originalText,
        pageReference: null,
        documentVersion,
        extractionConfidence: located.confidence,
        verificationStatus: 'pending_verification',
      });
    }

    if (missing.length > 0) {
      limitations.push(
        `Not found in the stored text (nothing was reconstructed): ${missing.join(', ')}.`
      );
    }
    limitations.push(
      'Extracted text is pending verification and is not part of the assessment library until an authorised reviewer registers it.'
    );

    const extractionStatus = found.length === 0 ? 'failed' : missing.length > 0 ? 'partial' : 'success';

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'governance.sections_extracted',
      entityType: 'governance_document',
      entityId: input.documentId,
      details: { documentVersion, extracted: found.length, missing: missing.length },
    });

    return { documentId: input.documentId, provisions: found, extractionStatus, limitations };
  }

  /** Compare two stored versions of the same document, line by line. */
  compareVersions(input: {
    organizationId: string;
    userId: string;
    documentId: string;
    versionA: string;
    versionB: string;
  }): {
    documentId: string;
    comparison: Array<{
      sectionIdentifier: string;
      changeType: 'added' | 'removed' | 'modified' | 'unchanged' | 'uncertain';
      previousText: string | null;
      currentText: string | null;
      previousVersion: string;
      currentVersion: string;
    }>;
    comparisonStatus: 'complete' | 'partial' | 'failed';
    legalEffectVerified: false;
    limitations: string[];
  } {
    const db = getDatabase();
    const document = this.getDocument(input.documentId);
    if (!document) throw new DocumentFetchError('Document not found.', 404);
    if (document.organizationId && document.organizationId !== input.organizationId) {
      throw new DocumentFetchError('Document not found.', 404);
    }

    const readVersion = (label: string) =>
      db
        .prepare('SELECT * FROM governance_document_versions WHERE document_id = ? AND version_label = ?')
        .get(input.documentId, label) as any;

    const a = readVersion(input.versionA);
    const b = readVersion(input.versionB);
    const limitations: string[] = [];

    if (!a || !b) {
      return {
        documentId: input.documentId,
        comparison: [],
        comparisonStatus: 'failed',
        legalEffectVerified: false,
        limitations: [
          `Both stored versions are required. Missing: ${[!a ? input.versionA : null, !b ? input.versionB : null]
            .filter(Boolean)
            .join(', ')}.`,
        ],
      };
    }

    if (!a.content_text || !b.content_text) {
      const hashesEqual = a.content_hash && a.content_hash === b.content_hash;
      return {
        documentId: input.documentId,
        comparison: [
          {
            sectionIdentifier: 'document',
            changeType: hashesEqual ? 'unchanged' : 'uncertain',
            previousText: null,
            currentText: null,
            previousVersion: input.versionA,
            currentVersion: input.versionB,
          },
        ],
        comparisonStatus: 'partial',
        legalEffectVerified: false,
        limitations: [
          hashesEqual
            ? 'Only content hashes are stored for these versions; they match, so the bytes are identical, but no section-level comparison is possible.'
            : 'No readable text is stored for one of these versions, so a section-level difference cannot be shown. The change is reported as uncertain rather than guessed.',
        ],
      };
    }

    const splitSections = (text: string): Map<string, string> => {
      const map = new Map<string, string>();
      HEADING_RE.lastIndex = 0;
      const headings: Array<{ heading: string; start: number }> = [];
      let match: RegExpExecArray | null;
      while ((match = HEADING_RE.exec(text)) !== null) {
        headings.push({ heading: match[1].trim(), start: match.index + (match[0].startsWith('\n') ? 1 : 0) });
        if (headings.length > 500) break;
      }
      headings.forEach((h, index) => {
        const end = index + 1 < headings.length ? headings[index + 1].start : text.length;
        map.set(h.heading, text.slice(h.start, end).trim());
      });
      return map;
    };

    const sectionsA = splitSections(a.content_text);
    const sectionsB = splitSections(b.content_text);
    if (sectionsA.size === 0 || sectionsB.size === 0) {
      return {
        documentId: input.documentId,
        comparison: [],
        comparisonStatus: 'failed',
        legalEffectVerified: false,
        limitations: ['Section headings could not be identified in one or both stored versions.'],
      };
    }

    const identifiers = Array.from(new Set([...sectionsA.keys(), ...sectionsB.keys()]));
    const comparison = identifiers.map((identifier) => {
      const previousText = sectionsA.get(identifier) ?? null;
      const currentText = sectionsB.get(identifier) ?? null;
      let changeType: 'added' | 'removed' | 'modified' | 'unchanged' | 'uncertain';
      if (previousText && !currentText) changeType = 'removed';
      else if (!previousText && currentText) changeType = 'added';
      else if (previousText && currentText) {
        const normalise = (value: string) => value.replace(/\s+/g, ' ').trim();
        changeType = normalise(previousText) === normalise(currentText) ? 'unchanged' : 'modified';
      } else changeType = 'uncertain';
      return {
        sectionIdentifier: identifier,
        changeType,
        previousText,
        currentText,
        previousVersion: input.versionA,
        currentVersion: input.versionB,
      };
    });

    limitations.push(
      'Differences are textual only. Commencement, repeal and legal effect are not inferred from publication dates and must be confirmed by a human.'
    );

    return {
      documentId: input.documentId,
      comparison,
      comparisonStatus: 'complete',
      legalEffectVerified: false,
      limitations,
    };
  }

  /**
   * Verification and currency of one source or document. Unknown stays unknown:
   * a reachable page is not evidence that a version is current.
   */
  sourceStatus(input: { organizationId: string; sourceId?: string | null; documentId?: string | null }): {
    sourceId: string | null;
    documentId: string | null;
    verificationStatus: 'pending' | 'verified' | 'failed' | 'unavailable';
    currentVersion: string | null;
    latestKnownVersion: string | null;
    lastRetrievedAt: string | null;
    lastVerifiedAt: string | null;
    supersessionStatus: 'current' | 'superseded' | 'unknown';
    sourceNotes: string[];
  } {
    const db = getDatabase();
    const notes: string[] = [];
    let sourceRow: any = null;
    let documentRow: any = null;

    if (input.documentId) {
      documentRow = db.prepare('SELECT * FROM governance_documents WHERE id = ?').get(input.documentId) as any;
      if (!documentRow) {
        return {
          sourceId: null,
          documentId: input.documentId,
          verificationStatus: 'unavailable',
          currentVersion: null,
          latestKnownVersion: null,
          lastRetrievedAt: null,
          lastVerifiedAt: null,
          supersessionStatus: 'unknown',
          sourceNotes: ['No stored document matches this identifier.'],
        };
      }
      if (documentRow.organization_id && documentRow.organization_id !== input.organizationId) {
        return {
          sourceId: null,
          documentId: input.documentId,
          verificationStatus: 'unavailable',
          currentVersion: null,
          latestKnownVersion: null,
          lastRetrievedAt: null,
          lastVerifiedAt: null,
          supersessionStatus: 'unknown',
          sourceNotes: ['No stored document matches this identifier.'],
        };
      }
      if (documentRow.source_id) {
        sourceRow = db.prepare('SELECT * FROM governance_sources WHERE id = ?').get(documentRow.source_id) as any;
      }
    } else if (input.sourceId) {
      sourceRow = db.prepare('SELECT * FROM governance_sources WHERE id = ?').get(input.sourceId) as any;
      if (!sourceRow) {
        return {
          sourceId: input.sourceId,
          documentId: null,
          verificationStatus: 'unavailable',
          currentVersion: null,
          latestKnownVersion: null,
          lastRetrievedAt: null,
          lastVerifiedAt: null,
          supersessionStatus: 'unknown',
          sourceNotes: ['No catalogue source matches this identifier.'],
        };
      }
      documentRow = db
        .prepare(
          `SELECT * FROM governance_documents WHERE source_id = ?
             AND (organization_id IS NULL OR organization_id = ?)
           ORDER BY IFNULL(last_retrieved_at, created_at) DESC LIMIT 1`
        )
        .get(input.sourceId, input.organizationId) as any;
    }

    if (!sourceRow && !documentRow) {
      return {
        sourceId: input.sourceId ?? null,
        documentId: input.documentId ?? null,
        verificationStatus: 'unavailable',
        currentVersion: null,
        latestKnownVersion: null,
        lastRetrievedAt: null,
        lastVerifiedAt: null,
        supersessionStatus: 'unknown',
        sourceNotes: ['Nothing is stored for this identifier.'],
      };
    }

    const rawSourceStatus = sourceRow?.verification_status as string | undefined;
    // A document's own verification is reported when a document was asked for:
    // a freshly retrieved file under an already-verified source is still only a
    // pending ingestion, and saying "verified" there would overstate it.
    const verificationStatus: 'pending' | 'verified' | 'failed' | 'unavailable' = input.documentId
      ? documentRow?.verification_status === 'verified'
        ? 'verified'
        : documentRow?.verification_status === 'failed'
          ? 'failed'
          : 'pending'
      : rawSourceStatus === 'verified'
        ? 'verified'
        : rawSourceStatus === 'unavailable'
          ? 'unavailable'
          : rawSourceStatus === 'unverified'
            ? 'pending'
            : 'pending';
    if (input.documentId) {
      notes.push(
        rawSourceStatus === 'verified'
          ? 'The catalogue source is verified, but this retrieval is still pending its own verification.'
          : 'This retrieval is pending verification; it is not part of the assessment library.'
      );
    }
    if (rawSourceStatus === 'unverified') {
      notes.push('The catalogue record is marked unverified: the official document has not been retrieved and confirmed.');
    }
    if (!sourceRow && documentRow) {
      notes.push('This document is not linked to a catalogue source, so it cannot back an assessment finding yet.');
    }
    if (documentRow?.notes_json) notes.push(...(JSON.parse(documentRow.notes_json) as string[]));
    if (sourceRow?.notes) notes.push(String(sourceRow.notes));

    const versionStatus = sourceRow?.version_status as string | undefined;
    const supersessionStatus: 'current' | 'superseded' | 'unknown' =
      documentRow?.supersession_status === 'superseded' || versionStatus === 'superseded' || versionStatus === 'repealed'
        ? 'superseded'
        : documentRow?.supersession_status === 'current' ||
            (rawSourceStatus === 'verified' && versionStatus === 'current')
          ? 'current'
          : 'unknown';

    if (supersessionStatus === 'unknown') {
      notes.push('Currency of the stored version is unknown; no later version has been recorded or confirmed.');
    }

    return {
      sourceId: sourceRow?.id ?? null,
      documentId: documentRow?.id ?? null,
      verificationStatus,
      currentVersion: documentRow?.current_version ?? sourceRow?.version_label ?? null,
      latestKnownVersion: documentRow?.latest_known_version ?? sourceRow?.version_label ?? null,
      lastRetrievedAt: documentRow?.last_retrieved_at ?? sourceRow?.retrieval_date ?? null,
      lastVerifiedAt: documentRow?.last_verified_at ?? (verificationStatus === 'verified' ? sourceRow?.retrieval_date ?? null : null),
      supersessionStatus,
      sourceNotes: notes,
    };
  }
}

export const governanceDocumentService = new GovernanceDocumentService();
