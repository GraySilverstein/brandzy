import React, { useState } from "react";

interface Finding {
  area: string;
  status: "strong" | "focus";
  note: string;
}

interface ReportResult {
  id: string;
  brandName: string;
  readinessScore: number;
  findings: Finding[];
  persisted: boolean;
  status?: string;
  extractedSignals?: {
    reachable: boolean;
    title: string;
    hasPricingSignals: boolean;
    hasComplianceLinks: boolean;
    detectedCurrencies: string[];
    socialLinks: string[];
  } | null;
}

export default function DiscoveryTool() {
  const [brandName, setBrandName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [industry, setIndustry] = useState("D2C E-commerce");
  const [monthlyRevenueBand, setMonthlyRevenueBand] = useState("Early / Pre-revenue");
  const [primaryChannel, setPrimaryChannel] = useState("Instagram & Meta");
  const [primaryGoal, setPrimaryGoal] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportResult | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/discovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName,
          websiteUrl,
          industry,
          monthlyRevenueBand,
          primaryChannel,
          primaryGoal,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Could not complete discovery assessment.");
        return;
      }
      setReport(data.report);
    } catch {
      setError("Network error while saving your discovery report.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-12">
      <form
        onSubmit={handleSubmit}
        className="brandzy-glass space-y-5 rounded-2xl p-6 sm:p-8 lg:col-span-7"
      >
        <div>
          <p className="eyebrow">Step 1 · Public Diagnostic</p>
          <h2 className="mt-2 text-2xl font-medium text-white">
            Tell Brandzy about your business
          </h2>
          <p className="mt-1 text-sm text-white/65">
            Deterministic readiness scoring persisted to Wix Data CMS (`BrandzyDiscoveryReports`).
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">Brand name *</span>
            <input
              type="text"
              required
              minLength={2}
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="e.g. Solace Botanics"
              className="brandzy-input"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">Website URL</span>
            <input
              type="url"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://yourbrand.com"
              className="brandzy-input"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">Industry</span>
            <select
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="brandzy-input"
            >
              <option>D2C E-commerce</option>
              <option>Beauty & Skincare</option>
              <option>Fashion & Apparel</option>
              <option>Food & Beverage</option>
              <option>Home & Living</option>
              <option>Health & Wellness</option>
              <option>SaaS / Digital</option>
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">Monthly revenue band</span>
            <select
              value={monthlyRevenueBand}
              onChange={(e) => setMonthlyRevenueBand(e.target.value)}
              className="brandzy-input"
            >
              <option>Early / Pre-revenue</option>
              <option>₹1L – ₹10L / month</option>
              <option>₹10L – ₹50L / month</option>
              <option>₹50L+ / month</option>
            </select>
          </label>
        </div>

        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Primary growth channel</span>
          <select
            value={primaryChannel}
            onChange={(e) => setPrimaryChannel(e.target.value)}
            className="brandzy-input"
          >
            <option>Instagram & Meta</option>
            <option>Google Search & Shopping</option>
            <option>Email & Retention Lifecycle</option>
            <option>Marketplaces (Amazon / Nykaa)</option>
            <option>Organic Content & SEO</option>
          </select>
        </label>

        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Primary 90-day objective *</span>
          <textarea
            required
            minLength={5}
            rows={3}
            value={primaryGoal}
            onChange={(e) => setPrimaryGoal(e.target.value)}
            placeholder="e.g. Improve repeat purchase rate while verifying ASCI disclosures on creator ads."
            className="brandzy-input"
          />
        </label>

        {error && (
          <div className="rounded-lg border border-red-400/30 bg-red-950/40 px-4 py-3 text-sm text-red-200">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="brandzy-btn-primary w-full sm:w-auto disabled:opacity-60"
        >
          {loading ? "Analyzing & saving…" : "Run Business Discovery"}
        </button>
      </form>

      <div className="brandzy-glass-soft flex flex-col justify-between rounded-2xl p-6 sm:p-8 lg:col-span-5">
        {!report ? (
          <div className="space-y-4">
            <p className="eyebrow">Diagnostic Output</p>
            <h3 className="text-xl font-semibold text-white">
              Deterministic readiness scorecard
            </h3>
            <p className="text-sm text-white/65">
              Submit the form to calculate a deterministic score across web presence,
              retention discipline, pricing evidence, and compliance readiness.
            </p>
            <div className="space-y-3 pt-4 text-sm text-white/80">
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <span>Persistence</span>
                <span className="text-[#EDE5D8]">Wix Data CMS</span>
              </div>
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <span>Approval Gate</span>
                <span className="text-[#EDE5D8]">Owner-verified</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Privacy</span>
                <span className="text-[#EDE5D8]">Tenant-scoped reads</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Saved Report</p>
                <h3 className="mt-1 text-xl font-semibold text-white">
                  {report.brandName}
                </h3>
              </div>
              <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border border-white/20 bg-white/[0.06]">
                <span className="font-heading text-xl font-bold text-white">
                  {report.readinessScore}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-white/55">
                  /100
                </span>
              </div>
            </div>

            {report.extractedSignals && (
              <div className="flex flex-wrap gap-2">
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] ${report.extractedSignals.reachable ? "border-[#1f832e]/50 bg-[#1f832e]/15 text-emerald-200" : "border-white/14 bg-white/[0.04] text-white/60"}`}>
                  {report.extractedSignals.reachable ? "Site reachable" : "Site unreachable"}
                </span>
                {report.extractedSignals.hasPricingSignals && (
                  <span className="rounded-full border border-white/14 bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-[#EDE5D8]">Pricing detected</span>
                )}
                {report.extractedSignals.hasComplianceLinks && (
                  <span className="rounded-full border border-white/14 bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-[#EDE5D8]">Compliance links</span>
                )}
                {report.extractedSignals.detectedCurrencies?.map((c) => (
                  <span key={c} className="rounded-full border border-white/14 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-white/75">
                    {c}
                  </span>
                ))}
              </div>
            )}

            <div className="space-y-3">
              {report.findings.map((f, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-white/10 bg-black/40 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">
                      {f.area}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        f.status === "strong"
                          ? "border border-[#1f832e]/45 bg-[#1f832e]/15 text-emerald-300"
                          : "border border-white/15 bg-white/[0.06] text-[#EDE5D8]"
                      }`}
                    >
                      {f.status}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-white/65">
                    {f.note}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <a href="/workspace" className="brandzy-btn-primary text-sm">
                Open Workspace
              </a>
              <button
                type="button"
                onClick={() => setReport(null)}
                className="brandzy-btn-secondary text-sm"
              >
                New Assessment
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
