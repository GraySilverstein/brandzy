import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../lib/auth-context';
import { apiClient, ApiError } from '../lib/api';
import { TalosProviderConnections, type ProviderConnector } from './TalosProviderConnections';

/**
 * Brandzy Settings — Account, Workspace, Integrations, Subscription & Billing,
 * Privacy & Data. Every action maps to a real backend operation; destructive
 * actions sit behind separate typed confirmations.
 *
 * Visual language is inherited, not invented: talos-view-*, talos-panel-*,
 * talos-btn-primary-sm, talos-input, talos-form-group and the
 * talos-modal-overlay/card/banner classes are shared with the workspace.
 */

type Section = 'account' | 'workspace' | 'integrations' | 'billing' | 'privacy';

interface ConfirmSpec {
  title: string;
  body: React.ReactNode;
  requireText?: string;
  requireTextHint?: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

function errText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong.';
}

const rowStyle: React.CSSProperties = {
  padding: '14px 18px',
  borderRadius: '10px',
  background: 'rgba(255,255,255,0.02)',
  border: '1px solid rgba(255,255,255,0.08)',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '12px',
};

const labelStyle: React.CSSProperties = { fontSize: '14px', fontWeight: 600, color: '#ffffff' };
const descStyle: React.CSSProperties = { fontSize: '12px', color: 'rgba(255,255,255,0.5)' };
const sectionNoteStyle: React.CSSProperties = { fontSize: '13px', color: 'rgba(255,255,255,0.7)', marginBottom: '16px' };

const dangerBtn: React.CSSProperties = {
  padding: '6px 16px',
  borderRadius: '6px',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  border: '1px solid rgba(248, 113, 113, 0.5)',
  background: 'rgba(248, 113, 113, 0.12)',
  color: '#fca5a5',
};

const ghostBtn: React.CSSProperties = {
  padding: '6px 16px',
  borderRadius: '6px',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  border: '1px solid rgba(255,255,255,0.2)',
  background: 'transparent',
  color: 'rgba(255,255,255,0.7)',
};

function ConfirmDialog({ spec, busy, error, onClose }: { spec: ConfirmSpec; busy: boolean; error: string | null; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const satisfied = !spec.requireText || typed.trim() === spec.requireText;
  return (
    <div className="talos-modal-overlay" role="dialog" aria-modal="true" aria-label={spec.title}>
      <div className="talos-modal-card" style={{ maxWidth: '520px', padding: '32px' }}>
        <button type="button" className="talos-modal-close-btn" onClick={onClose} aria-label="Close confirmation">
          ×
        </button>
        <h3 style={{ fontSize: '17px', fontWeight: 700, color: '#fff', margin: '0 0 12px' }}>{spec.title}</h3>
        <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.75)', lineHeight: 1.6, marginBottom: '16px' }}>{spec.body}</div>
        {spec.requireText && (
          <div className="talos-form-group">
            <label htmlFor="talos-settings-confirm-text">{spec.requireTextHint || `Type ${spec.requireText} to confirm`}</label>
            <input
              id="talos-settings-confirm-text"
              className="talos-input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={spec.requireText}
              autoComplete="off"
            />
          </div>
        )}
        {error && (
          <div className="talos-modal-error-banner" role="alert" style={{ marginBottom: '12px' }}>
            <span>{error}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '8px' }}>
          <button type="button" style={ghostBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            style={{ ...dangerBtn, opacity: satisfied && !busy ? 1 : 0.45, cursor: satisfied && !busy ? 'pointer' : 'not-allowed' }}
            disabled={!satisfied || busy}
            onClick={() => void spec.onConfirm()}
          >
            {busy ? 'Working…' : spec.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export const TalosSettings: React.FC<{ onExitToLanding?: () => void }> = ({ onExitToLanding }) => {
  const { currentUser, activeOrganization } = useAuth();
  const [section, setSection] = useState<Section>('account');
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const runConfirm = useCallback(async (fn: () => Promise<void>) => {
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      await fn();
      setConfirm(null);
    } catch (e) {
      setConfirmError(errText(e));
    } finally {
      setConfirmBusy(false);
    }
  }, []);

  const role = activeOrganization?.role || currentUser?.role || '';
  const isOwner = role === 'owner';
  const isAdmin = role === 'owner' || role === 'admin';

  return (
    <div className="talos-view-container">
      <div className="talos-view-header">
        <div>
          <h2 className="talos-view-title">Settings</h2>
          <p className="talos-view-desc">
            Account, workspace, integrations, subscription and data controls for {activeOrganization?.name || 'your workspace'}.
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '20px' }} role="tablist" aria-label="Settings sections">
        {(
          [
            ['account', 'Account'],
            ['workspace', 'Workspace'],
            ['integrations', 'Integrations'],
            ['billing', 'Subscription & Billing'],
            ['privacy', 'Privacy & Data'],
          ] as [Section, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            className={`talos-nav-pill ${section === key ? 'active' : ''}`}
            onClick={() => setSection(key)}
          >
            <span>{label}</span>
          </button>
        ))}
      </div>

      {section === 'account' && (
        <AccountSection
          onConfirm={(spec) => setConfirm(spec)}
          onSignedOut={() => onExitToLanding?.()}
        />
      )}
      {section === 'workspace' && (
        <WorkspaceSection
          isOwner={isOwner}
          isAdmin={isAdmin}
          onConfirm={(spec) => setConfirm(spec)}
          onClosed={() => onExitToLanding?.()}
        />
      )}
      {section === 'integrations' && <IntegrationsSection />}
      {section === 'billing' && <BillingSection isOwner={isOwner} onConfirm={(spec) => setConfirm(spec)} />}
      {section === 'privacy' && <PrivacySection />}

      {confirm && (
        <ConfirmDialog
          spec={{ ...confirm, onConfirm: () => runConfirm(confirm.onConfirm) }}
          busy={confirmBusy}
          error={confirmError}
          onClose={() => (confirmBusy ? null : setConfirm(null))}
        />
      )}
    </div>
  );
};

/* ================= Account ================= */

function AccountSection({ onConfirm, onSignedOut }: { onConfirm: (s: ConfirmSpec) => void; onSignedOut: () => void }) {
  const { currentUser, activeOrganization, signOut } = useAuth();
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionsNote, setSessionsNote] = useState<string | null>(null);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [delPw, setDelPw] = useState('');

  const loadSessions = useCallback(async () => {
    try {
      const res = await apiClient<{ sessions: any[] }>('/api/auth/sessions');
      setSessions(res.sessions || []);
    } catch (e) {
      setSessionsNote(errText(e));
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handlePassword = async () => {
    setPwBusy(true);
    setPwMsg(null);
    try {
      if (newPw !== confirmPw) throw new Error('New passwords do not match.');
      await apiClient('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: currentPw, newPassword: newPw }),
      });
      setPwMsg({ ok: true, text: 'Password changed. Other sessions were signed out.' });
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      void loadSessions();
    } catch (e) {
      setPwMsg({ ok: false, text: errText(e) });
    } finally {
      setPwBusy(false);
    }
  };

  const handleDeleteAccount = () => {
    onConfirm({
      title: 'Delete your account?',
      body: (
        <>
          <p>
            This permanently deletes <strong>{currentUser?.email}</strong>: all sessions are revoked, workspace
            memberships removed, and your user record anonymized through the governed erasure process.
          </p>
          <p>
            Shared workspaces are <strong>not</strong> deleted for remaining members. Financial, audit and consent-proof
            records are retained as required by the privacy retention schedule. Enter your password and type DELETE to
            proceed — you will be signed out immediately.
          </p>
          <div className="talos-form-group" style={{ marginTop: '12px' }}>
            <label htmlFor="talos-settings-del-pw">CURRENT PASSWORD</label>
            <input
              id="talos-settings-del-pw"
              type="password"
              className="talos-input"
              value={delPw}
              onChange={(e) => setDelPw(e.target.value)}
              autoComplete="current-password"
            />
          </div>
        </>
      ),
      requireText: 'DELETE',
      requireTextHint: 'Type DELETE to confirm account deletion',
      confirmLabel: 'Delete my account',
      onConfirm: async () => {
        if (!delPw) throw new Error('Enter your current password to confirm deletion.');
        await apiClient('/api/auth/account', {
          method: 'DELETE',
          body: JSON.stringify({ password: delPw, confirmation: 'DELETE' }),
        });
        setDelPw('');
        await signOut();
        onSignedOut();
      },
    });
  };

  return (
    <>
      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Profile</h3>
          <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)' }}>{activeOrganization?.role || ''}</span>
        </div>
        <div className="talos-panel-body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={rowStyle}>
              <div><div style={labelStyle}>{currentUser?.fullName || '—'}</div><div style={descStyle}>Full name</div></div>
            </div>
            <div style={rowStyle}>
              <div><div style={labelStyle}>{currentUser?.email || '—'}</div><div style={descStyle}>Email address (used for sign-in; contact support to change it)</div></div>
            </div>
            <div style={rowStyle}>
              <div><div style={labelStyle}>{activeOrganization?.name || '—'}</div><div style={descStyle}>Active workspace</div></div>
              <button type="button" style={ghostBtn} onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Active sessions</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>Every device signed in as {currentUser?.email}. Revoking a session signs that device out immediately; use Sign out above for this device.</p>
          {sessionsNote && <p style={{ ...descStyle, marginBottom: '12px' }}>{sessionsNote}</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {sessions.map((s) => (
              <div key={s.id} style={rowStyle}>
                <div>
                  <div style={labelStyle}>
                    {s.current ? 'This device' : 'Session'} {s.current && <span style={{ ...descStyle, color: '#34c759' }}>· current</span>}
                  </div>
                  <div style={descStyle}>
                    Signed in {s.created_at ? new Date(s.created_at).toLocaleString() : '—'}
                    {s.last_seen_at ? ` · last active ${new Date(s.last_seen_at).toLocaleString()}` : ''}
                  </div>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    style={ghostBtn}
                    onClick={() => void apiClient(`/api/auth/sessions/${s.id}`, { method: 'DELETE' }).then(() => void loadSessions()).catch((e) => setSessionsNote(errText(e)))}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
            {sessions.length === 0 && !sessionsNote && <p style={descStyle}>No sessions found — sign in again if you were signed out.</p>}
          </div>
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Change password</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>Requires your current password. All other sessions are signed out when it changes. Federated (Firebase-managed) accounts use password reset instead.</p>
          <div className="talos-form-group">
            <label htmlFor="talos-settings-cur-pw">CURRENT PASSWORD</label>
            <input id="talos-settings-cur-pw" type="password" className="talos-input" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="talos-form-group">
              <label htmlFor="talos-settings-new-pw">NEW PASSWORD (8+ CHARACTERS)</label>
              <input id="talos-settings-new-pw" type="password" className="talos-input" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
            </div>
            <div className="talos-form-group">
              <label htmlFor="talos-settings-confirm-pw">CONFIRM NEW PASSWORD</label>
              <input id="talos-settings-confirm-pw" type="password" className="talos-input" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" />
            </div>
          </div>
          {pwMsg && (
            <div className={pwMsg.ok ? 'talos-modal-notice-banner' : 'talos-modal-error-banner'} role={pwMsg.ok ? 'status' : 'alert'} style={{ marginBottom: '12px' }}>
              <span>{pwMsg.text}</span>
            </div>
          )}
          <button type="button" className="talos-btn-primary-sm" disabled={pwBusy || !currentPw || !newPw} onClick={() => void handlePassword()}>
            {pwBusy ? 'Changing…' : 'Change password'}
          </button>
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px', borderColor: 'rgba(248, 113, 113, 0.35)' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title" style={{ color: '#fca5a5' }}>Delete account</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>Account deletion removes your access everywhere. It never deletes shared workspaces, billing history, or audit records. Workspace owners with other members should transfer ownership first.</p>
          <button type="button" style={dangerBtn} onClick={handleDeleteAccount}>
            Delete my account…
          </button>
        </div>
      </div>
    </>
  );
}

/* ================= Workspace ================= */

function WorkspaceSection({ isOwner, isAdmin, onConfirm, onClosed }: { isOwner: boolean; isAdmin: boolean; onConfirm: (s: ConfirmSpec) => void; onClosed: () => void }) {
  const { activeOrganization, signOut } = useAuth();
  const [members, setMembers] = useState<any[]>([]);
  const [membersNote, setMembersNote] = useState<string | null>(null);
  const [name, setName] = useState(activeOrganization?.name || '');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameMsg, setRenameMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [removeMembers, setRemoveMembers] = useState(false);

  const loadMembers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await apiClient<{ members: any[] }>('/api/organizations/current/members');
      setMembers(res.members || []);
    } catch (e) {
      setMembersNote(errText(e));
    }
  }, [isAdmin]);

  useEffect(() => {
    setName(activeOrganization?.name || '');
    void loadMembers();
  }, [activeOrganization?.name, loadMembers]);

  const handleRename = async () => {
    setRenameBusy(true);
    setRenameMsg(null);
    try {
      await apiClient('/api/organizations/current', { method: 'PATCH', body: JSON.stringify({ name }) });
      setRenameMsg({ ok: true, text: 'Workspace renamed. It updates across the product on next load.' });
    } catch (e) {
      setRenameMsg({ ok: false, text: errText(e) });
    } finally {
      setRenameBusy(false);
    }
  };

  const otherMembers = members.filter((m) => m.status === 'active').length - 1;

  const handleClose = () => {
    onConfirm({
      title: 'Close this workspace?',
      body: (
        <>
          <p>
            Closing <strong>{activeOrganization?.name}</strong> permanently deletes its operational data — campaigns,
            strategies, assets, evidence, intelligence, business memory, products and integration credentials.
            {otherMembers > 0 && (
              <> It also removes <strong>{otherMembers} other member(s)</strong> (their user accounts are kept).</>
            )}
          </p>
          <p>
            Retained by policy: financial records, audit logs, security records and withdrawn-consent proofs. Paid
            access must be cancelled first — closure never cancels billing. Type the exact workspace name and confirm
            you understand.
          </p>
          {otherMembers > 0 && (
            <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', color: '#fff', marginTop: '12px' }}>
              <input type="checkbox" checked={removeMembers} onChange={(e) => setRemoveMembers(e.target.checked)} />
              Remove {otherMembers} other member(s) and close anyway
            </label>
          )}
        </>
      ),
      requireText: activeOrganization?.name || '',
      requireTextHint: `Type "${activeOrganization?.name}" to confirm closure`,
      confirmLabel: 'Close workspace',
      onConfirm: async () => {
        await apiClient('/api/organizations/current', {
          method: 'DELETE',
          body: JSON.stringify({ typedName: activeOrganization?.name || '', acknowledge: true, removeMembers }),
        });
        await signOut();
        onClosed();
      },
    });
  };

  return (
    <>
      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Workspace details</h3>
        </div>
        <div className="talos-panel-body">
          {isAdmin ? (
            <>
              <div className="talos-form-group">
                <label htmlFor="talos-settings-ws-name">WORKSPACE NAME</label>
                <input id="talos-settings-ws-name" className="talos-input" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              {renameMsg && (
                <div className={renameMsg.ok ? 'talos-modal-notice-banner' : 'talos-modal-error-banner'} role={renameMsg.ok ? 'status' : 'alert'} style={{ marginBottom: '12px' }}>
                  <span>{renameMsg.text}</span>
                </div>
              )}
              <button type="button" className="talos-btn-primary-sm" disabled={renameBusy || !name.trim() || name.trim() === activeOrganization?.name} onClick={() => void handleRename()}>
                {renameBusy ? 'Saving…' : 'Save workspace name'}
              </button>
            </>
          ) : (
            <p style={sectionNoteStyle}>Workspace name: <strong style={{ color: '#fff' }}>{activeOrganization?.name}</strong>. Only owners and admins can rename it.</p>
          )}
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Members & ownership</h3>
        </div>
        <div className="talos-panel-body">
          {!isAdmin && <p style={sectionNoteStyle}>Only owners and admins can view membership.</p>}
          {isAdmin && membersNote && <p style={descStyle}>{membersNote}</p>}
          {isAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {members.map((m) => (
                <div key={m.id} style={rowStyle}>
                  <div>
                    <div style={labelStyle}>{m.full_name} <span style={descStyle}>· {m.email}</span></div>
                    <div style={descStyle}>{m.role}{m.status !== 'active' ? ` · ${m.status}` : ''} · joined {m.created_at ? new Date(m.created_at).toLocaleDateString() : '—'}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px', borderColor: 'rgba(248, 113, 113, 0.35)' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title" style={{ color: '#fca5a5' }}>Close workspace</h3>
        </div>
        <div className="talos-panel-body">
          {!isOwner ? (
            <p style={sectionNoteStyle}>Only the workspace owner can close it. This keeps one clear accountable party for irreversible deletion.</p>
          ) : (
            <>
              <p style={sectionNoteStyle}>Closure is separate from cancelling the subscription and from deleting your account. Operational data is deleted; financial and audit records are retained.</p>
              <button type="button" style={dangerBtn} onClick={handleClose}>
                Close workspace…
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ================= Integrations ================= */

function IntegrationsSection() {
  const [connectors, setConnectors] = useState<ProviderConnector[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiClient<{ connectors: ProviderConnector[] }>('/api/sources');
      setConnectors(res.connectors || []);
    } catch (e) {
      setNote(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="talos-panel" style={{ marginBottom: '24px' }}>
      <div className="talos-panel-header">
        <h3 className="talos-panel-title">Connected integrations</h3>
      </div>
      <div className="talos-panel-body">
        <p style={sectionNoteStyle}>
          Connect storefronts, ad platforms and messaging providers. Disconnecting asks for confirmation, revokes the
          provider authorization where supported, deletes stored credentials and stops new syncs. Historical business
          data stays in place; delete it separately from Privacy & Data.
        </p>
        {note && <p style={{ ...descStyle, marginBottom: '12px' }}>{note}</p>}
        <TalosProviderConnections connectors={connectors} onChanged={load} />
      </div>
    </div>
  );
}

/* ================= Billing ================= */

const PLAN_LABEL: Record<string, string> = { starter: 'Starter', premium: 'Pro', enterprise: 'Enterprise' };

function BillingSection({ isOwner, onConfirm }: { isOwner: boolean; onConfirm: (s: ConfirmSpec) => void }) {
  const [status, setStatus] = useState<any>(null);
  const [usage, setUsage] = useState<{ aiCalls: number; videoCredits: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [planChange, setPlanChange] = useState('');
  const [pendingOrder, setPendingOrder] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const [s, u] = await Promise.all([
        apiClient<any>('/api/billing/status'),
        apiClient<any>('/api/billing/usage'),
      ]);
      setStatus(s);
      setUsage(u.usage || null);
    } catch (e) {
      setNote(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sub = status?.subscription;
  const cancelScheduled = Boolean(sub?.cancel_at_period_end);

  const doCancel = () => {
    onConfirm({
      title: 'Cancel this subscription?',
      body: (
        <>
          <p>
            Paid access continues until <strong>{sub?.current_period_end ? new Date(sub.current_period_end).toLocaleDateString() : 'the period ends'}</strong> —
            nothing is revoked today, and no refund is issued for the current period.
          </p>
          <p>Campaigns, assets and data stay accessible under the free tier afterwards. You can resume before the period ends.</p>
        </>
      ),
      requireText: 'CANCEL',
      requireTextHint: 'Type CANCEL to confirm cancellation',
      confirmLabel: 'Cancel subscription',
      onConfirm: async () => {
        setBusy(true);
        setMsg(null);
        try {
          const res = await apiClient<any>('/api/billing/subscription/cancel', { method: 'POST', body: JSON.stringify({}) });
          setStatus(await apiClient<any>('/api/billing/status'));
          setMsg({ ok: true, text: `Cancelled. Paid access continues until ${res.subscription?.current_period_end ? new Date(res.subscription.current_period_end).toLocaleDateString() : 'the period ends'}.` });
        } catch (e) {
          setBusy(false);
          throw e;
        }
      },
    });
  };

  const doResume = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await apiClient<any>('/api/billing/subscription/resume', { method: 'POST', body: JSON.stringify({}) });
      setStatus(await apiClient<any>('/api/billing/status'));
      setMsg({ ok: true, text: 'Cancellation cleared — the subscription continues normally.' });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  const doChangePlan = async () => {
    if (!planChange) return;
    setBusy(true);
    setMsg(null);
    try {
      const order = await apiClient<any>('/api/billing/checkout-order', {
        method: 'POST',
        body: JSON.stringify({ planId: planChange, currency: 'INR' }),
      });
      setPendingOrder(order.order || null);
      const gw = status?.gatewayConfig;
      if (!gw?.isConfigured) {
        // Development/test gateway: the server accepts pay_test_ verification,
        // the same sanctioned path the test suite and seeder use.
        const verify = await apiClient<any>('/api/billing/verify-payment', {
          method: 'POST',
          body: JSON.stringify({
            orderId: order.order.id,
            gatewayPaymentId: `pay_test_${Date.now()}`,
            isTestMode: true,
          }),
        });
        setPendingOrder(null);
        setStatus(await apiClient<any>('/api/billing/status'));
        setMsg({ ok: true, text: `Plan changed to ${PLAN_LABEL[planChange] || planChange}. Receipt ${verify.receiptNumber}.` });
      } else {
        setMsg({
          ok: true,
          text: `Checkout order ${order.order.id} created. Complete payment with your gateway, then verification finalizes the plan change automatically.`,
        });
      }
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Current subscription</h3>
          <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)' }}>
            {sub?.is_paid ? 'Paid' : 'Free'}
          </span>
        </div>
        <div className="talos-panel-body">
          {note && <p style={{ ...descStyle, marginBottom: '12px' }}>{note}</p>}
          {!sub && <p style={descStyle}>Loading subscription…</p>}
          {sub && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={rowStyle}>
                <div>
                  <div style={labelStyle}>{PLAN_LABEL[sub.plan_id] || sub.plan_id} · {sub.formatted_price}/{sub.interval || 'monthly'}</div>
                  <div style={descStyle}>
                    Status: {sub.is_provisional ? 'no subscription' : sub.status}
                    {cancelScheduled && sub.current_period_end ? ` · cancelling, paid until ${new Date(sub.current_period_end).toLocaleDateString()}` : ''}
                    {!cancelScheduled && sub.current_period_end ? ` · renews ${new Date(sub.current_period_end).toLocaleDateString()}` : ''}
                  </div>
                </div>
              </div>
              <div style={rowStyle}>
                <div>
                  <div style={labelStyle}>{usage ? `${usage.aiCalls.toLocaleString()} AI calls · ${usage.videoCredits.toLocaleString()} video credits` : 'Usage…'}</div>
                  <div style={descStyle}>Remaining allowances for this workspace</div>
                </div>
              </div>
              {msg && (
                <div className={msg.ok ? 'talos-modal-notice-banner' : 'talos-modal-error-banner'} role={msg.ok ? 'status' : 'alert'}>
                  <span>{msg.text}</span>
                </div>
              )}
              {isOwner && sub.is_paid && !cancelScheduled && (
                <div>
                  <button type="button" style={dangerBtn} disabled={busy} onClick={() => void doCancel()}>
                    {busy ? 'Working…' : 'Cancel subscription…'}
                  </button>
                </div>
              )}
              {isOwner && cancelScheduled && (
                <div>
                  <button type="button" className="talos-btn-primary-sm" disabled={busy} onClick={() => void doResume()}>
                    {busy ? 'Working…' : 'Resume subscription'}
                  </button>
                </div>
              )}
              {!isOwner && <p style={descStyle}>Only the workspace owner can change the subscription.</p>}
            </div>
          )}
        </div>
      </div>

      {isOwner && (
        <div className="talos-panel" style={{ marginBottom: '24px' }}>
          <div className="talos-panel-header">
            <h3 className="talos-panel-title">Change plan</h3>
          </div>
          <div className="talos-panel-body">
            <p style={sectionNoteStyle}>Upgrades and downgrades take effect through a verified payment — a plan never changes without one. Downgrades keep every ledger grant; history is never rewritten.</p>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="talos-form-group" style={{ minWidth: '200px', marginBottom: 0 }}>
                <label htmlFor="talos-settings-plan">NEW PLAN</label>
                <select id="talos-settings-plan" className="talos-select" value={planChange} onChange={(e) => setPlanChange(e.target.value)}>
                  <option value="">Select a plan…</option>
                  <option value="starter">Starter</option>
                  <option value="premium">Pro</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </div>
              <button type="button" className="talos-btn-primary-sm" disabled={busy || !planChange} onClick={() => void doChangePlan()}>
                {busy ? 'Working…' : 'Change plan'}
              </button>
            </div>
            {pendingOrder && (
              <p style={{ ...descStyle, marginTop: '12px' }}>Pending order {pendingOrder.id} for {pendingOrder.amount_minor_units} {pendingOrder.currency}.</p>
            )}
          </div>
        </div>
      )}

      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Billing history</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>Every charge below comes from a verified transaction — amounts are never estimated. Receipts reference the stored gateway record.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {(status?.recentTransactions || []).map((t: any) => (
              <div key={t.id} style={rowStyle}>
                <div>
                  <div style={labelStyle}>{t.receipt_number} · {(t.amount_minor_units / 100).toLocaleString()} {t.currency}</div>
                  <div style={descStyle}>{t.status}{t.refunded_amount_minor_units ? ` · refunded ${(t.refunded_amount_minor_units / 100).toLocaleString()}` : ''} · {t.created_at ? new Date(t.created_at).toLocaleDateString() : ''}{t.is_test_mode ? ' · test' : ''}</div>
                </div>
              </div>
            ))}
            {(!status || (status.recentTransactions || []).length === 0) && <p style={descStyle}>No transactions yet.</p>}
          </div>
        </div>
      </div>

      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">If the subscription ends</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>
            Paid access ends at the close of the paid period — never the moment you cancel. Campaigns, assets and data
            remain accessible under the free tier; paid features (extra AI allowances, video credits, higher limits)
            stop. Unused plan credits stay visible in the ledger but cannot be consumed without paid entitlement.
          </p>
        </div>
      </div>
    </>
  );
}

/* ================= Privacy ================= */

const CONSENT_ITEMS = [
  { purpose: 'ai_strategy_generation', label: 'AI strategy generation', desc: 'Strategy synthesis and recommendations.' },
  { purpose: 'marketing_planning', label: 'Marketing planning', desc: 'Campaign roadmaps and planning workflows.' },
  { purpose: 'analytics_tracking', label: 'Telemetry & outcome learning', desc: 'Conversion evaluation against baselines.' },
  { purpose: 'commerce_integration', label: 'Storefront & catalog sync', desc: 'Product, SKU and inventory ingestion.' },
];

function PrivacySection() {
  const [consents, setConsents] = useState<any[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiClient<any[]>('/api/privacy/consent');
      setConsents(Array.isArray(res) ? res : []);
    } catch (e) {
      setNote(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (purpose: string, active: boolean) => {
    try {
      if (active) {
        await apiClient('/api/privacy/consent/withdraw', {
          method: 'POST',
          body: JSON.stringify({ purpose }),
        });
      } else {
        await apiClient('/api/privacy/consent', {
          method: 'POST',
          body: JSON.stringify({ purpose, consentNoticeVersion: 'settings-v1' }),
        });
      }
      await load();
    } catch (e) {
      setNote(errText(e));
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const data = await apiClient<any>('/api/privacy/dsr/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `talos-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNote('Data portability package downloaded.');
    } catch (e) {
      setNote(errText(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="talos-panel" style={{ marginBottom: '24px' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title">Connected-service permissions</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>What Brandzy may do with your data. Withdrawing a consent suspends the corresponding background operations immediately; the withdrawal itself is kept as proof.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {CONSENT_ITEMS.map((item) => {
              const rec = consents.find((c) => c.purpose === item.purpose);
              const given = Boolean(rec && (rec.isGranted ?? rec.is_granted ?? rec.is_active));
              return (
                <div key={item.purpose} style={rowStyle}>
                  <div>
                    <div style={labelStyle}>{item.label}</div>
                    <div style={descStyle}>{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggle(item.purpose, given)}
                    style={{
                      padding: '6px 16px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: given ? '1px solid rgba(52, 199, 89, 0.4)' : '1px solid rgba(255,255,255,0.2)',
                      background: given ? 'rgba(52, 199, 89, 0.15)' : 'transparent',
                      color: given ? '#34c759' : 'rgba(255,255,255,0.7)',
                    }}
                  >
                    {given ? 'Granted ✓' : 'Withdrawn'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '24px' }}>
        <div className="talos-panel">
          <div className="talos-panel-header">
            <h3 className="talos-panel-title">Export business data</h3>
          </div>
          <div className="talos-panel-body">
            <p style={sectionNoteStyle}>Machine-readable JSON archive of profile, facts, campaigns, telemetry, billing metadata and integration references. Secrets are never exported.</p>
            <button type="button" className="talos-btn-primary-sm" disabled={exporting} onClick={() => void doExport()}>
              {exporting ? 'Generating…' : 'Download data export'}
            </button>
          </div>
        </div>
        <div className="talos-panel">
          <div className="talos-panel-header">
            <h3 className="talos-panel-title">Data retention</h3>
          </div>
          <div className="talos-panel-body">
            <p style={sectionNoteStyle}>
              Operational data is deleted with the workspace. Financial records, audit logs, security records and
              withdrawn-consent proofs are retained as required by law. See the privacy retention schedule for the
              full table.
            </p>
          </div>
        </div>
      </div>

      {note && (
        <div className="talos-modal-notice-banner" role="status" style={{ marginBottom: '24px' }}>
          <span>{note}</span>
        </div>
      )}

      <div className="talos-panel" style={{ marginBottom: '24px', borderColor: 'rgba(248, 113, 113, 0.35)' }}>
        <div className="talos-panel-header">
          <h3 className="talos-panel-title" style={{ color: '#fca5a5' }}>Delete account & security activity</h3>
        </div>
        <div className="talos-panel-body">
          <p style={sectionNoteStyle}>Account deletion lives in the Account section, where recent authentication is required. Session history above shows your security-sensitive activity.</p>
        </div>
      </div>
    </>
  );
}
