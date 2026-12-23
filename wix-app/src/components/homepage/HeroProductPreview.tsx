import React, { useState } from "react";

type PreviewTab = "intelligence" | "strategy" | "creative" | "campaigns" | "analytics";

interface TabMeta {
  key: PreviewTab;
  label: string;
  meta: string;
  heading: string;
  summary: string;
  rows: Array<{ label: string; value: string; status?: "ok" | "gate" }>;
}

const PREVIEW_TABS: TabMeta[] = [
  {
    key: "intelligence",
    label: "Intelligence",
    meta: "BrandzyBusinessProfiles · GET /api/profile",
    heading: "Structured Business Context",
    summary:
      "SSRF-safe storefront signals, commerce cues, and compliance links saved in one tenant-scoped profile.",
    rows: [
      { label: "Website signals", value: "Title, headings & OpenGraph metadata", status: "ok" },
      { label: "Commerce markers", value: "Currency & pricing cues (INR / USD / EUR)", status: "ok" },
      { label: "Compliance baseline", value: "Privacy, Terms & Refund link check" },
      { label: "Tenant isolation", value: "Resolved server-side via membership", status: "ok" },
    ],
  },
  {
    key: "strategy",
    label: "Strategy",
    meta: "BrandzyGrowthBriefs · POST /api/strategy",
    heading: "Evidence-Linked 90-Day Briefs",
    summary:
      "Turns discovery findings and catalog records into clear priorities—using Gemini when configured or a labeled draft.",
    rows: [
      { label: "Planning horizon", value: "90-day brief tied to recorded goals" },
      { label: "Source grounding", value: "Profile, discovery findings & catalog", status: "ok" },
      { label: "Provider disclosure", value: "Flags when AI key is unconfigured" },
      { label: "Credit metering", value: "Logged to BrandzyAiUsage ledger", status: "ok" },
    ],
  },
  {
    key: "creative",
    label: "Creative",
    meta: "BrandzyCreativeAssets · POST /api/media/upload-url",
    heading: "Brand-Context Creative Studio",
    summary:
      "Organizes brand-aligned assets through direct Wix Media Manager uploads with optional OpenRouter copy drafting.",
    rows: [
      { label: "Upload transport", value: "Direct @wix/media signed upload URL", status: "ok" },
      { label: "Validation", value: "MIME allowlist & 10 MB size cap", status: "ok" },
      { label: "Copy variants", value: "OpenRouter adapter (key optional)" },
      { label: "Asset record", value: "Persisted only after upload succeeds", status: "ok" },
    ],
  },
  {
    key: "campaigns",
    label: "Campaigns",
    meta: "BrandzyCampaigns · POST /api/campaigns",
    heading: "Approval-Controlled Execution",
    summary:
      "Every plan stays locked in pending_review until explicitly approved. Material edits reset prior sign-off.",
    rows: [
      { label: "Approval state", value: "Locked pending owner sign-off", status: "gate" },
      { label: "Edit safeguard", value: "Material edits invalidate approval", status: "gate" },
      { label: "Meta Graph v21.0", value: "Checks token & HTTPS media" },
      { label: "Audit digest", value: "SHA-256 append-only governance hash", status: "ok" },
    ],
  },
  {
    key: "analytics",
    label: "Analytics",
    meta: "BrandzyAnalyticsObservations · GET /api/analytics",
    heading: "Source-Tagged Performance",
    summary:
      "Separates imported provider records from derived calculations so every observation stays traceable.",
    rows: [
      { label: "Commerce records", value: "Catalog & orders (source-tagged)" },
      { label: "Observations", value: "Provider data vs calculated insights", status: "ok" },
      { label: "Webhook integrity", value: "HMAC-SHA256 verified & idempotent", status: "ok" },
      { label: "Action queue", value: "Opportunities & durable job queue", status: "ok" },
    ],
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
      className="bz-glow-panel relative overflow-hidden rounded-2xl border border-white/12 bg-[#070707]/95 shadow-[0_32px_90px_rgba(0,0,0,0.88)] backdrop-blur-xl"
      aria-label="Brandzy workspace architecture preview"
    >
      {/* Minimal chrome bar */}
      <div className="flex items-center justify-between gap-3 border-b border-white/8 bg-black/80 px-5 py-3.5 sm:px-7">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-white/18" aria-hidden="true" />
          <span className="h-2 w-2 rounded-full bg-white/12" aria-hidden="true" />
          <span className="ml-2 font-heading text-[12.5px] font-medium tracking-tight text-white/80">
            Command Workspace
          </span>
        </div>
        <span className="text-[11px] font-medium tracking-[0.06em] text-white/42">
          Illustrative Preview
        </span>
      </div>

      {/* Clean underline tab navigation — all 5 tabs fit cleanly on 390px mobile */}
      <div
        className="flex flex-nowrap items-center justify-between overflow-x-auto border-b border-white/8 bg-[#050505] px-3 sm:justify-start sm:gap-2 sm:px-7 [scrollbar-width:none]"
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
              className={`relative flex-shrink-0 cursor-pointer whitespace-nowrap px-1 py-3 font-heading text-[11px] font-medium transition-colors sm:px-3 sm:py-3.5 sm:text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/40 ${
                isSelected ? "text-white" : "text-white/48 hover:text-white/80"
              }`}
            >
              {t.label}
              {isSelected && (
                <span
                  className="absolute inset-x-0.5 bottom-0 h-[1.5px] rounded-full bg-[#D5D0C8] sm:inset-x-3"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Calm editorial two-column body (stacks cleanly at 768px tablet) */}
      <div className="grid gap-8 p-6 sm:p-7 lg:grid-cols-12 lg:gap-12 lg:px-9 lg:py-7" role="tabpanel">
        <div className="flex flex-col justify-between gap-5 lg:col-span-5">
          <div>
            <h3 className="font-heading text-xl font-semibold tracking-[-0.02em] text-white sm:text-[23px]">
              {current.heading}
            </h3>
            <p className="mt-2.5 max-w-[38ch] text-[14.5px] leading-relaxed text-white/62">
              {current.summary}
            </p>
          </div>

          <div className="space-y-2.5 border-t border-white/8 pt-3.5">
            <p className="font-mono text-[11px] text-white/40">{current.meta}</p>
            <a
              href="/workspace"
              className="inline-flex items-center gap-1.5 font-heading text-[13px] font-medium text-[#F5F2EC]/88 no-underline transition-colors hover:text-white focus-visible:outline-none focus-visible:underline"
            >
              <span>Open live workspace</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>

        {/* Hairline ledger rows — zero nested card boxes */}
        <div className="divide-y divide-white/8 border-y border-white/8 lg:col-span-7">
          {current.rows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center sm:gap-6"
            >
              <span className="font-heading text-[12.5px] font-medium text-white/48">
                {row.label}
              </span>
              <div className="flex items-center gap-2.5 sm:text-right">
                <span className="text-[13.5px] font-medium text-[#F5F2EC]/92">
                  {row.value}
                </span>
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
        </div>
      </div>
    </div>
  );
}
