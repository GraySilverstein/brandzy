import React, { useState } from "react";

interface WalkthroughStep {
  num: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  inputLabel: string;
  inputBody: string;
  outputLabel: string;
  outputItems: Array<{ k: string; v: string }>;
  guardrail: string;
}

const STEPS: WalkthroughStep[] = [
  {
    num: "01",
    title: "From business website to structured business intelligence",
    subtitle:
      "Brandzy validates the submitted URL against SSRF rules, fetches permitted HTML signals, and persists structured findings directly to BrandzyDiscoveryReports.",
    ctaLabel: "Run Business Discovery",
    ctaHref: "/discovery",
    inputLabel: "Illustrative Input · Public URL",
    inputBody: "https://example-brand.com · Industry: D2C E-commerce · 90-day retention goal",
    outputLabel: "Persisted Structure · BrandzyDiscoveryReports",
    outputItems: [
      { k: "Reachability", v: "SSRF-checked HTTPS fetch (4s cap, 300KB limit)" },
      { k: "Metadata", v: "Title, meta description, OpenGraph & JSON-LD types" },
      { k: "Commerce cues", v: "Currency symbols (INR / USD / EUR) & pricing mentions" },
      { k: "Governance cues", v: "Privacy, Terms & Refund policy link detection" },
    ],
    guardrail: "Private IPs, metadata hosts, and non-HTTP schemes are rejected with 400 SSRF_BLOCKED.",
  },
  {
    num: "02",
    title: "From business intelligence to a marketing strategy",
    subtitle:
      "POST /api/strategy gathers the saved profile, discovery findings, product catalog, and open opportunities into a grounded 90-day growth brief.",
    ctaLabel: "Explore Growth Briefs",
    ctaHref: "/features/growth-briefs",
    inputLabel: "Connected Context · Server-Resolved Org",
    inputBody: "BrandzyBusinessProfiles + BrandzyDiscoveryReports + BrandzyProducts + BrandzyOpportunities",
    outputLabel: "Structured Output · BrandzyGrowthBriefs",
    outputItems: [
      { k: "Objective", v: "Primary 90-day focus anchored in owner-submitted goals" },
      { k: "Positioning", v: "Linked to saved profile audience & brand positioning" },
      { k: "AI enrichment", v: "Gemini when GEMINI_API_KEY is set; deterministic draft otherwise" },
      { k: "Attribution", v: "Explicit aiStatus field — zero fabricated model claims" },
    ],
    guardrail: "If no LLM key is configured, Brandzy records an honest deterministic draft rather than pretending AI ran.",
  },
  {
    num: "03",
    title: "From strategy to an approval-ready campaign",
    subtitle:
      "Draft campaigns sit locked in pending_review. Owners inspect copy, media assets, and governance checks before anything can qualify for publication.",
    ctaLabel: "Inspect Campaign Studio",
    ctaHref: "/features/campaign-studio",
    inputLabel: "Draft Record · BrandzyCampaigns",
    inputBody: "Channel: Instagram · Assets: Wix Media Manager (HTTPS only) · Version: v1",
    outputLabel: "Governance Gate · Pre-Publish Controls",
    outputItems: [
      { k: "Approval state", v: "pending_review until explicit owner approval" },
      { k: "Edit invalidation", v: "Material changes bump planVersion & reset approval" },
      { k: "Channel check", v: "Meta Graph v21.0 checks token + HTTPS media before send" },
      { k: "Audit trail", v: "SHA-256 appendOnlyHash written to BrandzyGovernanceRecords" },
    ],
    guardrail: "No external post can publish while unapproved or while provider tokens are absent.",
  },
];

export default function ProductWalkthroughs() {
  const [selected, setSelected] = useState(0);
  const step = STEPS[selected];

  function onTabKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight"
        ? (idx + 1) % STEPS.length
        : (idx - 1 + STEPS.length) % STEPS.length;
    setSelected(nextIdx);
  }

  return (
    <div className="space-y-8">
      {/* Selector pills */}
      <div className="grid gap-3 md:grid-cols-3" role="tablist" aria-label="Product walkthrough demonstrations">
        {STEPS.map((s, idx) => {
          const active = idx === selected;
          return (
            <button
              key={s.num}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelected(idx)}
              onKeyDown={(e) => onTabKeyDown(e, idx)}
              className={`bz-glow-subtle cursor-pointer rounded-2xl border p-5 text-left focus-visible:outline-none ${
                active
                  ? "border-white/30 bg-[#0d0d0d] text-white"
                  : "border-white/10 bg-[#060606] text-white/60 hover:text-white/90"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={`font-heading text-xs font-bold tracking-[0.18em] ${active ? "text-[#F5F2EC]" : "text-white/40"}`}>
                  DEMO {s.num}
                </span>
                <span className={`h-2 w-2 rounded-full ${active ? "bg-[#D5D0C8]" : "bg-white/15"}`} aria-hidden="true" />
              </div>
              <p className="mt-3 font-heading text-[15px] font-semibold leading-snug">{s.title}</p>
            </button>
          );
        })}
      </div>

      {/* Active walkthrough canvas */}
      <div className="bz-glow-panel grid gap-8 rounded-2xl border border-white/12 bg-[#080808] p-6 sm:p-8 lg:grid-cols-12" role="tabpanel">
        <div className="flex flex-col justify-between space-y-6 lg:col-span-5">
          <div>
            <span className="inline-flex rounded-full border border-white/14 bg-white/[0.04] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-white/65">
              Illustrative Demonstration Data
            </span>
            <h3 className="mt-4 font-heading text-2xl font-bold tracking-[-0.025em] text-white">
              {step.title}
            </h3>
            <p className="mt-3 text-[15px] leading-relaxed text-white/68">{step.subtitle}</p>
          </div>

          <div className="space-y-4 border-t border-white/10 pt-5">
            <p className="text-xs leading-relaxed text-white/55">
              <strong className="text-[#F5F2EC]">Safeguard:</strong> {step.guardrail}
            </p>
            <a href={step.ctaHref} className="brandzy-btn-primary w-fit text-sm">
              <span>{step.ctaLabel}</span>
              <svg className="bz-arrow" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          </div>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-xl border border-white/10 bg-black p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">{step.inputLabel}</p>
            <p className="mt-1.5 font-mono text-xs text-[#F5F2EC]">{step.inputBody}</p>
          </div>

          <div className="flex justify-center" aria-hidden="true">
            <div className="h-5 w-px bg-white/20" />
          </div>

          <div className="rounded-xl border border-white/12 bg-black p-5">
            <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">{step.outputLabel}</p>
            <div className="space-y-2.5">
              {step.outputItems.map((item) => (
                <div key={item.k} className="flex flex-col justify-between gap-1 border-b border-white/8 pb-2.5 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4">
                  <span className="text-xs font-medium text-white/55">{item.k}</span>
                  <span className="text-[13px] text-white/90 sm:text-right">{item.v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
