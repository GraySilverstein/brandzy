import React, { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import { track as trackAnalytics } from '../lib/analytics';
import { TalosProviderConnections } from './TalosProviderConnections';
import './TalosSourcesPanel.css';

/**
 * Business sources & intelligence panel.
 *
 * Small-business language only: a source is Connected / Not connected / Needs
 * setup, and nothing is shown as working until the backend says so. Every
 * recommendation is a draft the merchant must approve; the evidence behind it
 * and what is still missing are always visible.
 */

interface ConnectorView {
  connectorId: string;
  name: string;
  category: string;
  readiness: string;
  health: string;
  detail: string;
  accounts: Array<{ id: string; displayName: string; lastSyncAt?: string; lastSyncStatus?: string }>;
  lastSync?: { status: string; finishedAt?: string; recordsIngested: number };
  operatorRequirements: string[];
  setupInstructions: string[];
  limitations: string[];
  providesMetrics: boolean;
}

interface RecommendationView {
  id: string;
  objective: string;
  status: string;
  campaignId?: string;
  businessUnderstanding: string;
  evidenceQuality: string;
  validationStatus: string;
  validationFindings: Array<{ code: string; message: string }>;
  strategies: Array<{
    title: string;
    objective: string;
    rationale: string;
    channels: string[];
    measurement?: { primaryMetric: string; successCriteria: string };
  }>;
  missingContext: string[];
  createdAt: string;
}

interface MemoryDigestView {
  verifiedFacts: Array<{ id: string; statement: string }>;
  preferences: Array<{ id: string; statement: string }>;
  observations: Array<{ id: string; statement: string }>;
  hypotheses: Array<{ id: string; statement: string }>;
  statement: string;
}

interface OfferView {
  state: string;
  headline: string;
  relevanceReasons: string[];
  disclosure: string;
  url?: string;
  programmeUrl?: string;
  trackingId?: string;
}

const HEALTH_LABEL: Record<string, string> = {
  connected: 'Connected',
  degraded: 'Needs attention',
  not_connected: 'Not connected',
  requires_credentials: 'Needs setup',
  unavailable: 'Unavailable',
  error: 'Sync failed',
  disconnected: 'Disconnected',
};

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong.';
}

export const TalosSourcesPanel: React.FC = () => {
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [recommendations, setRecommendations] = useState<RecommendationView[]>([]);
  const [digest, setDigest] = useState<MemoryDigestView | null>(null);
  const [offer, setOffer] = useState<OfferView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'ok' | 'warn' | 'error' } | null>(null);

  const load = useCallback(async () => {
    try {
      const [sources, recs, memory, affiliate] = await Promise.all([
        apiClient<{ connectors: ConnectorView[] }>('/api/sources'),
        apiClient<{ recommendations: RecommendationView[] }>('/api/recommendations'),
        apiClient<{ digest: MemoryDigestView }>('/api/memory'),
        apiClient<{ offer: OfferView }>('/api/affiliate').catch(() => null),
      ]);
      setConnectors(sources.connectors || []);
      setRecommendations(recs.recommendations || []);
      setDigest(memory.digest);
      setOffer(affiliate?.offer || null);
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const syncSource = async (connectorId: string) => {
    setBusy(`sync:${connectorId}`);
    setNotice(null);
    try {
      const run = await apiClient<any>(`/api/sources/${connectorId}/sync`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'manual' }),
      });
      setNotice({
        text:
          run.status === 'skipped'
            ? `Nothing to read yet: ${run.resources?.[0]?.detail || 'the source has no data.'}`
            : `Sync finished with status '${run.status}'.`,
        kind: run.status === 'failed' ? 'error' : 'ok',
      });
      await load();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  const runAnalysis = async () => {
    setBusy('analyze');
    setNotice(null);
    trackAnalytics('ai_generation_started', { feature: 'recommendation_analysis' });
    try {
      const res = await apiClient<any>('/api/recommendations/analyze', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res.status !== 'stored') {
        setNotice({
          text: res.explanation || 'Brandzy could not produce an evidence-backed recommendation yet.',
          kind: 'warn',
        });
        trackAnalytics('ai_generation_completed', { feature: 'recommendation_analysis', status: res.status });
      } else {
        setNotice({ text: 'A new draft recommendation is ready for your review.', kind: 'ok' });
        trackAnalytics('ai_generation_completed', { feature: 'recommendation_analysis', status: res.status });
        trackAnalytics('report_generated', { feature: 'recommendation_analysis' });
      }
      await load();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'warn' });
      trackAnalytics('ai_generation_failed', { feature: 'recommendation_analysis' });
    } finally {
      setBusy(null);
    }
  };

  // Phase 5: one merchant action turns an approved recommendation into a
  // linked draft campaign (still a draft — approval pipeline unchanged).
  const createDraft = async (id: string) => {
    setBusy(`draft:${id}`);
    setNotice(null);
    try {
      const res = await apiClient<{ campaign: { id: string; name: string }; duplicate: boolean }>(`/api/recommendations/${id}/draft-campaign`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice({
        text: res.duplicate
          ? `Already linked to draft '${res.campaign.name}'. Find it in Campaigns — still a draft, nothing scheduled.`
          : `Draft '${res.campaign.name}' created and linked. Find it in Campaigns — still a draft, nothing scheduled or published.`,
        kind: 'ok',
      });
      trackAnalytics('campaign_created', { feature: 'recommendation_lineage' });
      await load();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(`decide:${id}`);
    setNotice(null);
    try {
      await apiClient(`/api/recommendations/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      await load();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  const hideOffer = async () => {
    setBusy('affiliate');
    try {
      await apiClient('/api/affiliate/suppress', { method: 'POST', body: JSON.stringify({}) });
      await load();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  // Genuine user click only: records the referral click server-side
  // (best-effort) and emits the PostHog event. Never fired programmatically.
  const handleReferralClick = async () => {
    if (!offer || offer.state !== 'available') return;
    try {
      trackAnalytics('affiliate_referral_clicked', {
        provider: 'shopify',
        trackingId: offer.trackingId,
        placement: 'sources_panel',
      });
      if (offer.trackingId) {
        await apiClient(`/api/affiliate/referrals/${encodeURIComponent(offer.trackingId)}/click`, {
          method: 'POST',
          body: JSON.stringify({}),
        }).catch(() => null);
      }
    } catch {
      /* analytics and click recording must never block navigation */
    }
  };

  // Only an approved, operator-configured https link is ever rendered.
  const isSafeReferralUrl = (url?: string): url is string =>
    Boolean(url) && /^https:\/\/[^\s]+$/i.test(url!.trim()) && (() => { try { return new URL(url!.trim()).protocol === 'https:'; } catch { return false; } })();

  // A degraded or errored source still has an account; it is connected but its
  // last read failed, so it counts as connected and stays re-syncable.
  const isConnected = (c: ConnectorView) => ['connected', 'degraded', 'error'].includes(c.health);
  const connectedCount = connectors.filter(isConnected).length;
  const openRecommendations = recommendations.filter((r) => r.status === 'draft');
  const missing: string[] = Array.from(new Set(openRecommendations.flatMap((r) => r.missingContext || []))).slice(0, 6);

  return (
    <div className="talos-sources">
      <header className="talos-sources-head">
        <div>
          <h2 className="talos-view-title">Business Sources &amp; Intelligence</h2>
          <p className="talos-view-desc">
            Brandzy only reasons over data you have connected or confirmed. Where something is missing, it says so
            instead of guessing.
          </p>
        </div>
        <button type="button" className="talos-sources-action" onClick={runAnalysis} disabled={busy === 'analyze'}>
          {busy === 'analyze' ? 'Analyzing…' : 'Run analysis'}
        </button>
      </header>

      {notice && <div className={`talos-sources-notice talos-sources-notice--${notice.kind}`}>{notice.text}</div>}
      {loading && <p className="talos-sources-muted">Loading your sources…</p>}

      {!loading && (
        <>
          <TalosProviderConnections connectors={connectors} onChanged={load} />

          <section className="talos-sources-card" aria-label="Connected data sources">
            <div className="talos-sources-card-head">
              <h3>Data sources</h3>
              <span className="talos-sources-muted">
                {connectedCount} of {connectors.length} connected
              </span>
            </div>
            <ul className="talos-sources-list">
              {connectors.map((c) => (
                <li key={c.connectorId} className="talos-sources-row">
                  <div className="talos-sources-row-main">
                    <span className="talos-sources-name">{c.name}</span>
                    <span className={`talos-sources-badge talos-sources-badge--${c.health}`}>
                      {HEALTH_LABEL[c.health] || c.health}
                    </span>
                  </div>
                  <p className="talos-sources-detail">{c.detail}</p>
                  {isConnected(c) && (
                    <div className="talos-sources-row-foot">
                      <span className="talos-sources-muted">
                        {c.lastSync?.finishedAt
                          ? `Last sync ${new Date(c.lastSync.finishedAt.replace(' ', 'T')).toLocaleString()}`
                          : 'Never synced'}
                      </span>
                      <button
                        type="button"
                        className="talos-sources-link"
                        onClick={() => syncSource(c.connectorId)}
                        disabled={busy === `sync:${c.connectorId}`}
                      >
                        {busy === `sync:${c.connectorId}` ? 'Syncing…' : 'Sync now'}
                      </button>
                    </div>
                  )}
                  {c.health !== 'connected' && c.readiness !== 'implemented' && c.operatorRequirements.length > 0 && (
                    <details className="talos-sources-requirements">
                      <summary>What this source still needs</summary>
                      <ul>
                        {c.operatorRequirements.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="talos-sources-card" aria-label="What Brandzy has learned">
            <div className="talos-sources-card-head">
              <h3>What Brandzy knows about this business</h3>
            </div>
            <p className="talos-sources-muted">{digest?.statement}</p>
            <div className="talos-sources-counts">
              <span>Confirmed facts: {digest?.verifiedFacts.length ?? 0}</span>
              <span>Preferences: {digest?.preferences.length ?? 0}</span>
              <span>Observed results: {digest?.observations.length ?? 0}</span>
              <span>Open hypotheses: {digest?.hypotheses.length ?? 0}</span>
            </div>
            {missing.length > 0 && (
              <div className="talos-sources-missing">
                <strong>Still missing</strong>
                <ul>
                  {missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="talos-sources-card" aria-label="Recommendations">
            <div className="talos-sources-card-head">
              <h3>Recommendations</h3>
              <span className="talos-sources-muted">{openRecommendations.length} awaiting your decision</span>
            </div>
            {recommendations.length === 0 && (
              <p className="talos-sources-muted">
                No recommendation yet. Connect a source or confirm a few business facts, then run an analysis.
              </p>
            )}
            <ul className="talos-sources-recs">
              {recommendations.map((rec) => (
                <li key={rec.id} className="talos-sources-rec">
                  <div className="talos-sources-row-main">
                    <span className="talos-sources-name">{rec.objective}</span>
                    <span className="talos-sources-muted">
                      {rec.status} · evidence {rec.evidenceQuality}
                    </span>
                  </div>
                  <p className="talos-sources-detail">{rec.businessUnderstanding}</p>
                  {rec.strategies.map((s) => (
                    <div key={s.title} className="talos-sources-strategy">
                      <strong>{s.title}</strong>
                      <p>{s.rationale}</p>
                      <span className="talos-sources-muted">
                        {s.channels.join(', ')}
                        {s.measurement ? ` · measured by ${s.measurement.primaryMetric}` : ''}
                      </span>
                    </div>
                  ))}
                  {rec.validationFindings.length > 0 && (
                    <details className="talos-sources-requirements">
                      <summary>{rec.validationFindings.length} validation note(s)</summary>
                      <ul>
                        {rec.validationFindings.map((f, i) => (
                          <li key={`${rec.id}-${i}`}>{f.message}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {rec.status === 'draft' && rec.validationStatus !== 'rejected' && (
                    <div className="talos-sources-row-foot">
                      <button
                        type="button"
                        className="talos-sources-action talos-sources-action--small"
                        onClick={() => decide(rec.id, 'approved')}
                        disabled={busy === `decide:${rec.id}`}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="talos-sources-link"
                        onClick={() => decide(rec.id, 'rejected')}
                        disabled={busy === `decide:${rec.id}`}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  {rec.status === 'approved' && !rec.campaignId && (
                    <div className="talos-sources-row-foot">
                      <button
                        type="button"
                        className="talos-sources-action talos-sources-action--small"
                        onClick={() => createDraft(rec.id)}
                        disabled={busy === `draft:${rec.id}`}
                        title="Creates a linked draft campaign. Nothing schedules or publishes without approval."
                      >
                        {busy === `draft:${rec.id}` ? 'Creating draft…' : 'Create draft campaign'}
                      </button>
                      <span className="talos-sources-muted">Draft only — approval still required.</span>
                    </div>
                  )}
                  {rec.campaignId && (
                    <p className="talos-sources-muted">
                      Linked to a campaign draft — tracked in Campaigns with approval history.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {offer && offer.state === 'available' && (
            <section className="talos-sources-card talos-sources-offer" aria-label="Optional service suggestion">
              <div className="talos-sources-card-head">
                <h3>{offer.headline}</h3>
              </div>
              <ul>
                {offer.relevanceReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="talos-sources-muted">{offer.disclosure}</p>
              {isSafeReferralUrl(offer.url) ? (
                <a
                  className="talos-sources-link"
                  href={offer.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void handleReferralClick()}
                >
                  Start a Shopify store
                </a>
              ) : null}
              <button type="button" className="talos-sources-link" onClick={hideOffer} disabled={busy === 'affiliate'}>
                Hide these suggestions
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
};
