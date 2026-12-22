import React, { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import './PlatformAdminDashboard.css';

/**
 * Stage 8 — Super Admin Platform Dashboard.
 *
 * Read-only observability over the whole platform: tenant health, the master
 * live-execution kill-switch, AI API token burn and the global cross-tenant
 * audit feed. Every panel renders real rows from /api/platform/* — empty
 * states are explicit, never mocked.
 *
 * Rendering is not the gate: the API enforces `requireSuperAdmin` (an active
 * platform_admins grant with platform.security.read). A caller without the
 * grant sees the restricted state, not the data.
 */

interface TenantHealthRow {
  organization_id: string;
  name: string | null;
  slug: string | null;
  tier: string | null;
  status: string | null;
  created_at: string | null;
  store_domain: string | null;
  integration_status: string | null;
  last_sync_at: string | null;
  last_webhook_at: string | null;
  member_count: number;
  audit_event_count: number;
  last_audit_at: string | null;
}

interface KillSwitch {
  liveExecutionEnabled: boolean;
  restartRequiredToChange: boolean;
}

interface UsageRow {
  organization_id: string;
  organization_name: string | null;
  provider: string | null;
  feature: string | null;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost_minor_units: number;
  currency: string | null;
}

interface AuditEventRow {
  id: string;
  organization_id: string | null;
  organization_name: string | null;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return Number(n).toLocaleString('en-US');
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Unknown error';
}

export const PlatformAdminDashboard: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  const [tenants, setTenants] = useState<TenantHealthRow[]>([]);
  const [killSwitch, setKillSwitch] = useState<KillSwitch | null>(null);
  const [usage, setUsage] = useState<UsageRow[]>([]);
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setDenied(false);
    try {
      const [health, audits, usageRes] = await Promise.all([
        apiClient<{ tenants: TenantHealthRow[]; killSwitch: KillSwitch }>('/api/platform/health'),
        apiClient<{ events: AuditEventRow[] }>('/api/platform/audits?limit=50'),
        apiClient<{ usage: UsageRow[] }>('/api/platform/usage'),
      ]);
      setTenants(health.tenants ?? []);
      setKillSwitch(health.killSwitch ?? null);
      setEvents(audits.events ?? []);
      setUsage(usageRes.usage ?? []);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'PLATFORM_ACCESS_DENIED' || err.code === 'PLATFORM_REAUTH_REQUIRED')) {
        setDenied(true);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totalCost = usage.reduce((s, r) => s + (Number(r.cost_minor_units) || 0), 0);
  const totalCalls = usage.reduce((s, r) => s + (Number(r.calls) || 0), 0);

  if (loading) {
    return (
      <div className="tpad">
        <div className="tpad-boot"><p>Loading platform observability…</p></div>
      </div>
    );
  }

  if (denied) {
    return (
      <div className="tpad">
        <div className="tpad-restricted">
          <p className="tpad-eye">Restricted</p>
          <h1>Platform observability</h1>
          <p>This surface requires an active super-admin grant. Sign in with a platform-authorized account, or return to the site.</p>
          <button type="button" className="tpad-btn" onClick={onExit}>Return</button>
        </div>
      </div>
    );
  }

  return (
    <div className="tpad">
      <header className="tpad-header">
        <div>
          <p className="tpad-eye">Super Admin · Platform Observability</p>
          <h1>Platform Dashboard</h1>
          <p className="tpad-sub">Tenant health, global audit feed, API token burn and the master execution kill-switch — live from the database.</p>
        </div>
        <div className="tpad-header-actions">
          <button type="button" className="tpad-btn tpad-btn-ghost" onClick={() => void load()}>Refresh</button>
          <button type="button" className="tpad-btn" onClick={onExit}>Exit console</button>
        </div>
      </header>

      {error && <p className="tpad-error">{error}</p>}

      <section className="tpad-grid">
        <article className="tpad-card">
          <h2>Master kill-switch</h2>
          {killSwitch ? (
            <>
              <p className={`tpad-switch ${killSwitch.liveExecutionEnabled ? 'is-on' : 'is-off'}`}>
                LIVE_EXECUTION_ENABLED: {killSwitch.liveExecutionEnabled ? 'ON' : 'OFF'}
              </p>
              <p className="tpad-note">
                {killSwitch.liveExecutionEnabled
                  ? 'Shopify mutations may execute. This is the global state — flipping it requires an environment change and process restart (no DB toggle in this scope).'
                  : 'Shopify execution is governed: no live mutations will be sent. This is the global state — flipping it requires an environment change and process restart (no DB toggle in this scope).'}
              </p>
            </>
          ) : (
            <p className="tpad-empty">Kill-switch state unavailable.</p>
          )}
        </article>

        <article className="tpad-card">
          <h2>API token burn</h2>
          <p className="tpad-metric">{fmtNum(totalCost)} <span>minor units recorded</span></p>
          <p className="tpad-note">{fmtNum(totalCalls)} provider calls across all organizations.</p>
        </article>

        <article className="tpad-card">
          <h2>Tenants</h2>
          <p className="tpad-metric">{fmtNum(tenants.length)} <span>organizations</span></p>
          <p className="tpad-note">{fmtNum(tenants.reduce((s, t) => s + (Number(t.audit_event_count) || 0), 0))} audit events recorded platform-wide.</p>
        </article>
      </section>

      <section className="tpad-panel">
        <h2>Tenant health</h2>
        {tenants.length === 0 ? (
          <p className="tpad-empty">No organizations registered yet.</p>
        ) : (
          <table className="tpad-table">
            <thead>
              <tr><th>Organization</th><th>Tier</th><th>Shopify domain</th><th>Integration</th><th>Last sync</th><th>Last webhook</th><th>Members</th><th>Audit events</th><th>Last audit</th></tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.organization_id}>
                  <td>{t.name ?? t.organization_id}<span className="tpad-sub-cell">{t.slug ?? ''}</span></td>
                  <td>{t.tier ?? '—'}</td>
                  <td className="tpad-mono">{t.store_domain ?? 'not connected'}</td>
                  <td>{t.integration_status ?? '—'}</td>
                  <td>{fmtDate(t.last_sync_at)}</td>
                  <td>{fmtDate(t.last_webhook_at)}</td>
                  <td>{fmtNum(t.member_count)}</td>
                  <td>{fmtNum(t.audit_event_count)}</td>
                  <td>{fmtDate(t.last_audit_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="tpad-panel">
        <h2>API usage by organization</h2>
        {usage.length === 0 ? (
          <p className="tpad-empty">No AI provider calls recorded yet (cost_telemetry is empty).</p>
        ) : (
          <table className="tpad-table">
            <thead>
              <tr><th>Organization</th><th>Provider</th><th>Feature</th><th>Calls</th><th>Input tok</th><th>Output tok</th><th>Cached tok</th><th>Cost (minor)</th><th>Ccy</th></tr>
            </thead>
            <tbody>
              {usage.map((u, i) => (
                <tr key={`${u.organization_id}-${u.provider}-${u.feature}-${i}`}>
                  <td>{u.organization_name ?? u.organization_id}</td>
                  <td>{u.provider ?? '—'}</td>
                  <td>{u.feature ?? '—'}</td>
                  <td>{fmtNum(u.calls)}</td>
                  <td>{fmtNum(u.input_tokens)}</td>
                  <td>{fmtNum(u.output_tokens)}</td>
                  <td>{fmtNum(u.cached_tokens)}</td>
                  <td>{fmtNum(u.cost_minor_units)}</td>
                  <td>{u.currency ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="tpad-panel">
        <h2>Global audit feed</h2>
        {events.length === 0 ? (
          <p className="tpad-empty">No audit events recorded yet.</p>
        ) : (
          <table className="tpad-table">
            <thead>
              <tr><th>Time</th><th>Organization</th><th>Action</th><th>Entity</th></tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="tpad-mono">{fmtDate(e.created_at)}</td>
                  <td>{e.organization_name ?? e.organization_id ?? '—'}</td>
                  <td className="tpad-mono">{e.action}</td>
                  <td className="tpad-mono">{e.entity_type ?? '—'}{e.entity_id ? ` · ${e.entity_id.slice(0, 18)}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};
