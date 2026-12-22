import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import './TalosDiscovery.css';

/**
 * Business Discovery.
 *
 * Two free assessments — validating a business idea, and understanding a
 * business that already runs — presented in the same surface language as the
 * rest of Brandzy. The backend owns every score and every claim; this component
 * renders what it is given and never computes an assessment of its own.
 *
 * Anonymous visitors get a complete first report. Their answers, the report id
 * and the one-time token live in sessionStorage so opening the signup window and
 * creating an account does not lose anything: on the next signed-in render the
 * assessment is claimed by its token and saved to the caller's organization.
 *
 * Nothing here sends business answers to analytics. The only outbound calls are
 * to /api/discovery.
 */

type Basis = 'user_input' | 'connected_data' | 'verified_external' | 'model_reasoning' | 'estimate' | 'unknown';

interface Evidence {
  claim: string;
  basis: Basis;
  note?: string;
}

interface Dimension {
  key: string;
  label: string;
  score: number;
  band: 'strong' | 'developing' | 'thin' | 'unverified';
  why: string;
  basis: Evidence['basis'];
}

interface ReportSection {
  id: string;
  title: string;
  narrative: string;
  evidence: Evidence[];
}

interface DiscoveryReport {
  version: number;
  type: Journey;
  generatedAt: string;
  headline: string;
  summary: string;
  score: {
    overall: number;
    band: Dimension['band'];
    confidence: 'low' | 'moderate' | 'high';
    dimensions: Dimension[];
  };
  currentState: { summary: string; strengths: string[]; gaps: string[] };
  desiredState: { summary: string; goals: string[]; horizon: string };
  sections: ReportSection[];
  opportunities: string[];
  risks: string[];
  assumptions: string[];
  unknowns: string[];
  validationExperiments: string[];
  roadmap: {
    d30: string[];
    d60: string[];
    d90: string[];
    short: string[];
    medium: string[];
    long: string[];
  };
  kpis: string[];
  capabilities: Array<{ name: string; why: string }>;
  recommendations?: Recommendation[];
  governance?: GovernanceBlock;
  sourceUsage?: SourceUsage;
  provider: { name: string; model: string | null; aiUsed: boolean };
  disclaimer: string;
}

interface Recommendation {
  id: string;
  text: string;
  addresses: string;
  pillars: string[];
  provenance: Basis;
  measure?: string;
}

interface GovernanceCitation {
  sourceTitle: string;
  issuingAuthority: string;
  kind: 'legislation' | 'guidance' | 'industry_standard' | 'platform_policy';
  obligationClass: 'legal_obligation' | 'guidance' | 'industry_standard' | 'platform_policy' | 'undetermined';
  sectionRef: string;
  clauseRef?: string | null;
  excerpt?: string | null;
  isDirectQuotation: boolean;
  officialSourceUrl?: string | null;
  retrievedAt?: string | null;
}

interface GovernanceCheck {
  key: string;
  title: string;
  category: string;
  description: string;
  evidenceRequired: string;
  applicability: 'applies' | 'does_not_apply' | 'unknown';
  applicabilityReason: string;
  status: 'citation_available' | 'insufficient_evidence';
  citations: GovernanceCitation[];
  note?: string;
}

interface GovernanceBlock {
  jurisdiction: string;
  assessedByTalos: boolean;
  checks: GovernanceCheck[];
  note: string;
}

interface SourceUsage {
  manualInput: boolean;
  dataRetrieved: boolean;
  connected: Array<{
    connectorId: string;
    name: string;
    status: string;
    lastSyncAt: string | null;
    recordsIngested: number | null;
    usedInThisAssessment: false;
  }>;
  note: string;
}

interface AssessmentView {
  id: string;
  type: Journey;
  status: string;
  createdAt: string;
  updatedAt: string;
  organizationId: string | null;
  latestReport: DiscoveryReport | null;
  reportCount: number;
  expiresAt: string | null;
}

interface ReportVersion {
  version: number;
  report: DiscoveryReport;
  generatedAt: string;
}

interface Objective {
  id: string;
  assessmentId: string | null;
  title: string;
  detail: string | null;
  horizon: string | null;
  metric: string | null;
  status: 'active' | 'achieved' | 'archived';
  baselineValue: string | null;
  targetValue: string | null;
  unit: string | null;
  deadline: string | null;
  ownerUserId: string | null;
  progress: number;
  evidence: string | null;
  pillars: string[];
}

interface ObjectiveProgressEntry {
  id: string;
  progress: number;
  value: string | null;
  note: string | null;
  recordedAt: string;
}

type Journey = 'idea' | 'business';
type View = 'entry' | 'form' | 'report' | 'saved';

interface PendingAssessment {
  id: string;
  token: string;
  type: Journey;
}

const PENDING_KEY = 'brandzy_discovery_pending_v1';
const DRAFT_KEY = 'brandzy_discovery_draft_v1';

const BASIS_LABEL: Record<Basis, string> = {
  user_input: 'Your input',
  connected_data: 'Connected data',
  verified_external: 'Verified source',
  model_reasoning: 'Reasoning',
  estimate: 'Estimate',
  unknown: 'Unknown',
};

const PILLAR_LABEL: Record<string, string> = {
  business_intelligence: 'Business Intelligence',
  marketing_intelligence: 'Marketing Intelligence',
  performance_intelligence: 'Performance Intelligence',
  governance_compliance: 'Governance & Compliance',
};

const OBLIGATION_LABEL: Record<string, string> = {
  legal_obligation: 'Legal obligation',
  guidance: 'Guidance',
  industry_standard: 'Industry standard',
  platform_policy: 'Platform policy',
  undetermined: 'Undetermined',
};

const BAND_LABEL: Record<Dimension['band'], string> = {
  strong: 'Strong',
  developing: 'Developing',
  thin: 'Thin',
  unverified: 'Unverified',
};

function readSession<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sessionStorage can be unavailable in locked-down browsers; the flow still
    // works, it simply cannot survive a reload.
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

function formatDate(value: string): string {
  const iso = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const IDEA_STAGES = [
  ['exploring', 'Just exploring'],
  ['idea', 'Have an idea'],
  ['prototype', 'Building a prototype'],
  ['early_revenue', 'Earning some revenue'],
  ['operating', 'Operating'],
] as const;

const BUSINESS_STAGES = [
  ['pre_launch', 'Pre-launch'],
  ['early', 'Early stage'],
  ['growing', 'Growing'],
  ['established', 'Established'],
  ['scaling', 'Scaling'],
] as const;

const IDEA_GOALS = ['validate_demand', 'sustainable_business', 'launch_product', 'initial_customers', 'investment_ready', 'new_markets', 'scalable_company'];
const BUSINESS_GOALS = [
  'revenue_growth',
  'profitability',
  'customer_acquisition',
  'market_expansion',
  'brand_positioning',
  'marketing_efficiency',
  'customer_retention',
  'operational_automation',
  'new_products',
  'financial_visibility',
  'governance_compliance',
  'scalable_growth',
];

const GOAL_LABELS: Record<string, string> = {
  validate_demand: 'Validate demand',
  sustainable_business: 'Build a sustainable business',
  launch_product: 'Launch a first product',
  initial_customers: 'Acquire initial customers',
  investment_ready: 'Prepare for investment',
  new_markets: 'Expand into new markets',
  scalable_company: 'Build a scalable company',
  revenue_growth: 'Grow revenue',
  profitability: 'Improve profitability',
  customer_acquisition: 'Acquire customers efficiently',
  market_expansion: 'Expand into new markets',
  brand_positioning: 'Sharpen brand positioning',
  marketing_efficiency: 'Improve marketing efficiency',
  customer_retention: 'Improve customer retention',
  operational_automation: 'Automate operations',
  new_products: 'Launch new products',
  financial_visibility: 'Gain financial visibility',
  governance_compliance: 'Strengthen governance and compliance',
  scalable_growth: 'Scale without proportional cost',
};

const emptyIdea = {
  idea: '',
  problem: '',
  customers: '',
  industry: '',
  stage: 'idea',
  resources: '',
  budget: '',
  experience: '',
  location: '',
  openToIdeas: false,
};

const emptyBusiness = {
  name: '',
  industry: '',
  location: '',
  markets: '',
  website: '',
  products: '',
  model: '',
  customers: '',
  stage: 'early',
  marketingChannels: '',
  salesChannels: '',
  challenges: '',
  performance: '',
  teamSize: '',
  horizon: '',
};

type IdeaDraft = typeof emptyIdea;
type BusinessDraft = typeof emptyBusiness;

interface DiscoveryProps {
  onRequestSignup: () => void;
  onRequestLogin: () => void;
  onExit: () => void;
}

function Field({
  label,
  children,
  wide,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
  hint?: string;
}) {
  return (
    <label className={`talos-bd-field${wide ? ' talos-bd-field--wide' : ''}`}>
      <span className="talos-bd-label">{label}</span>
      {children}
      {hint ? <span className="talos-bd-saved-meta">{hint}</span> : null}
    </label>
  );
}

/**
 * One tracked objective. Progress is only ever the number a person enters; the
 * card never calculates it from a target or a deadline.
 */
const ObjectiveCard: React.FC<{
  objective: Objective;
  onStatus: (id: string, status: Objective['status']) => void;
  onProgress: (id: string, progress: number) => Promise<void>;
}> = ({ objective, onStatus, onProgress }) => {
  const [draft, setDraft] = useState(String(objective.progress ?? 0));
  const [history, setHistory] = useState<ObjectiveProgressEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const measurement = [
    objective.baselineValue ? `Baseline ${objective.baselineValue}${objective.unit ? ` ${objective.unit}` : ''}` : null,
    objective.targetValue ? `Target ${objective.targetValue}${objective.unit ? ` ${objective.unit}` : ''}` : null,
    objective.deadline ? `Due ${objective.deadline}` : null,
  ].filter(Boolean);

  const record = async () => {
    const next = Number(draft);
    if (!Number.isFinite(next) || next < 0 || next > 100) {
      setError('Enter a completion percentage between 0 and 100.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onProgress(objective.id, Math.round(next));
      setHistory(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openHistory = async () => {
    if (history) {
      setHistory(null);
      return;
    }
    try {
      const res = await apiClient<{ progress: ObjectiveProgressEntry[] }>(
        `/discovery/objectives/${objective.id}/progress`
      );
      setHistory(res.progress ?? []);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="talos-bd-objective">
      <div className="talos-bd-objective-main">
        <p className="talos-bd-objective-title">{objective.title}</p>
        <span className="talos-bd-objective-meta">
          {objective.status}
          {objective.metric ? ` · ${objective.metric}` : ''}
          {objective.horizon ? ` · ${objective.horizon}` : ''}
        </span>
        {measurement.length > 0 ? <span className="talos-bd-objective-meta">{measurement.join(' · ')}</span> : null}
        {objective.pillars.length > 0 ? (
          <span className="talos-bd-pillars">
            {objective.pillars.map((pillar) => (
              <span key={pillar} className="talos-bd-pillar">
                {PILLAR_LABEL[pillar] ?? pillar}
              </span>
            ))}
          </span>
        ) : null}
        <div className="talos-bd-meter" aria-hidden="true">
          <i style={{ width: `${Math.max(0, Math.min(100, objective.progress))}%` }} />
        </div>
        <span className="talos-bd-objective-meta">{objective.progress}% complete</span>
        {objective.evidence ? <span className="talos-bd-objective-meta">Evidence: {objective.evidence}</span> : null}
      </div>
      <div className="talos-bd-objective-side">
        <div className="talos-bd-progress-row">
          <input
            className="talos-bd-input talos-bd-input--tiny"
            inputMode="numeric"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={`Completion percentage for ${objective.title}`}
          />
          <button type="button" className="talos-bd-link" disabled={busy} onClick={() => void record()}>
            Record
          </button>
        </div>
        {error ? <span className="talos-bd-objective-meta">{error}</span> : null}
        <div className="talos-bd-topnav">
          <button type="button" className="talos-bd-link" onClick={() => void openHistory()}>
            {history ? 'Hide history' : 'History'}
          </button>
          {objective.status !== 'achieved' ? (
            <button type="button" className="talos-bd-link" onClick={() => onStatus(objective.id, 'achieved')}>
              Mark achieved
            </button>
          ) : null}
          {objective.status !== 'archived' ? (
            <button type="button" className="talos-bd-link" onClick={() => onStatus(objective.id, 'archived')}>
              Archive
            </button>
          ) : null}
        </div>
        {history ? (
          <ul className="talos-bd-list talos-bd-list--plain talos-bd-history">
            {history.length === 0 ? <li>No readings recorded yet.</li> : null}
            {history.map((entry) => (
              <li key={entry.id}>
                {entry.progress}% · {formatDate(entry.recordedAt)}
                {entry.value ? ` · ${entry.value}` : ''}
                {entry.note ? ` · ${entry.note}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
};

const ReportBody: React.FC<{
  report: DiscoveryReport;
  canTrack: boolean;
  onTrack: (title: string) => void;
}> = ({ report, canTrack, onTrack }) => {
  const isIdea = report.type === 'idea';
  const roadmap = isIdea
    ? [
        ['First 30 days', report.roadmap.d30],
        ['Days 31–60', report.roadmap.d60],
        ['Days 61–90', report.roadmap.d90],
      ]
    : [
        ['Next 3 months', report.roadmap.short],
        ['3–9 months', report.roadmap.medium],
        ['9–18 months', report.roadmap.long],
      ];

  const listBlock = (title: string, values: string[], trackable = false) =>
    values.length > 0 ? (
      <div className="talos-bd-block">
        <h3 className="talos-bd-block-title">{title}</h3>
        <ul className="talos-bd-list talos-bd-list--plain">
          {values.map((value) => (
            <li key={value} className="talos-bd-objective-main">
              <span>{value}</span>
              {canTrack && trackable ? (
                <button
                  type="button"
                  className="talos-bd-link"
                  style={{ alignSelf: 'flex-start', padding: 0 }}
                  onClick={() => onTrack(value)}
                >
                  Track as objective
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  return (
    <div className="talos-bd-body">
      <div className="talos-bd-block">
        <h3 className="talos-bd-block-title">Assessment</h3>
        <div className="talos-bd-dims">
          {report.score.dimensions.map((dimension) => (
            <div key={dimension.key} className="talos-bd-dim">
              <div className="talos-bd-dim-top">
                <span className="talos-bd-dim-label">{dimension.label}</span>
                <span className="talos-bd-dim-score">{dimension.score}</span>
              </div>
              <div className="talos-bd-meter" aria-hidden="true">
                <i style={{ width: `${Math.max(0, Math.min(100, dimension.score))}%` }} />
              </div>
              <p className="talos-bd-dim-why">
                {BAND_LABEL[dimension.band]} · {BASIS_LABEL[dimension.basis]}
              </p>
              <p className="talos-bd-dim-why">{dimension.why}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="talos-bd-columns">
        <div className="talos-bd-column">
          <h3 className="talos-bd-block-title">Where you are</h3>
          <p className="talos-bd-block-text">{report.currentState.summary}</p>
          {report.currentState.strengths.length > 0 ? (
            <ul className="talos-bd-list">
              {report.currentState.strengths.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="talos-bd-column">
          <h3 className="talos-bd-block-title">Where you want to be</h3>
          <p className="talos-bd-block-text">{report.desiredState.summary}</p>
          <p className="talos-bd-saved-meta">{report.desiredState.horizon}</p>
        </div>
        <div className="talos-bd-column">
          <h3 className="talos-bd-block-title">What is missing</h3>
          <ul className="talos-bd-list">
            {(report.currentState.gaps.length > 0 ? report.currentState.gaps : ['No gaps were identified from the information provided.']).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="talos-bd-sections">
        {report.sections.map((section) => (
          <div key={section.id} className="talos-bd-section">
            <h4>{section.title}</h4>
            <p>{section.narrative}</p>
            {section.evidence.length > 0 ? (
              <ul className="talos-bd-evidence">
                {section.evidence.map((evidence) => (
                  <li key={evidence.claim}>
                    <b>{BASIS_LABEL[evidence.basis]}</b>
                    <span>{evidence.claim}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>

      {listBlock('Opportunities', report.opportunities, true)}
      {listBlock('Risks', report.risks)}
      {listBlock('Assumptions', report.assumptions)}
      {listBlock('What is still unknown', report.unknowns)}
      {listBlock(isIdea ? 'Validation experiments' : 'Priority actions', report.validationExperiments, true)}

      <div className="talos-bd-block">
        <h3 className="talos-bd-block-title">Roadmap</h3>
        <div className="talos-bd-roadmap">
          {roadmap.map(([label, items]) => (
            <div key={label as string} className="talos-bd-column">
              <h4 className="talos-bd-block-title">{label as string}</h4>
              <ul className="talos-bd-list">
                {(items as string[]).length > 0 ? (
                  (items as string[]).map((item) => <li key={item}>{item}</li>)
                ) : (
                  <li>No items were produced for this window.</li>
                )}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {report.kpis.length > 0 ? listBlock('Measures to watch', report.kpis) : null}

      {report.recommendations && report.recommendations.length > 0 ? (
        <div className="talos-bd-block">
          <h3 className="talos-bd-block-title">Recommendations, tied to the gaps above</h3>
          <ul className="talos-bd-list talos-bd-list--plain">
            {report.recommendations.map((recommendation) => (
              <li key={recommendation.id} className="talos-bd-recommendation">
                <span>{recommendation.text}</span>
                <span className="talos-bd-objective-meta">
                  Addresses: {recommendation.addresses}
                  {recommendation.measure ? ` · Measure: ${recommendation.measure}` : ''}
                </span>
                <span className="talos-bd-pillars">
                  {recommendation.pillars.map((pillar) => (
                    <span key={pillar} className="talos-bd-pillar">
                      {PILLAR_LABEL[pillar] ?? pillar}
                    </span>
                  ))}
                </span>
                {canTrack ? (
                  <button
                    type="button"
                    className="talos-bd-link"
                    style={{ alignSelf: 'flex-start', padding: 0 }}
                    onClick={() => onTrack(recommendation.text)}
                  >
                    Track as objective
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {report.governance ? (
        <div className="talos-bd-block">
          <h3 className="talos-bd-block-title">Governance and compliance · {report.governance.jurisdiction}</h3>
          <p className="talos-bd-block-text">{report.governance.note}</p>
          <div className="talos-bd-governance">
            {report.governance.checks.map((check) => (
              <div key={check.key} className="talos-bd-governance-check">
                <div className="talos-bd-governance-head">
                  <span className="talos-bd-block-title">{check.title}</span>
                  <span className="talos-bd-badge">
                    {check.status === 'citation_available' ? 'Verified basis' : 'Evidence unavailable'}
                  </span>
                </div>
                <span className="talos-bd-objective-meta">
                  Applicability: {check.applicability.replace(/_/g, ' ')} · {check.applicabilityReason}
                </span>
                <span className="talos-bd-objective-meta">What would settle it: {check.evidenceRequired}</span>
                {check.status === 'insufficient_evidence' ? (
                  <span className="talos-bd-objective-meta">
                    {check.note ?? 'No verified provision is stored for this requirement.'}
                  </span>
                ) : null}
                {check.citations.map((citation) => (
                  <div key={`${citation.sourceTitle}-${citation.sectionRef}-${citation.clauseRef ?? ''}`} className="talos-bd-citation">
                    <span className="talos-bd-pillar">{OBLIGATION_LABEL[citation.obligationClass] ?? citation.obligationClass}</span>
                    <span className="talos-bd-objective-meta">
                      {citation.sourceTitle} · {citation.issuingAuthority} · §{citation.sectionRef}
                      {citation.clauseRef ? ` ${citation.clauseRef}` : ''}
                    </span>
                    {citation.isDirectQuotation && citation.excerpt ? (
                      <blockquote>{citation.excerpt}</blockquote>
                    ) : null}
                    {citation.officialSourceUrl ? (
                      <a className="talos-bd-link" href={citation.officialSourceUrl} target="_blank" rel="noreferrer">
                        Official source
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {report.sourceUsage ? (
        <div className="talos-bd-block">
          <h3 className="talos-bd-block-title">Where this information came from</h3>
          <p className="talos-bd-block-text">{report.sourceUsage.note}</p>
          <span className="talos-bd-objective-meta">
            {report.sourceUsage.manualInput ? 'Your answers' : 'No manual input'}
            {report.sourceUsage.dataRetrieved ? ' · connected data read' : ' · no connected data read'}
          </span>
          {report.sourceUsage.connected.length > 0 ? (
            <ul className="talos-bd-list talos-bd-list--plain">
              {report.sourceUsage.connected.map((connector) => (
                <li key={connector.connectorId}>
                  {connector.name} — {connector.status}
                  {connector.lastSyncAt ? ` · last sync ${formatDate(connector.lastSyncAt)}` : ' · no sync recorded'}
                  {' · not used in this assessment'}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {report.capabilities.length > 0 ? (
        <div className="talos-bd-block">
          <h3 className="talos-bd-block-title">Brandzy capabilities that fit this assessment</h3>
          <ul className="talos-bd-list">
            {report.capabilities.map((capability) => (
              <li key={capability.name}>
                <strong style={{ fontWeight: 500 }}>{capability.name}</strong> — {capability.why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};

export const TalosDiscovery: React.FC<DiscoveryProps> = ({ onRequestSignup, onRequestLogin, onExit }) => {
  const { currentUser } = useAuth();
  const [view, setView] = useState<View>('entry');
  const [journey, setJourney] = useState<Journey>('idea');
  const [idea, setIdea] = useState<IdeaDraft>(emptyIdea);
  const [business, setBusiness] = useState<BusinessDraft>(emptyBusiness);
  const [goals, setGoals] = useState<string[]>([]);
  const [customGoal, setCustomGoal] = useState('');
  const [horizon, setHorizon] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [assessment, setAssessment] = useState<AssessmentView | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [saved, setSaved] = useState<AssessmentView[]>([]);
  const [versions, setVersions] = useState<ReportVersion[]>([]);
  const [objectives, setObjectives] = useState<Objective[]>([]);
  const [objectiveDraft, setObjectiveDraft] = useState({
    title: '',
    metric: '',
    horizon: '',
    baselineValue: '',
    targetValue: '',
    unit: '',
    deadline: '',
  });

  const claimAttempted = useRef(false);

  const organizationId = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage.getItem('brandzy_active_org_id');
    } catch {
      return null;
    }
  }, [currentUser?.id]);

  const refreshSaved = useCallback(async () => {
    if (!currentUser) return;
    try {
      const [list, objectiveRes] = await Promise.all([
        apiClient<{ assessments: AssessmentView[] }>('/discovery/assessments'),
        apiClient<{ objectives: Objective[] }>('/discovery/objectives'),
      ]);
      setSaved(list.assessments ?? []);
      setObjectives(objectiveRes.objectives ?? []);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [currentUser]);

  // Restore anything a reload interrupted: an unclaimed assessment, or a
  // half-filled form. Draft answers never leave this browser until submitted.
  useEffect(() => {
    const pending = readSession<PendingAssessment>(PENDING_KEY);
    const draft = readSession<{ journey: Journey; idea: IdeaDraft; business: BusinessDraft; goals: string[]; customGoal: string; horizon: string }>(DRAFT_KEY);
    if (draft) {
      setJourney(draft.journey);
      if (draft.idea) setIdea({ ...emptyIdea, ...draft.idea });
      if (draft.business) setBusiness({ ...emptyBusiness, ...draft.business });
      setGoals(draft.goals ?? []);
      setCustomGoal(draft.customGoal ?? '');
      setHorizon(draft.horizon ?? '');
    }
    if (!pending) return;
    setPendingToken(pending.token);
    setJourney(pending.type);
    apiClient<{ assessment: AssessmentView }>(`/discovery/assessments/${pending.id}`, {
      headers: { 'X-Discovery-Token': pending.token },
    })
      .then((res) => {
        setAssessment(res.assessment);
        setView('report');
      })
      .catch(() => {
        // Expired or thrown away: nothing to restore.
        writeSession(PENDING_KEY, null);
        setPendingToken(null);
      });
  }, []);

  useEffect(() => {
    writeSession(DRAFT_KEY, { journey, idea, business, goals, customGoal, horizon });
  }, [journey, idea, business, goals, customGoal, horizon]);

  useEffect(() => {
    if (!currentUser) return;
    void refreshSaved();
    const pending = readSession<PendingAssessment>(PENDING_KEY);
    if (!pending || !organizationId || claimAttempted.current) return;

    claimAttempted.current = true;
    apiClient<{ assessment: AssessmentView }>('/discovery/assessments/claim', {
      method: 'POST',
      body: JSON.stringify({ assessmentId: pending.id, token: pending.token }),
    })
      .then((res) => {
        writeSession(PENDING_KEY, null);
        setPendingToken(null);
        setAssessment(res.assessment);
        setView('report');
        setNotice('Saved to your organization. Your answers and this report carried over.');
        void refreshSaved();
      })
      .catch((err) => {
        setError(
          `${errorMessage(err)} Your assessment is still in this browser — open it from the free assessment link to try again.`
        );
      });
  }, [currentUser, organizationId, refreshSaved]);

  const beginJourney = (next: Journey) => {
    setJourney(next);
    setGoals([]);
    setError(null);
    setView('form');
  };

  const submit = async () => {
    setError(null);
    const isIdea = journey === 'idea';
    if (isIdea && idea.idea.trim().length < 10) {
      setError('Describe the idea in a sentence or two so the assessment has something to work with.');
      return;
    }
    if (!isIdea && business.name.trim().length < 2) {
      setError('Add your business name so the report can refer to it.');
      return;
    }
    if (!consent) {
      setError('Please confirm the assessment terms before continuing.');
      return;
    }

    const answers = isIdea
      ? {
          idea: idea.idea.trim(),
          problem: idea.problem.trim(),
          customers: idea.customers.trim(),
          industry: idea.industry.trim(),
          stage: idea.stage,
          resources: idea.resources.trim(),
          budget: idea.budget.trim(),
          experience: idea.experience.trim(),
          location: idea.location.trim(),
          openToIdeas: idea.openToIdeas,
        }
      : {
          name: business.name.trim(),
          industry: business.industry.trim(),
          location: business.location.trim(),
          markets: business.markets.trim(),
          website: business.website.trim(),
          products: business.products.trim(),
          model: business.model.trim(),
          customers: business.customers.trim(),
          stage: business.stage,
          marketingChannels: business.marketingChannels
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
            .slice(0, 12),
          salesChannels: business.salesChannels
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
            .slice(0, 12),
          challenges: business.challenges.trim(),
          performance: business.performance.trim(),
          teamSize: business.teamSize.trim(),
          horizon: business.horizon.trim(),
        };

    setBusy(true);
    try {
      const res = await apiClient<{
        assessmentId: string;
        anonymousToken: string | null;
        duplicate: boolean;
        assessment: AssessmentView;
      }>('/discovery/assessments', {
        method: 'POST',
        body: JSON.stringify({
          type: journey,
          answers,
          goals,
          customGoal: customGoal.trim(),
          horizon: horizon.trim(),
          consent: true,
        }),
      });

      if (res.anonymousToken) {
        writeSession(PENDING_KEY, { id: res.assessmentId, token: res.anonymousToken, type: journey });
        setPendingToken(res.anonymousToken);
      }
      setAssessment(res.assessment);
      setView('report');
      setNotice(res.duplicate ? 'This matches an assessment you just submitted, so the existing report was used.' : null);
      if (currentUser) void refreshSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openSaved = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient<{ assessment: AssessmentView }>(`/discovery/assessments/${id}`);
      setAssessment(res.assessment);
      setVersions([]);
      setView('report');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const loadVersions = async () => {
    if (!assessment) return;
    try {
      const res = await apiClient<{ versions: ReportVersion[] }>(`/discovery/assessments/${assessment.id}/versions`);
      setVersions(res.versions ?? []);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const regenerate = async () => {
    if (!assessment) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient<{ assessment: AssessmentView }>(`/discovery/assessments/${assessment.id}/versions`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setAssessment(res.assessment);
      setVersions([]);
      setNotice(`Version ${res.assessment.latestReport?.version ?? ''} generated. Earlier versions are unchanged.`);
      void refreshSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createObjective = async (payload?: { title: string; metric?: string; horizon?: string }) => {
    const title = (payload?.title ?? objectiveDraft.title).trim();
    if (title.length < 3) {
      setError('Give the objective a short, specific title.');
      return;
    }
    const optional = (value: string) => value.trim() || undefined;
    setError(null);
    try {
      const res = await apiClient<{ objective: Objective }>('/discovery/objectives', {
        method: 'POST',
        body: JSON.stringify({
          title,
          metric: optional(payload?.metric ?? objectiveDraft.metric),
          horizon: optional(payload?.horizon ?? objectiveDraft.horizon),
          // Only sent when the owner typed a real starting measurement; the
          // backend rejects a target that has no baseline.
          baselineValue: optional(objectiveDraft.baselineValue),
          targetValue: optional(objectiveDraft.targetValue),
          unit: optional(objectiveDraft.unit),
          deadline: optional(objectiveDraft.deadline),
          assessmentId: assessment?.id,
        }),
      });
      setObjectives((prev) => [res.objective, ...prev]);
      setObjectiveDraft({ title: '', metric: '', horizon: '', baselineValue: '', targetValue: '', unit: '', deadline: '' });
      setNotice(`"${res.objective.title}" is now tracked.`);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const recordObjectiveProgress = async (id: string, progress: number) => {
    const res = await apiClient<{ objective: Objective }>(`/discovery/objectives/${id}/progress`, {
      method: 'POST',
      body: JSON.stringify({ progress }),
    });
    setObjectives((prev) => prev.map((item) => (item.id === id ? res.objective : item)));
  };

  const setObjectiveStatus = async (id: string, status: Objective['status']) => {
    try {
      const res = await apiClient<{ objective: Objective }>(`/discovery/objectives/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setObjectives((prev) => prev.map((item) => (item.id === id ? res.objective : item)));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const toggleGoal = (goal: string) => {
    setGoals((prev) => (prev.includes(goal) ? prev.filter((g) => g !== goal) : prev.length >= 8 ? prev : [...prev, goal]));
  };

  const report = assessment?.latestReport ?? null;
  const signedIn = Boolean(currentUser);
  const savedToOrg = Boolean(assessment?.organizationId);

  const topBar = (
    <div className="talos-bd-topbar">
      <div className="talos-bd-brand">
        Brandzy <small>Business Discovery</small>
      </div>
      <div className="talos-bd-topnav">
        {assessment && view !== 'report' ? (
          <button type="button" className="talos-bd-link" onClick={() => setView('report')}>
            Current report
          </button>
        ) : null}
        {signedIn ? (
          <button type="button" className="talos-bd-link" onClick={() => setView('saved')}>
            Saved assessments
          </button>
        ) : null}
        <button type="button" className="talos-bd-link" onClick={onExit}>
          Back to Brandzy
        </button>
      </div>
    </div>
  );

  const noticeBlock = (
    <>
      {error ? (
        <div className="talos-bd-error" role="alert" style={{ marginBottom: 20 }}>
          {error}
          <button
            type="button"
            className="talos-bd-link"
            style={{ marginLeft: 12 }}
            onClick={() => setError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="talos-bd-note" role="status" style={{ marginBottom: 20, color: 'var(--talos-ivory)' }}>
          {notice}
        </div>
      ) : null}
    </>
  );

  if (view === 'form') {
    const isIdea = journey === 'idea';
    const stages = isIdea ? IDEA_STAGES : BUSINESS_STAGES;
    const stageValue = isIdea ? idea.stage : business.stage;
    const stageSetter = (value: string) =>
      isIdea ? setIdea((prev) => ({ ...prev, stage: value })) : setBusiness((prev) => ({ ...prev, stage: value }));

    return (
      <div className="talos-bd">
        <div className="talos-bd-shell">
          {topBar}
          {noticeBlock}
          <p className="talos-bd-eyebrow">Free assessment</p>
          <h1 className="talos-bd-title">
            {isIdea ? 'Validate your idea before you build it' : 'Understand your business, then grow it'}
          </h1>
          <p className="talos-bd-lede">
            {isIdea
              ? 'Answer what you know. Leave the rest blank — the assessment will name what is missing rather than guess it.'
              : 'Share only what you can support with evidence. Anything you leave out is marked unknown, not invented.'}
          </p>

          <div className="talos-bd-form">
            <div className="talos-bd-fieldset">
              <div className="talos-bd-fieldset-head">
                <h2 className="talos-bd-fieldset-title">{isIdea ? 'The idea' : 'The business'}</h2>
                <p className="talos-bd-fieldset-copy">
                  {isIdea
                    ? 'Plain language is enough. The assessment scores clarity and evidence, not polish.'
                    : 'Only information you actually have. Figures are never estimated on your behalf.'}
                </p>
              </div>

              {isIdea ? (
                <div className="talos-bd-grid">
                  <Field label="What business idea are you considering?" wide>
                    <textarea
                      className="talos-bd-textarea"
                      value={idea.idea}
                      onChange={(e) => setIdea({ ...idea, idea: e.target.value })}
                      placeholder="Two bags of coffee from a different small roaster, delivered monthly."
                      maxLength={4000}
                    />
                  </Field>
                  <Field label="What problem are you solving?">
                    <textarea
                      className="talos-bd-textarea"
                      value={idea.problem}
                      onChange={(e) => setIdea({ ...idea, problem: e.target.value })}
                      maxLength={4000}
                    />
                  </Field>
                  <Field label="Who do you believe your customers are?">
                    <textarea
                      className="talos-bd-textarea"
                      value={idea.customers}
                      onChange={(e) => setIdea({ ...idea, customers: e.target.value })}
                      maxLength={4000}
                    />
                  </Field>
                  <Field label="Industry or market">
                    <input
                      className="talos-bd-input"
                      value={idea.industry}
                      onChange={(e) => setIdea({ ...idea, industry: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Where do you want this business to operate?" hint="Location, not ambition — put the outcome you want under goals below.">
                    <input
                      className="talos-bd-input"
                      value={idea.location}
                      onChange={(e) => setIdea({ ...idea, location: e.target.value })}
                      placeholder="City, region or online"
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Stage">
                    <select className="talos-bd-select" value={stageValue} onChange={(e) => stageSetter(e.target.value)}>
                      {stages.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Starting budget, if known">
                    <input
                      className="talos-bd-input"
                      value={idea.budget}
                      onChange={(e) => setIdea({ ...idea, budget: e.target.value })}
                      placeholder="No budget needed — leave blank if unknown"
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Resources available">
                    <textarea
                      className="talos-bd-textarea"
                      value={idea.resources}
                      onChange={(e) => setIdea({ ...idea, resources: e.target.value })}
                      maxLength={2000}
                    />
                  </Field>
                  <Field label="Skills and experience">
                    <textarea
                      className="talos-bd-textarea"
                      value={idea.experience}
                      onChange={(e) => setIdea({ ...idea, experience: e.target.value })}
                      maxLength={2000}
                    />
                  </Field>
                  <div className="talos-bd-field talos-bd-field--wide">
                    <span className="talos-bd-consent">
                      <input
                        type="checkbox"
                        checked={idea.openToIdeas}
                        onChange={(e) => setIdea({ ...idea, openToIdeas: e.target.checked })}
                      />
                      <span>
                        I do not have a specific idea yet — explore opportunities using my interests, skills and resources
                        instead.
                      </span>
                    </span>
                  </div>
                </div>
              ) : (
                <div className="talos-bd-grid">
                  <Field label="Business name">
                    <input
                      className="talos-bd-input"
                      value={business.name}
                      onChange={(e) => setBusiness({ ...business, name: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Industry">
                    <input
                      className="talos-bd-input"
                      value={business.industry}
                      onChange={(e) => setBusiness({ ...business, industry: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Location">
                    <input
                      className="talos-bd-input"
                      value={business.location}
                      onChange={(e) => setBusiness({ ...business, location: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Operating markets">
                    <input
                      className="talos-bd-input"
                      value={business.markets}
                      onChange={(e) => setBusiness({ ...business, markets: e.target.value })}
                      maxLength={400}
                    />
                  </Field>
                  <Field label="Website">
                    <input
                      className="talos-bd-input"
                      value={business.website}
                      onChange={(e) => setBusiness({ ...business, website: e.target.value })}
                      placeholder="https://"
                      maxLength={400}
                    />
                  </Field>
                  <Field label="Business model">
                    <input
                      className="talos-bd-input"
                      value={business.model}
                      onChange={(e) => setBusiness({ ...business, model: e.target.value })}
                      placeholder="Ecommerce, subscription, services…"
                      maxLength={400}
                    />
                  </Field>
                  <Field label="Products and services" wide>
                    <textarea
                      className="talos-bd-textarea"
                      value={business.products}
                      onChange={(e) => setBusiness({ ...business, products: e.target.value })}
                      maxLength={3000}
                    />
                  </Field>
                  <Field label="Target customers">
                    <textarea
                      className="talos-bd-textarea"
                      value={business.customers}
                      onChange={(e) => setBusiness({ ...business, customers: e.target.value })}
                      maxLength={3000}
                    />
                  </Field>
                  <Field label="Current challenges">
                    <textarea
                      className="talos-bd-textarea"
                      value={business.challenges}
                      onChange={(e) => setBusiness({ ...business, challenges: e.target.value })}
                      maxLength={4000}
                    />
                  </Field>
                  <Field label="Marketing channels" hint="Comma separated">
                    <input
                      className="talos-bd-input"
                      value={business.marketingChannels}
                      onChange={(e) => setBusiness({ ...business, marketingChannels: e.target.value })}
                      placeholder="email, instagram, paid search"
                      maxLength={600}
                    />
                  </Field>
                  <Field label="Sales channels" hint="Comma separated">
                    <input
                      className="talos-bd-input"
                      value={business.salesChannels}
                      onChange={(e) => setBusiness({ ...business, salesChannels: e.target.value })}
                      placeholder="shopify, retail"
                      maxLength={600}
                    />
                  </Field>
                  <Field label="Stage">
                    <select className="talos-bd-select" value={stageValue} onChange={(e) => stageSetter(e.target.value)}>
                      {stages.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Team size">
                    <input
                      className="talos-bd-input"
                      value={business.teamSize}
                      onChange={(e) => setBusiness({ ...business, teamSize: e.target.value })}
                      maxLength={60}
                    />
                  </Field>
                  <Field label="Performance information you already have" wide hint="Traffic, conversion, retention, margin — only what you can support">
                    <textarea
                      className="talos-bd-textarea"
                      value={business.performance}
                      onChange={(e) => setBusiness({ ...business, performance: e.target.value })}
                      maxLength={3000}
                    />
                  </Field>
                </div>
              )}
            </div>

            <div className="talos-bd-fieldset">
              <div className="talos-bd-fieldset-head">
                <h2 className="talos-bd-fieldset-title">
                  {isIdea ? 'What do you want to accomplish?' : 'Where do you want your business to be?'}
                </h2>
                <p className="talos-bd-fieldset-copy">
                  Choose up to eight. The assessment uses these to compare where you are with where you want to be.
                </p>
              </div>

              <div className="talos-bd-option-list">
                {(isIdea ? IDEA_GOALS : BUSINESS_GOALS).map((goal) => (
                  <button
                    key={goal}
                    type="button"
                    className="talos-bd-chip"
                    aria-pressed={goals.includes(goal)}
                    onClick={() => toggleGoal(goal)}
                  >
                    {GOAL_LABELS[goal] ?? goal}
                  </button>
                ))}
              </div>

              <div className="talos-bd-grid">
                <Field label="Something else you want to achieve">
                  <input
                    className="talos-bd-input"
                    value={customGoal}
                    onChange={(e) => setCustomGoal(e.target.value)}
                    placeholder="Sell 300 boxes in 90 days"
                    maxLength={300}
                  />
                </Field>
                <Field label="Time horizon">
                  <input
                    className="talos-bd-input"
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value)}
                    placeholder="6 months"
                    maxLength={60}
                  />
                </Field>
              </div>
            </div>

            <div className="talos-bd-fieldset">
              <label className="talos-bd-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  I understand this is a free, automated assessment based only on what I provide. It is not financial,
                  legal or investment advice, and it does not predict success. Answers are stored for 30 days unless I
                  save the assessment to an account.
                </span>
              </label>
              <div className="talos-bd-actions">
                <button
                  type="button"
                  className="talos-bd-btn talos-bd-btn--primary"
                  onClick={() => void submit()}
                  disabled={busy}
                >
                  {busy ? 'Assessing…' : 'Generate assessment'}
                </button>
                <button type="button" className="talos-bd-btn talos-bd-btn--quiet" onClick={() => setView('entry')}>
                  Back
                </button>
                {!signedIn ? (
                  <span className="talos-bd-saved-meta">No account needed.</span>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'saved') {
    return (
      <div className="talos-bd">
        <div className="talos-bd-shell">
          {topBar}
          {noticeBlock}
          <p className="talos-bd-eyebrow">Your organization</p>
          <h1 className="talos-bd-title">Saved assessments</h1>
          <p className="talos-bd-lede">
            Reports kept against this organization, and the objectives they produced. Every regeneration is a new
            version; nothing is overwritten.
          </p>

          <div className="talos-bd-split">
            <div className="talos-bd-sidebar">
              <h2 className="talos-bd-block-title">Assessments</h2>
              {saved.length === 0 ? (
                <p className="talos-bd-saved-meta">
                  No saved assessments yet. Start one and it will appear here.
                </p>
              ) : (
                <div className="talos-bd-saved-list">
                  {saved.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="talos-bd-saved-item"
                      aria-current={assessment?.id === item.id}
                      onClick={() => void openSaved(item.id)}
                    >
                      <span className="talos-bd-saved-title">
                        {item.latestReport?.headline ?? (item.type === 'idea' ? 'Idea assessment' : 'Business assessment')}
                      </span>
                      <span className="talos-bd-saved-meta">
                        {formatDate(item.updatedAt)} · {item.reportCount} version{item.reportCount === 1 ? '' : 's'}
                        {item.latestReport ? ` · ${item.latestReport.score.overall}/100` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <button type="button" className="talos-bd-btn" onClick={() => setView('entry')}>
                New assessment
              </button>
            </div>

            <div className="talos-bd-body">
              <div className="talos-bd-block">
                <h2 className="talos-bd-block-title">Tracked objectives</h2>
                {objectives.length === 0 ? (
                  <p className="talos-bd-block-text">
                    Recommendations from a saved report can become objectives here, so progress is measurable rather
                    than aspirational.
                  </p>
                ) : (
                  <div className="talos-bd-objectives">
                    {objectives.map((objective) => (
                      <ObjectiveCard
                        key={objective.id}
                        objective={objective}
                        onStatus={(id, status) => void setObjectiveStatus(id, status)}
                        onProgress={recordObjectiveProgress}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="talos-bd-block">
                <h2 className="talos-bd-block-title">Add an objective</h2>
                <div className="talos-bd-grid talos-bd-grid--tight">
                  <Field label="Objective">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.title}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, title: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Measure">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.metric}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, metric: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Horizon">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.horizon}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, horizon: e.target.value })}
                      maxLength={60}
                    />
                  </Field>
                  <Field label="Baseline (what it is today)" hint="Use your own measured figure. Brandzy will not estimate one.">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.baselineValue}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, baselineValue: e.target.value })}
                      maxLength={120}
                    />
                  </Field>
                  <Field label="Target">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.targetValue}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, targetValue: e.target.value })}
                      maxLength={120}
                    />
                  </Field>
                  <Field label="Unit">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.unit}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, unit: e.target.value })}
                      maxLength={40}
                    />
                  </Field>
                  <Field label="Deadline">
                    <input
                      className="talos-bd-input"
                      value={objectiveDraft.deadline}
                      onChange={(e) => setObjectiveDraft({ ...objectiveDraft, deadline: e.target.value })}
                      placeholder="YYYY-MM-DD"
                      maxLength={40}
                    />
                  </Field>
                </div>
                <div className="talos-bd-actions">
                  <button type="button" className="talos-bd-btn" onClick={() => void createObjective()}>
                    Save objective
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'report' && assessment) {
    return (
      <div className="talos-bd">
        <div className="talos-bd-shell">
          {topBar}
          {noticeBlock}
          <p className="talos-bd-eyebrow">{savedToOrg ? 'Saved assessment' : 'Report preview'}</p>

          {report ? (
            <>
              <div className="talos-bd-report">
                <div className="talos-bd-report-head">
                  <div className="talos-bd-badges">
                    <span className="talos-bd-badge">{assessment.type === 'idea' ? 'Business idea' : 'Existing business'}</span>
                    <span className="talos-bd-badge">Version {report.version}</span>
                    <span className={`talos-bd-badge${report.score.band === 'strong' ? ' talos-bd-badge--strong' : ''}`}>
                      {BAND_LABEL[report.score.band]}
                    </span>
                    {/* "confidence" is evidence coverage across dimensions, not a
                        probability of success — label it as what it is. */}
                    <span className="talos-bd-badge">Input coverage: {report.score.confidence}</span>
                    <span className="talos-bd-badge">
                      {report.provider.aiUsed ? `Analysis: ${report.provider.name}` : 'Analysis: Brandzy deterministic engine'}
                    </span>
                  </div>
                  <h1 className="talos-bd-headline">{report.headline}</h1>
                  <p className="talos-bd-summary">{report.summary}</p>
                  <div className="talos-bd-scorebar">
                    <div className="talos-bd-score">
                      <strong>{report.score.overall}</strong>
                      <span>/ 100 · {BAND_LABEL[report.score.band]}</span>
                    </div>
                    <div className="talos-bd-score">
                      <span>
                        {report.desiredState.goals.length > 0
                          ? report.desiredState.goals.join(' · ')
                          : 'No specific goal selected'}
                      </span>
                    </div>
                  </div>
                </div>

                <ReportBody
                  report={report}
                  canTrack={savedToOrg && signedIn}
                  onTrack={(title) => void createObjective({ title })}
                />

                {savedToOrg ? (
                  <div className="talos-bd-save-cta">
                    <div>
                      <h3>Version history</h3>
                      <p>
                        Generating again adds a version; earlier reports stay exactly as they were, so progress between
                        assessments is comparable.
                      </p>
                    </div>
                    <div className="talos-bd-actions" style={{ marginTop: 0 }}>
                      <button type="button" className="talos-bd-btn" onClick={() => void loadVersions()}>
                        Show versions
                      </button>
                      <button
                        type="button"
                        className="talos-bd-btn talos-bd-btn--primary"
                        onClick={() => void regenerate()}
                        disabled={busy}
                      >
                        {busy ? 'Generating…' : 'Generate new version'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="talos-bd-save-cta">
                    <div>
                      <h3>Keep this assessment</h3>
                      <p>
                        Create a free account to save it to your organization, revisit it later, compare versions and
                        turn the recommendations into tracked objectives. Your answers carry over — nothing is re-entered.
                        {assessment.expiresAt ? ` This preview expires on ${formatDate(assessment.expiresAt)}.` : ''}
                      </p>
                    </div>
                    <div className="talos-bd-actions" style={{ marginTop: 0 }}>
                      <button
                        type="button"
                        className="talos-bd-btn talos-bd-btn--primary"
                        onClick={onRequestSignup}
                      >
                        Create a free account
                      </button>
                      <button type="button" className="talos-bd-btn" onClick={onRequestLogin}>
                        Sign in
                      </button>
                    </div>
                  </div>
                )}

                {versions.length > 0 ? (
                  <div className="talos-bd-body">
                    <h3 className="talos-bd-block-title">Versions</h3>
                    <div className="talos-bd-versions">
                      {versions.map((version) => {
                        const previous = versions.find((v) => v.version === version.version - 1);
                        const delta = previous ? version.report.score.overall - previous.report.score.overall : null;
                        return (
                          <div key={version.version} className="talos-bd-version">
                            <b>v{version.version}</b>
                            <span>{formatDate(version.generatedAt)}</span>
                            <span>{version.report.score.overall}/100 · {BAND_LABEL[version.report.score.band]}</span>
                            {delta !== null ? (
                              <span>
                                {delta === 0 ? 'No change' : delta > 0 ? `+${delta} since v${version.version - 1}` : `${delta} since v${version.version - 1}`}
                              </span>
                            ) : (
                              <span>Original</span>
                            )}
                            <span>{version.report.provider.aiUsed ? version.report.provider.name : 'deterministic'}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="talos-bd-report-foot">
                  <span>{report.disclaimer}</span>
                  <span>Generated {formatDate(report.generatedAt)}</span>
                </div>
              </div>

              {savedToOrg ? (
                <div className="talos-bd-block" style={{ marginTop: 28 }}>
                  <h2 className="talos-bd-block-title">Tracked objectives</h2>
                  {objectives.filter((o) => o.assessmentId === assessment.id).length === 0 ? (
                    <p className="talos-bd-block-text">
                      Nothing tracked from this assessment yet. Use “Track as objective” on an opportunity or a
                      recommended experiment.
                    </p>
                  ) : (
                    <div className="talos-bd-objectives">
                      {objectives
                        .filter((o) => o.assessmentId === assessment.id)
                        .map((objective) => (
                          <ObjectiveCard
                            key={objective.id}
                            objective={objective}
                            onStatus={(id, status) => void setObjectiveStatus(id, status)}
                            onProgress={recordObjectiveProgress}
                          />
                        ))}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="talos-bd-actions">
                <button type="button" className="talos-bd-btn talos-bd-btn--quiet" onClick={() => setView('entry')}>
                  Start another assessment
                </button>
                {pendingToken ? (
                  <span className="talos-bd-saved-meta">
                    This report stays available in this browser until you save it or it expires.
                  </span>
                ) : null}
              </div>
            </>
          ) : (
            <div className="talos-bd-empty">
              This assessment has no readable report. It may have expired or been deleted.
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="talos-bd">
      <div className="talos-bd-shell">
        {topBar}
        {noticeBlock}
        <p className="talos-bd-eyebrow">Discovery</p>
        <h1 className="talos-bd-title">Understand your business before deciding what to do next.</h1>
        <p className="talos-bd-lede">
          Brandzy helps you evaluate a business idea or understand the current state of an existing business using the
          information and evidence available. Unknowns remain unknown. Recommendations are not presented as facts.
        </p>

        <div className="talos-bd-choices">
          <button type="button" className="talos-bd-choice" onClick={() => beginJourney('idea')}>
            <span className="talos-bd-choice-index">01 — Idea</span>
            <span className="talos-bd-choice-title">Validate a business idea</span>
            <span className="talos-bd-choice-copy">
              Evaluate the problem, target customers, market assumptions, business model, risks, and potential launch direction.
            </span>
            <ul className="talos-bd-choice-list">
              <li>Problem and customer definition</li>
              <li>Market assumptions</li>
              <li>Business model</li>
              <li>Risks and unknowns</li>
              <li>Launch readiness</li>
            </ul>
            <span className="talos-bd-choice-foot">Start idea assessment</span>
          </button>

          <button type="button" className="talos-bd-choice" onClick={() => beginJourney('business')}>
            <span className="talos-bd-choice-index">02 — Business</span>
            <span className="talos-bd-choice-title">Assess an existing business</span>
            <span className="talos-bd-choice-copy">
              Understand the business&apos;s current position, identify gaps, and determine what is holding back its next stage of growth.
            </span>
            <ul className="talos-bd-choice-list">
              <li>Business health and positioning</li>
              <li>Customer and market understanding</li>
              <li>Product and operational gaps</li>
              <li>Growth opportunities</li>
              <li>Recommended priorities</li>
            </ul>
            <span className="talos-bd-choice-foot">Assess my business</span>
          </button>
        </div>

        <p className="talos-bd-note">
          Answers are optional. The more you leave blank, the more the report will mark as unknown rather than assume.
          Anonymous assessments are kept for 30 days; saving one to an account keeps it with your organization.
        </p>

        <div className="talos-bd-continue">
          {signedIn ? (
            <>
              <span>Signed in. Your saved assessments are in your organization.</span>
              <button
                type="button"
                className="talos-bd-btn"
                onClick={() => {
                  setView('saved');
                  void refreshSaved();
                }}
              >
                View saved assessments
              </button>
            </>
          ) : (
            <>
              <span>Already ran one? Sign in and your saved reports are there.</span>
              <button type="button" className="talos-bd-btn" onClick={onRequestLogin}>
                Sign in
              </button>
            </>
          )}
        </div>

        {!signedIn && pendingToken ? (
          <div className="talos-bd-actions">
            <button type="button" className="talos-bd-btn" onClick={() => setView('report')}>
              Return to your unsaved report
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default TalosDiscovery;
