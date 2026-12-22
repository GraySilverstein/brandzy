import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import { TalosRegulatoryPanel } from './TalosRegulatoryPanel';
import './TalosPlatformConsole.css';

/**
 * Platform administration console.
 *
 * Operator surface for the global security feed, security monitoring and the
 * administrative controls that already exist server-side. It is intentionally
 * NOT tenant-facing: every request goes to /api/platform/*, which authorizes on
 * an active `platform_admins` grant plus an explicit permission row. Hiding this
 * page is not a control — the server denies ordinary users and tenant admins
 * regardless of what the browser renders.
 *
 * Every value shown here comes from a live API response. There are no
 * placeholder metrics, sample events or invented availability numbers.
 */

type View = 'overview' | 'feed' | 'monitoring' | 'regulatory' | 'controls';

interface PlatformMe {
  userId: string;
  status: 'active' | 'revoked';
  grantedAt: string;
  grantReason: string | null;
  mfaEnrolledAt: string | null;
  permissions: string[];
}

interface AuditEvent {
  id: string;
  occurredAt: string;
  category: string;
  severity: 'info' | 'warning' | 'critical' | string;
  source: string;
  status: string;
  action: string;
  entityType: string;
  entityId: string;
  requestedOrganizationId: string | null;
  correlationId: string | null;
  description: string;
  details: Record<string, unknown>;
}

interface AuditStats {
  total: number;
  oldest: string | null;
  newest: string | null;
  retentionDays: number;
}

interface Signal {
  kind: string;
  label: string;
  count: number;
  severity: 'info' | 'warning' | 'critical';
  filter: Record<string, string>;
}

interface SignalsResponse {
  windowHours: number;
  signals: Signal[];
  hourly: Array<{ hour: string; count: number }>;
}

interface AdminAuditRow {
  id: string;
  actor_user_id: string | null;
  actor_permission: string | null;
  action: string;
  target: string | null;
  outcome: 'allowed' | 'denied';
  correlation_id: string | null;
  ip_address: string | null;
  created_at: string;
}

const CATEGORIES = ['system', 'webhook', 'auth', 'authorization', 'billing', 'commerce', 'ai', 'governance'];
const SEVERITIES = ['info', 'warning', 'critical'];
const STATUSES = ['recorded', 'rejected', 'unmatched', 'failed'];

function formatTimestamp(value: string): string {
  // Stored as SQLite UTC without a zone suffix; state the zone explicitly
  // rather than letting the browser guess local time.
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${parsed.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.message} (${err.code})`;
  if (err instanceof Error) return err.message;
  return 'Request failed';
}

export const TalosPlatformConsole: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  const [view, setView] = useState<View>('overview');
  const [me, setMe] = useState<PlatformMe | null>(null);
  const [meError, setMeError] = useState<string | null>(null);
  const [loadingMe, setLoadingMe] = useState(true);

  const loadMe = useCallback(async () => {
    setLoadingMe(true);
    setMeError(null);
    try {
      const res = await apiClient<{ platformAdmin: PlatformMe | null }>('/api/platform/me');
      setMe(res.platformAdmin);
    } catch (err) {
      setMe(null);
      setMeError(errorMessage(err));
    } finally {
      setLoadingMe(false);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  // Land on a section the grant can actually read. A governance-only operator
  // would otherwise open on an overview whose audit widgets are all denied.
  useEffect(() => {
    if (!me) return;
    if (me.permissions.includes('system_audit.read')) return;
    if (me.permissions.includes('governance.sources.read')) setView('regulatory');
  }, [me]);

  const allowed = Boolean(me);
  const canReadAudit = Boolean(me?.permissions.includes('system_audit.read'));

  return (
    <div className="talos-platform">
      <header className="talos-platform__bar">
        <div className="talos-platform__brand">
          <span className="talos-platform__mark" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 3v3m0 12v3M3 12h3m12 0h3" />
            </svg>
          </span>
          <span className="talos-platform__brand-name">Brandzy</span>
          <span className="talos-platform__brand-divider" aria-hidden="true" />
          <span className="talos-platform__brand-suffix">Platform Administration</span>
        </div>
        <div className="talos-platform__bar-actions">
          {allowed && me && (
            <span className="talos-platform__identity" title={me.userId}>
              {me.permissions.length} permission{me.permissions.length === 1 ? '' : 's'}
            </span>
          )}
          <button type="button" className="talos-platform__ghost-btn" onClick={onExit}>
            Exit
          </button>
        </div>
      </header>

      {loadingMe ? (
        <div className="talos-platform__center" role="status">
          <span className="talos-platform__pulse" aria-hidden="true" />
          <p>Verifying platform authority…</p>
        </div>
      ) : !allowed ? (
        <div className="talos-platform__center">
          <div className="talos-platform__denied">
            <p className="talos-platform__eyebrow">RESTRICTED</p>
            <h1>Platform access is not available to this account.</h1>
            <p>
              This console requires a platform administrator grant and an explicit permission. Organization
              ownership and tenant administrator roles do not grant access.
            </p>
            {meError && <p className="talos-platform__fineprint">Response: {meError}</p>}
            <button type="button" className="talos-platform__ghost-btn" onClick={onExit}>
              Return to Brandzy
            </button>
          </div>
        </div>
      ) : (
        <div className="talos-platform__body">
          <nav className="talos-platform__rail" aria-label="Platform sections">
            {(
              [
                ['overview', 'Overview'],
                // Each link is read-gated server-side; it is only shown to an
                // operator whose grant can actually read that section.
                ...(canReadAudit
                  ? ([['feed', 'Security feed'], ['monitoring', 'Monitoring']] as Array<[View, string]>)
                  : []),
                ...(me!.permissions.includes('governance.sources.read')
                  ? ([['regulatory', 'Regulatory evidence']] as Array<[View, string]>)
                  : []),
                ['controls', 'Controls'],
              ] as Array<[View, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`talos-platform__rail-btn${view === id ? ' is-active' : ''}`}
                aria-current={view === id ? 'page' : undefined}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
            <div className="talos-platform__rail-meta">
              <p className="talos-platform__rail-label">GRANT</p>
              <p>{formatTimestamp(me!.grantedAt)}</p>
              {me!.grantReason && <p className="talos-platform__fineprint">{me!.grantReason}</p>}
              <p className="talos-platform__fineprint">
                {me!.mfaEnrolledAt ? 'MFA recorded' : 'MFA not recorded for this grant'}
              </p>
            </div>
          </nav>

          <main className="talos-platform__main">
            {view === 'overview' && <OverviewView permissions={me!.permissions} onNavigate={setView} />}
            {view === 'feed' && <FeedView permissions={me!.permissions} />}
            {view === 'monitoring' && <MonitoringView onOpenFeed={() => setView('feed')} />}
            {view === 'regulatory' && <TalosRegulatoryPanel permissions={me!.permissions} />}
            {view === 'controls' && <ControlsView permissions={me!.permissions} />}
          </main>
        </div>
      )}
    </div>
  );
};

function Card({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="talos-platform__card">
      <div className="talos-platform__card-head">
        <h2>{title}</h2>
        {meta && <span className="talos-platform__card-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

function OverviewView({
  permissions,
  onNavigate,
}: {
  permissions: string[];
  onNavigate: (view: View) => void;
}) {
  const [health, setHealth] = useState<{ status: string; service?: string; timestamp?: string } | null>(null);
  const [ready, setReady] = useState<{ status: string; timestamp?: string } | null>(null);
  const [stats, setStats] = useState<AuditStats | null>(null);
  const [signals, setSignals] = useState<SignalsResponse | null>(null);
  const [critical, setCritical] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The audit widgets are only requested by an operator who may read the feed.
  // Asking anyway would surface a denial banner for a perfectly valid grant that
  // simply holds other permissions — a governance operator, for example.
  const canReadAudit = permissions.includes('system_audit.read');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const nothing = Promise.resolve(null);
      const results = await Promise.allSettled([
        apiClient<{ status: string; service?: string; timestamp?: string }>('/api/health'),
        apiClient<{ status: string; timestamp?: string }>('/api/ready'),
        canReadAudit
          ? apiClient<AuditStats & { success: boolean }>('/api/platform/system-audit/stats')
          : nothing,
        canReadAudit
          ? apiClient<SignalsResponse & { success: boolean }>('/api/platform/system-audit/signals?windowHours=24')
          : nothing,
        canReadAudit
          ? apiClient<{ events: AuditEvent[] }>('/api/platform/system-audit?severity=critical&limit=5')
          : nothing,
      ]);
      if (cancelled) return;

      const [h, r, s, sig, crit] = results;
      setHealth(h.status === 'fulfilled' ? h.value : null);
      setReady(r.status === 'fulfilled' ? r.value : null);
      if (s.status === 'fulfilled' && s.value) {
        const value: any = s.value;
        setStats({
          total: value.total,
          oldest: value.oldest,
          newest: value.newest,
          retentionDays: value.retentionDays,
        });
      }
      setSignals(sig.status === 'fulfilled' ? (sig.value as SignalsResponse | null) : null);
      setCritical(crit.status === 'fulfilled' ? ((crit.value as { events: AuditEvent[] } | null)?.events ?? null) : null);
      const failed = results.find((x) => x.status === 'rejected');
      setError(failed && failed.status === 'rejected' ? errorMessage(failed.reason) : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [canReadAudit]);

  const topSignals = useMemo(
    () => (signals?.signals ?? []).slice().sort((a, b) => b.count - a.count).slice(0, 4),
    [signals]
  );

  return (
    <>
      {error && <div className="talos-platform__alert">{error}</div>}

      <div className="talos-platform__grid talos-platform__grid--three">
        <Card title="API liveness">
          <p className="talos-platform__stat">{health?.status ?? 'unknown'}</p>
          <p className="talos-platform__fineprint">
            {health ? `Reported ${formatTimestamp(health.timestamp ?? '')}` : 'No response recorded'}
          </p>
        </Card>
        <Card title="Readiness">
          <p className="talos-platform__stat">{ready?.status ?? 'unavailable'}</p>
          <p className="talos-platform__fineprint">
            {ready
              ? `Database reachable at ${formatTimestamp(ready.timestamp ?? '')}`
              : 'Readiness probe did not answer'}
          </p>
        </Card>
        <Card title="System audit volume" meta={stats ? `retention ${stats.retentionDays}d` : undefined}>
          <p className="talos-platform__stat">{stats ? stats.total.toLocaleString() : '—'}</p>
          <p className="talos-platform__fineprint">
            {!canReadAudit
              ? 'Requires system_audit.read'
              : stats?.newest
                ? `Newest ${formatTimestamp(stats.newest)}`
                : 'No events recorded'}
          </p>
        </Card>
      </div>

      <div className="talos-platform__grid talos-platform__grid--two">
        <Card title="Security signals" meta={signals ? `last ${signals.windowHours}h` : undefined}>
          {!canReadAudit ? (
            <p className="talos-platform__fineprint">Requires system_audit.read.</p>
          ) : !signals ? (
            <p className="talos-platform__fineprint">Signal counts unavailable.</p>
          ) : (
            <ul className="talos-platform__signal-list">
              {topSignals.map((signal) => (
                <li key={signal.kind}>
                  <span className={`talos-platform__dot talos-platform__dot--${signal.severity}`} aria-hidden="true" />
                  <span className="talos-platform__signal-label">{signal.label}</span>
                  <span className="talos-platform__signal-count">{signal.count}</span>
                </li>
              ))}
            </ul>
          )}
          {canReadAudit && (
            <button type="button" className="talos-platform__link-btn" onClick={() => onNavigate('monitoring')}>
              Open monitoring
            </button>
          )}
        </Card>

        <Card title="Critical events" meta="most recent 5">
          {!canReadAudit ? (
            <p className="talos-platform__fineprint">Requires system_audit.read.</p>
          ) : critical === null ? (
            <p className="talos-platform__fineprint">No critical events returned.</p>
          ) : critical.length === 0 ? (
            <p className="talos-platform__fineprint">No critical events recorded.</p>
          ) : (
            <ul className="talos-platform__event-list">
              {critical.map((event) => (
                <li key={event.id}>
                  <span className="talos-platform__event-action">{event.action}</span>
                  <span className="talos-platform__fineprint">{formatTimestamp(event.occurredAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="talos-platform__link-btn" onClick={() => onNavigate('feed')}>
            Open security feed
          </button>
        </Card>
      </div>

      <Card title="Your platform permissions" meta="explicit grants only">
        <div className="talos-platform__chips">
          {permissions.map((permission) => (
            <span key={permission} className="talos-platform__chip">
              {permission}
            </span>
          ))}
        </div>
      </Card>
    </>
  );
}

function FeedView({ permissions }: { permissions: string[] }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const canExport = permissions.includes('system_audit.export');

  const buildQuery = useCallback(
    (cursorValue: string | null) => {
      const params = new URLSearchParams({ limit: '25' });
      if (cursorValue) params.set('cursor', cursorValue);
      if (category) params.set('category', category);
      if (severity) params.set('severity', severity);
      if (status) params.set('status', status);
      if (source) params.set('source', source);
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(to).toISOString());
      return params.toString();
    },
    [category, severity, status, source, from, to]
  );

  const load = useCallback(
    async (cursorValue: string | null, append: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiClient<{ events: AuditEvent[]; nextCursor: string | null; hasMore: boolean }>(
          `/api/platform/system-audit?${buildQuery(cursorValue)}`
        );
        setEvents((prev) => (append ? [...prev, ...res.events] : res.events));
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setCursor(cursorValue);
      } catch (err) {
        setError(errorMessage(err));
        if (!append) setEvents([]);
      } finally {
        setLoading(false);
      }
    },
    [buildQuery]
  );

  useEffect(() => {
    void load(null, false);
  }, [load]);

  const download = async (format: 'json' | 'csv') => {
    setError(null);
    try {
      const params = new URLSearchParams({ format, limit: '25' });
      if (category) params.set('category', category);
      if (severity) params.set('severity', severity);
      if (status) params.set('status', status);
      if (source) params.set('source', source);
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(to).toISOString());
      const response = await fetch(`/api/platform/system-audit/export?${params.toString()}`, {
        credentials: 'include',
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error?.message || `Export failed (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `system-audit.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="talos-platform__filters">
        <label>
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Severity</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">All</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Source</span>
          <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. api" />
        </label>
        <label>
          <span>From</span>
          <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>To</span>
          <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <div className="talos-platform__filter-actions">
          <button type="button" className="talos-platform__primary-btn" onClick={() => void load(null, false)}>
            Apply
          </button>
          {canExport && (
            <>
              <button type="button" className="talos-platform__ghost-btn" onClick={() => void download('json')}>
                Export JSON
              </button>
              <button type="button" className="talos-platform__ghost-btn" onClick={() => void download('csv')}>
                Export CSV
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="talos-platform__alert">{error}</div>}

      <div className="talos-platform__table-wrap">
        <table className="talos-platform__table">
          <thead>
            <tr>
              <th scope="col">Timestamp</th>
              <th scope="col">Category</th>
              <th scope="col">Severity</th>
              <th scope="col">Source</th>
              <th scope="col">Organization</th>
              <th scope="col">Status</th>
              <th scope="col">Event</th>
              <th scope="col">Correlation</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <React.Fragment key={event.id}>
                <tr
                  className={expanded === event.id ? 'is-expanded' : undefined}
                  onClick={() => setExpanded(expanded === event.id ? null : event.id)}
                >
                  <td className="talos-platform__mono">{formatTimestamp(event.occurredAt)}</td>
                  <td>{event.category}</td>
                  <td>
                    <span className={`talos-platform__severity talos-platform__severity--${event.severity}`}>
                      {event.severity}
                    </span>
                  </td>
                  <td>{event.source}</td>
                  <td className="talos-platform__mono">{event.requestedOrganizationId ?? '—'}</td>
                  <td>{event.status}</td>
                  <td>
                    <span className="talos-platform__event-action">{event.action}</span>
                    <span className="talos-platform__fineprint">{event.description}</span>
                  </td>
                  <td className="talos-platform__mono">{event.correlationId ?? '—'}</td>
                </tr>
                {expanded === event.id && (
                  <tr className="talos-platform__details-row">
                    <td colSpan={8}>
                      <pre className="talos-platform__details">{JSON.stringify(event.details, null, 2)}</pre>
                      <p className="talos-platform__fineprint">
                        Entity {event.entityType} · {event.entityId}. Details are redacted server-side; secrets
                        and raw payloads are never returned.
                      </p>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
            {!loading && events.length === 0 && (
              <tr>
                <td colSpan={8} className="talos-platform__empty">
                  No events match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="talos-platform__pager">
        <span className="talos-platform__fineprint">
          {loading ? 'Loading…' : `${events.length} event${events.length === 1 ? '' : 's'} shown`}
          {cursor ? ' · page 2+' : ''}
        </span>
        <div>
          <button
            type="button"
            className="talos-platform__ghost-btn"
            disabled={!cursor || loading}
            onClick={() => void load(null, false)}
          >
            First page
          </button>
          <button
            type="button"
            className="talos-platform__ghost-btn"
            disabled={!hasMore || !nextCursor || loading}
            onClick={() => void load(nextCursor, true)}
          >
            Load more
          </button>
        </div>
      </div>
    </>
  );
}

function MonitoringView({ onOpenFeed }: { onOpenFeed: () => void }) {
  const [data, setData] = useState<SignalsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [windowHours, setWindowHours] = useState(24);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const res = await apiClient<SignalsResponse & { success: boolean }>(
          `/api/platform/system-audit/signals?windowHours=${windowHours}`
        );
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) {
          setData(null);
          setError(errorMessage(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [windowHours]);

  const peak = useMemo(() => {
    const counts = data?.hourly.map((h) => h.count) ?? [];
    return counts.length ? Math.max(...counts) : 0;
  }, [data]);

  const spike = useMemo(() => {
    if (!data || data.hourly.length < 3) return null;
    const buckets = data.hourly.map((h) => h.count);
    const latest = buckets[buckets.length - 1];
    const prior = buckets.slice(0, -1);
    const sorted = [...prior].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median === 0) return latest > 0 ? { latest, median, ratio: null } : { latest, median, ratio: 0 };
    return { latest, median, ratio: latest / median };
  }, [data]);

  return (
    <>
      {error && <div className="talos-platform__alert">{error}</div>}

      <div className="talos-platform__grid talos-platform__grid--two">
        <Card title="Security signals" meta={data ? `last ${data.windowHours}h` : undefined}>
          <label className="talos-platform__inline-field">
            <span>Window</span>
            <select value={windowHours} onChange={(e) => setWindowHours(Number(e.target.value))}>
              <option value={1}>1 hour</option>
              <option value={24}>24 hours</option>
              <option value={72}>72 hours</option>
              <option value={168}>7 days</option>
            </select>
          </label>
          {!data ? (
            <p className="talos-platform__fineprint">No signal data available.</p>
          ) : (
            <ul className="talos-platform__signal-list talos-platform__signal-list--tall">
              {data.signals.map((signal) => (
                <li key={signal.kind}>
                  <span className={`talos-platform__dot talos-platform__dot--${signal.severity}`} aria-hidden="true" />
                  <span className="talos-platform__signal-label">{signal.label}</span>
                  <span className="talos-platform__signal-count">{signal.count}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="talos-platform__fineprint">
            Counts are SQL aggregates over recorded events. A zero means no matching event was recorded in the
            window — it does not prove the absence of attempts that were never logged.
          </p>
          <button type="button" className="talos-platform__link-btn" onClick={onOpenFeed}>
            Investigate in the security feed
          </button>
        </Card>

        <Card title="Event volume by hour" meta={data ? `${data.hourly.length} bucket(s)` : undefined}>
          {!data || data.hourly.length === 0 ? (
            <p className="talos-platform__fineprint">No events recorded in this window.</p>
          ) : (
            <div className="talos-platform__spark" role="img" aria-label={`Hourly event counts, peak ${peak}`}>
              {data.hourly.map((bucket) => (
                <span
                  key={bucket.hour}
                  className="talos-platform__spark-bar"
                  style={{ height: `${peak ? Math.max(4, Math.round((bucket.count / peak) * 100)) : 4}%` }}
                  title={`${formatTimestamp(bucket.hour)} · ${bucket.count}`}
                />
              ))}
            </div>
          )}
          {spike && (
            <p className="talos-platform__fineprint">
              Latest bucket {spike.latest} event(s) against a median of {spike.median}
              {spike.ratio !== null ? ` (${spike.ratio.toFixed(2)}×)` : ''}. This is a comparison of recorded
              volume, not an anomaly verdict.
            </p>
          )}
        </Card>
      </div>
    </>
  );
}

function ControlsView({ permissions }: { permissions: string[] }) {
  const [log, setLog] = useState<AdminAuditRow[] | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [purgeDays, setPurgeDays] = useState('180');
  const [purgeConfirm, setPurgeConfirm] = useState('');
  const [purgeResult, setPurgeResult] = useState<string | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [revokeUser, setRevokeUser] = useState('');
  const [revokeResult, setRevokeResult] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const canPurge = permissions.includes('system_audit.retention.manage');
  const canRevoke = permissions.includes('platform.sessions.revoke');
  const canReadLog = permissions.includes('platform.security.read');

  const loadLog = useCallback(async () => {
    setLogError(null);
    try {
      const res = await apiClient<{ entries: AdminAuditRow[] }>('/api/platform/admin-audit?limit=50');
      setLog(res.entries);
    } catch (err) {
      setLog(null);
      setLogError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (canReadLog) void loadLog();
  }, [canReadLog, loadLog]);

  const runPurge = async () => {
    setPurgeError(null);
    setPurgeResult(null);
    try {
      const res = await apiClient<{ deleted: number; remainingOlderThanWindow: number }>(
        '/api/platform/system-audit/retention/purge',
        {
          method: 'POST',
          body: JSON.stringify({ olderThanDays: Number(purgeDays), confirm: purgeConfirm }),
        }
      );
      setPurgeResult(
        `Deleted ${res.deleted} event(s); ${res.remainingOlderThanWindow} still older than the window.`
      );
      setPurgeConfirm('');
    } catch (err) {
      setPurgeError(errorMessage(err));
    }
  };

  const runRevoke = async () => {
    setRevokeError(null);
    setRevokeResult(null);
    try {
      const res = await apiClient<{ revoked: number }>(
        `/api/platform/users/${encodeURIComponent(revokeUser.trim())}/sessions/revoke`,
        { method: 'POST' }
      );
      setRevokeResult(`Revoked ${res.revoked} session(s).`);
      setRevokeUser('');
    } catch (err) {
      setRevokeError(errorMessage(err));
    }
  };

  return (
    <>
      <Card title="Administrative audit trail" meta="most recent 50 decisions">
        {!canReadLog ? (
          <p className="talos-platform__fineprint">
            Reading the administrative audit trail requires the <code>platform.security.read</code>{' '}
            permission.
          </p>
        ) : logError ? (
          <div className="talos-platform__alert">{logError}</div>
        ) : log === null ? (
          <p className="talos-platform__fineprint">Loading…</p>
        ) : log.length === 0 ? (
          <p className="talos-platform__fineprint">No administrative actions recorded.</p>
        ) : (
          <div className="talos-platform__table-wrap">
            <table className="talos-platform__table">
              <thead>
                <tr>
                  <th scope="col">Timestamp</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Permission</th>
                  <th scope="col">Action</th>
                  <th scope="col">Target</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">IP</th>
                </tr>
              </thead>
              <tbody>
                {log.map((row) => (
                  <tr key={row.id}>
                    <td className="talos-platform__mono">{formatTimestamp(row.created_at)}</td>
                    <td className="talos-platform__mono">{row.actor_user_id ?? 'system'}</td>
                    <td className="talos-platform__mono">{row.actor_permission ?? '—'}</td>
                    <td>{row.action}</td>
                    <td className="talos-platform__mono">{row.target ?? '—'}</td>
                    <td>
                      <span
                        className={`talos-platform__severity ${
                          row.outcome === 'denied'
                            ? 'talos-platform__severity--critical'
                            : 'talos-platform__severity--info'
                        }`}
                      >
                        {row.outcome}
                      </span>
                    </td>
                    <td className="talos-platform__mono">{row.ip_address ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="talos-platform__grid talos-platform__grid--two">
        <Card title="Audit retention">
          {!canPurge ? (
            <p className="talos-platform__fineprint">
              Retention management requires the <code>system_audit.retention.manage</code> permission.
            </p>
          ) : (
            <form
              className="talos-platform__form"
              onSubmit={(e) => {
                e.preventDefault();
                void runPurge();
              }}
            >
              <p className="talos-platform__fineprint">
                Deletes at most 5,000 events in one call, oldest first, and refuses a window below the
                configured floor. There is no route that deletes a chosen row.
              </p>
              {purgeError && <div className="talos-platform__alert">{purgeError}</div>}
              {purgeResult && <div className="talos-platform__notice">{purgeResult}</div>}
              <label>
                <span>Delete events older than (days)</span>
                <input
                  type="number"
                  min={1}
                  value={purgeDays}
                  onChange={(e) => setPurgeDays(e.target.value)}
                />
              </label>
              <label>
                <span>Type PURGE to confirm</span>
                <input value={purgeConfirm} onChange={(e) => setPurgeConfirm(e.target.value)} />
              </label>
              <button
                type="submit"
                className="talos-platform__danger-btn"
                disabled={purgeConfirm !== 'PURGE'}
              >
                Run bounded purge
              </button>
            </form>
          )}
        </Card>

        <Card title="Revoke user sessions">
          {!canRevoke ? (
            <p className="talos-platform__fineprint">
              Session revocation requires the <code>platform.sessions.revoke</code> permission.
            </p>
          ) : (
            <form
              className="talos-platform__form"
              onSubmit={(e) => {
                e.preventDefault();
                void runRevoke();
              }}
            >
              <p className="talos-platform__fineprint">
                Ends every active session for the given user ID. This cannot grant anything and is recorded in
                the administrative audit trail.
              </p>
              {revokeError && <div className="talos-platform__alert">{revokeError}</div>}
              {revokeResult && <div className="talos-platform__notice">{revokeResult}</div>}
              <label>
                <span>User ID</span>
                <input
                  value={revokeUser}
                  onChange={(e) => setRevokeUser(e.target.value)}
                  placeholder="user identifier"
                />
              </label>
              <button type="submit" className="talos-platform__primary-btn" disabled={!revokeUser.trim()}>
                Revoke sessions
              </button>
            </form>
          )}
        </Card>
      </div>

      <Card title="Granting platform authority" meta="operator CLI only">
        <p className="talos-platform__fineprint">
          This console cannot create, broaden or restore platform authority. Grants and revocations are applied
          by the operator command-line tool against the database, which keeps administrative identity out of
          every HTTP surface.
        </p>
      </Card>
    </>
  );
}
