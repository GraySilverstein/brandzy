import React, { useEffect, useState } from 'react';
import { SAMPLE_ASSETS, SAMPLE_CAMPAIGNS, SAMPLE_PERFORMANCE } from '../data/sampleDemoData';
import { fetchDashboardSummary, fetchRevenueSeries, formatDashboardMoney, type DashboardSummary } from '../lib/dashboard';
import './ClasyInspiredDashboard.css';

/**
 * ClasyInspiredDashboard — isolated premium-dashboard study.
 *
 * - Visual / interaction reference only: Clasy's dark card system, metric-card
 *   hierarchy, and revenue-chart composition, re-skinned in Brandzy identity
 *   (monochrome glass, ivory text, white accents — no borrowed brand).
 * - Marketing metrics only: revenue, spend/ROAS, conversions/CTR, campaigns,
 *   CPA/AOV. No withdrawal / finance-admin lists.
 * - All figures are the labelled Aura Botanicals demonstration baseline
 *   (see SAMPLE_PERFORMANCE); never presented as live customer data.
 * - Self-contained: renders its own restrained FluxLines backdrop note via
 *   parent page; no imports from TalosProductExplorer, no workspace state.
 */

const REVENUE_SERIES = [820, 1140, 980, 1420, 1680, 1520, 1980, 2240, 2410, 2680, 3120, 3760];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildSmoothPath(values: number[], w: number, h: number, pad: number): { line: string; area: string } {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = Math.max(1, max - min);
  const stepX = (w - pad * 2) / (values.length - 1);
  const pts = values.map((v, i) => ({
    x: pad + i * stepX,
    y: h - pad - ((v - min) / span) * (h - pad * 2),
  }));
  let line = `M ${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    line += ` C ${cx},${p0.y} ${cx},${p1.y} ${p1.x},${p1.y}`;
  }
  const area = `${line} L ${pts[pts.length - 1].x},${h - pad} L ${pts[0].x},${h - pad} Z`;
  return { line, area };
}

function buildScaledLine(values: number[], min: number, span: number, w: number, h: number, pad: number): string {
  const stepX = (w - pad * 2) / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => ({
    x: pad + i * stepX,
    y: h - pad - ((v - min) / span) * (h - pad * 2),
  }));
  let line = `M ${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    line += ` C ${cx},${p0.y} ${cx},${p1.y} ${p1.x},${p1.y}`;
  }
  return line;
}

const METRICS = [
  {
    id: 'revenue',
    label: 'Marketing Revenue',
    value: '$3,760',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 17l6-6 4 4 8-8" />
        <path d="M15 7h6v6" />
      </svg>
    ),
    leftLabel: 'Ad Spend',
    leftValue: '$1,420',
    rightLabel: 'ROAS',
    rightValue: SAMPLE_PERFORMANCE.calculatedKPIs.roas,
  },
  {
    id: 'conversions',
    label: 'Conversions',
    value: '67',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 20c1.2-3.4 3.9-5 7-5s5.8 1.6 7 5" />
      </svg>
    ),
    leftLabel: 'Clicks',
    leftValue: '1,350',
    rightLabel: 'CTR',
    rightValue: SAMPLE_PERFORMANCE.calculatedKPIs.ctr,
  },
  {
    id: 'campaigns',
    label: 'Active Campaigns',
    value: String(SAMPLE_CAMPAIGNS.length),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    ),
    leftLabel: 'Scheduled',
    leftValue: '1',
    rightLabel: 'In Review',
    rightValue: '1',
  },
  {
    id: 'efficiency',
    label: 'Blended CPA',
    value: SAMPLE_PERFORMANCE.calculatedKPIs.cpa,
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7v5l3.2 2" />
      </svg>
    ),
    leftLabel: 'AOV',
    leftValue: '$76.00',
    // Margin is never estimated: without ingested product-cost data the
    // demonstration baseline must also read Unavailable, never a percentage.
    rightLabel: 'Margin',
    rightValue: 'Unavailable',
  },
];

export const ClasyInspiredDashboard: React.FC = () => {
  const [live, setLive] = useState<DashboardSummary | null>(null);
  const [liveSeries, setLiveSeries] = useState<Array<{ date: string; revenue: number }> | null>(null);
  const [status, setStatus] = useState<'loading' | 'live' | 'empty' | 'demo' | 'error'>('loading');
  const [range, setRange] = useState<'30d' | '90d' | '12m'>('12m');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [storeState, setStoreState] = useState<string | null>(null);
  const [prevSeries, setPrevSeries] = useState<Array<{ date: string; revenue: number }> | null>(null);
  const [prevAvailable, setPrevAvailable] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setStatus('loading');
      setErrorMsg(null);
      try {
        const now = new Date();
        let start: string | undefined;
        if (range === '30d') start = new Date(now.getTime() - 30 * 86400000).toISOString();
        if (range === '90d') start = new Date(now.getTime() - 90 * 86400000).toISOString();
        const granularity = range === '12m' ? 'month' : range === '90d' ? 'week' : 'day';
        const summary = await fetchDashboardSummary(start ? { startDate: start, endDate: now.toISOString() } : undefined);
        const series = await fetchRevenueSeries(start ? { startDate: start, endDate: now.toISOString(), granularity } : { granularity }).catch(() => null);
        if (cancelled) return;
        setLive(summary);
        setStoreState(summary.store?.state || null);
        if (series && series.hasData) setLiveSeries(series.points);
        else setLiveSeries(null);
        if (series && series.prevAvailable && series.prevPoints && series.prevPoints.length >= 2) { setPrevSeries(series.prevPoints); setPrevAvailable(true); }
        else { setPrevSeries(null); setPrevAvailable(false); }
        setHoverIdx(null);
        setStatus(summary.dataStates?.hasAnalytics ? 'live' : 'empty');
      } catch (e: any) {
        if (cancelled) return;
        const code = e?.statusCode;
        // 401 (signed out) falls back to labelled demo. 403 means signed in but
        // lacking access: surface an honest permission error, never demo data.
        if (code === 401 || (code == null && /not authenticated|no token|auth/i.test(String(e?.message || '')))) setStatus('demo');
        else if (code === 403) { setStatus('error'); setErrorMsg('You do not have access to this organization’s dashboard. Ask an owner for access, or sign in with the right account.'); }
        else { setStatus('error'); setErrorMsg(e?.message || 'Dashboard request failed.'); }
      }
    }
    load();
    return () => { cancelled = true; };
  }, [range, reloadKey]);

  const isLive = (status === 'live' || status === 'empty') && live;
  const demoMetrics = METRICS;
  const liveMetrics = isLive ? [
    { id: 'revenue', label: 'Marketing Revenue', value: live!.marketing.revenue > 0 || live!.dataStates.hasAnalytics ? formatDashboardMoney(live!.marketing.revenue, live!.currency) : 'No data', icon: demoMetrics[0].icon, leftLabel: 'Ad Spend', leftValue: live!.dataStates.hasAnalytics ? formatDashboardMoney(live!.marketing.spend, live!.currency) : 'No data', rightLabel: 'ROAS', rightValue: live!.marketing.roasAvailable && live!.marketing.roas != null ? `${live!.marketing.roas.toFixed(2)}x` : 'Unavailable' },
    { id: 'conversions', label: 'Conversions', value: live!.dataStates.hasAnalytics ? String(live!.marketing.conversions) : 'No data', icon: demoMetrics[1].icon, leftLabel: 'Clicks', leftValue: live!.dataStates.hasAnalytics ? String(live!.marketing.clicks) : 'No data', rightLabel: 'CTR', rightValue: live!.marketing.ctr != null ? `${live!.marketing.ctr.toFixed(2)}%` : 'Unavailable' },
    { id: 'campaigns', label: 'Active Campaigns', value: String(live!.campaigns.total), icon: demoMetrics[2].icon, leftLabel: 'Scheduled', leftValue: String(live!.campaigns.scheduled), rightLabel: 'In Review', rightValue: String(live!.campaigns.inReview) },
    { id: 'efficiency', label: 'Blended CPA', value: live!.marketing.cpaAvailable && live!.marketing.cpa != null ? formatDashboardMoney(live!.marketing.cpa, live!.currency) : 'Unavailable', icon: demoMetrics[3].icon, leftLabel: 'AOV', leftValue: live!.marketing.aovAvailable && live!.marketing.aov != null ? formatDashboardMoney(live!.marketing.aov, live!.currency) : 'Unavailable', rightLabel: 'Margin', rightValue: 'Unavailable' },
  ] : demoMetrics;
  // Error/loading states must never present demo figures as dashboard data.
  // Only the labelled 401 demo fallback ('demo') renders demonstration data.
  const placeholderMetrics = demoMetrics.map((m) => ({
    ...m,
    value: 'Unavailable',
    leftValue: 'Unavailable',
    rightValue: 'Unavailable',
  }));
  const metricsToRender = isLive ? liveMetrics : status === 'demo' ? demoMetrics : placeholderMetrics;
  // Deterministic anomaly findings (Stage 4.3): read from the dashboard
  // summary's intelligence block. Only live tenant data renders — the demo
  // baseline never shows fabricated anomalies.
  const anomalies = isLive ? (live!.intelligence?.anomalies ?? []) : [];
  const pending = isLive
    ? live!.approvals.pending.slice(0, 3).map((a) => ({ id: a.assetId, title: a.title, campaignName: a.campaignName, version: a.version, channel: a.channel, isApproved: false }))
    : status === 'demo'
      ? SAMPLE_ASSETS.filter((a) => !a.isApproved).concat(SAMPLE_ASSETS.filter((a) => a.isApproved).slice(0, 1)).slice(0, 3)
      : [];
  const fmtShort = React.useCallback((v: number): string => {
    if ((status === 'live' || status === 'empty') && live?.currency) {
      try { return new Intl.NumberFormat(live.currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: live.currency, notation: 'compact', maximumFractionDigits: 1 }).format(v); } catch { /* fall through to plain */ }
    }
    if (v >= 1000) { const k = v / 1000; return '$' + k.toFixed(Number.isInteger(k) ? 0 : 1) + 'k'; }
    return '$' + String(Math.round(v));
  }, [status, live]);
  const chart = React.useMemo(() => {
    if (liveSeries && liveSeries.length >= 2) {
      const cur = liveSeries.map((pp) => pp.revenue);
      const prv = prevAvailable && prevSeries && prevSeries.length >= 2 ? prevSeries.map((pp) => pp.revenue) : null;
      const all = prv ? cur.concat(prv) : cur;
      const max = Math.max(...all);
      const min = Math.min(...all);
      const span = Math.max(1, max - min);
      const labels = liveSeries.map((pp) => (pp.date.length > 7 ? pp.date.slice(5) : pp.date));
      const step = Math.max(1, Math.ceil(labels.length / 6));
      const xFor = (i: number, n: number) => 14 + (i * (640 - 28)) / Math.max(1, n - 1);
      const yFor = (v: number) => 220 - 14 - ((v - min) / span) * (220 - 28);
      return {
        ...buildSmoothPath(cur, 640, 220, 14),
        labels: labels.filter((_, i) => i % step === 0),
        prevLine: prv ? buildScaledLine(prv, min, span, 640, 220, 14) : null,
        yTicks: [max, max - span * 0.34, max - span * 0.67, min].map((t) => Math.max(0, Math.round(t))),
        pts: liveSeries as Array<{ date: string; revenue: number }>,
        prevPts: prevAvailable && prevSeries ? prevSeries : null,
        xFor, yFor,
      };
    }
    const fb = (_i: number, _n: number) => 0;
    const fbY = (_v: number) => 0;
    return { ...buildSmoothPath(REVENUE_SERIES, 640, 220, 14), labels: MONTHS, prevLine: null as string | null, yTicks: [4000, 3000, 2000, 1000], pts: null as null | Array<{ date: string; revenue: number }>, prevPts: null as null | Array<{ date: string; revenue: number }>, xFor: fb, yFor: fbY };
  }, [liveSeries, prevSeries, prevAvailable]);
  const { line, area } = chart;
  return (
    <div className="clasy-iso" role="region" aria-label="Brandzy premium dashboard study (demonstration data)">
      {/* Subtle liquid-metal atmosphere — static image at low opacity over obsidian.
          The living FluxLines canvas is rendered by the parent preview page. */}
      <div className="clasy-iso__metal" aria-hidden="true" />
      <div className="clasy-iso__scrim" aria-hidden="true" />

      <div className="clasy-iso__shell">
        {/* Top navigation — Brandzy identity, Clasy-inspired composition */}
        <header className="clasy-iso__topbar">
          <div className="clasy-iso__brand">
            <span className="clasy-iso__logo" aria-hidden="true">✦</span>
            <span className="clasy-iso__brand-name">Brandzy</span>
            <span className="clasy-iso__brand-sub">Marketing Overview</span>
          </div>

          <nav className="clasy-iso__nav" aria-label="Dashboard study navigation">
            <span className="clasy-iso__home-pill">Home</span>
            <span className="clasy-iso__nav-item">Campaigns ▾</span>
            <span className="clasy-iso__nav-item">Calendar ▾</span>
            <span className="clasy-iso__nav-item">Intelligence ▾</span>
            <span className="clasy-iso__nav-item">Reports ▾</span>
          </nav>

          <div className="clasy-iso__top-icons" aria-hidden="true">
            <span className="clasy-iso__icon-dot" title="Search">⌕</span>
            <span className="clasy-iso__icon-dot" title="Settings">⚙</span>
            <span className="clasy-iso__icon-dot" title="Help">?</span>
            <span className="clasy-iso__avatar">A</span>
          </div>
        </header>

        <div className="clasy-iso__demo-strip">
          <span className="clasy-iso__demo-pill">{status === 'live' ? 'Live tenant data' : status === 'empty' ? 'No analytics yet' : status === 'loading' ? 'Loading' : status === 'error' ? 'Dashboard unavailable' : 'Demonstration data'}</span>
          <span className="clasy-iso__demo-text">
            {status === 'live' && live ? `Reporting in ${live.currency || 'unknown currency'} · ${live.dataStates.observationCount} observations${live.dataStates.isSparse ? ' · sparse sample' : ''} · Store: ${storeState || 'unknown'}` : status === 'empty' ? `No attributed revenue observations for this tenant${storeState ? ` · Store: ${storeState}` : ''}. Campaign counts are real; chart intentionally empty.` : status === 'error' ? (errorMsg || 'Request failed.') : `Illustrative Aura Botanicals baseline · ${SAMPLE_PERFORMANCE.period} · Sign in to view live tenant data.`}
          </span>
          {(isLive && (storeState === 'not_connected' || storeState === 'setup_required')) ? (
            <a className="clasy-iso__connect" href="/workspace">Connect store →</a>
          ) : null}
          {status === 'error' ? (
            <button type="button" className="clasy-iso__retry" onClick={() => setReloadKey((k) => k + 1)}>Retry</button>
          ) : null}
          <span className="clasy-iso__range" role="group" aria-label="Date range">
            {(['30d', '90d', '12m'] as const).map((r) => (
              <button key={r} type="button" className={range === r ? 'is-active' : ''} onClick={() => setRange(r)}>{r}</button>
            ))}
          </span>
        </div>

        {/* Metric cards */}
        <div className="clasy-iso__metrics">
          {metricsToRender.map((m) => (
            <article key={m.id} className="clasy-iso__card clasy-iso__metric">
              <div className="clasy-iso__metric-top">
                <span className="clasy-iso__metric-icon">{m.icon}</span>
                <span className="clasy-iso__metric-goto" aria-hidden="true">↗</span>
              </div>
              <p className="clasy-iso__metric-label">{m.label}</p>
              <p className="clasy-iso__metric-value">{m.value}</p>
              <div className="clasy-iso__metric-split">
                <div>
                  <p className="clasy-iso__split-label">{m.leftLabel}</p>
                  <p className="clasy-iso__split-value">{m.leftValue}</p>
                </div>
                <div className="clasy-iso__split-divider" aria-hidden="true" />
                <div>
                  <p className="clasy-iso__split-label">{m.rightLabel}</p>
                  <p className="clasy-iso__split-value">{m.rightValue}</p>
                </div>
              </div>
            </article>
          ))}
        </div>

        {/* Business anomalies: deterministic price/stock/sales signals from the latest store sync */}
        {isLive ? (
          <section className="clasy-iso__card clasy-iso__anomaly-card" aria-label="Business anomalies">
            <div className="clasy-iso__card-head">
              <div>
                <h2 className="clasy-iso__card-title">Business Anomalies</h2>
                <p className="clasy-iso__card-sub">Deterministic price, stock &amp; sales signals · checked after each store sync</p>
              </div>
              <span className="clasy-iso__chip">{anomalies.length === 0 ? 'clear' : `${anomalies.length} flag${anomalies.length === 1 ? '' : 's'}`}</span>
            </div>
            {anomalies.length === 0 ? (
              <p className="clasy-iso__anomaly-empty" role="status">No anomalies detected in the latest scan — new price, stock, and sales signals are checked automatically after each store sync.</p>
            ) : (
              <ul className="clasy-iso__anomaly-list">
                {anomalies.map((a) => (
                  <li key={a.id} className="clasy-iso__anomaly-item">
                    <span className={`clasy-iso__anomaly-pill clasy-iso__anomaly-pill--${a.category}`} aria-hidden="true">{a.category === 'margin_defense' ? 'Margin' : 'Stock'}</span>
                    <span className="clasy-iso__anomaly-main">
                      <span className="clasy-iso__anomaly-title">{a.title}</span>
                      {a.observations.length > 0 ? (
                        <span className="clasy-iso__anomaly-evidence">{a.observations[0]}</span>
                      ) : null}
                    </span>
                    <span className="clasy-iso__anomaly-score" title={`Priority ${a.priorityScore}`}>{a.priorityScore.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {/* Lower composition: revenue chart + approvals queue */}
        <div className="clasy-iso__lower">
          <section className="clasy-iso__card clasy-iso__chart-card" aria-label="Revenue performance chart">
            <div className="clasy-iso__card-head">
              <div>
                <h2 className="clasy-iso__card-title">Revenue Performance</h2>
                <p className="clasy-iso__card-sub">{status === 'live' && liveSeries ? `Attributed revenue · ${range} · live telemetry in ${live?.currency || ''}${prevAvailable ? ' · dashed: previous period' : ' · previous period unavailable'}` : status === 'empty' ? 'Attributed revenue · no observations — nothing fabricated' : status === 'error' ? 'Attributed revenue · unavailable — request failed, use Retry' : status === 'loading' ? 'Attributed revenue · loading' : 'Attributed revenue · demonstration figures'}</p>
              </div>
              <div className="clasy-iso__card-actions">
                <span className="clasy-iso__chip">{range === '12m' ? 'Year' : range} · {status === 'error' ? 'unavailable' : liveSeries ? `${liveSeries.length} pts${prevAvailable ? ' + prev' : ''}` : status === 'demo' || status === 'loading' ? 'demo shape' : 'no data'}</span>
                <span className="clasy-iso__icon-btn" aria-hidden="true">⤢</span>
              </div>
            </div>

            <div className="clasy-iso__chart-wrap">
              {status === 'error' ? (
                <div className="clasy-iso__chart-unavailable" role="status">Chart unavailable — use Retry to reload.</div>
              ) : (
              <>
              <div className="clasy-iso__y-axis" aria-hidden="true">
                {chart.yTicks.map((t, i) => (
                  <span key={i}>{fmtShort(t)}</span>
                ))}
              </div>
              <div className="clasy-iso__chart-hover">
              <svg className="clasy-iso__chart" viewBox="0 0 640 220" role="img" aria-label="Smooth revenue line rising through the year"
                tabIndex={chart.pts && chart.pts.length >= 2 ? 0 : undefined}
                onKeyDown={(e) => {
                  if (!chart.pts || chart.pts.length < 2) return;
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                  e.preventDefault();
                  setHoverIdx((prev) => {
                    const cur = prev == null ? 0 : prev;
                    const next = e.key === 'ArrowLeft' ? cur - 1 : cur + 1;
                    return Math.max(0, Math.min((chart.pts as Array<{ date: string; revenue: number }>).length - 1, next));
                  });
                }}
                onFocus={() => { if (chart.pts && chart.pts.length >= 2) setHoverIdx((prev) => (prev == null ? 0 : prev)); }}
                onBlur={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  if (!chart.pts || chart.pts.length < 2) return;
                  const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
                  const x = ((e.clientX - rect.left) / rect.width) * 640;
                  const frac = (x - 14) / (640 - 28);
                  setHoverIdx(Math.max(0, Math.min(chart.pts.length - 1, Math.round(frac * (chart.pts.length - 1)))));
                }}
                onMouseLeave={() => setHoverIdx(null)}>
                <defs>
                  <linearGradient id="clasy-revenue-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
                    <stop offset="55%" stopColor="#ffffff" stopOpacity="0.08" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="clasy-revenue-line" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="rgba(255,255,255,0.65)" />
                    <stop offset="60%" stopColor="#ffffff" />
                    <stop offset="100%" stopColor="#ffffff" />
                  </linearGradient>
                </defs>
                {[0.2, 0.42, 0.64, 0.86].map((t) => (
                  <line key={t} x1="14" x2="626" y1={220 * t} y2={220 * t} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                ))}
                <path d={area} fill="url(#clasy-revenue-fill)" />
                {chart.prevLine ? (
                  <path d={chart.prevLine} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" strokeDasharray="5 4" />
                ) : null}
                <path d={line} fill="none" stroke="url(#clasy-revenue-line)" strokeWidth="2.5" strokeLinecap="round" />
                {hoverIdx != null && chart.pts ? (
                  <g aria-hidden="true">
                    <circle cx={chart.xFor(hoverIdx, chart.pts.length)} cy={chart.yFor(chart.pts[hoverIdx].revenue)} r="4.5" fill="#fff" />
                    <circle cx={chart.xFor(hoverIdx, chart.pts.length)} cy={chart.yFor(chart.pts[hoverIdx].revenue)} r="9" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" />
                  </g>
                ) : (
                  <g aria-hidden="true">
                    <circle cx="610" cy="28" r="4.5" fill="#fff" />
                    <circle cx="610" cy="28" r="9" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" />
                  </g>
                )}
              </svg>
              {hoverIdx != null && chart.pts ? (
                <div className="clasy-iso__tooltip" role="status">
                  <span className="clasy-iso__tooltip-date">{chart.pts[hoverIdx].date}</span>
                  <span className="clasy-iso__tooltip-value">{live && live.currency ? formatDashboardMoney(chart.pts[hoverIdx].revenue, live.currency) : `${chart.pts[hoverIdx].revenue.toFixed(2)}`}</span>
                  {chart.prevPts ? (
                    <span className="clasy-iso__tooltip-prev">Prev: {live && live.currency ? formatDashboardMoney(chart.prevPts[Math.min(chart.prevPts.length - 1, Math.round((hoverIdx * (chart.prevPts.length - 1)) / Math.max(1, chart.pts.length - 1)))].revenue, live.currency) : `${chart.prevPts[Math.min(chart.prevPts.length - 1, Math.round((hoverIdx * (chart.prevPts.length - 1)) / Math.max(1, chart.pts.length - 1)))].revenue.toFixed(2)}`}</span>
                  ) : null}
                </div>
              ) : null}
              </div>
              </>
              )}
            </div>
            <div className="clasy-iso__x-axis" aria-hidden="true">
              {status === 'error' ? null : (chart.labels || MONTHS).slice(0, 12).map((m, i) => (
                <span key={`${m}-${i}`}>{m}</span>
              ))}
            </div>
            <div className="clasy-iso__dots" aria-hidden="true">
              <span className="clasy-iso__dot clasy-iso__dot--active" />
              <span className="clasy-iso__dot" />
              <span className="clasy-iso__dot" />
            </div>
          </section>

          <section className="clasy-iso__card clasy-iso__queue-card" aria-label="Pending approvals queue">
            <div className="clasy-iso__card-head">
              <div>
                <h2 className="clasy-iso__card-title">Pending Approvals</h2>
                <p className="clasy-iso__card-sub">Owner sign-off required · governed workflow</p>
              </div>
              <span className="clasy-iso__chip">Queue ▾</span>
            </div>

            <ul className="clasy-iso__queue-list">
              {pending.length === 0 ? (
                <li className="clasy-iso__queue-empty">{status === 'error' ? 'Approval queue unavailable — request failed, use Retry.' : status === 'loading' ? 'Loading approvals…' : 'No pending approvals. Drafts move here when they enter review — nothing is hidden.'}</li>
              ) : pending.map((a) => (
                <li key={a.id} className="clasy-iso__queue-item">
                  <span className="clasy-iso__queue-avatar" aria-hidden="true">
                    {a.channel === 'instagram' ? '◈' : a.channel === 'email' ? '✉' : '⬢'}
                  </span>
                  <span className="clasy-iso__queue-main">
                    <span className="clasy-iso__queue-title">{a.title}</span>
                    <span className="clasy-iso__queue-meta">
                      {a.campaignName} · v{a.version} · {a.channel}
                    </span>
                  </span>
                  <span className="clasy-iso__queue-right">
                    <span className="clasy-iso__queue-version">{a.isApproved ? 'Approved' : 'Review'}</span>
                    <span className="clasy-iso__queue-go" aria-hidden="true">→</span>
                  </span>
                </li>
              ))}
            </ul>

            <p className="clasy-iso__governance-note">
              No action executes without explicit owner approval. Edits invalidate prior sign-off.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};

export default ClasyInspiredDashboard;