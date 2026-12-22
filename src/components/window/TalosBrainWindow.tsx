import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../lib/api';
import {
  TalosConfirmWindow,
  TalosFloatingWindow,
  TalosWindowContent,
  TalosWindowFooter,
  TalosWindowState,
} from './TalosWindow';
import { TalosLanguageWindow } from './TalosLanguageWindow';

/**
 * Business Brain window.
 *
 * A view over the same services the rest of Brandzy uses — Discovery reports,
 * governance evidence, objectives, entitlements — with every claim carrying the
 * class of evidence behind it. The window never upgrades a hypothesis to a fact
 * and never executes a consequential action on its own: a suggested action opens
 * a confirmation that states exactly what will be written.
 */

interface BrainFact {
  key: string;
  label: string;
  value: string;
  evidenceClass: 'business_provided' | 'connected_data' | 'verified_external' | 'ai_hypothesis' | 'unknown';
  provenance: string;
  confidence: 'stated' | 'measured' | 'inferred' | 'unknown';
}

interface BrainNextQuestion {
  id: string;
  prompt: string;
  why: string;
  answerKind: 'text' | 'number' | 'choice' | 'date';
  options: string[];
}

interface BrainSuggestedAction {
  kind: 'create_objective' | 'open_assessment' | 'view_governance' | 'review_pricing' | 'connect_data';
  label: string;
  description: string;
  requiresConfirmation: true;
  payload: Record<string, unknown> & { connectorId?: string; alternatives?: string[] };
  evidenceClass: string;
}

interface SetupNextStep {
  id: string;
  label: string;
  detail: string;
  kind: 'answer_question' | 'connect_source' | 'import_csv' | 'run_assessment' | 'complete_checkout' | 'none';
  target: 'brain' | 'sources' | 'billing' | 'discovery';
  connectorId?: string;
}

interface SetupState {
  businessName: string;
  hasProfile: boolean;
  statement: string;
  capabilities: Array<{ id: string; label: string; status: string; reason: string }>;
  nextSteps: SetupNextStep[];
  activation: { paymentVerified: boolean; subscriptionActive: boolean; planId: string | null; workspaceReady: true };
}

interface BrainAnswer {
  intent: string;
  answer: string;
  factsUsed: string[];
  nextQuestion: BrainNextQuestion | null;
  suggestedActions: BrainSuggestedAction[];
  confidence: 'measured' | 'stated' | 'inferred' | 'unknown';
  limitations: string[];
  provider: { name: string; aiUsed: boolean; languageMode: 'native' | 'english_with_note' };
  language: string;
  createdAt: string;
}

interface BrainContext {
  businessName: string;
  industry: string | null;
  businessModel: string | null;
  region: string | null;
  facts: BrainFact[];
  conflicts: Array<{ key: string; note: string; statements: Array<{ value: string; evidenceClass: string; provenance: string }> }>;
  unknowns: string[];
  completeness: { score: number; statement: string; missing: string[] };
  objectives: { total: number; active: number; averageProgress: number; overdue: number; items: Array<{ id: string; title: string; baselineValue: string | null; metric: string | null; unit: string | null }> };
  governance: { verifiedSources: number; citations: unknown[]; legalObligations: number; platformPolicies: number; note: string };
  languages: { languages: string[]; conversationLanguage: string };
}

const EVIDENCE_LABEL: Record<BrainFact['evidenceClass'], string> = {
  business_provided: 'Provided by you',
  connected_data: 'Connected data',
  verified_external: 'Verified source',
  ai_hypothesis: 'AI hypothesis',
  unknown: 'Unknown',
};

const CHIP_CLASS: Record<BrainFact['evidenceClass'], string> = {
  business_provided: 'talos-window-chip',
  connected_data: 'talos-window-chip talos-window-chip--measured',
  verified_external: 'talos-window-chip talos-window-chip--measured',
  ai_hypothesis: 'talos-window-chip talos-window-chip--hypothesis',
  unknown: 'talos-window-chip talos-window-chip--unknown',
};

interface ThreadTurn {
  role: 'owner' | 'brain';
  text: string;
  answer?: BrainAnswer;
}

export interface TalosBrainWindowProps {
  onClose: () => void;
}

export const TalosBrainWindow: React.FC<TalosBrainWindowProps> = ({ onClose }) => {
  const [context, setContext] = useState<BrainContext | null>(null);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [thread, setThread] = useState<ThreadTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLanguages, setShowLanguages] = useState(false);
  const [pendingAction, setPendingAction] = useState<BrainSuggestedAction | null>(null);
  const [baseline, setBaseline] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const loadContext = async () => {
    try {
      const next = await apiClient<BrainContext>('/api/brain/context');
      setContext(next);
    } catch (err: any) {
      setError(err?.message ?? 'Could not load your business context.');
    }
    // Setup Intelligence is read-only and best-effort here: the Brain works
    // with or without it, and a failed read never blocks the conversation.
    try {
      const state = await apiClient<{ setup: SetupState }>('/api/setup/state');
      setSetup(state.setup);
    } catch {
      setSetup(null);
    }
  };

  useEffect(() => {
    void loadContext();
  }, []);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [thread.length, sending]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    setThread((t) => [...t, { role: 'owner', text: message }]);
    setDraft('');
    try {
      const answer = await apiClient<BrainAnswer>('/api/brain/chat', {
        method: 'POST',
        body: JSON.stringify({ message }),
      });
      setThread((t) => [...t, { role: 'brain', text: answer.answer, answer }]);
      void loadContext();
    } catch (err: any) {
      setError(err?.message ?? 'The Business Brain could not answer just now.');
    } finally {
      setSending(false);
    }
  };

  const latestAnswer = [...thread].reverse().find((t) => t.role === 'brain')?.answer ?? null;
  const openQuestion = latestAnswer?.nextQuestion ?? null;

  /** A suggested data connection opens Sources with that provider's form — a
   * real navigation, never a silent execution. The window closes so the
   * merchant lands where the connection actually happens. */
  const openSources = (connectorId?: string) => {
    setPendingAction(null);
    try {
      window.dispatchEvent(
        new CustomEvent('brandzy:open-sources', { detail: { connectorId: connectorId ?? 'shopify' } })
      );
    } catch {
      /* the explorer may not be mounted; Sources stays reachable from the nav */
    }
    onClose();
  };

  const runAction = async () => {
    if (!pendingAction) return;
    if (pendingAction.kind === 'connect_data') {
      openSources(pendingAction.payload.connectorId);
      return;
    }
    if (pendingAction.kind !== 'create_objective') {
      // Navigation actions are shown, not silently executed from a window.
      setPendingAction(null);
      return;
    }
    const objectiveId = String(pendingAction.payload.objectiveId ?? '');
    if (!objectiveId) {
      setPendingAction(null);
      return;
    }
    setActionBusy(true);
    try {
      await apiClient(`/api/discovery/objectives/${encodeURIComponent(objectiveId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ baselineValue: baseline.trim() }),
      });
      setPendingAction(null);
      setBaseline('');
      await loadContext();
    } catch (err: any) {
      setError(err?.message ?? 'Could not record that baseline.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <TalosFloatingWindow
        title={context ? context.businessName : 'Business Brain'}
        description={
          context
            ? context.completeness.statement
            : 'Reading your business context…'
        }
        eyebrow="Business Brain"
        size="conversation"
        onClose={onClose}
      >
        <TalosWindowContent scrollable>
          <div className="talos-window-thread" ref={threadRef}>
            {error && (
              <p className="talos-window-error" role="alert">
                {error}
              </p>
            )}

            {!context && <TalosWindowState title="Loading your business context…" busy />}

            {context && thread.length === 0 && (
              <>
                <div className="talos-window-evidence">
                  <span className="talos-window-chip">
                    {context.facts.length} fact{context.facts.length === 1 ? '' : 's'} on record
                  </span>
                  <span className="talos-window-chip">{context.completeness.score}% complete</span>
                  <span className="talos-window-chip">
                    {context.objectives.active} active objective
                    {context.objectives.active === 1 ? '' : 's'}
                  </span>
                  <span className="talos-window-chip">
                    {context.governance.verifiedSources} verified source
                    {context.governance.verifiedSources === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="talos-window-note">
                  Ask about your business — growth, margin, marketing, governance or a specific
                  objective. Brandzy answers from the records it holds and says plainly when it does
                  not know.
                </p>
                {setup && (
                  <div className="talos-window-setup">
                    <p className="talos-window-setup-statement">{setup.statement}</p>
                    <div className="talos-window-evidence">
                      {setup.capabilities.map((cap) => (
                        <span
                          key={cap.id}
                          className={`talos-window-chip talos-window-chip--setup-${cap.status}`}
                          title={cap.reason}
                        >
                          {cap.label}: {cap.status.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                    {setup.nextSteps.length > 0 && (
                      <ul className="talos-window-setup-steps">
                        {setup.nextSteps.map((step) => (
                          <li key={step.id} className="talos-window-setup-step">
                            <span>
                              {step.label}
                              <span className="talos-window-fact-provenance"> {step.detail}</span>
                            </span>
                            {step.target === 'brain' && (
                              <button
                                type="button"
                                className="talos-sources-link"
                                onClick={() => setDraft(step.label)}
                              >
                                Start
                              </button>
                            )}
                            {step.target === 'sources' && (
                              <button
                                type="button"
                                className="talos-sources-link"
                                onClick={() => openSources(step.connectorId)}
                              >
                                Open Sources
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {context.facts.length > 0 && (
                  <dl className="talos-window-facts">
                    {context.facts.slice(0, 6).map((fact) => (
                      <div className="talos-window-fact" key={`${fact.key}-${fact.value}`}>
                        <dt>
                          <span className="talos-window-fact-label">{fact.label}</span>
                          <span className={CHIP_CLASS[fact.evidenceClass]}>
                            {EVIDENCE_LABEL[fact.evidenceClass]}
                          </span>
                        </dt>
                        <dd>
                          {fact.value}
                          <span className="talos-window-fact-provenance">{fact.provenance}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {context.unknowns.length > 0 && (
                  <p className="talos-window-note">
                    Still unknown: {context.unknowns.slice(0, 3).join(' ')}
                  </p>
                )}
                {context.conflicts.length > 0 && (
                  <p className="talos-window-note talos-window-note--warning">
                    {context.conflicts.length} conflicting record
                    {context.conflicts.length === 1 ? '' : 's'} — Brandzy keeps both and will ask which is
                    current.
                  </p>
                )}
              </>
            )}

            {thread.map((turn, index) =>
              turn.role === 'owner' ? (
                <div className="talos-window-turn talos-window-turn--owner" key={`o-${index}`}>
                  <p className="talos-window-bubble">{turn.text}</p>
                </div>
              ) : (
                <div className="talos-window-turn talos-window-turn--brain" key={`b-${index}`}>
                  <p className="talos-window-bubble">{turn.text}</p>
                  {turn.answer && (
                    <div className="talos-window-evidence">
                      <span className="talos-window-chip">{turn.answer.confidence}</span>
                      {turn.answer.provider.aiUsed ? (
                        <span className="talos-window-chip">rephrased by {turn.answer.provider.name}</span>
                      ) : (
                        <span className="talos-window-chip">deterministic answer</span>
                      )}
                      {turn.answer.limitations.map((limitation) => (
                        <span className="talos-window-chip talos-window-chip--unknown" key={limitation}>
                          {limitation}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            )}

            {sending && <TalosWindowState title="Reading your business context…" busy />}

            {openQuestion && !sending && (
              <p className="talos-window-question">
                {openQuestion.prompt}
                <span className="talos-window-question-why">{openQuestion.why}</span>
              </p>
            )}

            {latestAnswer && latestAnswer.suggestedActions.length > 0 && (
              <div className="talos-window-actions">
                {latestAnswer.suggestedActions.map((action) => (
                  <button
                    key={action.kind}
                    type="button"
                    className="talos-window-action"
                    onClick={() => setPendingAction(action)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </TalosWindowContent>

        <TalosWindowFooter>
          <form className="talos-window-compose" onSubmit={send}>
            <label className="talos-window-label" htmlFor="brain-message" hidden>
              Message the Business Brain
            </label>
            <input
              id="brain-message"
              className="talos-window-input"
              placeholder="Ask about your business…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={sending}
              autoComplete="off"
            />
            <button
              type="submit"
              className="talos-window-button talos-window-button--primary"
              disabled={sending || draft.trim().length === 0}
            >
              {sending ? 'Thinking…' : 'Send'}
            </button>
          </form>
          <div className="talos-window-actions">
            <button
              type="button"
              className="talos-window-action"
              onClick={() => setShowLanguages(true)}
            >
              Languages: {context ? context.languages.conversationLanguage.toUpperCase() : '—'}
            </button>
          </div>
        </TalosWindowFooter>
      </TalosFloatingWindow>

      {showLanguages && (
        <TalosLanguageWindow
          onClose={() => setShowLanguages(false)}
          onSaved={() => {
            setShowLanguages(false);
            void loadContext();
          }}
        />
      )}

      {pendingAction && pendingAction.kind === 'connect_data' ? (
        <TalosConfirmWindow
          title={pendingAction.label}
          description={`${pendingAction.description} This opens Sources with the provider's form. Brandzy reads only what you authorize, and nothing is connected until you confirm there.`}
          confirmLabel="Open Sources"
          cancelLabel="Stay here"
          onCancel={() => setPendingAction(null)}
          onConfirm={() => openSources(pendingAction.payload.connectorId)}
        />
      ) : pendingAction && pendingAction.kind === 'create_objective' ? (
        <TalosConfirmWindow
          title="Record the starting value"
          description={`${pendingAction.description} Brandzy will not estimate it, and nothing is written until you confirm.`}
          confirmLabel="Record baseline"
          busy={actionBusy}
          onCancel={() => setPendingAction(null)}
          onConfirm={runAction}
        >
          <TalosWindowContent>
            <div className="talos-window-field">
              <label className="talos-window-label" htmlFor="objective-baseline">
                Baseline value
              </label>
              <input
                id="objective-baseline"
                className="talos-window-input"
                value={baseline}
                onChange={(e) => setBaseline(e.target.value)}
                placeholder="For example 120 orders per month"
                autoComplete="off"
              />
            </div>
          </TalosWindowContent>
        </TalosConfirmWindow>
      ) : pendingAction ? (
        <TalosConfirmWindow
          title={pendingAction.label}
          description={`${pendingAction.description} This opens the relevant part of Brandzy; nothing is executed from here.`}
          confirmLabel="Close"
          cancelLabel="Back"
          onCancel={() => setPendingAction(null)}
          onConfirm={() => setPendingAction(null)}
        />
      ) : null}
    </>
  );
};
