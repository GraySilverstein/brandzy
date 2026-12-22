import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';

/**
 * Growth Brief viewer (Phase 3).
 *
 * Renders the persistent, versioned, evidence-backed Brief for this
 * workspace: what Brandzy knows, believes, cannot verify, recommends, and
 * why — plus the unknowns that keep it honest. Generation is asynchronous:
 * request → generating (polled) → ready. History is immutable; a
 * regeneration supersedes but never rewrites a prior version.
 */

interface BriefSections {
  business: string;
  positioning: string;
  audience: string;
  marketOpportunities: Array<{ title: string; rationale: string; evidenceIds: string[]; confidence: number }>;
  competitorNotes: string;
  experiments: Array<{ title: string; rationale: string }>;
  suggestedCampaigns: Array<{ title: string; rationale: string; statusNote: string }>;
  measuredOutcomes: Array<{ summary: string; status: 'achieved' | 'not_achieved' }>;
  nextAction: string;
}

interface BriefView {
  id: string;
  version: number;
  status: 'generating' | 'ready' | 'failed' | 'superseded';
  context_version: number | null;
  evidence_ids: string[];
  sections: Partial<BriefSections>;
  assumptions: string[];
  unknowns: string[];
  validation: { checked: number; staleExcluded: string[]; missingExcluded: string[] } | null;
  prompt_version: string;
  content_fingerprint: string | null;
  generation_reason: string | null;
  stale: boolean;
  error: string | null;
  created_at: string;
}

interface BriefVersionRow {
  id: string;
  version: number;
  status: BriefView['status'];
  generation_reason: string | null;
  created_at: string;
}

const POLL_MS = 5000;
const POLL_MAX = 24; // ~2 minutes, then invite a manual retry

export const TalosGrowthBrief: React.FC<{ onDiscuss: () => void }> = ({ onDiscuss }) => {
  const [brief, setBrief] = useState<BriefView | null>(null);
  const [versions, setVersions] = useState<BriefVersionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const polls = useRef(0);

  const load = useCallback(async (id?: string) => {
    try {
      if (id) {
        const data = await apiClient<{ success: boolean; brief: BriefView }>(
          `/api/brief/${encodeURIComponent(id)}`
        );
        if (data?.brief) {
          setBrief(data.brief);
          setSelectedId(data.brief.id);
        }
      } else {
        const data = await apiClient<{ success: boolean; brief: BriefView | null; versions: BriefVersionRow[] }>(
          '/api/brief'
        );
        setBrief(data?.brief ?? null);
        setVersions(Array.isArray(data?.versions) ? data.versions : []);
        setSelectedId(data?.brief?.id ?? null);
      }
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'The Growth Brief could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while the latest Brief is generating so the dashboard stays live.
  useEffect(() => {
    if (!brief || brief.status !== 'generating' || selectedId !== brief.id) return;
    if (polls.current >= POLL_MAX) return;
    const t = setTimeout(() => {
      polls.current += 1;
      void load();
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [brief, selectedId, load]);

  const request = useCallback(
    async (reason: string) => {
      setRequesting(true);
      try {
        const data = await apiClient<{ success: boolean; brief: BriefView; duplicate: boolean }>('/api/brief', {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        polls.current = 0;
        if (data?.brief) {
          setBrief(data.brief);
          setSelectedId(data.brief.id);
        }
        await load();
      } catch (e: any) {
        setError(e?.message ?? 'The Growth Brief could not be requested.');
      } finally {
        setRequesting(false);
      }
    },
    [load]
  );

  if (loading) {
    return (
      <div className="talos-brief" role="status">
        <p className="talos-brief-muted">Loading Growth Brief…</p>
      </div>
    );
  }

  if (error && !brief) {
    return (
      <div className="talos-brief" role="alert">
        <p className="talos-brief-muted">{error}</p>
        <button type="button" className="talos-focus-evidence-toggle" onClick={() => { setLoading(true); setError(null); void load(); }}>
          Retry ↓
        </button>
      </div>
    );
  }

  if (!brief) {
    return (
      <div className="talos-brief talos-brief-empty">
        <div className="talos-section-subhead">YOUR GROWTH BRIEF</div>
        <h4 className="talos-brief-title">No Growth Brief yet.</h4>
        <p className="talos-brief-muted">
          Generate one from your verified business context. It versions itself, cites its evidence,
          and says plainly what it cannot verify.
        </p>
        <button
          type="button"
          className="talos-focus-cta-btn"
          disabled={requesting}
          onClick={() => void request('manual')}
        >
          {requesting ? 'Requesting…' : 'Generate my Growth Brief →'}
        </button>
      </div>
    );
  }

  const s = brief.sections ?? {};
  const showPollNote = brief.status === 'generating' && polls.current >= POLL_MAX;

  return (
    <div className="talos-brief">
      <div className="talos-section-subhead">YOUR GROWTH BRIEF</div>
      <div className="talos-brief-head">
        <h4 className="talos-brief-title">
          Growth Brief v{brief.version}
          {brief.status === 'generating' && <span className="talos-badge-pill">Generating…</span>}
          {brief.status === 'failed' && <span className="talos-badge-pill">Failed</span>}
          {brief.status === 'superseded' && <span className="talos-badge-pill">Superseded</span>}
        </h4>
        <div className="talos-brief-head-actions">
          {versions.length > 1 && (
            <label className="talos-brief-version">
              Version
              <select
                value={selectedId ?? brief.id}
                onChange={(e) => { setLoading(true); void load(e.target.value); }}
                aria-label="Brief version history"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version} · {v.status}{v.generation_reason ? ` · ${v.generation_reason}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="talos-btn-outline-sm"
            disabled={requesting || brief.status === 'generating'}
            onClick={() => void request('manual_refresh')}
            title="Generate a new version; history is preserved"
          >
            {requesting ? 'Requesting…' : 'Regenerate'}
          </button>
        </div>
      </div>

      {brief.stale && brief.status === 'ready' && (
        <div className="talos-disclaimer-banner" role="status" style={{ borderLeftColor: 'rgba(234, 179, 8, 0.5)' }}>
          <strong>Context changed since this Brief.</strong>
          <span>Your business context has a newer version — regenerate for an updated Brief. This version is preserved unchanged.</span>
        </div>
      )}
      {brief.status === 'generating' && (
        <p className="talos-brief-muted" role="status">
          Assembling from verified context and evidence…
          {showPollNote && ' Taking longer than usual — you can leave and come back, or retry below.'}
        </p>
      )}
      {brief.status === 'failed' && (
        <div role="alert">
          <p className="talos-brief-muted">{brief.error ?? 'Generation failed.'} Nothing was overwritten.</p>
          <button type="button" className="talos-focus-evidence-toggle" onClick={() => void request('retry_after_failure')}>
            Retry generation ↓
          </button>
        </div>
      )}

      {brief.status !== 'generating' && brief.status !== 'failed' && (
        <>
          <p className="talos-brief-lead">{s.business}</p>
          <div className="talos-brief-grid">
            <div>
              <div className="talos-section-subhead">POSITIONING</div>
              <p>{s.positioning}</p>
            </div>
            <div>
              <div className="talos-section-subhead">AUDIENCE</div>
              <p>{s.audience}</p>
            </div>
          </div>

          <div className="talos-section-subhead">MARKET OPPORTUNITIES</div>
          {(s.marketOpportunities ?? []).length === 0 ? (
            <p className="talos-brief-muted">None recorded yet — see Unknowns below.</p>
          ) : (
            <ul className="talos-brief-list">
              {(s.marketOpportunities ?? []).map((o, i) => (
                <li key={i}>
                  <strong>{o.title}</strong>
                  <span> — {o.rationale}</span>
                  <span className="talos-brief-meta">
                    {' '}confidence {Math.round((o.confidence ?? 0.5) * 100)}%
                    {o.evidenceIds?.length > 0 && ` · ${o.evidenceIds.length} evidence ref${o.evidenceIds.length === 1 ? '' : 's'}`}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="talos-section-subhead">RECOMMENDED EXPERIMENTS</div>
          {(s.experiments ?? []).length === 0 ? (
            <p className="talos-brief-muted">No experiments proposed until an opportunity is verified.</p>
          ) : (
            <ul className="talos-brief-list">
              {(s.experiments ?? []).map((e, i) => (
                <li key={i}><strong>{e.title}.</strong><span> {e.rationale}</span></li>
              ))}
            </ul>
          )}

          <div className="talos-section-subhead">SUGGESTED CAMPAIGNS</div>
          {(s.suggestedCampaigns ?? []).length === 0 ? (
            <p className="talos-brief-muted">No campaign suggestions until an opportunity is verified.</p>
          ) : (
            <ul className="talos-brief-list">
              {(s.suggestedCampaigns ?? []).map((c, i) => (
                <li key={i}>
                  <strong>{c.title}.</strong><span> {c.rationale}</span>
                  <span className="talos-brief-meta"> {c.statusNote}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="talos-section-subhead">MEASURED OUTCOMES</div>
          {(s.measuredOutcomes ?? []).length === 0 ? (
            <p className="talos-brief-muted">No campaign outcome has been graded yet — past performance cannot inform this Brief.</p>
          ) : (
            <ul className="talos-brief-list">
              {(s.measuredOutcomes ?? []).map((m, i) => (
                <li key={i}>
                  <strong>{m.status === 'achieved' ? 'Met criterion' : 'Did not meet criterion'}.</strong>
                  <span> {m.summary}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="talos-brief-meta">Observed results only — association with campaigns, not proof of cause.</p>

          <div className="talos-section-subhead">COMPETITORS</div>
          <p>{s.competitorNotes}</p>

          {(brief.assumptions ?? []).length > 0 && (
            <>
              <div className="talos-section-subhead">ASSUMPTIONS</div>
              <ul className="talos-brief-list">
                {brief.assumptions.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </>
          )}

          <div className="talos-section-subhead">UNKNOWNS — WHAT BRANDZY CANNOT VERIFY YET</div>
          {(brief.unknowns ?? []).length === 0 ? (
            <p className="talos-brief-muted">Nothing outstanding.</p>
          ) : (
            <ul className="talos-brief-list talos-brief-unknowns">
              {brief.unknowns.map((u, i) => <li key={i}>{u}</li>)}
            </ul>
          )}

          <p className="talos-brief-meta">
            Evidence: {brief.evidence_ids.length} ref{brief.evidence_ids.length === 1 ? '' : 's'} pinned at generation
            {brief.validation && ` · checked ${brief.validation.checked}, excluded ${brief.validation.staleExcluded.length + brief.validation.missingExcluded.length} stale/missing`}
            {brief.context_version !== null && ` · context v${brief.context_version}`}
            {brief.content_fingerprint && ` · ${brief.content_fingerprint.slice(0, 12)}`}
          </p>

          {s.nextAction && (
            <div className="talos-brief-next">
              <strong>Recommended next action: </strong>
              <span>{s.nextAction}</span>
              <button type="button" className="talos-focus-evidence-toggle" onClick={onDiscuss}>
                Discuss in Intelligence ↓
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default TalosGrowthBrief;
