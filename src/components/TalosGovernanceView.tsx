import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../lib/api';
import { track as trackAnalytics } from '../lib/analytics';
import './TalosGovernanceView.css';

/**
 * Governance & Compliance workspace.
 *
 * This surface shows exactly what the backend knows: findings with their
 * business evidence beside the regulatory provision that was actually stored,
 * plus a plain statement of everything Brandzy could not examine. It never
 * presents a green status as legal certification.
 */

type FindingStatus = 'compliant' | 'needs_review' | 'high_risk' | 'not_applicable' | 'not_assessed';

interface Citation {
  sourceId: string;
  sourceTitle: string;
  issuingAuthority: string;
  kind: string;
  officialSourceUrl: string | null;
  provisionId: string;
  sectionRef: string;
  clauseRef: string | null;
  excerpt: string | null;
  isDirectQuotation: boolean;
  interpretation: string | null;
  pageRef: string | null;
  effectiveDate: string | null;
  amendmentDate: string | null;
  versionLabel: string | null;
  lastVerifiedAt: string | null;
}

interface Finding {
  id: string;
  checkKey: string;
  checkTitle: string;
  status: FindingStatus;
  evidenceQuality: 'verified' | 'declared' | 'insufficient';
  applicability: 'applies' | 'does_not_apply' | 'unknown';
  businessEvidence: {
    activityType: string;
    activityRef: string | null;
    examinedText: string | null;
    potentialConflict: string | null;
    missingInformation: string[];
    recommendedAction: string;
    submittedBy: string;
  };
  regulatoryEvidence: Citation[];
  explanation: string;
  recommendedAction: string;
  limitations: string;
  sourceVersionSnapshot: Array<{
    sourceId: string;
    versionLabel: string | null;
    effectiveDate: string | null;
    verifiedAt: string | null;
    provisionIds: string[];
  }>;
  createdAt: string;
  reviews: Array<{ id: string; decision: string; previousStatus: string; newStatus: string; note: string; createdAt: string }>;
}

interface CheckDef {
  key: string;
  title: string;
  category: string;
  description: string;
  appliesWhen: Record<string, unknown>;
  evidenceRequired: string;
  coverage: Array<{ sourceId: string; title: string; reason: string }>;
  citableProvisionCount: number;
}

interface LibrarySource {
  id: string;
  title: string;
  issuingAuthority: string;
  kind: string;
  officialSourceUrl: string | null;
  effectiveDate: string | null;
  versionLabel: string | null;
  versionStatus: string;
  retrievalDate: string | null;
  verificationStatus: string;
  notes: string | null;
  provisions: Array<{ id: string; sectionRef: string; clauseRef: string | null; excerpt: string | null; isDirectQuotation: boolean; interpretation: string | null }>;
}

interface Overview {
  jurisdiction: string;
  lastAssessmentAt: string | null;
  checksTotal: number;
  checksAssessed: number;
  byStatus: Record<FindingStatus, number>;
  findings: Finding[];
  missingEvidence: Array<{ findingId: string; checkKey: string; missing: string }>;
  regulatoryCoverage: Array<{
    sourceId: string;
    title: string;
    issuingAuthority: string;
    kind: string;
    versionStatus: string;
    verificationStatus: string;
    officialSourceUrl: string | null;
    retrievalDate: string | null;
    provisionCount: number;
  }>;
  verifiedSources: number;
  disclaimer: string;
}

const STATUS_LABEL: Record<FindingStatus, string> = {
  compliant: 'Compliant',
  needs_review: 'Needs review',
  high_risk: 'High risk',
  not_applicable: 'Not applicable',
  not_assessed: 'Not assessed',
};

const STATUS_NOTE: Record<FindingStatus, string> = {
  compliant: 'No issue found in the evidence examined — not a certification of compliance.',
  needs_review: 'Possible issue, or not enough evidence to conclude either way.',
  high_risk: 'Potentially significant issue. Review before publishing.',
  not_applicable: 'The requirement does not apply on the facts supplied.',
  not_assessed: 'This check has not been performed.',
};

const DECLARATIONS: Array<{ key: string; label: string }> = [
  { key: 'ecommerce', label: 'Sells online' },
  { key: 'packagedGoods', label: 'Sells packaged goods' },
  { key: 'collectsPersonalData', label: 'Collects personal data' },
  { key: 'involvesEndorsement', label: 'Uses influencer or endorsement content' },
  { key: 'sendsCommercialMessages', label: 'Sends commercial SMS or messaging' },
];

interface Props {
  campaigns?: Array<{ id: string; name: string; objective?: string; featuredProduct?: string }>;
}

export const TalosGovernanceView: React.FC<Props> = ({ campaigns = [] }) => {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [checks, setChecks] = useState<CheckDef[]>([]);
  const [library, setLibrary] = useState<LibrarySource[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [checkKey, setCheckKey] = useState('advertising-claims');
  const [examinedText, setExaminedText] = useState('');
  const [activityRef, setActivityRef] = useState('');
  const [declared, setDeclared] = useState<Record<string, boolean>>({
    operatesInIndia: true,
    ecommerce: false,
    packagedGoods: false,
    collectsPersonalData: false,
    involvesEndorsement: false,
    sendsCommercialMessages: false,
  });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [ov, ck, lib] = await Promise.all([
        apiClient<Overview>('/api/governance/overview'),
        apiClient<{ checks: CheckDef[] }>('/api/governance/checks'),
        apiClient<{ sources: LibrarySource[] }>('/api/governance/library'),
      ]);
      setOverview(ov);
      setChecks(ck.checks);
      setLibrary(lib.sources);
      setSelectedId((prev) => prev ?? ov.findings[0]?.id ?? null);
    } catch (err: any) {
      setError(err?.message || 'Could not load governance data.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selected = useMemo(
    () => overview?.findings.find((f) => f.id === selectedId) ?? null,
    [overview, selectedId]
  );

  const runAssessment = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    trackAnalytics('governance_assessment_started', { checkKey });
    try {
      const { operatesInIndia, ...rest } = declared;
      const finding = await apiClient<Finding>('/api/governance/assessments', {
        method: 'POST',
        body: JSON.stringify({
          checkKey,
          activityType: checkKey === 'data-protection' ? 'privacy_notice' : 'campaign',
          activityRef: activityRef || null,
          examinedText: examinedText || null,
          declaration: { operatesInIndia, ...rest },
        }),
      });
      setSelectedId(finding.id);
      setNotice(`Assessment recorded: ${STATUS_LABEL[finding.status]}.`);
      trackAnalytics('governance_assessment_completed', { checkKey, status: finding.status });
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Assessment failed.');
    } finally {
      setBusy(false);
    }
  };

  const review = async (decision: 'accepted' | 'challenged' | 'needs_legal_review', newStatus?: FindingStatus) => {
    if (!selected) return;
    setBusy(true);
    trackAnalytics('governance_review_requested', { decision });
    try {
      await apiClient(`/api/governance/assessments/${selected.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, newStatus, note: '' }),
      });
      await loadAll();
      setNotice('Review recorded. The original finding is preserved in the audit history.');
    } catch (err: any) {
      setError(err?.message || 'Could not record review.');
    } finally {
      setBusy(false);
    }
  };

  const prefillFromCampaign = (id: string) => {
    const campaign = campaigns.find((c) => c.id === id);
    if (!campaign) return;
    setActivityRef(campaign.id);
    setExaminedText(
      [campaign.name, campaign.objective, campaign.featuredProduct].filter(Boolean).join(' — ')
    );
  };

  return (
    <div className="talos-view-container talos-gov">
      <div className="talos-view-header">
        <div>
          <h2 className="talos-view-title">Governance &amp; Compliance</h2>
          <p className="talos-view-desc">
            Assess supplied business content against Indian regulatory requirements, with the official provision and the
            exact evidence examined shown for every finding.
          </p>
        </div>
        <span className="talos-gov-jurisdiction">India · {overview?.verifiedSources ?? 0} of {library.length} sources verified</span>
      </div>

      {error && <div className="talos-gov-banner talos-gov-banner--error">{error}</div>}
      {notice && <div className="talos-gov-banner">{notice}</div>}

      {overview && (
        <div className="talos-gov-stats">
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">Checks catalogued</span>
            <span className="talos-gov-stat__value">{overview.checksTotal}</span>
          </div>
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">Checks performed</span>
            <span className="talos-gov-stat__value">{overview.checksAssessed}</span>
          </div>
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">High risk</span>
            <span className="talos-gov-stat__value">{overview.byStatus.high_risk}</span>
          </div>
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">Needs review</span>
            <span className="talos-gov-stat__value">{overview.byStatus.needs_review}</span>
          </div>
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">Missing evidence</span>
            <span className="talos-gov-stat__value">{overview.missingEvidence.length}</span>
          </div>
          <div className="talos-gov-stat">
            <span className="talos-gov-stat__label">Last assessment</span>
            <span className="talos-gov-stat__value talos-gov-stat__value--small">
              {overview.lastAssessmentAt ? new Date(overview.lastAssessmentAt).toLocaleString() : 'None yet'}
            </span>
          </div>
        </div>
      )}

      <div className="talos-gov-grid">
        {/* LEFT: findings + run assessment */}
        <div className="talos-gov-col">
          <div className="talos-panel">
            <div className="talos-panel-header">
              <h3 className="talos-panel-title">Findings</h3>
              <span className="talos-gov-muted">Latest per check</span>
            </div>
            {overview && overview.findings.length === 0 ? (
              <p className="talos-gov-empty">
                No assessments yet. Run a check below to assess business content against a requirement.
              </p>
            ) : (
              <ul className="talos-gov-findings">
                {overview?.findings.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      className={`talos-gov-finding ${selectedId === f.id ? 'is-active' : ''}`}
                      onClick={() => setSelectedId(f.id)}
                    >
                      <span className={`talos-gov-chip talos-gov-chip--${f.status}`}>{STATUS_LABEL[f.status]}</span>
                      <span className="talos-gov-finding__body">
                        <strong>{f.checkTitle}</strong>
                        <span>{f.explanation}</span>
                        <span className="talos-gov-finding__meta">
                          Evidence: {f.evidenceQuality} · {f.regulatoryEvidence.length} cited provision
                          {f.regulatoryEvidence.length === 1 ? '' : 's'} · {new Date(f.createdAt).toLocaleDateString()}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="talos-panel">
            <div className="talos-panel-header">
              <h3 className="talos-panel-title">Run an assessment</h3>
            </div>
            <div className="talos-gov-form">
              <label className="talos-gov-field">
                <span>Requirement</span>
                <select value={checkKey} onChange={(e) => setCheckKey(e.target.value)}>
                  {checks.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.title}
                      {c.citableProvisionCount === 0 ? ' — provision not yet verified' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <div className="talos-gov-field">
                <span>What applies to this business</span>
                <p className="talos-gov-hint">
                  Brandzy only applies a requirement you confirm. Anything left unstated stays unknown rather than assumed.
                </p>
                <div className="talos-gov-checks">
                  {DECLARATIONS.map((d) => (
                    <label key={d.key} className="talos-gov-checkbox">
                      <input
                        type="checkbox"
                        checked={Boolean(declared[d.key])}
                        onChange={(e) => setDeclared((prev) => ({ ...prev, [d.key]: e.target.checked }))}
                      />
                      <span>{d.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {campaigns.length > 0 && (
                <label className="talos-gov-field">
                  <span>Prefill from a campaign</span>
                  <select defaultValue="" onChange={(e) => prefillFromCampaign(e.target.value)}>
                    <option value="">Choose a campaign…</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="talos-gov-field">
                <span>Content examined</span>
                <textarea
                  rows={5}
                  value={examinedText}
                  onChange={(e) => setExaminedText(e.target.value)}
                  placeholder="Paste the exact campaign copy, listing text or privacy notice to assess."
                />
              </label>

              <button type="button" className="talos-btn-primary" disabled={busy} onClick={runAssessment}>
                <span>{busy ? 'Assessing…' : 'Run assessment'}</span>
              </button>
              <p className="talos-gov-disclaimer">
                Assessments are automated screening of the content you supply. Brandzy does not certify legal compliance and
                does not replace qualified legal advice.
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT: evidence detail + library */}
        <div className="talos-gov-col">
          <div className="talos-panel">
            <div className="talos-panel-header">
              <h3 className="talos-panel-title">Evidence</h3>
              {selected && <span className={`talos-gov-chip talos-gov-chip--${selected.status}`}>{STATUS_LABEL[selected.status]}</span>}
            </div>
            {!selected ? (
              <p className="talos-gov-empty">Select a finding to see both sides of its evidence.</p>
            ) : (
              <div className="talos-gov-evidence">
                <p className="talos-gov-note">{STATUS_NOTE[selected.status]}</p>

                <h4 className="talos-gov-subhead">Business evidence</h4>
                {selected.businessEvidence.examinedText ? (
                  <blockquote className="talos-gov-quote">{selected.businessEvidence.examinedText}</blockquote>
                ) : (
                  <p className="talos-gov-empty">No business content was supplied for this check.</p>
                )}
                <dl className="talos-gov-meta">
                  <div>
                    <dt>Activity</dt>
                    <dd>
                      {selected.businessEvidence.activityType}
                      {selected.businessEvidence.activityRef ? ` · ${selected.businessEvidence.activityRef}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Supplied by</dt>
                    <dd>{selected.businessEvidence.submittedBy}</dd>
                  </div>
                  {selected.businessEvidence.missingInformation.length > 0 && (
                    <div>
                      <dt>Missing</dt>
                      <dd>{selected.businessEvidence.missingInformation.join('; ')}</dd>
                    </div>
                  )}
                </dl>
                <p className="talos-gov-action">
                  <strong>Recommended action:</strong> {selected.recommendedAction}
                </p>

                <h4 className="talos-gov-subhead">Regulatory evidence</h4>
                {selected.regulatoryEvidence.length === 0 ? (
                  <p className="talos-gov-empty">
                    No verified provision has been stored for this requirement, so no legal basis is shown. This is not a
                    finding of compliance.
                  </p>
                ) : (
                  selected.regulatoryEvidence.map((c) => (
                    <div key={c.provisionId} className="talos-gov-citation">
                      <div className="talos-gov-citation__head">
                        <strong>{c.sourceTitle}</strong>
                        <span className={`talos-gov-chip talos-gov-chip--kind`}>{c.kind.replace(/_/g, ' ')}</span>
                      </div>
                      <p className="talos-gov-citation__ref">
                        {c.sectionRef}
                        {c.clauseRef ? ` · ${c.clauseRef}` : ''}
                        {c.pageRef ? ` · ${c.pageRef}` : ''} — {c.issuingAuthority}
                      </p>
                      {c.excerpt && (
                        <blockquote className="talos-gov-quote">
                          {c.excerpt}
                          <cite>{c.isDirectQuotation ? 'Quoted from the official text' : 'Recorded excerpt'}</cite>
                        </blockquote>
                      )}
                      {c.interpretation && (
                        <p className="talos-gov-interpretation">
                          <strong>Brandzy interpretation:</strong> {c.interpretation}
                        </p>
                      )}
                      <p className="talos-gov-citation__meta">
                        {c.versionLabel ? `${c.versionLabel} · ` : ''}
                        {c.effectiveDate ? `Effective ${c.effectiveDate} · ` : ''}
                        {c.lastVerifiedAt ? `Verified ${new Date(c.lastVerifiedAt).toLocaleDateString()} · ` : ''}
                        {c.officialSourceUrl ? (
                          <a href={c.officialSourceUrl} target="_blank" rel="noopener noreferrer">
                            Official source ↗
                          </a>
                        ) : (
                          'Official link unavailable'
                        )}
                      </p>
                    </div>
                  ))
                )}

                <p className="talos-gov-limitations">{selected.limitations}</p>

                <div className="talos-gov-review">
                  <button type="button" className="talos-btn-secondary-sm" disabled={busy} onClick={() => review('accepted')}>
                    Accept finding
                  </button>
                  <button type="button" className="talos-btn-secondary-sm" disabled={busy} onClick={() => review('challenged')}>
                    Mark for review
                  </button>
                  <button
                    type="button"
                    className="talos-btn-secondary-sm"
                    disabled={busy}
                    onClick={() => review('needs_legal_review')}
                  >
                    Needs legal review
                  </button>
                </div>

                {selected.reviews.length > 0 && (
                  <>
                    <h4 className="talos-gov-subhead">Audit history</h4>
                    <ul className="talos-gov-audit">
                      {selected.reviews.map((r) => (
                        <li key={r.id}>
                          <span>{new Date(r.createdAt).toLocaleString()}</span>
                          <span>
                            {r.decision.replace(/_/g, ' ')} · {r.previousStatus || '—'} → {r.newStatus || '—'}
                          </span>
                          {r.note && <span className="talos-gov-muted">{r.note}</span>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="talos-panel">
            <div className="talos-panel-header">
              <h3 className="talos-panel-title">Regulatory library</h3>
              <span className="talos-gov-muted">India first · nothing cited until verified</span>
            </div>
            <ul className="talos-gov-library">
              {library.map((s) => (
                <li key={s.id} className="talos-gov-library__item">
                  <div className="talos-gov-library__head">
                    <strong>{s.title}</strong>
                    <span className={`talos-gov-chip ${s.verificationStatus === 'verified' ? 'talos-gov-chip--compliant' : 'talos-gov-chip--not_assessed'}`}>
                      {s.verificationStatus.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="talos-gov-citation__meta">
                    {s.issuingAuthority} · {s.kind.replace(/_/g, ' ')}
                    {s.versionLabel ? ` · ${s.versionLabel}` : ''}
                    {s.versionStatus !== 'current' ? ` · ${s.versionStatus}` : ''}
                    {` · ${s.provisions.length} provision${s.provisions.length === 1 ? '' : 's'} stored`}
                  </p>
                  {s.officialSourceUrl ? (
                    <a href={s.officialSourceUrl} target="_blank" rel="noopener noreferrer" className="talos-gov-library__link">
                      Official document ↗
                    </a>
                  ) : (
                    <p className="talos-gov-muted">Official document not retrieved yet — no finding can cite this source.</p>
                  )}
                  {s.kind === 'industry_standard' || s.kind === 'platform_policy' ? (
                    <p className="talos-gov-muted">Industry or platform policy — not government legislation.</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {overview && <p className="talos-gov-disclaimer talos-gov-footer-note">{overview.disclaimer}</p>}
    </div>
  );
};
