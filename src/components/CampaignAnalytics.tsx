import React, { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import './CampaignAnalytics.css';

/**
 * Campaign delivery analytics (Stage 14).
 *
 * Shows only what Brevo's webhook has actually recorded: per-dispatch counts
 * for sent, delivered, opened, clicked, bounced, complaints and unsubscribes.
 * There is no charting and no derived metric that the provider did not send.
 * When nothing has arrived yet, the panel says so instead of rendering zeros
 * as if they were measured performance.
 */

interface DeliveryCounts {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complaints: number;
  unsubscribed: number;
}

interface DispatchRow {
  dispatchId: string;
  subject: string | null;
  recipientCount: number | null;
  dispatchedAt: string | null;
  eventCount: number;
  firstEventAt: string | null;
  lastEventAt: string | null;
  counts: DeliveryCounts;
  uniqueMessages: { delivered: number; opened: number; clicked: number; bounced: number };
}

interface AnalyticsResponse {
  success: boolean;
  organizationId: string;
  generatedAt: string;
  limit: number;
  totals: DeliveryCounts & { events: number; dispatches: number };
  dispatches: DispatchRow[];
}

function formatWhen(value: string | null): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function rate(part: number, whole: number): string {
  if (!whole || whole <= 0) return '—';
  return `${Math.round((part / whole) * 100)}%`;
}

export const CampaignAnalytics: React.FC = () => {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await apiClient<AnalyticsResponse>('/creative/analytics?limit=25');
      setData(result);
    } catch (err: any) {
      const apiErr = err instanceof ApiError ? err : null;
      setError(apiErr?.message || err?.message || 'Delivery analytics are unavailable.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = data?.totals;
  const hasEvents = Boolean(totals && totals.events > 0);

  const cards: Array<{ label: string; value: number | null; hint: string }> = [
    { label: 'Delivered', value: totals?.delivered ?? null, hint: hasEvents ? 'confirmed by Brevo' : 'awaiting events' },
    { label: 'Opened', value: totals?.opened ?? null, hint: hasEvents ? `${rate(totals!.opened, totals!.delivered)} of delivered` : 'awaiting events' },
    { label: 'Clicked', value: totals?.clicked ?? null, hint: hasEvents ? `${rate(totals!.clicked, totals!.delivered)} of delivered` : 'awaiting events' },
    { label: 'Bounced', value: totals?.bounced ?? null, hint: hasEvents ? `${rate(totals!.bounced, totals!.delivered)} of delivered` : 'awaiting events' },
    { label: 'Complaints', value: totals?.complaints ?? null, hint: hasEvents ? 'marked as spam' : 'awaiting events' },
    { label: 'Unsubscribed', value: totals?.unsubscribed ?? null, hint: hasEvents ? 'after this send' : 'awaiting events' },
  ];

  return (
    <section className="campaign-analytics" aria-labelledby="campaign-analytics-title">
      <header className="campaign-analytics-head">
        <div>
          <span className="campaign-analytics-eyebrow">Delivery telemetry</span>
          <h3 id="campaign-analytics-title" className="campaign-analytics-title">
            Campaign Analytics
          </h3>
          <p className="campaign-analytics-subtitle">
            What Brevo reported back for this workspace. Counts are events, not estimates — open and
            click rates use delivered messages as the denominator.
          </p>
        </div>
        <div className="campaign-analytics-actions">
          <span className="campaign-analytics-seal">
            {data ? `Updated ${formatWhen(data.generatedAt)}` : loading ? 'Reading…' : 'Unavailable'}
          </span>
          <button
            type="button"
            className="talos-btn-secondary-sm campaign-analytics-refresh"
            onClick={() => void load()}
            disabled={loading}
            aria-busy={loading}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {error ? (
        <div className="campaign-analytics-notice error" role="status">
          <strong>Metrics unavailable</strong>
          <span>{error}</span>
        </div>
      ) : null}

      <div className="campaign-analytics-cards">
        {cards.map((card) => (
          <div key={card.label} className="campaign-analytics-card">
            <span className="campaign-analytics-card-label">{card.label}</span>
            <strong className="campaign-analytics-card-value">
              {card.value === null ? (loading ? '·' : '—') : card.value.toLocaleString()}
            </strong>
            <span className="campaign-analytics-card-hint">{card.hint}</span>
          </div>
        ))}
      </div>

      {!loading && !error && !hasEvents ? (
        <div className="campaign-analytics-empty">
          <strong>No delivery events recorded yet.</strong>
          <span>
            Brevo posts delivered, opened, clicked, bounced and complaint events to
            <code> /api/webhooks/brevo</code> once a webhook is configured and <code>BREVO_WEBHOOK_SECRET</code> is set.
            Nothing is shown until those events actually arrive.
          </span>
        </div>
      ) : null}

      {hasEvents ? (
        <div className="campaign-analytics-table-wrap">
          <table className="campaign-analytics-table">
            <caption className="campaign-analytics-caption">
              {data!.totals.dispatches} dispatch{data!.totals.dispatches === 1 ? '' : 'es'} ·{' '}
              {data!.totals.events} event{data!.totals.events === 1 ? '' : 's'}
            </caption>
            <thead>
              <tr>
                <th scope="col">Dispatch</th>
                <th scope="col">Recipients</th>
                <th scope="col">Delivered</th>
                <th scope="col">Opened</th>
                <th scope="col">Clicked</th>
                <th scope="col">Bounced</th>
                <th scope="col">Last event</th>
              </tr>
            </thead>
            <tbody>
              {data!.dispatches.map((row) => (
                <tr key={row.dispatchId}>
                  <td>
                    <span className="campaign-analytics-subject">{row.subject || 'Subject not reported'}</span>
                    <span className="campaign-analytics-id">{row.dispatchId}</span>
                  </td>
                  <td>{row.recipientCount ?? '—'}</td>
                  <td>{row.counts.delivered.toLocaleString()}</td>
                  <td>{row.uniqueMessages.opened.toLocaleString()}</td>
                  <td>{row.uniqueMessages.clicked.toLocaleString()}</td>
                  <td>{row.counts.bounced.toLocaleString()}</td>
                  <td>{formatWhen(row.lastEventAt ?? row.dispatchedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
};

export default CampaignAnalytics;
