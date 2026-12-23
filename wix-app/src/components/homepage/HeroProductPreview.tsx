import React, { useState } from "react";

type PreviewTab = "intelligence" | "strategy" | "creative" | "campaigns" | "analytics";

interface TabMeta {
  key: PreviewTab;
  label: string;
  collection: string;
  endpoint: string;
  badge: string;
  heading: string;
  summary: string;
  rows: Array<{ label: string; value: string; status?: "ok" | "gate" | "info" }>;
  note: string;
}

const PREVIEW_TABS: TabMeta[] = [
  {
    key: "intelligence",
    label: "Intelligence",
    collection: "BrandzyBusinessProfiles",
    endpoint: "GET /api/profile · POST /api/discovery",
    badge: "Schema Preview",
    heading: "Structured Business Context",
    summary:
      "SSRF-safe HTML, OpenGraph, JSON-LD, currency, social, and policy link extraction persisted directly to tenant-scoped Wix Data collections.",
    rows: [
      { label: "Website signals", value: "Title, H1/H2 structure, OpenGraph site name", status: "ok" },
      { label: "Commerce markers", value: "Detected currencies (INR / USD / EUR) & pricing cues", status: "ok" },
      { label: "Compliance baseline", value: "Privacy, Terms & Refund link verification", status: "info" },
      { label: "Tenant scope", value: "Resolved server-side via BrandzyMemberships", status: "ok" },
    ],
    note: "Feeds Business Brain, Strategy Briefs, and Campaign Studio.",
  },
  {
    key: "strategy",
    label: "Strategy",
    collection: "BrandzyGrowthBriefs",
    endpoint: "POST /api/strategy",
    badge: "90-Day Brief",
    heading: "Evidence-Linked Growth Priorities",
    summary:
      "Synthesizes profile, discovery report, catalog, and open opportunities into a structured 90-day brief. Uses Gemini when configured; otherwise creates a clearly labeled deterministic draft.",
    rows: [
      { label: "Objective framing", value: "90-day horizon tied to recorded business goals", status: "info" },
      { label: "Source grounding", value: "Business profile + discovery findings + products", status: "ok" },
      { label: "AI disclosure", value: "Explicit provider_unconfigured status if key unset", status: "info" },
      { label: "Credit metering", value: "Logged to BrandzyAiUsage & BrandzyCreditLedger", status: "ok" },
    ],
    note: "Never fabricates research or claims an unexecuted tool ran.",
  },
  {
    key: "creative",
    label: "Creative",
    collection: "BrandzyCreativeAssets",
    endpoint: "POST /api/media/upload-url · /api/creative",
    badge: "Wix Media",
    heading: "Brand-Context Creative Studio",
    summary:
      "Drafts copy variants via OpenRouter when configured and stores binary uploads directly in Wix Media Manager with MIME allowlists, 10 MB caps, and HTTPS-only asset references.",
    rows: [
      { label: "Upload transport", value: "Elevated @wix/media direct upload URL", status: "ok" },
      { label: "Asset validation", value: "MIME allowlist, size limit & tenant ownership", status: "ok" },
      { label: "Copy generation", value: "OpenRouter adapter (opt-in secret required)", status: "info" },
      { label: "Metadata trail", value: "Versioned record linked to workspace org ID", status: "ok" },
    ],
    note: "Uploads persist metadata only after the media PUT succeeds.",
  },
  {
    key: "campaigns",
    label: "Campaigns",
    collection: "BrandzyCampaigns",
    endpoint: "POST /api/campaigns · /api/social/meta",
    badge: "Owner Gate",
    heading: "Approval-Controlled Execution",
    summary:
      "Campaign plans lock in pending_review until explicitly approved by the owner. Material edits increment planVersion and automatically reset prior approvals.",
    rows: [
      { label: "Approval state", value: "pending_review — locked until owner sign-off", status: "gate" },
      { label: "Edit safeguard", value: "Material edits invalidate previous approval", status: "gate" },
      { label: "Publishing check", value: "Meta Graph v21.0 verifies token + HTTPS media", status: "info" },
      { label: "Audit digest", value: "SHA-256 appendOnlyHash in BrandzyGovernanceRecords", status: "ok" },
    ],
    note: "Nothing publishes externally without verified owner approval.",
  },
  {
    key: "analytics",
    label: "Analytics",
    collection: "BrandzyAnalyticsObservations",
    endpoint: "GET /api/analytics · /api/opportunities",
    badge: "Source-Tagged",
    heading: "Performance & Opportunity Tracking",
    summary:
      "Separates imported commerce/channel records from derived calculations and AI observations so teams always know where a number came from.",
    rows: [
      { label: "Catalog & orders", value: "BrandzyProducts & BrandzyOrders (source-tagged)", status: "info" },
      { label: "Observations", value: "Distinct provider data vs calculated insights", status: "ok" },
      { label: "Webhook safety", value: "HMAC-SHA256 verified + idempotent dedupe", status: "ok" },
      { label: "Action queue", value: "Tracked in BrandzyOpportunities & BrandzyJobs", status: "ok" },
    ],
    note: "Zero fabricated ROAS, traffic spikes, or invented metrics.",
  },
];

export default function HeroProductPreview() {
  const [active, setActive] = useState<PreviewTab>("intelligence");
  const current = PREVIEW_TABS.find((t) => t.key === active) ?? PREVIEW_TABS[0];

  function onTabKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight"
        ? (idx + 1) % PREVIEW_TABS.length
        : (idx - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
    setActive(PREVIEW_TABS[nextIdx].key);
  }

  return (
    <div
      className="bz-glow-panel relative overflow-hidden rounded-2xl border border-white/14 bg-[#080808]/92 shadow-[0_32px_90px_rgba(0,0,0,0.85)] backdrop-blur-xl"
      aria-label="Brandzy workspace architecture preview"
    >
      {/* Top chrome bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-black/75 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/14" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" aria-hidden="true" />
          <span className="ml-2 font-heading text-xs font-semibold tracking-tight text-white/85">
            Brandzy Command Workspace
          </span>
        </div>
        <span className="rounded-full border border-white/14 bg-white/[0.04] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">
          Illustrative Preview · Architecture View
        </span>
      </div>

      {/* Tab navigation */}
      <div
        className="flex flex-nowrap gap-1 overflow-x-auto border-b border-white/10 bg-[#050505] px-4 py-2.5 [scrollbar-width:none]"
        role="tablist"
        aria-label="Workspace preview modules"
      >
        {PREVIEW_TABS.map((t, idx) => {
          const isSelected = t.key === active;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActive(t.key)}
              onKeyDown={(e) => onTabKeyDown(e, idx)}
              className={`bz-tab flex-shrink-0 ${isSelected ? "is-active" : ""}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Active panel body */}
      <div className="grid gap-6 p-6 md:grid-cols-12 md:p-7" role="tabpanel">
        <div className="flex flex-col justify-between space-y-5 md:col-span-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-white/14 bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#F5F2EC]">
                {current.badge}
              </span>
              <span className="font-mono text-[11px] text-white/45">{current.collection}</span>
            </div>
            <h3 className="mt-4 font-heading text-xl font-semibold tracking-[-0.02em] text-white sm:text-2xl">
              {current.heading}
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-white/68">{current.summary}</p>
          </div>

          <div className="border-t border-white/10 pt-4">
            <p className="font-mono text-[11px] text-white/50">{current.endpoint}</p>
            <p className="mt-1.5 text-xs text-white/60">{current.note}</p>
          </div>
        </div>

        <div className="space-y-2.5 md:col-span-7">
          {current.rows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col justify-between gap-1.5 rounded-xl border border-white/10 bg-black/75 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
            >
              <span className="font-heading text-xs font-medium text-white/55">{row.label}</span>
              <div className="flex items-center gap-2 sm:text-right">
                <span className="text-[13px] font-medium text-[#F5F2EC]">{row.value}</span>
                {row.status === "gate" && (
                  <span
                    className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[#D5D0C8]"
                    title="Owner approval required"
                    aria-hidden="true"
                  />
                )}
                {row.status === "ok" && (
                  <span
                    className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[#1f832e]"
                    title="Implemented in codebase"
                    aria-hidden="true"
                  />
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-[11px] text-white/45">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1f832e]" aria-hidden="true" />
                Implemented
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#D5D0C8]" aria-hidden="true" />
                Approval gate
              </span>
            </div>
            <a href="/workspace" className="text-white/75 underline decoration-white/25 underline-offset-4 transition-colors hover:text-white">
              Open live workspace →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
