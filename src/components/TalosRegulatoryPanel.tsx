import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';

/**
 * Regulatory evidence operations.
 *
 * The library behind Business Discovery's governance findings: sources,
 * provisions, verification history and the reports that cited each source.
 *
 * Two properties are structural, not cosmetic:
 *
 *  1. Verification is an operator act. The form requires the official document
 *     reference and a written rationale, and the server refuses a verification
 *     without both. Nothing here can verify a source by fetching its URL, and
 *     nothing here can be done by a tenant role — every request goes to
 *     /api/platform/governance, which requires an explicit platform grant.
 *
 *  2. A verified source does not verify its provisions. Each provision carries
 *     its own status and its own operator record, so this view shows the two
 *     independently instead of implying that one check covers the other.
 */

type VerificationStatus =
  | 'draft'
  | 'pending_verification'
  | 'verified'
  | 'expired'
  | 'superseded'
  | 'withdrawn'
  | 'rejected'
  | 'pending_retrieval';

interface SourceView {
  id: string;
  jurisdiction: string;
  title: string;
  issuingAuthority: string;
  kind: 'legislation' | 'guidance' | 'industry_standard' | 'platform_policy';
  officialSourceUrl: string | null;
  documentIdentifier: string | null;
  publicationDate: string | null;
  effectiveDate: string | null;
  versionLabel: string | null;
  versionStatus: string;
  retrievalDate: string | null;
  verificationStatus: VerificationStatus;
  notes: string | null;
  applicableCategories: string[];
  expiryDate: string | null;
  lastVerifiedAt: string | null;
  verifiedBy: string | null;
  verificationRationale: string | null;
  originalReference: string | null;
  revision: number;
  provisions?: ProvisionView[];
  provisionCounts?: { total: number; verified: number; pending: number };
}

interface ProvisionView {
  id: string;
  sourceId: string;
  sectionRef: string;
  clauseRef: string | null;
  excerpt: string | null;
  isDirectQuotation: boolean;
  interpretation: string | null;
  pageRef: string | null;
  verificationStatus: VerificationStatus;
  provisionTitle: string | null;
  effectiveDate: string | null;
  expiryDate: string | null;
  officialLocation: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationRationale: string | null;
  revision: number;
}

interface EvidenceEvent {
  id: string;
  subjectType: 'source' | 'provision';
  subjectId: string;
  action: string;
  actorUserId: string | null;
  actorPermission: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

interface Snapshot {
  id: string;
  revision: number;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
}

interface Impact {
  totalCitations: number;
  flaggedCitations: number;
  reports: Array<{
    reportId: string;
    assessmentId: string;
    organizationId: string | null;
    checkKey: string;
    provisionId: string;
    createdAt: string;
    flaggedAt: string | null;
    flagReason: string | null;
  }>;
}

interface SourceDetail {
  source: SourceView;
  provisions: ProvisionView[];
  events: EvidenceEvent[];
  snapshots: Snapshot[];
  impact: Impact;
}

const STATUSES: VerificationStatus[] = [
  'draft',
  'pending_verification',
  'verified',
  'expired',
  'superseded',
  'withdrawn',
  'rejected',
];

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  pending_verification: 'Pending verification',
  pending_retrieval: 'Pending retrieval',
  verified: 'Verified',
  expired: 'Expired',
  superseded: 'Superseded',
  withdrawn: 'Withdrawn',
  rejected: 'Rejected',
};

const KIND_LABEL: Record<string, string> = {
  legislation: 'Legislation',
  guidance: 'Guidance',
  industry_standard: 'Industry standard',
  platform_policy: 'Platform policy',
};

/** Only a verified source with an official document can ever be cited. */
function isCitable(source: SourceView): boolean {
  return source.verificationStatus === 'verified' && Boolean(source.officialSourceUrl);
}

function formatTimestamp(value: string | null): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.message} (${err.code})`;
  if (err instanceof Error) return err.message;
  return 'Request failed';
}

const EMPTY_VERIFY = {
  officialSourceUrl: '',
  documentIdentifier: '',
  versionLabel: '',
  effectiveDate: '',
  retrievalDate: '',
  verificationRationale: '',
};

export const TalosRegulatoryPanel: React.FC<{ permissions: string[] }> = ({ permissions }) => {
  const canManage = permissions.includes('governance.sources.manage');
  const canVerify = permissions.includes('governance.sources.verify');

  const [sources, setSources] = useState<SourceView[]>([]);
  const [counts, setCounts] = useState<{ total: number; verified: number; needsReview: number; unavailable: number } | null>(null);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [status, setStatus] = useState('');
  const [provisionStatus, setProvisionStatus] = useState('');
  const [query, setQuery] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SourceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ text: string; kind: 'ok' | 'warn' | 'error' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [showRegister, setShowRegister] = useState(false);
  const [registerForm, setRegisterForm] = useState({
    title: '',
    issuingAuthority: '',
    kind: 'legislation',
    jurisdiction: 'IN',
    documentIdentifier: '',
    officialSourceUrl: '',
    publicationDate: '',
    effectiveDate: '',
    expiryDate: '',
    versionLabel: '',
    notes: '',
  });

  const [showVerify, setShowVerify] = useState(false);
  const [verifyForm, setVerifyForm] = useState({ ...EMPTY_VERIFY });

  const [showProvision, setShowProvision] = useState(false);
  const [provisionForm, setProvisionForm] = useState({
    sectionRef: '',
    clauseRef: '',
    provisionTitle: '',
    excerpt: '',
    isDirectQuotation: true,
    pageRef: '',
    officialLocation: '',
    applicabilityConditions: '',
  });

  const [reason, setReason] = useState('');

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (provisionStatus) params.set('provisionStatus', provisionStatus);
      if (query.trim()) params.set('q', query.trim());
      const res = await apiClient<{
        sources: SourceView[];
        counts: { total: number; verified: number; needsReview: number; unavailable: number };
        disclaimer: string;
      }>(`/api/platform/governance/sources?${params.toString()}`);
      setSources(res.sources);
      setCounts(res.counts);
      setDisclaimer(res.disclaimer);
    } catch (err) {
      setListError(errorMessage(err));
      setSources([]);
    } finally {
      setListLoading(false);
    }
  }, [status, provisionStatus, query]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await apiClient<SourceDetail>(`/api/platform/governance/sources/${encodeURIComponent(id)}`);
      setDetail({
        source: res.source,
        provisions: res.provisions,
        events: res.events,
        snapshots: res.snapshots,
        impact: res.impact,
      });
    } catch (err) {
      setDetail(null);
      setDetailError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const refresh = useCallback(async () => {
    await loadList();
    if (selectedId) await loadDetail(selectedId);
  }, [loadList, loadDetail, selectedId]);

  const run = useCallback(
    async (key: string, action: () => Promise<string>) => {
      setBusy(key);
      setNotice(null);
      try {
        const message = await action();
        setNotice({ text: message, kind: 'ok' });
        await refresh();
      } catch (err) {
        setNotice({ text: errorMessage(err), kind: 'warn' });
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  const createSource = () =>
    run('register', async () => {
      const res = await apiClient<{ source: SourceView }>('/api/platform/governance/sources', {
        method: 'POST',
        body: JSON.stringify({
          title: registerForm.title.trim(),
          issuingAuthority: registerForm.issuingAuthority.trim(),
          kind: registerForm.kind,
          jurisdiction: registerForm.jurisdiction.trim() || 'IN',
          documentIdentifier: registerForm.documentIdentifier.trim() || null,
          officialSourceUrl: registerForm.officialSourceUrl.trim() || null,
          publicationDate: registerForm.publicationDate.trim() || null,
          effectiveDate: registerForm.effectiveDate.trim() || null,
          expiryDate: registerForm.expiryDate.trim() || null,
          versionLabel: registerForm.versionLabel.trim() || null,
          notes: registerForm.notes.trim() || null,
        }),
      });
      setRegisterForm({
        title: '',
        issuingAuthority: '',
        kind: 'legislation',
        jurisdiction: 'IN',
        documentIdentifier: '',
        officialSourceUrl: '',
        publicationDate: '',
        effectiveDate: '',
        expiryDate: '',
        versionLabel: '',
        notes: '',
      });
      setShowRegister(false);
      setSelectedId(res.source.id);
      return `${res.source.title} registered as a draft. It is not citable until an operator verifies it.`;
    });

  const submitSource = (id: string) =>
    run('submit', async () => {
      await apiClient(`/api/platform/governance/sources/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      return 'Source submitted for verification. Verification still requires an operator review.';
    });

  const verifySource = (id: string) =>
    run('verify', async () => {
      await apiClient(`/api/platform/governance/sources/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          officialSourceUrl: verifyForm.officialSourceUrl.trim(),
          documentIdentifier: verifyForm.documentIdentifier.trim() || null,
          versionLabel: verifyForm.versionLabel.trim() || null,
          effectiveDate: verifyForm.effectiveDate.trim() || null,
          retrievalDate: verifyForm.retrievalDate.trim() || null,
          verificationRationale: verifyForm.verificationRationale.trim(),
        }),
      });
      setVerifyForm({ ...EMPTY_VERIFY });
      setShowVerify(false);
      return 'Source verified against the recorded official document. Your identity and rationale are stored in its history.';
    });

  const transitionSource = (id: string, action: 'reject' | 'expire' | 'supersede' | 'withdraw') =>
    run(action, async () => {
      const body = action === 'expire' && !reason.trim() ? {} : { reason: reason.trim() };
      await apiClient(`/api/platform/governance/sources/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setReason('');
      return `Source marked ${STATUS_LABEL[action === 'reject' ? 'rejected' : action === 'expire' ? 'expired' : action === 'supersede' ? 'superseded' : 'withdrawn'].toLowerCase()}. Existing reports keep their snapshot; new reports stop citing it.`;
    });

  const registerProvision = (sourceId: string) =>
    run('provision', async () => {
      const res = await apiClient<{ provision: ProvisionView }>(
        `/api/platform/governance/sources/${encodeURIComponent(sourceId)}/provisions`,
        {
          method: 'POST',
          body: JSON.stringify({
            sectionRef: provisionForm.sectionRef.trim(),
            clauseRef: provisionForm.clauseRef.trim() || null,
            provisionTitle: provisionForm.provisionTitle.trim() || null,
            excerpt: provisionForm.excerpt.trim() || null,
            isDirectQuotation: provisionForm.isDirectQuotation,
            pageRef: provisionForm.pageRef.trim() || null,
            officialLocation: provisionForm.officialLocation.trim() || null,
            applicabilityConditions: provisionForm.applicabilityConditions.trim() || null,
          }),
        }
      );
      setProvisionForm({
        sectionRef: '',
        clauseRef: '',
        provisionTitle: '',
        excerpt: '',
        isDirectQuotation: true,
        pageRef: '',
        officialLocation: '',
        applicabilityConditions: '',
      });
      setShowProvision(false);
      return `${res.provision.sectionRef} registered. A provision is not citable until it is verified individually.`;
    });

  const verifyProvision = (id: string, rationale: string) =>
    run(`provision-verify:${id}`, async () => {
      await apiClient(`/api/platform/governance/provisions/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
        body: JSON.stringify({ verificationRationale: rationale }),
      });
      return 'Provision verified. It becomes citable only while its source is also verified and current.';
    });

  const rejectProvision = (id: string, rationale: string) =>
    run(`provision-reject:${id}`, async () => {
      await apiClient(`/api/platform/governance/provisions/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rationale }),
      });
      return 'Provision rejected. It is excluded from citations.';
    });

  const unavailable = useMemo(
    () => sources.filter((s) => ['expired', 'superseded', 'withdrawn', 'rejected'].includes(s.verificationStatus)),
    [sources]
  );

  return (
    <div className="talos-platform__regulatory">
      <header className="talos-platform__card-head talos-platform__regulatory-head">
        <div>
          <h2>Regulatory evidence</h2>
          <p className="talos-platform__fineprint">
            Sources and provisions behind Business Discovery's governance findings. Only an operator-verified
            provision from a verified, current source can be cited.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            className="talos-platform__primary-btn"
            onClick={() => setShowRegister((open) => !open)}
          >
            {showRegister ? 'Cancel' : 'Register source'}
          </button>
        )}
      </header>

      {counts && (
        <div className="talos-platform__regulatory-counts">
          <span>{counts.total} in the library</span>
          <span>{counts.verified} verified</span>
          <span>{counts.needsReview} awaiting review</span>
          <span>{counts.unavailable} expired or withdrawn</span>
        </div>
      )}

      {notice && <div className={`talos-platform__alert talos-platform__alert--${notice.kind}`}>{notice.text}</div>}

      {showRegister && canManage && (
        <section className="talos-platform__card">
          <div className="talos-platform__card-head">
            <h2>Register a source</h2>
            <span className="talos-platform__card-meta">draft only</span>
          </div>
          <div className="talos-platform__form-grid">
            <label>
              <span>Title</span>
              <input
                value={registerForm.title}
                onChange={(e) => setRegisterForm({ ...registerForm, title: e.target.value })}
                placeholder="Consumer Protection Act, 2019"
              />
            </label>
            <label>
              <span>Issuing authority</span>
              <input
                value={registerForm.issuingAuthority}
                onChange={(e) => setRegisterForm({ ...registerForm, issuingAuthority: e.target.value })}
                placeholder="Parliament of India"
              />
            </label>
            <label>
              <span>Source type</span>
              <select
                value={registerForm.kind}
                onChange={(e) => setRegisterForm({ ...registerForm, kind: e.target.value })}
              >
                {Object.entries(KIND_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Jurisdiction</span>
              <input
                value={registerForm.jurisdiction}
                onChange={(e) => setRegisterForm({ ...registerForm, jurisdiction: e.target.value })}
                placeholder="IN"
              />
            </label>
            <label>
              <span>Document identifier</span>
              <input
                value={registerForm.documentIdentifier}
                onChange={(e) => setRegisterForm({ ...registerForm, documentIdentifier: e.target.value })}
                placeholder="Act No. 35 of 2019"
              />
            </label>
            <label>
              <span>Official source URL</span>
              <input
                value={registerForm.officialSourceUrl}
                onChange={(e) => setRegisterForm({ ...registerForm, officialSourceUrl: e.target.value })}
                placeholder="https://www.indiacode.nic.in/…"
              />
            </label>
            <label>
              <span>Publication date</span>
              <input
                value={registerForm.publicationDate}
                onChange={(e) => setRegisterForm({ ...registerForm, publicationDate: e.target.value })}
                placeholder="2019-08-09"
              />
            </label>
            <label>
              <span>Effective date</span>
              <input
                value={registerForm.effectiveDate}
                onChange={(e) => setRegisterForm({ ...registerForm, effectiveDate: e.target.value })}
                placeholder="2020-07-20"
              />
            </label>
            <label>
              <span>Expiry date, if any</span>
              <input
                value={registerForm.expiryDate}
                onChange={(e) => setRegisterForm({ ...registerForm, expiryDate: e.target.value })}
              />
            </label>
            <label>
              <span>Version label</span>
              <input
                value={registerForm.versionLabel}
                onChange={(e) => setRegisterForm({ ...registerForm, versionLabel: e.target.value })}
                placeholder="2019 Act, as amended"
              />
            </label>
            <label className="talos-platform__form-wide">
              <span>Operator notes</span>
              <textarea
                rows={2}
                value={registerForm.notes}
                onChange={(e) => setRegisterForm({ ...registerForm, notes: e.target.value })}
              />
            </label>
          </div>
          <p className="talos-platform__fineprint">
            A registered source starts as a draft. It cannot be cited until an operator records the retrieved
            official document and a verification rationale.
          </p>
          <button
            type="button"
            className="talos-platform__primary-btn"
            disabled={busy === 'register' || !registerForm.title.trim() || !registerForm.issuingAuthority.trim()}
            onClick={() => void createSource()}
          >
            {busy === 'register' ? 'Registering…' : 'Register draft'}
          </button>
        </section>
      )}

      <div className="talos-platform__filters">
        <label>
          <span>Source status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Provision status</span>
          <select value={provisionStatus} onChange={(e) => setProvisionStatus(e.target.value)}>
            <option value="">All</option>
            {['pending_verification', 'verified', 'expired', 'superseded', 'withdrawn', 'rejected'].map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Search</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, authority or identifier"
          />
        </label>
        <div className="talos-platform__filter-actions">
          <button type="button" className="talos-platform__ghost-btn" onClick={() => void loadList()}>
            Refresh
          </button>
        </div>
      </div>

      {listError && <div className="talos-platform__alert">{listError}</div>}

      <div className="talos-platform__split">
        <div className="talos-platform__library">
          {listLoading && <p className="talos-platform__fineprint">Loading the regulatory library…</p>}
          {!listLoading && sources.length === 0 && (
            <p className="talos-platform__empty">
              No source matches these filters. The library only contains sources an operator registered.
            </p>
          )}
          {sources.map((source) => (
            <button
              key={source.id}
              type="button"
              className={`talos-platform__library-item${selectedId === source.id ? ' is-active' : ''}`}
              onClick={() => setSelectedId(source.id)}
            >
              <span className="talos-platform__library-top">
                <span className={`talos-platform__status talos-platform__status--${source.verificationStatus}`}>
                  {STATUS_LABEL[source.verificationStatus] ?? source.verificationStatus}
                </span>
                <span className="talos-platform__fineprint">{KIND_LABEL[source.kind] ?? source.kind}</span>
              </span>
              <span className="talos-platform__library-title">{source.title}</span>
              <span className="talos-platform__fineprint">
                {source.issuingAuthority} · {source.jurisdiction}
                {source.versionLabel ? ` · ${source.versionLabel}` : ''}
              </span>
              <span className="talos-platform__fineprint">
                {source.provisionCounts
                  ? `${source.provisionCounts.verified}/${source.provisionCounts.total} provisions verified`
                  : 'No provisions registered'}
                {source.expiryDate ? ` · expires ${source.expiryDate}` : ''}
              </span>
            </button>
          ))}
          {unavailable.length > 0 && (
            <div className="talos-platform__fineprint talos-platform__regulatory-unavailable">
              {unavailable.length} source{unavailable.length === 1 ? '' : 's'} in this view expired, superseded,
              withdrawn or rejected. They are excluded from current citations; reports that cited them are listed
              under impact.
            </div>
          )}
        </div>

        <div className="talos-platform__regulatory-detail">
          {!selectedId && <p className="talos-platform__fineprint">Select a source to review its evidence.</p>}
          {selectedId && detailLoading && <p className="talos-platform__fineprint">Loading source evidence…</p>}
          {detailError && <div className="talos-platform__alert">{detailError}</div>}
          {detail && !detailLoading && (
            <>
              <div className="talos-platform__detail-head">
                <span className={`talos-platform__status talos-platform__status--${detail.source.verificationStatus}`}>
                  {STATUS_LABEL[detail.source.verificationStatus] ?? detail.source.verificationStatus}
                </span>
                <h3>{detail.source.title}</h3>
                <p className="talos-platform__fineprint">
                  {detail.source.issuingAuthority} · {detail.source.jurisdiction} · revision{' '}
                  {detail.source.revision}
                </p>
                <p className="talos-platform__fineprint">
                  {isCitable(detail.source)
                    ? 'Citable: verified with a recorded official document.'
                    : 'Not citable: only a verified source with an official document can support a finding.'}
                </p>
              </div>

              <div className="talos-platform__grid talos-platform__grid--two">
                <section className="talos-platform__subcard">
                  <h4>Metadata</h4>
                  <dl className="talos-platform__kv">
                    <dt>Document</dt>
                    <dd>{detail.source.documentIdentifier ?? 'Not recorded'}</dd>
                    <dt>Official URL</dt>
                    <dd className="talos-platform__mono">
                      {detail.source.officialSourceUrl ? (
                        <a href={detail.source.officialSourceUrl} target="_blank" rel="noopener noreferrer">
                          {detail.source.officialSourceUrl}
                        </a>
                      ) : (
                        'Not recorded'
                      )}
                    </dd>
                    <dt>Publication</dt>
                    <dd>{detail.source.publicationDate ?? 'Not recorded'}</dd>
                    <dt>Effective</dt>
                    <dd>{detail.source.effectiveDate ?? 'Not recorded'}</dd>
                    <dt>Expiry</dt>
                    <dd>{detail.source.expiryDate ?? 'None recorded'}</dd>
                    <dt>Version</dt>
                    <dd>
                      {detail.source.versionLabel ?? 'Not recorded'} ({detail.source.versionStatus})
                    </dd>
                    <dt>Last verified</dt>
                    <dd>{formatTimestamp(detail.source.lastVerifiedAt)}</dd>
                    <dt>Verified by</dt>
                    <dd className="talos-platform__mono">{detail.source.verifiedBy ?? 'No operator record'}</dd>
                  </dl>
                  {detail.source.verificationRationale && (
                    <p className="talos-platform__fineprint">
                      Rationale: {detail.source.verificationRationale}
                    </p>
                  )}
                </section>

                <section className="talos-platform__subcard">
                  <h4>Citation impact</h4>
                  <p className="talos-platform__stat">{detail.impact.totalCitations}</p>
                  <p className="talos-platform__fineprint">
                    stored report citation{detail.impact.totalCitations === 1 ? '' : 's'}
                  </p>
                  <p className="talos-platform__fineprint">
                    {detail.impact.flaggedCitations} flagged after the evidence changed. Reports keep the evidence
                    they were generated with; a flag marks it as no longer current authority.
                  </p>
                  {detail.impact.reports.length > 0 ? (
                    <ul className="talos-platform__impact-list">
                      {detail.impact.reports.slice(0, 8).map((citation) => (
                        <li key={`${citation.reportId}-${citation.provisionId}`}>
                          <span className="talos-platform__mono">{citation.assessmentId}</span>
                          <span className="talos-platform__fineprint">
                            {citation.checkKey} · {formatTimestamp(citation.createdAt)}
                            {citation.flaggedAt ? ' · flagged' : ''}
                          </span>
                          {citation.flagReason && (
                            <span className="talos-platform__fineprint">{citation.flagReason}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="talos-platform__fineprint">
                      No stored report has cited this source. Citations are recorded when a report is generated.
                    </p>
                  )}
                </section>
              </div>

              {canVerify && (
                <section className="talos-platform__subcard">
                  <div className="talos-platform__card-head">
                    <h4>Verification</h4>
                    <button
                      type="button"
                      className="talos-platform__ghost-btn"
                      onClick={() => setShowVerify((open) => !open)}
                    >
                      {showVerify ? 'Close' : 'Verify with rationale'}
                    </button>
                  </div>
                  {showVerify && (
                    <div className="talos-platform__form-grid">
                      <label>
                        <span>Official source URL</span>
                        <input
                          value={verifyForm.officialSourceUrl}
                          onChange={(e) => setVerifyForm({ ...verifyForm, officialSourceUrl: e.target.value })}
                          placeholder="https://www.indiacode.nic.in/…"
                        />
                      </label>
                      <label>
                        <span>Document identifier</span>
                        <input
                          value={verifyForm.documentIdentifier}
                          onChange={(e) => setVerifyForm({ ...verifyForm, documentIdentifier: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Version label</span>
                        <input
                          value={verifyForm.versionLabel}
                          onChange={(e) => setVerifyForm({ ...verifyForm, versionLabel: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Effective date</span>
                        <input
                          value={verifyForm.effectiveDate}
                          onChange={(e) => setVerifyForm({ ...verifyForm, effectiveDate: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Retrieved on</span>
                        <input
                          value={verifyForm.retrievalDate}
                          onChange={(e) => setVerifyForm({ ...verifyForm, retrievalDate: e.target.value })}
                          placeholder="2026-11-03T00:00:00.000Z"
                        />
                      </label>
                      <label className="talos-platform__form-wide">
                        <span>Verification rationale (required, min 20 characters)</span>
                        <textarea
                          rows={3}
                          value={verifyForm.verificationRationale}
                          onChange={(e) => setVerifyForm({ ...verifyForm, verificationRationale: e.target.value })}
                          placeholder="What was retrieved, and how the stored reference was matched to the authoritative text."
                        />
                      </label>
                    </div>
                  )}
                  {showVerify && (
                    <button
                      type="button"
                      className="talos-platform__primary-btn"
                      disabled={
                        busy === 'verify' ||
                        !verifyForm.officialSourceUrl.trim() ||
                        verifyForm.verificationRationale.trim().length < 20
                      }
                      onClick={() => void verifySource(detail.source.id)}
                    >
                      {busy === 'verify' ? 'Recording verification…' : 'Verify source'}
                    </button>
                  )}

                  <div className="talos-platform__actions">
                    {canManage && detail.source.verificationStatus === 'draft' && (
                      <button
                        type="button"
                        className="talos-platform__ghost-btn"
                        disabled={busy === 'submit'}
                        onClick={() => void submitSource(detail.source.id)}
                      >
                        Submit for verification
                      </button>
                    )}
                  </div>

                  <label className="talos-platform__form-wide">
                    <span>Reason for the next status change (min 10 characters where required)</span>
                    <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                  <div className="talos-platform__actions">
                    {(['reject', 'expire', 'supersede', 'withdraw'] as const).map((action) => (
                      <button
                        key={action}
                        type="button"
                        className="talos-platform__ghost-btn"
                        disabled={busy === action || (action !== 'expire' && reason.trim().length < 10)}
                        onClick={() => void transitionSource(detail.source.id, action)}
                      >
                        {action === 'reject'
                          ? 'Reject'
                          : action === 'expire'
                            ? 'Mark expired'
                            : action === 'supersede'
                              ? 'Supersede'
                              : 'Withdraw'}
                      </button>
                    ))}
                  </div>
                  <p className="talos-platform__fineprint">
                    Every transition is append-only and records your identity. A superseded or withdrawn source is
                    removed from new citations; reports that already cited it keep their snapshot and are flagged
                    for reassessment.
                  </p>
                </section>
              )}

              <section className="talos-platform__subcard">
                <div className="talos-platform__card-head">
                  <h4>Provisions ({detail.provisions.length})</h4>
                  {canManage && (
                    <button
                      type="button"
                      className="talos-platform__ghost-btn"
                      onClick={() => setShowProvision((open) => !open)}
                    >
                      {showProvision ? 'Close' : 'Register provision'}
                    </button>
                  )}
                </div>

                {showProvision && canManage && (
                  <>
                    <div className="talos-platform__form-grid">
                      <label>
                        <span>Section reference</span>
                        <input
                          value={provisionForm.sectionRef}
                          onChange={(e) => setProvisionForm({ ...provisionForm, sectionRef: e.target.value })}
                          placeholder="Section 2(28)"
                        />
                      </label>
                      <label>
                        <span>Clause reference</span>
                        <input
                          value={provisionForm.clauseRef}
                          onChange={(e) => setProvisionForm({ ...provisionForm, clauseRef: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Provision title</span>
                        <input
                          value={provisionForm.provisionTitle}
                          onChange={(e) => setProvisionForm({ ...provisionForm, provisionTitle: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Page reference</span>
                        <input
                          value={provisionForm.pageRef}
                          onChange={(e) => setProvisionForm({ ...provisionForm, pageRef: e.target.value })}
                          placeholder="p. 6"
                        />
                      </label>
                      <label>
                        <span>Official location</span>
                        <input
                          value={provisionForm.officialLocation}
                          onChange={(e) => setProvisionForm({ ...provisionForm, officialLocation: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Applicability conditions</span>
                        <input
                          value={provisionForm.applicabilityConditions}
                          onChange={(e) =>
                            setProvisionForm({ ...provisionForm, applicabilityConditions: e.target.value })
                          }
                        />
                      </label>
                      <label className="talos-platform__form-wide">
                        <span>Verbatim excerpt</span>
                        <textarea
                          rows={3}
                          value={provisionForm.excerpt}
                          onChange={(e) => setProvisionForm({ ...provisionForm, excerpt: e.target.value })}
                          placeholder="Exact wording from the official document. Never paraphrased here."
                        />
                      </label>
                      <label className="talos-platform__check">
                        <input
                          type="checkbox"
                          checked={provisionForm.isDirectQuotation}
                          onChange={(e) =>
                            setProvisionForm({ ...provisionForm, isDirectQuotation: e.target.checked })
                          }
                        />
                        <span>This text is a direct quotation</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      className="talos-platform__primary-btn"
                      disabled={
                        busy === 'provision' ||
                        !provisionForm.sectionRef.trim() ||
                        (provisionForm.isDirectQuotation && !provisionForm.excerpt.trim())
                      }
                      onClick={() => void registerProvision(detail.source.id)}
                    >
                      {busy === 'provision' ? 'Registering…' : 'Register provision'}
                    </button>
                  </>
                )}

                {detail.provisions.length === 0 && (
                  <p className="talos-platform__fineprint">
                    No provision has been registered. Without one, the source cannot support a citation even when it
                    is verified.
                  </p>
                )}

                <ul className="talos-platform__provision-list">
                  {detail.provisions.map((provision) => (
                    <ProvisionRow
                      key={provision.id}
                      provision={provision}
                      canVerify={canVerify}
                      busy={busy}
                      onVerify={verifyProvision}
                      onReject={rejectProvision}
                    />
                  ))}
                </ul>
              </section>

              <section className="talos-platform__subcard">
                <h4>Verification history</h4>
                {detail.events.length === 0 ? (
                  <p className="talos-platform__fineprint">No recorded event for this source yet.</p>
                ) : (
                  <ul className="talos-platform__event-list">
                    {detail.events.map((event) => (
                      <li key={event.id}>
                        <span className="talos-platform__event-action">{event.action}</span>
                        <span className="talos-platform__fineprint">
                          {formatTimestamp(event.createdAt)}
                          {event.fromStatus || event.toStatus
                            ? ` · ${event.fromStatus ?? '—'} → ${event.toStatus ?? '—'}`
                            : ''}
                          {event.reason ? ` · ${event.reason}` : ''}
                        </span>
                        <span className="talos-platform__fineprint talos-platform__mono">
                          {event.actorUserId ?? 'no operator'} {event.actorPermission ? `· ${event.actorPermission}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <details className="talos-platform__snapshots">
                  <summary>
                    Stored versions ({detail.snapshots.length}) — never overwritten
                  </summary>
                  {detail.snapshots.length === 0 ? (
                    <p className="talos-platform__fineprint">No prior version has been stored yet.</p>
                  ) : (
                    <ul>
                      {detail.snapshots.map((snapshot) => (
                        <li key={snapshot.id}>
                          <span className="talos-platform__fineprint">
                            revision {snapshot.revision} · {formatTimestamp(snapshot.createdAt)}
                            {snapshot.reason ? ` · ${snapshot.reason}` : ''}
                          </span>
                          <pre className="talos-platform__details">
                            {JSON.stringify(snapshot.snapshot, null, 2)}
                          </pre>
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </section>
            </>
          )}
        </div>
      </div>

      {disclaimer && <p className="talos-platform__fineprint">{disclaimer}</p>}
    </div>
  );
};

function ProvisionRow({
  provision,
  canVerify,
  busy,
  onVerify,
  onReject,
}: {
  provision: ProvisionView;
  canVerify: boolean;
  busy: string | null;
  onVerify: (id: string, rationale: string) => Promise<void>;
  onReject: (id: string, rationale: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [rationale, setRationale] = useState('');

  return (
    <li className="talos-platform__provision">
      <div className="talos-platform__provision-head">
        <span className="talos-platform__provision-ref">
          {provision.sectionRef}
          {provision.clauseRef ? ` · ${provision.clauseRef}` : ''}
        </span>
        <span className={`talos-platform__status talos-platform__status--${provision.verificationStatus}`}>
          {STATUS_LABEL[provision.verificationStatus] ?? provision.verificationStatus}
        </span>
      </div>
      {provision.provisionTitle && <p className="talos-platform__fineprint">{provision.provisionTitle}</p>}
      <p className="talos-platform__provision-text">
        {provision.excerpt
          ? provision.isDirectQuotation
            ? `“${provision.excerpt}”`
            : provision.excerpt
          : 'No verbatim text recorded.'}
      </p>
      <p className="talos-platform__fineprint">
        {provision.pageRef ? `${provision.pageRef} · ` : ''}
        {provision.isDirectQuotation ? 'direct quotation' : 'not recorded as a quotation'}
        {provision.verifiedAt ? ` · verified ${formatTimestamp(provision.verifiedAt)}` : ''}
      </p>
      {provision.verificationRationale && (
        <p className="talos-platform__fineprint">Rationale: {provision.verificationRationale}</p>
      )}

      {canVerify && (
        <>
          <button type="button" className="talos-platform__link-btn" onClick={() => setOpen((value) => !value)}>
            {open ? 'Close actions' : 'Verify or reject'}
          </button>
          {open && (
            <div className="talos-platform__provision-actions">
              <textarea
                rows={2}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="What was checked against the official document (min 20 characters to verify)."
              />
              <div className="talos-platform__actions">
                <button
                  type="button"
                  className="talos-platform__primary-btn"
                  disabled={busy === `provision-verify:${provision.id}` || rationale.trim().length < 20}
                  onClick={() => void onVerify(provision.id, rationale.trim())}
                >
                  Verify provision
                </button>
                <button
                  type="button"
                  className="talos-platform__ghost-btn"
                  disabled={busy === `provision-reject:${provision.id}` || rationale.trim().length < 10}
                  onClick={() => void onReject(provision.id, rationale.trim())}
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </li>
  );
}
