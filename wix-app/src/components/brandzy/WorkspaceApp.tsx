import React, { useEffect, useState } from "react";
import RequireAuth from "../members/RequireAuth";
import { useMember } from "../../hooks/members/useMember";

type TabKey = "overview" | "brain" | "campaigns" | "briefs" | "governance" | "jobs";

interface Campaign {
  id: string;
  title: string;
  channel: string;
  objective: string;
  status: string;
  approvalStatus: string;
  budgetMinor: number;
  currency: string;
  planVersion: number;
}

interface Brief {
  id: string;
  title: string;
  periodLabel: string;
  summary: string;
  recommendations: string[];
  evidenceCount: number;
}

interface GovRecord {
  id: string;
  title: string;
  recordType: string;
  jurisdiction: string;
  riskLevel: string;
  status: string;
  appendOnlyHash: string;
}

interface Conversation {
  id: string;
  title: string;
  messages: Array<{ role: string; text: string; at: string }>;
}

interface JobRecord {
  id: string;
  jobType: string;
  status: string;
  attempts: number;
  createdDate: string | null;
}

interface DiscoveryReport {
  id: string;
  brandName: string;
  industry: string;
  readinessScore: number;
}

function WorkspaceInner() {
  const { member } = useMember();
  const [tab, setTab] = useState<TabKey>("overview");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [govRecords, setGovRecords] = useState<GovRecord[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [reports, setReports] = useState<DiscoveryReport[]>([]);
  const [supportedJobTypes, setSupportedJobTypes] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Forms
  const [campaignTitle, setCampaignTitle] = useState("");
  const [campaignChannel, setCampaignChannel] = useState("Instagram");
  const [campaignObjective, setCampaignObjective] = useState("");
  const [campaignBudget, setCampaignBudget] = useState("25000");

  const [brainPrompt, setBrainPrompt] = useState("");
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);

  const [govTitle, setGovTitle] = useState("");
  const [govType, setGovType] = useState("asci_disclosure");
  const [govRisk, setGovRisk] = useState("low");

  const [jobType, setJobType] = useState("growth_brief_generation");

  async function refreshAll() {
    const [cRes, bRes, gRes, vRes, jRes, dRes] = await Promise.all([
      fetch("/api/campaigns"),
      fetch("/api/brief"),
      fetch("/api/governance"),
      fetch("/api/conversations"),
      fetch("/api/jobs"),
      fetch("/api/discovery"),
    ]);
    if (cRes.ok) setCampaigns((await cRes.json()).campaigns || []);
    if (bRes.ok) setBriefs((await bRes.json()).briefs || []);
    if (gRes.ok) setGovRecords((await gRes.json()).records || []);
    if (vRes.ok) {
      const convData = await vRes.json();
      setConversations(convData.conversations || []);
      if (!activeConvId && convData.conversations?.[0]?.id) {
        setActiveConvId(convData.conversations[0].id);
      }
    }
    if (jRes.ok) {
      const jobData = await jRes.json();
      setJobs(jobData.jobs || []);
      setSupportedJobTypes(jobData.supportedJobTypes || []);
    }
    if (dRes.ok) setReports((await dRes.json()).reports || []);
  }

  useEffect(() => {
    refreshAll().catch(() => {});
  }, []);

  async function createCampaign(e: React.FormEvent) {
    e.preventDefault();
    setBusy("campaign");
    setNotice(null);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: campaignTitle,
          channel: campaignChannel,
          objective: campaignObjective,
          budgetInr: Number(campaignBudget) || 0,
        }),
      });
      if (res.ok) {
        setCampaignTitle("");
        setCampaignObjective("");
        setNotice("Campaign drafted with pending_review owner approval gate.");
        await refreshAll();
      } else {
        setNotice((await res.json()).error || "Failed to draft campaign.");
      }
    } finally {
      setBusy(null);
    }
  }

  async function setApproval(id: string, approvalStatus: "approved" | "rejected") {
    setBusy(id);
    try {
      const res = await fetch("/api/campaigns", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, approvalStatus }),
      });
      if (res.ok) {
        setNotice(`Campaign ${approvalStatus}.`);
        await refreshAll();
      }
    } finally {
      setBusy(null);
    }
  }

  async function generateBrief() {
    setBusy("brief");
    setNotice(null);
    try {
      const res = await fetch("/api/brief", { method: "POST" });
      if (res.ok) {
        setNotice("New Growth Brief assembled from live Wix Data collections.");
        await refreshAll();
      }
    } finally {
      setBusy(null);
    }
  }

  async function sendBrainTurn(e: React.FormEvent) {
    e.preventDefault();
    if (!brainPrompt.trim()) return;
    setBusy("brain");
    setNotice(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: activeConvId, prompt: brainPrompt }),
      });
      if (res.ok) {
        const data = await res.json();
        setActiveConvId(data.conversation?.id);
        setBrainPrompt("");
        await refreshAll();
      }
    } finally {
      setBusy(null);
    }
  }

  async function addGovRecord(e: React.FormEvent) {
    e.preventDefault();
    setBusy("gov");
    setNotice(null);
    try {
      const res = await fetch("/api/governance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: govTitle, recordType: govType, riskLevel: govRisk }),
      });
      if (res.ok) {
        setGovTitle("");
        setNotice("Governance record persisted with SHA-256 appendOnlyHash.");
        await refreshAll();
      }
    } finally {
      setBusy(null);
    }
  }

  async function enqueueJob(e: React.FormEvent) {
    e.preventDefault();
    setBusy("job");
    setNotice(null);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobType, payload: { source: "workspace_ui" } }),
      });
      if (res.ok) {
        setNotice(`Queued ${jobType} for external HTTP cron runner.`);
        await refreshAll();
      }
    } finally {
      setBusy(null);
    }
  }

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "brain", label: "Business Brain" },
    { key: "campaigns", label: "Campaigns" },
    { key: "briefs", label: "Growth Briefs" },
    { key: "governance", label: "Governance" },
    { key: "jobs", label: "Jobs Runner" },
  ];

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];

  return (
    <div className="space-y-6">
      <div className="brandzy-glass flex flex-col justify-between gap-4 rounded-2xl p-6 sm:flex-row sm:items-center">
        <div>
          <p className="eyebrow">Command Workspace</p>
          <h1 className="mt-1 text-2xl font-medium text-[#EDE5D8] sm:text-3xl">
            Welcome back{member?.displayName ? `, ${member.displayName}` : ""}
          </h1>
          <p className="mt-1 text-sm text-[#A6A096]">
            Tenant-scoped over Wix Data CMS · Option A Wix-managed Headless
          </p>
        </div>
        <button type="button" onClick={refreshAll} className="brandzy-btn-secondary text-sm">
          Refresh Data
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
              tab === t.key
                ? "bg-[#EDE5D8] text-[#0B0A0D]"
                : "border border-border bg-[#050407]/50 text-[#A6A096] hover:text-[#EDE5D8]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-xl border border-[#C6A47E]/40 bg-[#987654]/15 px-4 py-3 text-sm text-[#EDE5D8]">
          {notice}
        </div>
      )}

      {tab === "overview" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Campaigns", value: campaigns.length, sub: `${campaigns.filter((c) => c.approvalStatus !== "approved").length} pending approval` },
            { label: "Growth Briefs", value: briefs.length, sub: "Deterministic assembly" },
            { label: "Governance Records", value: govRecords.length, sub: "SHA-256 appendOnlyHash" },
            { label: "Discovery Reports", value: reports.length, sub: reports[0] ? `Latest ${reports[0].readinessScore}/100` : "Run /discovery" },
          ].map((stat) => (
            <div key={stat.label} className="brandzy-glass-soft rounded-2xl p-5">
              <p className="text-xs uppercase tracking-widest text-[#C6A47E]">{stat.label}</p>
              <p className="mt-2 text-3xl font-bold text-[#EDE5D8]">{stat.value}</p>
              <p className="mt-1 text-xs text-[#A6A096]">{stat.sub}</p>
            </div>
          ))}
        </div>
      )}

      {tab === "brain" && (
        <div className="brandzy-glass space-y-4 rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-medium text-[#EDE5D8]">Business Brain</h2>
              <p className="text-xs text-[#A6A096]">
                Polling transport over Wix Data (`BrandzyConversations`) — SSE replaced for Workers runtime.
              </p>
            </div>
            <span className="rounded-full border border-[#C6A47E]/30 px-3 py-1 text-[11px] uppercase tracking-wider text-[#C6A47E]">
              Polling
            </span>
          </div>

          <div className="max-h-80 space-y-3 overflow-y-auto rounded-xl border border-border/70 bg-[#050407]/55 p-4">
            {!activeConv?.messages?.length ? (
              <p className="text-sm text-[#A6A096]">
                Ask a question about your campaigns, discovery baseline, or compliance readiness.
              </p>
            ) : (
              activeConv.messages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-xl px-4 py-3 text-sm ${
                    m.role === "user"
                      ? "ml-auto max-w-[85%] bg-[#987654]/20 text-[#EDE5D8] border border-[#C6A47E]/30"
                      : "mr-auto max-w-[90%] bg-white/5 text-[#D9D3C7] border border-border/60"
                  }`}
                >
                  <p className="mb-1 text-[10px] uppercase tracking-wider text-[#A6A096]">{m.role}</p>
                  <p>{m.text}</p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={sendBrainTurn} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={brainPrompt}
              onChange={(e) => setBrainPrompt(e.target.value)}
              placeholder="What should we prioritize before launching our next campaign?"
              className="brandzy-input flex-1"
            />
            <button type="submit" disabled={busy === "brain"} className="brandzy-btn-primary text-sm">
              {busy === "brain" ? "Sending…" : "Ask Brain"}
            </button>
          </form>
        </div>
      )}

      {tab === "campaigns" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={createCampaign} className="brandzy-glass space-y-4 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Draft Campaign Plan</h2>
            <input
              required
              value={campaignTitle}
              onChange={(e) => setCampaignTitle(e.target.value)}
              placeholder="Campaign title"
              className="brandzy-input"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                value={campaignChannel}
                onChange={(e) => setCampaignChannel(e.target.value)}
                className="brandzy-input"
              >
                <option>Instagram</option>
                <option>Meta Ads</option>
                <option>Google Search</option>
                <option>Email Lifecycle</option>
                <option>WhatsApp</option>
                <option>Content SEO</option>
              </select>
              <input
                type="number"
                min={0}
                value={campaignBudget}
                onChange={(e) => setCampaignBudget(e.target.value)}
                placeholder="Budget (INR)"
                className="brandzy-input"
              />
            </div>
            <textarea
              required
              rows={3}
              value={campaignObjective}
              onChange={(e) => setCampaignObjective(e.target.value)}
              placeholder="Campaign objective & target outcome"
              className="brandzy-input"
            />
            <button type="submit" disabled={busy === "campaign"} className="brandzy-btn-primary text-sm">
              {busy === "campaign" ? "Drafting…" : "Save Draft (Approval Gate)"}
            </button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            {campaigns.length === 0 ? (
              <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">
                No campaigns yet. Draft your first plan on the left — every plan starts in `pending_review`.
              </div>
            ) : (
              campaigns.map((c) => (
                <div key={c.id} className="brandzy-glass-soft rounded-2xl p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-[#C6A47E]">{c.channel} · v{c.planVersion}</p>
                      <h3 className="mt-1 text-lg font-medium text-[#EDE5D8]">{c.title}</h3>
                      <p className="mt-1 text-sm text-[#A6A096]">{c.objective}</p>
                    </div>
                    <span className="rounded-full border border-border px-3 py-1 text-xs uppercase text-[#EDE5D8]">
                      {c.approvalStatus}
                    </span>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                    <span className="text-sm text-[#D9D3C7]">
                      Budget: ₹{Math.round((c.budgetMinor || 0) / 100).toLocaleString("en-IN")}
                    </span>
                    {c.approvalStatus !== "approved" && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy === c.id}
                          onClick={() => setApproval(c.id, "approved")}
                          className="brandzy-btn-primary px-3 py-1.5 text-xs"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy === c.id}
                          onClick={() => setApproval(c.id, "rejected")}
                          className="brandzy-btn-secondary px-3 py-1.5 text-xs"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "briefs" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Growth Briefs</h2>
            <button type="button" disabled={busy === "brief"} onClick={generateBrief} className="brandzy-btn-primary text-sm">
              {busy === "brief" ? "Generating…" : "Assemble New Brief"}
            </button>
          </div>
          {briefs.length === 0 ? (
            <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">
              No briefs generated yet. Click “Assemble New Brief” to aggregate live Wix Data evidence.
            </div>
          ) : (
            briefs.map((b) => (
              <div key={b.id} className="brandzy-glass-soft space-y-3 rounded-2xl p-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-medium text-[#EDE5D8]">{b.title}</h3>
                  <span className="text-xs text-[#C6A47E]">{b.evidenceCount} evidence items</span>
                </div>
                <p className="text-sm text-[#D9D3C7]">{b.summary}</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-[#A6A096]">
                  {b.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
                </ul>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "governance" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={addGovRecord} className="brandzy-glass space-y-4 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Log Governance Record</h2>
            <p className="text-xs text-[#A6A096]">
              Computes an app-layer SHA-256 hash (`appendOnlyHash`) replacing SQLite immutability triggers.
            </p>
            <input
              required
              value={govTitle}
              onChange={(e) => setGovTitle(e.target.value)}
              placeholder="e.g. DPDP Cookie Consent Banner Verification"
              className="brandzy-input"
            />
            <select value={govType} onChange={(e) => setGovType(e.target.value)} className="brandzy-input">
              <option value="asci_disclosure">ASCI Disclosure Check</option>
              <option value="dpdp_consent">DPDP Consent Evidence</option>
              <option value="price_claim_check">Price Claim Verification</option>
              <option value="data_retention">Data Retention Review</option>
              <option value="audit_event">Audit Event</option>
            </select>
            <select value={govRisk} onChange={(e) => setGovRisk(e.target.value)} className="brandzy-input">
              <option value="low">Low Risk</option>
              <option value="medium">Medium Risk</option>
              <option value="high">High Risk</option>
            </select>
            <button type="submit" disabled={busy === "gov"} className="brandzy-btn-primary text-sm">
              {busy === "gov" ? "Recording…" : "Record Evidence"}
            </button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            {govRecords.map((r) => (
              <div key={r.id} className="brandzy-glass-soft rounded-2xl p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-[#C6A47E]">{r.recordType} · {r.jurisdiction}</p>
                    <h3 className="mt-1 text-base font-medium text-[#EDE5D8]">{r.title}</h3>
                  </div>
                  <span className="rounded-full border border-border px-2.5 py-0.5 text-[11px] uppercase text-[#D9D3C7]">
                    {r.riskLevel}
                  </span>
                </div>
                <p className="mt-2 truncate font-mono text-[11px] text-[#A6A096]">
                  sha256: {r.appendOnlyHash}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "jobs" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={enqueueJob} className="brandzy-glass space-y-4 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Enqueue Background Job</h2>
            <p className="text-xs text-[#A6A096]">
              Wix-managed Headless Astro does not expose `jobs.config`. Jobs execute via external cron hitting `POST /api/jobs?action=run` (14s budget).
            </p>
            <select value={jobType} onChange={(e) => setJobType(e.target.value)} className="brandzy-input">
              {(supportedJobTypes.length ? supportedJobTypes : [
                "product_import_csv",
                "growth_brief_generation",
                "connector_sync",
                "campaign_plan_evaluation",
                "governance_evidence_refresh",
                "outcome_evaluation",
                "privacy_external_erasure",
                "fx_rate_refresh",
                "email_delivery_reconciliation",
              ]).map((jt) => <option key={jt} value={jt}>{jt}</option>)}
            </select>
            <button type="submit" disabled={busy === "job"} className="brandzy-btn-primary text-sm">
              {busy === "job" ? "Queueing…" : "Queue Job"}
            </button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            {jobs.length === 0 ? (
              <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">
                Queue empty. Enqueue any of Brandzy's 9 supported job types.
              </div>
            ) : (
              jobs.map((j) => (
                <div key={j.id} className="brandzy-glass-soft flex items-center justify-between rounded-2xl p-4">
                  <div>
                    <p className="text-sm font-medium text-[#EDE5D8]">{j.jobType}</p>
                    <p className="text-xs text-[#A6A096]">Attempts: {j.attempts}</p>
                  </div>
                  <span className="rounded-full border border-[#C6A47E]/40 px-3 py-1 text-xs uppercase text-[#C6A47E]">
                    {j.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function WorkspaceApp() {
  return (
    <RequireAuth>
      <WorkspaceInner />
    </RequireAuth>
  );
}
